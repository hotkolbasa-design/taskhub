import { sheetValues, sheetValuesFrom, updateRanges, appendRows } from './sheets'
import { hasSnapshot } from './snapshots'
import {
  SPEND_SHEET, SPEND_FIELDS, MARK_HEADER, MARK_DUPLICATE,
  parseDateKey, dateIsoToSerial, parseManualFields, formatMark,
  type SpendField,
} from './spend'
import type { AdAutofillStatus } from './types'

/**
 * Автозаполнение «CRM → Маркетинг → Расходы» из выгрузок рекламных кабинетов.
 *
 * Выгрузки — отдельные Google-таблицы, их обновляют скрипты в кабинете Google Ads (~03:30 по
 * Алматы) и Apps Script Meta (~07:50). Сервисный аккаунт TaskHub — читатель обеих. Крон
 * /api/cron/ad-autofill в 09:00 переписывает расходы, показы, клики и лиды по каналам за все
 * дни, что есть в выгрузках (30 дней): кабинеты задним числом уточняют цифры. Поле, которое
 * поправили руками в TaskHub (колонка G «вручную: …»), не трогается.
 */

const GOOGLE_ADS_EXPORT = { id: '1QvVBPFeQCoDkRvNIQZq6p70NkPMSgZ9SONJKN1a6y4Q', sheet: 'Кампании по дням' }
const META_EXPORT = { id: '1NJvaokxr7dAz_UEpyI4tz4E2wflzQRThs6rzKgPOjfw', sheet: 'Объявления по дням' }

// Раньше расходы вносили руками, прошлые месяцы закрыты снимками
export const AUTOFILL_START = '2026-12-01'

// Каналы автозаполнения — имена источников (и групп) на листе «МаркетингРасходы»
export const GOOGLE_SOURCE = 'Googl'
export const META_SOURCES = ['Форма', 'Квиз', 'https://info.globalos.kz/sport', 'ПП'] as const

// Слово ищется с начала слова: «форм» не должно сработать на «информ…», «спорт» на «транспорт»,
// «пп» на «группа». Порядок важен: кампания «Форма (ПП)» — это форма
const META_RULES: [RegExp, string][] = [
  [/(^|[^a-zа-яё])форм/i, 'Форма'],
  [/quiz|квиз/i, 'Квиз'],
  [/(^|[^a-zа-яё])спорт/i, 'https://info.globalos.kz/sport'],
  [/(^|[^a-zа-яё])пп($|[^a-zа-яё])/i, 'ПП'],
]

export function metaChannel(campaign: string): string | null {
  for (const [re, source] of META_RULES) if (re.test(campaign)) return source
  return null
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
  unassigned: { campaign: string; spent: number; from: string; to: string }[]
  sources: { google: string[]; meta: string[] }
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

interface Unassigned { spent: number; from: string; to: string }

interface Parsed {
  totals: Map<string, Values>     // `${дата}|${источник}`
  covered: string[]               // дни, за которые выгрузка отвечает (между первым и последним днём в ней)
  unassigned: Map<string, Unassigned>
}

function parseGoogle(rows: Cell[][], from: string, to: string): Parsed {
  const col = columns(rows[0] ?? [], {
    date: 'Дата', impressions: 'Показы', clicks: 'Клики', spent: 'Расход, USD', conv: 'Конверсии',
  }, 'Выгрузка Google Ads')
  const totals = new Map<string, Values>()
  const conv = new Map<string, number>()
  let first = '', last = ''
  for (const r of rows.slice(1)) {
    const date = parseDateKey(r[col.date])
    if (!date) continue
    if (!first || date < first) first = date
    if (date > last) last = date
    if (date < from || date > to) continue
    const key = `${date}|${GOOGLE_SOURCE}`
    const v = totals.get(key) ?? zero()
    v.spent += num(r[col.spent])
    v.impressions += num(r[col.impressions])
    v.clicks += num(r[col.clicks])
    totals.set(key, v)
    conv.set(key, (conv.get(key) ?? 0) + num(r[col.conv]))
  }
  // Конверсии Google дробные (модель атрибуции) — лиды дня округляются по сумме дня
  for (const [key, c] of conv) totals.get(key)!.fbLeads = Math.round(c)
  return { totals, covered: first ? daysBetween(first < from ? from : first, last > to ? to : last) : [], unassigned: new Map() }
}

function parseMeta(rows: Cell[][], from: string, to: string): Parsed {
  const col = columns(rows[0] ?? [], {
    date: 'Дата', campaign: 'Кампания', spent: 'Расход, USD', impressions: 'Показы',
    clicks: 'Клики по ссылке', siteLeads: 'Лиды сайта (Meta)', formLeads: 'Лиды форм (Meta)',
  }, 'Выгрузка Meta')
  const totals = new Map<string, Values>()
  const unassigned = new Map<string, Unassigned>()
  let first = '', last = ''
  for (const r of rows.slice(1)) {
    const date = parseDateKey(r[col.date])
    if (!date) continue
    if (!first || date < first) first = date
    if (date > last) last = date
    if (date < from || date > to) continue
    const campaign = String(r[col.campaign] ?? '').trim()
    const source = metaChannel(campaign)
    if (!source) {
      const spent = num(r[col.spent])
      if (spent <= 0) continue
      const u = unassigned.get(campaign) ?? { spent: 0, from: date, to: date }
      u.spent += spent
      if (date < u.from) u.from = date
      if (date > u.to) u.to = date
      unassigned.set(campaign, u)
      continue
    }
    const key = `${date}|${source}`
    const v = totals.get(key) ?? zero()
    v.spent += num(r[col.spent])
    v.impressions += num(r[col.impressions])
    v.clicks += num(r[col.clicks])
    v.fbLeads += num(r[col.siteLeads]) + num(r[col.formLeads])
    totals.set(key, v)
  }
  return { totals, covered: first ? daysBetween(first < from ? from : first, last > to ? to : last) : [], unassigned }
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

/** Статус последнего прогона (K11). Записи до 10.12.2026 не знали каналов и дат кампаний — подставляются. */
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
      unassigned: (raw.unassigned ?? [])
        .filter(u => u.spent > 0)
        .map(u => ({ campaign: u.campaign, spent: u.spent, from: u.from ?? raw.from ?? raw.to!, to: u.to ?? raw.to! })),
      sources: raw.sources ?? { google: [GOOGLE_SOURCE], meta: [...META_SOURCES] },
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
    updated: 0, appended: 0, duplicatesCleared: 0, manualKept: 0,
    rates: [], rateFailed: [], unassigned: [], skippedMonths: [], months: [], errors,
    sources: { google: [GOOGLE_SOURCE], meta: [...META_SOURCES] },
  }
  if (from > to) return result

  const [googleRows, metaRows, sheet, rateRows] = await Promise.all([
    sheetValuesFrom(GOOGLE_ADS_EXPORT.id, GOOGLE_ADS_EXPORT.sheet, 'A1:Z').catch(e => { errors.push(`Google Ads: ${e?.message ?? e}`); return null }),
    sheetValuesFrom(META_EXPORT.id, META_EXPORT.sheet, 'A1:Z').catch(e => { errors.push(`Meta: ${e?.message ?? e}`); return null }),
    sheetValues(SPEND_SHEET, 'A1:G'),
    sheetValues(SPEND_SHEET, 'H2:I'),
  ])

  // Площадка пишется только за дни, что есть в её выгрузке: упавшая выгрузка не превратит расходы в нули
  const parsed: { parsed: Parsed; sources: readonly string[] }[] = []
  const platforms = [
    { key: 'google' as const, rows: googleRows, parse: parseGoogle, sources: [GOOGLE_SOURCE] },
    { key: 'meta' as const, rows: metaRows, parse: parseMeta, sources: META_SOURCES },
  ]
  for (const pl of platforms) {
    if (!pl.rows) continue
    try {
      const p = pl.parse(pl.rows, from, to)
      parsed.push({ parsed: p, sources: pl.sources })
      if (p.covered.length) result[pl.key] = { from: p.covered[0], to: p.covered[p.covered.length - 1] }
      for (const [campaign, u] of p.unassigned) {
        result.unassigned.push({ campaign, spent: Math.round(u.spent * 100) / 100, from: u.from, to: u.to })
      }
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

  // Целевые значения: каждый день выгрузки × каждый канал площадки, канал без показов = нули
  const target = new Map<string, Values>()
  for (const { parsed: p, sources } of parsed) {
    for (const date of p.covered) {
      if (frozen.has(date.slice(0, 7))) continue
      for (const source of sources) {
        target.set(`${date}|${source}`, rounded(p.totals.get(`${date}|${source}`) ?? zero()))
      }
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

    if (!rows.length) {
      if (SPEND_FIELDS.every(f => after[f] === 0)) continue
      appends.push([dateIsoToSerial(date), source, after.spent, after.impressions, after.clicks, after.fbLeads, formatMark(true, new Set())])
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

    const mark = formatMark(true, manual)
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
  result.unassigned.sort((a, b) => b.spent - a.spent)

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
