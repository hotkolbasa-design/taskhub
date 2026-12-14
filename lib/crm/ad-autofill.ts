import { sheetValues, sheetValuesFrom, updateRanges, appendRows } from './sheets'
import { hasSnapshot } from './snapshots'
import {
  SPEND_SHEET, SPEND_FIELDS, MARK_HEADER, MARK_DUPLICATE, GOOGLE_SOURCE,
  parseDateKey, dateIsoToSerial, parseManualFields, formatMark, markPlatform,
  type SpendField, type AutoPlatform,
} from './spend'
import type { AdAutofillStatus } from './types'

/**
 * Автозаполнение «CRM → Маркетинг → Расходы» из выгрузок рекламных кабинетов.
 *
 * Выгрузки — отдельные Google-таблицы, их обновляют скрипты в кабинете Google Ads (~03:30 по
 * Алматы) и Apps Script Meta (~07:50). Сервисный аккаунт TaskHub — читатель обеих. Крон
 * /api/cron/ad-autofill в 09:00 переписывает расходы, показы, клики и лиды за все дни, что есть
 * в выгрузках (30 дней): кабинеты задним числом уточняют цифры. Поле, которое поправили руками
 * в TaskHub (колонка G «вручную: …»), не трогается.
 *
 * Расход пишется на источник — ту ссылку, с которой приходят заявки, а не на группу: группа в
 * разделе — сумма своих источников, и новая воронка или группа не требует правки кода.
 * Google — по листу «Посадочные по дням» (скрипт кабинета с v4.3): расход посадочной страницы идёт
 * на её ссылку, остаток дня из «Кампаний по дням» (кампании без посадочной) — на «Googl». Пока
 * листа нет, весь Google одной строкой «Googl».
 */

const GOOGLE_ADS_EXPORT = { id: '1QvVBPFeQCoDkRvNIQZq6p70NkPMSgZ9SONJKN1a6y4Q', sheet: 'Кампании по дням', landing: 'Посадочные по дням' }
const META_EXPORT = { id: '1NJvaokxr7dAz_UEpyI4tz4E2wflzQRThs6rzKgPOjfw', sheet: 'Объявления по дням' }

// Раньше расходы вносили руками, прошлые месяцы закрыты снимками
export const AUTOFILL_START = '2026-12-01'

export { GOOGLE_SOURCE }

// Заявки из лид-форм Meta приходят в CRM с источником «Форма»
export const FORM_SOURCE = 'Форма'
// Объявление без ссылки на сайт и без формы (переписка, профиль) — заявки с него не привязать
export const META_NO_LINK = 'Meta без ссылки'

// Ссылки не на сайт: заявка с них приходит не с посадочной страницы
const NOT_SITE_HOSTS = /(^|\.)(fb\.me|m\.me|wa\.me|whatsapp\.com|facebook\.com|instagram\.com)$/i

/**
 * Ссылка объявления в том виде, в каком сайт пишет источник заявки: https, без меток и якоря,
 * без «/» в конце (кроме корня сайта). Ссылка не на сайт — пустая строка.
 */
export function normalizeAdLink(raw: unknown): string {
  // {ignore}, {lpurl} и т. п. — подстановки Google Ads в ссылке объявления, в адрес страницы не входят
  const s = String(raw ?? '').replace(/\{[^}]*\}/g, '').trim()
  if (!s) return ''
  let u: URL
  try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`) } catch { return '' }
  const host = u.hostname.toLowerCase().replace(/^www\./, '')
  if (!host.includes('.') || NOT_SITE_HOSTS.test(host)) return ''
  const path = u.pathname.replace(/\/+$/, '')
  return `https://${host}${path || '/'}`
}

type Values = Record<SpendField, number>
type Cell = string | number | boolean
const zero = (): Values => ({ spent: 0, impressions: 0, clicks: 0, fbLeads: 0 })

export interface AutofillChange {
  date: string
  source: string
  row: number | null              // null — новая строка
  before: Values | null
  after: Values
  manual: SpendField[]
  duplicates: number[]            // строки-повторы того же дня и канала, обнуляются
  stale?: boolean                 // строки нет в выгрузке (группа до 14.12.2026, остановленное объявление)
}

export interface AutofillResult {
  at: string
  dry: boolean
  from: string
  to: string
  google: { from: string; to: string } | null
  meta: { from: string; to: string } | null
  updated: number
  appended: number
  duplicatesCleared: number
  manualKept: number
  rates: { date: string; rate: number }[]
  rateFailed: string[]             // дни, на которые Нацбанк не ответил: на экране — рыночный курс
  staleCleared: number             // строки площадки, которых больше нет в выгрузке, обнулены
  sources: { google: string[]; meta: string[] }  // источники со строками автозаполнения
  skippedMonths: string[]          // закрыты снимком
  months: string[]                 // затронутые месяцы — для сброса кэша
  errors: string[]
  changes?: AutofillChange[]
}

function num(v: Cell | undefined): number {
  if (typeof v === 'number') return v
  const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}

function almatyToday(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Almaty', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

function daysBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d)
  return out
}

/** Колонки ищутся по заголовку: порядок в выгрузке может поменяться при доработке скрипта. */
function columns<K extends string>(header: Cell[], want: Record<K, string>, what: string): Record<K, number> {
  const out = {} as Record<K, number>
  const names = header.map(h => String(h ?? '').trim())
  for (const key of Object.keys(want) as K[]) {
    const i = names.indexOf(want[key])
    if (i < 0) throw new Error(`${what}: нет колонки «${want[key]}»`)
    out[key] = i
  }
  return out
}

interface Parsed {
  totals: Map<string, Values>     // `${дата}|${источник}`
  covered: string[]               // дни, за которые выгрузка отвечает (между первым и последним днём в ней)
}

function add(totals: Map<string, Values>, key: string, v: Values) {
  const t = totals.get(key) ?? zero()
  for (const f of SPEND_FIELDS) t[f] += v[f]
  totals.set(key, t)
}

/**
 * Итог дня берётся из «Кампаний по дням». Если есть лист посадочных — расход каждой страницы
 * уходит на её ссылку, остаток дня (кампании без посадочной) — на «Googl». Посадочные больше
 * итога дня (лист остался от прошлого прогона) ужимаются до итога: сумма Google не меняется.
 */
function parseGoogle(rows: Cell[][], from: string, to: string, landing: Cell[][] | null = null): Parsed {
  const col = columns(rows[0] ?? [], {
    date: 'Дата', impressions: 'Показы', clicks: 'Клики', spent: 'Расход, USD', conv: 'Конверсии',
  }, 'Выгрузка Google Ads')
  const day = new Map<string, Values>()        // итог дня, лиды — дробная сумма конверсий
  let first = '', last = ''
  for (const r of rows.slice(1)) {
    const date = parseDateKey(r[col.date])
    if (!date) continue
    if (!first || date < first) first = date
    if (date > last) last = date
    if (date < from || date > to) continue
    add(day, date, { spent: num(r[col.spent]), impressions: num(r[col.impressions]), clicks: num(r[col.clicks]), fbLeads: num(r[col.conv]) })
  }

  const pages = new Map<string, Values>()      // `${дата}|${ссылка}`
  if (landing?.length) {
    const lc = columns(landing[0] ?? [], {
      date: 'Дата', url: 'Посадочная страница', impressions: 'Показы', clicks: 'Клики', spent: 'Расход, USD', conv: 'Конверсии',
    }, 'Посадочные Google Ads')
    for (const r of landing.slice(1)) {
      const date = parseDateKey(r[lc.date])
      const link = normalizeAdLink(r[lc.url])
      if (!date || !link || !day.has(date)) continue
      add(pages, `${date}|${link}`, { spent: num(r[lc.spent]), impressions: num(r[lc.impressions]), clicks: num(r[lc.clicks]), fbLeads: num(r[lc.conv]) })
    }
  }

  const totals = new Map<string, Values>()
  for (const [date, total] of day) {
    const keys = [...pages.keys()].filter(k => k.startsWith(date + '|'))
    const linked = zero()
    for (const k of keys) for (const f of SPEND_FIELDS) linked[f] += pages.get(k)![f]
    const rest = zero()
    for (const f of SPEND_FIELDS) {
      const scale = linked[f] > total[f] ? total[f] / linked[f] : 1
      for (const k of keys) pages.get(k)![f] *= scale
      rest[f] = Math.max(0, total[f] - linked[f] * scale)
    }
    const parts = [...keys.map(k => pages.get(k)!), rest]
    for (const k of keys) totals.set(k, pages.get(k)!)
    totals.set(`${date}|${GOOGLE_SOURCE}`, rest)
    // Конверсии Google дробные (модель атрибуции): лиды дня — round(сумма дня), по источникам
    // раздаются наибольшими остатками, чтобы сумма источников не разошлась с днём
    const whole = parts.map(v => Math.floor(v.fbLeads))
    let left = Math.round(total.fbLeads) - whole.reduce((a, b) => a + b, 0)
    const order = parts.map((v, i) => i).sort((a, b) => (parts[b].fbLeads - whole[b]) - (parts[a].fbLeads - whole[a]))
    for (const i of order) { if (left <= 0) break; whole[i]++; left-- }
    parts.forEach((v, i) => { v.fbLeads = whole[i] })
  }
  return { totals, covered: first ? daysBetween(first < from ? from : first, last > to ? to : last) : [] }
}

/**
 * Строка выгрузки — объявление за день. Расход идёт на ссылку объявления. Лиды из формы Meta
 * приходят в CRM источником «Форма»: если у объявления были и лиды формы, деньги, показы и клики
 * делятся между ссылкой и «Формой» по доле лидов.
 */
function parseMeta(rows: Cell[][], from: string, to: string): Parsed {
  const col = columns(rows[0] ?? [], {
    date: 'Дата', spent: 'Расход, USD', impressions: 'Показы', clicks: 'Клики по ссылке',
    siteLeads: 'Лиды сайта (Meta)', formLeads: 'Лиды форм (Meta)', link: 'Ссылка объявления', form: 'Лид-форма',
  }, 'Выгрузка Meta')
  const totals = new Map<string, Values>()
  let first = '', last = ''
  for (const r of rows.slice(1)) {
    const date = parseDateKey(r[col.date])
    if (!date) continue
    if (!first || date < first) first = date
    if (date > last) last = date
    if (date < from || date > to) continue
    const site = num(r[col.siteLeads])
    const form = num(r[col.formLeads])
    const v: Values = { spent: num(r[col.spent]), impressions: num(r[col.impressions]), clicks: num(r[col.clicks]), fbLeads: site + form }
    if (SPEND_FIELDS.every(f => v[f] === 0)) continue
    const link = normalizeAdLink(r[col.link])
    const formAd = String(r[col.form] ?? '').trim().toLowerCase() === 'да'
    if (!link) {
      add(totals, `${date}|${formAd || form > 0 ? FORM_SOURCE : META_NO_LINK}`, v)
      continue
    }
    const share = form > 0 ? form / (site + form) : formAd ? 1 : 0
    if (share < 1) {
      add(totals, `${date}|${link}`, {
        spent: v.spent * (1 - share), impressions: v.impressions * (1 - share), clicks: v.clicks * (1 - share), fbLeads: site,
      })
    }
    if (share > 0) {
      add(totals, `${date}|${FORM_SOURCE}`, {
        spent: v.spent * share, impressions: v.impressions * share, clicks: v.clicks * share, fbLeads: share === 1 ? site + form : form,
      })
    }
  }
  return { totals, covered: first ? daysBetween(first < from ? from : first, last > to ? to : last) : [] }
}

function rounded(v: Values): Values {
  return {
    spent: Math.round(v.spent * 100) / 100,
    impressions: Math.round(v.impressions),
    clicks: Math.round(v.clicks),
    fbLeads: Math.round(v.fbLeads),
  }
}

const same = (a: number, b: number) => Math.abs(a - b) < 0.005

/** Статус последнего прогона (K11). Записи до 10.12.2026 не знали источников — подставляется Google. */
export async function readAdAutofillStatus(): Promise<AdAutofillStatus | null> {
  try {
    const values = await sheetValues(SPEND_SHEET, 'K11:L11')
    if (values[0]?.[0] !== 'adAutofill' || !values[0]?.[1]) return null
    const raw = JSON.parse(String(values[0][1])) as Partial<AutofillResult>
    if (!raw.at || !raw.to) return null
    return {
      at: raw.at,
      to: raw.to,
      google: raw.google ?? null,
      meta: raw.meta ?? null,
      errors: raw.errors ?? [],
      rateFailed: raw.rateFailed ?? [],
      sources: raw.sources ?? { google: [GOOGLE_SOURCE], meta: [] },
    }
  } catch {
    return null
  }
}

/** Официальный курс Нацбанка РК на дату. На выходные отдаёт курс пятницы. */
export async function nationalBankUsd(dateIso: string): Promise<number> {
  const [y, m, d] = dateIso.split('-')
  const res = await fetch(`https://nationalbank.kz/rss/get_rates.cfm?fdate=${d}.${m}.${y}`, {
    signal: AbortSignal.timeout(8000),
    cache: 'no-store',
  })
  if (!res.ok) throw new Error(`Нацбанк: HTTP ${res.status}`)
  const xml = await res.text()
  const match = xml.match(/<title>USD<\/title>\s*<description>([\d.]+)<\/description>/)
  const rate = match ? Number(match[1]) : 0
  if (!rate) throw new Error(`Нацбанк: нет курса USD на ${dateIso}`)
  return rate
}

/**
 * saveStatus: false — разовый перезапуск части дней (поле вернули к автозаполнению): статус прогона
 * в K11 не перезаписывается, иначе раздел решит, что данные есть только по этот день.
 */
export async function runAdAutofill(
  opts: { from?: string; to?: string; dry?: boolean; now?: Date; saveStatus?: boolean } = {},
): Promise<AutofillResult> {
  const now = opts.now ?? new Date()
  const today = almatyToday(now)
  // Сегодняшний день в выгрузке Meta неполный — берём по вчера
  const yesterday = addDays(today, -1)
  const to = opts.to && opts.to < yesterday ? opts.to : yesterday
  const from = opts.from && opts.from > AUTOFILL_START ? opts.from : AUTOFILL_START
  const dry = Boolean(opts.dry)
  const errors: string[] = []

  const result: AutofillResult = {
    at: now.toISOString(), dry, from, to, google: null, meta: null,
    updated: 0, appended: 0, duplicatesCleared: 0, manualKept: 0, staleCleared: 0,
    rates: [], rateFailed: [], skippedMonths: [], months: [], errors,
    sources: { google: [], meta: [] },
  }
  if (from > to) return result

  const [googleRows, googleLanding, metaRows, sheet, rateRows] = await Promise.all([
    sheetValuesFrom(GOOGLE_ADS_EXPORT.id, GOOGLE_ADS_EXPORT.sheet, 'A1:Z').catch(e => { errors.push(`Google Ads: ${e?.message ?? e}`); return null }),
    // Листа нет, пока в кабинете скрипт старше v4.3: тогда весь Google на «Googl», это не ошибка
    sheetValuesFrom(GOOGLE_ADS_EXPORT.id, GOOGLE_ADS_EXPORT.landing, 'A1:Z').catch(e => {
      const msg = String(e?.message ?? e)
      if (!/Unable to parse range/i.test(msg)) errors.push(`Google Ads, посадочные: ${msg}`)
      return null
    }),
    sheetValuesFrom(META_EXPORT.id, META_EXPORT.sheet, 'A1:Z').catch(e => { errors.push(`Meta: ${e?.message ?? e}`); return null }),
    sheetValues(SPEND_SHEET, 'A1:G'),
    sheetValues(SPEND_SHEET, 'H2:I'),
  ])

  // Площадка пишется только за дни, что есть в её выгрузке: упавшая выгрузка не превратит расходы в нули
  const parsed: { parsed: Parsed; platform: AutoPlatform; fixed: string[] }[] = []
  const platforms = [
    { key: 'google' as const, platform: 'Google' as const, rows: googleRows,
      parse: (rows: Cell[][], f: string, t: string) => parseGoogle(rows, f, t, googleLanding), fixed: [GOOGLE_SOURCE] },
    { key: 'meta' as const, platform: 'Meta' as const, rows: metaRows, parse: parseMeta, fixed: [] as string[] },
  ]
  for (const pl of platforms) {
    if (!pl.rows) continue
    try {
      const p = pl.parse(pl.rows, from, to)
      parsed.push({ parsed: p, platform: pl.platform, fixed: pl.fixed })
      if (p.covered.length) result[pl.key] = { from: p.covered[0], to: p.covered[p.covered.length - 1] }
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
  }

  // Закрытый снимком месяц экран берёт из снимка — туда не пишем
  const allDays = [...new Set(parsed.flatMap(p => p.parsed.covered))].sort()
  const monthsInRange = [...new Set(allDays.map(d => d.slice(0, 7)))]
  const frozen = new Set<string>()
  await Promise.all(monthsInRange.map(async m => { if (await hasSnapshot(m)) frozen.add(m) }))
  result.skippedMonths = [...frozen]

  // Целевые значения: все источники из выгрузки за её дни; постоянный источник (Googl) — каждый день,
  // без показов = нули. Площадка ключа нужна для пометки и для уборки устаревших строк
  const target = new Map<string, Values>()
  const platformOf = new Map<string, AutoPlatform>()
  const coveredBy = new Map<AutoPlatform, Set<string>>()
  for (const { parsed: p, platform, fixed } of parsed) {
    const covered = new Set(p.covered.filter(d => !frozen.has(d.slice(0, 7))))
    coveredBy.set(platform, covered)
    for (const date of covered) {
      for (const source of fixed) {
        target.set(`${date}|${source}`, zero())
        platformOf.set(`${date}|${source}`, platform)
      }
    }
    for (const [key, v] of p.totals) {
      if (!covered.has(key.split('|')[0])) continue
      // Одна ссылка в рекламе Google и Meta — строка одна, цифры складываются, пометка первой площадки
      const prev = target.get(key)
      if (prev && platformOf.get(key) !== platform) {
        target.set(key, rounded({ spent: prev.spent + v.spent, impressions: prev.impressions + v.impressions, clicks: prev.clicks + v.clicks, fbLeads: prev.fbLeads + v.fbLeads }))
        continue
      }
      target.set(key, rounded(v))
      platformOf.set(key, platform)
    }
  }

  // Строки листа по ключу «дата|источник»; повторы ключа — следы старых сохранений
  const index = new Map<string, number[]>()
  sheet.slice(1).forEach((r, i) => {
    const date = parseDateKey(r[0])
    const source = String(r[1] ?? '').trim()
    if (!date || !source) return
    const key = `${date}|${source}`
    const list = index.get(key) ?? []
    list.push(i + 2)
    index.set(key, list)
  })
  const rowAt = (n: number) => sheet[n - 1] ?? []
  const cellValues = (n: number): Values => {
    const r = rowAt(n)
    return { spent: num(r[2]), impressions: num(r[3]), clicks: num(r[4]), fbLeads: num(r[5]) }
  }

  const updates: { range: string; values: (string | number | null)[][] }[] = []
  const appends: (string | number | null)[][] = []
  const changes: AutofillChange[] = []
  const months = new Set<string>()

  if (!String(sheet[0]?.[6] ?? '').trim()) updates.push({ range: 'G1', values: [[MARK_HEADER]] })

  for (const [key, after] of [...target].sort(([a], [b]) => a.localeCompare(b))) {
    const [date, source] = key.split('|')
    const rows = index.get(key) ?? []

    const platform = platformOf.get(key)!

    if (!rows.length) {
      if (SPEND_FIELDS.every(f => after[f] === 0)) continue
      appends.push([dateIsoToSerial(date), source, after.spent, after.impressions, after.clicks, after.fbLeads, formatMark(platform, new Set())])
      changes.push({ date, source, row: null, before: null, after, manual: [], duplicates: [] })
      months.add(date.slice(0, 7))
      continue
    }

    const [first, ...dups] = rows
    const manual = new Set<SpendField>()
    for (const n of rows) for (const f of parseManualFields(rowAt(n)[6])) manual.add(f)
    const before = cellValues(first)
    const next: Values = { ...after }
    for (const f of manual) next[f] = before[f]
    result.manualKept += manual.size

    const mark = formatMark(platform, manual)
    const changed = SPEND_FIELDS.some(f => !same(before[f], next[f])) || String(rowAt(first)[6] ?? '') !== mark
    const dirtyDups = dups.filter(n => {
      const v = cellValues(n)
      return SPEND_FIELDS.some(f => v[f] !== 0) || String(rowAt(n)[6] ?? '') !== MARK_DUPLICATE
    })
    if (!changed && !dirtyDups.length) continue

    if (changed) {
      updates.push({ range: `C${first}:G${first}`, values: [[next.spent, next.impressions, next.clicks, next.fbLeads, mark]] })
      result.updated++
    }
    // Чтение склеивает повторы по правилу «последнее ненулевое» — повтор со старой цифрой
    // перебил бы свежую, поэтому повторы обнуляются
    for (const n of dirtyDups) updates.push({ range: `C${n}:G${n}`, values: [[0, 0, 0, 0, MARK_DUPLICATE]] })
    result.duplicatesCleared += dirtyDups.length
    changes.push({ date, source, row: first, before, after: next, manual: [...manual], duplicates: dirtyDups })
    months.add(date.slice(0, 7))
  }
  result.appended = appends.length

  // Строки автозаполнения, которых в выгрузке больше нет: группа, куда писали до 14.12.2026, или
  // объявление, которое за день перестало открутку. Обнуляются, иначе деньги посчитаются дважды.
  // Поля «вручную» остаются как есть
  for (const [key, rows] of index) {
    if (target.has(key)) continue
    const [date, source] = key.split('|')
    for (const n of rows) {
      const platform = markPlatform(rowAt(n)[6], source)
      if (!platform || !coveredBy.get(platform)?.has(date)) continue
      const manual = parseManualFields(rowAt(n)[6])
      const before = cellValues(n)
      const next: Values = zero()
      for (const f of manual) next[f] = before[f]
      if (SPEND_FIELDS.every(f => same(before[f], next[f]))) continue
      updates.push({ range: `C${n}:F${n}`, values: [[next.spent, next.impressions, next.clicks, next.fbLeads]] })
      result.staleCleared++
      changes.push({ date, source, row: n, before, after: next, manual: [...manual], duplicates: [], stale: true })
      months.add(date.slice(0, 7))
    }
  }

  // Какие источники ведёт автозаполнение — по пометкам листа и новым строкам: по ним раздел
  // подписывает клетки «заполнено само». Обнулённые строки (группа до 14.12.2026, остановленное
  // объявление) не в счёт, иначе группа выглядела бы заполняемой сама
  const auto = { Google: new Set<string>(), Meta: new Set<string>() }
  const valuesNow = new Map(changes.filter(c => c.row).map(c => [c.row!, c.after]))
  sheet.slice(1).forEach((r, i) => {
    const source = String(r[1] ?? '').trim()
    const platform = markPlatform(r[6], source)
    if (!platform || parseDateKey(r[0]) < AUTOFILL_START) return
    const v = valuesNow.get(i + 2) ?? cellValues(i + 2)
    if (SPEND_FIELDS.some(f => v[f] !== 0)) auto[platform].add(source)
  })
  for (const p of platforms) for (const s of p.fixed) auto[p.platform].add(s)
  for (const a of appends) auto[platformOf.get(`${parseDateKey(a[0] as number)}|${a[1]}`)!].add(String(a[1]))
  result.sources = { google: [...auto.Google].sort(), meta: [...auto.Meta].sort() }

  // Курс Нацбанка — только на дни без курса: введённый руками остаётся
  const haveRate = new Set(rateRows.filter(r => num(r[1]) > 0).map(r => parseDateKey(r[0])))
  const needRate = [...new Set([...target.keys()].map(k => k.split('|')[0]))].filter(d => !haveRate.has(d)).sort()
  for (let i = 0; i < needRate.length; i += 5) {
    const chunk = needRate.slice(i, i + 5)
    const got = await Promise.all(chunk.map(d => nationalBankUsd(d).then(rate => ({ date: d, rate })).catch(e => {
      errors.push(e instanceof Error ? e.message : String(e))
      result.rateFailed.push(d)
      return null
    })))
    for (const g of got) if (g) result.rates.push(g)
  }
  if (result.rates.length) {
    const row = rateRows.length + 2
    updates.push({
      range: `H${row}:I${row + result.rates.length - 1}`,
      values: result.rates.map(r => [dateIsoToSerial(r.date), r.rate]),
    })
    for (const r of result.rates) months.add(r.date.slice(0, 7))
  }

  result.months = [...months].sort()

  if (dry) {
    result.changes = changes
    return result
  }

  if (appends.length) await appendRows(SPEND_SHEET, appends, 'RAW')
  // Статус прогона — в настройках листа, рядом с остальными (K1–K10): по нему раздел показывает
  // полосу «заполняется само» или что пошло не так
  if (opts.saveStatus !== false) {
    const status = { ...result, changes: undefined }
    updates.push({ range: 'K11:L11', values: [['adAutofill', JSON.stringify(status)]] })
  }
  if (updates.length) await updateRanges(SPEND_SHEET, updates, 'RAW')
  return result
}
