import { sheetValuesFrom } from './sheets'
import { getHunters, getHunterSettings, getHunterNotes, getHunterNorms, saveHunterNorms, getHunterConfig, type StoredNorms } from './settings'
import { isDemoReadOnly } from '@/lib/demo/read-only'
import { computePay, DEFAULT_PAY } from './hunter-pay'
import { readSnapshot, writeSnapshot } from './snapshots'
import { readCallsCopy, saveCallsCopy, hasMonthCalls, type CallsRaw } from './calls-copy'
import { serialToDateKey } from './utils'
import { isOffDay, isWorkday, perWeekOn, type Sched } from '@/lib/utils/work-calendar'
import { schedOf } from './hunters-v2-cfg'
import type {
  ExpertCard, HunterCandidate, HunterCard, HunterDayStat, HunterNorm, HunterReport, HunterWeek,
} from './types'

// Звонки телефонии и собеседования живут в отдельных таблицах Globalos, не в той,
// из которой считается воронка. У сервисного аккаунта доступ к обеим есть.
export const CALLS_SHEET = '1Nq7EmiXI6r6MYoxENGX0TmIc_Qfpr9yDAVutRfNPZF8'
export const SOB_SHEET = '1rticueeQT_WDFCLdAYeBEZSmQhWTfmYaVPmUdwKOYQQ'

const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
                'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']

// Нормативы на случай, когда блока «НОРМАТИВЫ НА МЕСЯЦ» на листе месяца нет
// (старые месяцы). Те же числа, что в коде таблицы звонков.
const NORM_FALLBACK: HunterNorm = {
  calls: 350, dials: 300, talkMin: 60, start: 9 * 3600, end: 18 * 3600,
  hours: 8, perHour: 10, firstDay: null,
}

export const monthLabel = (monthKey: string) => {
  const [y, m] = monthKey.split('-').map(Number)
  return `${MONTHS[m - 1]} ${y}`
}

/** Сегодня по Алматы: сервер живёт в UTC, а рабочий день считается местным. */
export function todayAlmaty(): string {
  return new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10)
}

export const shortName = (full: string) => full.trim().split(/\s+/)[0]
export const num = (v: unknown): number => {
  const n = Number(String(v ?? '').replace('%', '').replace(',', '.').trim())
  return Number.isFinite(n) ? n : 0
}
const median = (a: number[]): number | null => {
  if (!a.length) return null
  const s = [...a].sort((x, y) => x - y)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Недельный план на неделю, где меньше пяти рабочих дней (стык месяцев, выход, праздник): пропорционально рабочим дням. */
// план недели целый: в отчёте записи и проведённые — только целые, «2 / 2 · 111 %» от плана 1,8 сбивает
// План недели — сумма по отработанным дням: план в день как есть, недельный — доля на день по графику,
// который действовал в этот день (график может смениться посреди недели)
const weekPlan = (days: string[], s: Sched, perDay: number, perWeek: number) =>
  Math.round(days.reduce((sum, d) => sum + (perDay || perWeek / perWeekOn(s, d)), 0))

/** Дни недели итогов: с понедельника по воскресенье, не дальше её последнего дня. */
function weekDaysOf(w: { from: string; to: string }): string[] {
  const out: string[] = []
  for (let k = 0; k < 7; k++) {
    const d = new Date(w.from + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + k)
    const iso = d.toISOString().slice(0, 10)
    if (iso > w.to) break
    out.push(iso)
  }
  return out
}

export function monthDays(monthKey: string): string[] {
  const [y, m] = monthKey.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const out: string[] = []
  for (let d = 1; d <= last; d++) out.push(`${monthKey}-${String(d).padStart(2, '0')}`)
  return out
}

// «9:00:00», «0:20», «1:00:00» → секунды от полуночи. Пусто или мусор → null
function parseClock(text: unknown): number | null {
  const m = /^(\d{1,3}):(\d{2})(?::(\d{2}))?$/.exec(String(text ?? '').trim())
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0) : null
}

// «12.11.2026» → «2026-11-12»
function parseDmy(text: unknown): string | null {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(String(text ?? '').trim())
  if (!m) return null
  return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
}

// own — нормы заданы на этот месяц; false — унаследованы от прошлого, и по ним
// нельзя судить, кого РОП вписал в этом месяце
type Norms = { byName: Record<string, HunterNorm>; except: Record<string, string>; from: string | null; own: boolean }

/**
 * Нормативы и дни вне оценки. Правит их РОП в блоке «НОРМАТИВЫ НА МЕСЯЦ» листа месяца,
 * но сам лист — производный от сырых звонков, и его могут убрать. Поэтому блок, пока он
 * есть, копируется в настройки раздела, а без листа берётся копия этого месяца или, если
 * её нет, нормы последнего месяца с копией: норма действует, пока её не поменяли.
 * Дни вне оценки не наследуются — сбой телефонии одного месяца к другому отношения не имеет.
 */
async function readNorms(monthKey: string): Promise<Norms> {
  const [sheet, stored] = await Promise.all([readNormsSheet(monthKey), getHunterNorms()])
  if (sheet.from) {
    const copy: StoredNorms = { from: sheet.from, byName: sheet.byName, except: sheet.except }
    if (!isDemoReadOnly() && JSON.stringify(stored[monthKey]) !== JSON.stringify(copy)) {
      try { await saveHunterNorms({ ...stored, [monthKey]: copy }) } catch {}
    }
    return sheet
  }
  const mine = stored[monthKey]
  if (mine) return { byName: mine.byName, except: mine.except, from: `${mine.from} (копия)`, own: true }
  const prev = Object.keys(stored).filter(k => k < monthKey).sort().pop()
  if (!prev) return sheet
  const byName: Record<string, HunterNorm> = {}
  for (const [name, norm] of Object.entries(stored[prev].byName)) byName[name] = { ...norm, firstDay: null }
  return { byName, except: {}, from: `${stored[prev].from} (копия)`, own: false }
}

async function readNormsSheet(monthKey: string): Promise<Norms> {
  const out: Norms = { byName: {}, except: {}, from: null, own: true }
  const label = monthLabel(monthKey)
  for (const sheet of [`${label}: Звонки`, `Звонки ${label}`]) {
    let rows: (string | number | boolean)[][] = []
    try { rows = await sheetValuesFrom(CALLS_SHEET, sheet, 'A1:CZ120', true) } catch { continue }
    const head = (rows[2] ?? []).map(c => String(c ?? ''))      // шапка блока — третья строка листа
    const col = head.findIndex(c => c.startsWith('НОРМАТИВЫ'))
    if (col < 0) continue
    out.from = sheet
    for (let i = 3; i < rows.length; i++) {
      const row = rows[i] ?? []
      const name = String(row[col] ?? '').trim()
      if (!name) continue
      // «Дни вне оценки» закрывают таблицу: ниже только легенда, и без остановки
      // её строки читались бы как имена хантеров
      if (name === 'Дни вне оценки') {
        // дни делятся запятой или точкой с запятой перед следующей датой: в причине сбоя свои запятые
        for (const part of String(row[col + 1] ?? '').split(/[,;](?=\s*\d{1,2}\.\d{1,2})/)) {
          const [left, ...why] = part.split('—')
          const day = parseDmy(left.trim())
          if (day) out.except[day] = why.join('—').trim()
        }
        break
      }
      out.byName[name] = {
        calls: num(row[col + 1]) || NORM_FALLBACK.calls,
        dials: num(row[col + 2]) || NORM_FALLBACK.dials,
        talkMin: (parseClock(row[col + 3]) ?? NORM_FALLBACK.talkMin * 60) / 60,
        start: parseClock(row[col + 4]) ?? NORM_FALLBACK.start,
        end: parseClock(row[col + 5]) ?? NORM_FALLBACK.end,
        hours: num(row[col + 6]) || NORM_FALLBACK.hours,
        perHour: num(row[col + 7]) || NORM_FALLBACK.perHour,
        firstDay: parseDmy(row[col + 8]),
      }
    }
    return out
  }
  return out
}

export type Itogi = {
  weeks: { label: string; from: string; to: string }[]
  value: (section: string, who: string, metric: string, week: number | null) => number
  has: (section: string, who: string, metric: string) => boolean
  experts: string[]
}

/**
 * Лист «Итоги» таблицы собеседований: строки «<Имя> · назначено» в секциях
 * «Всего», «По экспертам», «По хантерам»; колонки — месяц и его недели (пн–сб).
 */
export async function readItogi(monthKey: string): Promise<Itogi> {
  const empty: Itogi = { weeks: [], value: () => 0, has: () => false, experts: [] }
  let rows: (string | number | boolean)[][] = []
  try { rows = await sheetValuesFrom(SOB_SHEET, 'Итоги', 'A1:CZ200', true) } catch { return empty }

  const head = (rows[1] ?? []).map(c => String(c ?? '').trim())
  const mcol = head.indexOf(monthLabel(monthKey))
  if (mcol < 0) return empty

  const [year] = monthKey.split('-').map(Number)
  const weeks: { label: string; from: string; to: string; col: number }[] = []
  for (let j = mcol + 1; j < head.length && head[j].startsWith('нед'); j++) {
    const span = head[j].split(': ')[1] ?? ''
    const [a, b] = span.split('–').map(s => s.trim())
    const toDate = (dm: string, y: number) => {
      const [d, m] = dm.split('.')
      return `${y}-${m}-${d}`
    }
    // неделя может перевалить в следующий год: «28.12–02.01»
    const from = toDate(a, year)
    const to = toDate(b, Number(b.slice(3, 5)) < Number(a.slice(3, 5)) ? year + 1 : year)
    weeks.push({ label: span, from, to, col: j })
  }

  const cells = new Map<string, number[]>()
  const experts: string[] = []
  let section = ''
  for (const raw of rows.slice(2)) {
    const first = String(raw?.[0] ?? '').trim()
    if (['Всего', 'По экспертам', 'По хантерам'].includes(first)) { section = first; continue }
    if (!first.includes(' · ')) continue
    const [who, metric] = first.split(' · ').map(s => s.trim())
    if (section === 'По экспертам' && !experts.includes(who)) experts.push(who)
    cells.set(`${section}|${who}|${metric}`,
              [num(raw[mcol]), ...weeks.map(w => num(raw[w.col]))])
  }

  return {
    weeks: weeks.map(({ label, from, to }) => ({ label, from, to })),
    experts,
    has: (section, who, metric) => cells.has(`${section}|${who}|${metric}`),
    value: (section, who, metric, week) => {
      const arr = cells.get(`${section}|${who}|${metric}`)
      if (!arr) return 0
      return week === null ? arr[0] : (arr[week + 1] ?? 0)
    },
  }
}

/** Предоплаты по дню оплаты — лист «⚙ Оплаты»: кто привёл (хантер) и кто провёл (эксперт). */
async function readPayments(monthKey: string): Promise<{ byHunter: Record<string, number>; byExpert: Record<string, Record<string, number>> }> {
  const out = { byHunter: {} as Record<string, number>, byExpert: {} as Record<string, Record<string, number>> }
  let rows: (string | number | boolean)[][] = []
  try { rows = await sheetValuesFrom(SOB_SHEET, '⚙ Оплаты', 'A2:H', true) } catch { return out }
  const prefix = monthKey.replace('-', '')
  for (const r of rows) {
    const day = String(r?.[1] ?? '').trim()
    if (!day.startsWith(prefix)) continue
    const iso = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`
    const count = num(r[7]) || 1
    const hunter = String(r[2] ?? '').trim()
    const expert = String(r[3] ?? '').trim()
    if (hunter) out.byHunter[hunter] = (out.byHunter[hunter] ?? 0) + count
    if (expert) {
      out.byExpert[expert] ??= {}
      out.byExpert[expert][iso] = (out.byExpert[expert][iso] ?? 0) + count
    }
  }
  return out
}

// Имя в листе WhatsApp пишут руками и по-разному («Имя», «имя Ф.»): сходится по первому слову
const waKey = (name: string) => shortName(name).toLowerCase().replace(/ё/g, 'е')

type WaDay = { n: number; min: number; talks: number; talks60: number }

/** Звонки WhatsApp вносятся руками: телефония их не видит, но работа это та же. Ключ — waKey(имя), затем день. */
function parseWhatsapp(rows: (string | number | boolean)[][], monthKey: string): Record<string, Record<string, WaDay>> {
  const out: Record<string, Record<string, WaDay>> = {}
  for (const r of rows) {
    const serial = Number(r?.[0])
    if (!Number.isFinite(serial) || serial < 1000) continue
    const date = serialToDateKey(Math.floor(serial))
    if (!date.startsWith(monthKey)) continue
    const who = String(r[1] ?? '').trim()
    if (!who) continue
    // длительность вписывают словами: «8 мин», «180 сек», «1,5 мин» — число достаём из строки
    const raw = String(r[4] ?? '').trim()
    const value = num((raw.replace(',', '.').match(/[\d.]+/) ?? ['0'])[0])
    const minutes = raw.includes('сек') ? value / 60 : value
    // «Да» в столбце D — дозвонился, разговор был
    const yes = String(r[3] ?? '').trim().toLowerCase() === 'да'
    const day = ((out[waKey(who)] ??= {})[date] ??= { n: 0, min: 0, talks: 0, talks60: 0 })
    day.n++
    day.min += minutes
    if (yes) { day.talks++; if (minutes >= 1) day.talks60++ }
  }
  return out
}

/** Сырые строки таблицы звонков. «Пользователи» нужны только копии месяца — расчёт их не читает. */
async function readCallsLive(withUsers = false): Promise<CallsRaw> {
  const none: (string | number | boolean)[][] = []
  const [calls, wa, users] = await Promise.all([
    sheetValuesFrom(CALLS_SHEET, 'Звонки', 'A2:L').catch(() => none),
    sheetValuesFrom(CALLS_SHEET, 'Звонки WhatsApp', 'A4:F').catch(() => none),
    withUsers ? sheetValuesFrom(CALLS_SHEET, 'Пользователи', 'A1:C').catch(() => none) : none,
  ])
  return { calls, wa, users }
}

/** raw — строки звонков, если они уже прочитаны или взяты из копии закрытого месяца. */
export async function computeHunters(monthKey: string, raw?: CallsRaw): Promise<HunterReport> {
  const today = todayAlmaty()
  const days = monthDays(monthKey)

  const hunterList = await getHunters()
  const names = new Set(hunterList.map(h => h.name))

  const [src, norms, itogi, payments, settings, notes, cfg] = await Promise.all([
    raw ?? readCallsLive(),
    readNorms(monthKey),
    readItogi(monthKey),
    readPayments(monthKey),
    getHunterSettings(),
    getHunterNotes(),
    getHunterConfig(),
  ])
  // праздники месяца ставят руководители в настройках раздела; без них рабочие — все будни
  const hol = cfg.months[monthKey]?.holidays ?? {}
  const weekdays = days.filter(d => isWorkday(d, hol))
  const calls = src.calls
  const wa = parseWhatsapp(src.wa, monthKey)

  type Agg = HunterDayStat & { _err: number[]; _sec: number; _hr: number[]; _t0: number | null; _t1: number | null }
  const byName = new Map<string, Map<string, Agg>>()
  const groups = new Map<string, { talk: number; self: number; err: number; miss: number }>()
  const errNumbers = new Map<string, Map<string, number>>()
  const errTimes = new Map<string, number[]>()

  const touch = (who: string, date: string): Agg => {
    let m = byName.get(who)
    if (!m) { m = new Map(); byName.set(who, m) }
    let d = m.get(date)
    if (!d) {
      d = { date, out: 0, inAns: 0, self: 0, err: 0, official: 0, real: 0,
            talks: 0, talks60: 0, talkMin: 0, evaluable: false, _err: [], _sec: 0,
            _hr: new Array(24).fill(0), _t0: null, _t1: null }
      m.set(date, d)
    }
    return d
  }

  // Кто вообще звонил в этом месяце — считаем по всем именам, не только по списку:
  // новый хантер иначе нигде не всплывёт, и его пришлось бы искать в таблице руками
  const callers = new Map<string, { dials: number; days: Set<string> }>()

  for (const r of calls) {
    const serial = Number(r?.[2])
    if (!Number.isFinite(serial) || serial < 1000) continue
    const date = serialToDateKey(Math.floor(serial))
    if (!date.startsWith(monthKey)) continue
    const who = String(r[5] ?? '').trim()
    if (who && !names.has(who) && String(r[0] ?? '').trim() === 'Исходящий') {
      const c = callers.get(who) ?? { dials: 0, days: new Set<string>() }
      c.dials++; c.days.add(date)
      callers.set(who, c)
    }
    if (!names.has(who)) continue

    const outgoing = String(r[0] ?? '').trim() === 'Исходящий'
    const answered = String(r[1] ?? '').trim() === 'Отвечен'
    const sec = num(r[6])
    const outcome = String(r[11] ?? '').trim()
    const self = outcome === 'Сбросил сам'
    const err = outcome === 'Ошибка связи' || outcome === 'Запрещён' || outcome.startsWith('код ')

    const d = touch(who, date)
    // Разговор — исходящие и принятые входящие, как «Продолжительность звонков» листа месяца.
    // У непринятого входящего тоже бывает длительность — это ожидание на линии, не работа
    if (outgoing || answered) d._sec += sec
    if (outcome === 'Разговор') { d.talks++; if (sec >= 60) d.talks60++ }
    // Наборы по часам и первый-последний звонок дня — для часов с работой и перерыва,
    // как dialsByHourMonth_ таблицы звонков: в часы не идёт только сброшенный самим
    const tod = Math.min(86399, Math.round((serial - Math.floor(serial)) * 86400))
    if (outgoing ? !self : answered) d._hr[Math.floor(tod / 3600)]++
    if (outgoing || answered) {
      d._t0 = d._t0 === null ? tod : Math.min(d._t0, tod)
      d._t1 = d._t1 === null ? tod : Math.max(d._t1, tod)
    }

    if (outgoing) {
      d.out++
      if (self) d.self++
      if (err) {
        d.err++
        const nums = errNumbers.get(who) ?? new Map<string, number>()
        const phone = String(r[4] ?? '').trim()
        nums.set(phone, (nums.get(phone) ?? 0) + 1)
        errNumbers.set(who, nums)
        errTimes.set(who, [...(errTimes.get(who) ?? []), Math.round((serial - Math.floor(serial)) * 86400) + Math.floor(serial) * 86400])
      }
      const g = groups.get(who) ?? { talk: 0, self: 0, err: 0, miss: 0 }
      g[outcome === 'Разговор' ? 'talk' : self ? 'self' : err ? 'err' : 'miss']++
      groups.set(who, g)
    } else if (answered) {
      // пропущенный звонок клиента — не работа сотрудника, в наборы он не идёт
      d.inAns++
    }
  }

  const hunters: HunterCard[] = hunterList.map(h => {
    const norm = norms.byName[h.name] ?? { ...NORM_FALLBACK }
    const got = byName.get(h.name) ?? new Map<string, Agg>()
    const short = shortName(h.name)
    // выходные дни недели у каждого хантера свои: их задают руководители в нормах месяца, с какой даты — тоже
    const off = schedOf(cfg, monthKey, h.name)

    // Секунды за месяц — без округления по дням: по ним считается оклад, и сумма должна
    // сходиться с листом отдела до тенге
    let talkSecTotal = 0
    const waDays = wa[waKey(h.name)] ?? {}
    const dayStats: HunterDayStat[] = days.map(date => {
      const a = got.get(date)
      let base: HunterDayStat
      if (a) {
        const { _err, _sec, _hr, _t0, _t1, ...rest } = a
        void _err
        talkSecTotal += _sec
        base = { ...rest, official: a.out + a.inAns - a.self, real: a.out - a.self - a.err,
                 talkMin: Math.round(_sec / 6) / 10, evaluable: false,
                 sec: _sec, hr: _hr, t0: _t0, t1: _t1 }
      } else {
        base = { date, out: 0, inAns: 0, self: 0, err: 0, official: 0, real: 0, talks: 0, talks60: 0, talkMin: 0, evaluable: false }
      }
      const w = waDays[date]
      if (w) Object.assign(base, { waN: w.n, waMin: w.min, waTalks: w.talks, waTalks60: w.talks60 })
      base.evaluable = isWorkday(date, hol, off) && date < today && !(date in norms.except)
        && (!norm.firstDay || date >= norm.firstDay)
      return base
    })

    const ev = dayStats.filter(d => d.evaluable)
    const sum = (f: (d: HunterDayStat) => number, list = dayStats) => list.reduce((s, d) => s + f(d), 0)
    const avg = (f: (d: HunterDayStat) => number) => (ev.length ? sum(f, ev) / ev.length : 0)

    const weeks: HunterWeek[] = itogi.weeks.map((w, i) => {
      const weekDays = weekDaysOf(w)
      const inMonth = weekDays.filter(d => d.startsWith(monthKey) && isWorkday(d, hol, off))
      const worked = inMonth.filter(d => !norm.firstDay || d >= norm.firstDay)
      const roles = settings[h.name]?.roles
      return {
        label: w.label, from: w.from, to: w.to,
        fact: itogi.value('По хантерам', short, 'назначено', i),
        plan: worked.length ? weekPlan(worked, off, roles?.bookDay ?? 0, roles?.bookWeek ?? 0) : null,
        done: w.to < today,
        ndays: worked.length,
        partial: weekDays.some(d => !d.startsWith(monthKey) && !isOffDay(d, off)),
        held: itogi.value('По хантерам', short, 'проведено', i),
        heldPlan: worked.length && roles?.heldWeek ? weekPlan(worked, off, 0, roles.heldWeek) : null,
      }
    })

    const errNums = errNumbers.get(h.name) ?? new Map<string, number>()
    const times = (errTimes.get(h.name) ?? []).sort((a, b) => a - b)
    const gaps = times.slice(1).map((t, i) => t - times[i]).filter(g => g < 120)

    const card: Omit<HunterCard, 'pay'> = {
      name: h.name, short, share: h.share, norm, days: dayStats,
      evalDays: ev.length,
      officialAvg: avg(d => d.official), realAvg: avg(d => d.real), talkAvgMin: avg(d => d.talkMin),
      officialOk: ev.filter(d => d.official >= norm.dials).length,
      realOk: ev.filter(d => d.real >= norm.dials).length,
      talkOk: ev.filter(d => d.talkMin >= norm.talkMin).length,
      officialTotal: sum(d => d.official), realTotal: sum(d => d.real),
      talkTotalMin: talkSecTotal / 60,
      talksTotal: sum(d => d.talks), talks60Total: sum(d => d.talks60),
      weekendDays: dayStats.filter(d => !isWorkday(d.date, hol, off) && d.out > 0).length,
      groups: groups.get(h.name) ?? { talk: 0, self: 0, err: 0, miss: 0 },
      errNums: errNums.size,
      errTop: errNums.size ? Math.max(...errNums.values()) : 0,
      errGapSec: median(gaps),
      wa: { count: sum(d => d.waN ?? 0), minutes: sum(d => d.waMin ?? 0) },
      weeks,
      bookFact: weeks.filter(w => w.done && w.plan !== null).reduce((s, w) => s + w.fact, 0),
      bookPlan: weeks.filter(w => w.done && w.plan !== null).reduce((s, w) => s + (w.plan ?? 0), 0),
      bookMonth: itogi.value('По хантерам', short, 'назначено', null),
      held: itogi.value('По хантерам', short, 'проведено', null),
      prepay: itogi.value('По хантерам', short, 'предоплат', null),
      expertName: itogi.experts.includes(short) ? short : null,
    }
    const pay = settings[h.name]?.pay ?? DEFAULT_PAY
    return { ...card, pay: computePay(card, pay, hol, off) }
  })

  // Эксперты — чтобы хантера, который сам проводит консультации, было с кем сравнить
  const experts: ExpertCard[] = itogi.experts.map(name => ({
    name,
    isHunter: hunters.some(h => h.short === name),
    month: {
      booked: itogi.value('По экспертам', name, 'назначено', null),
      held: itogi.value('По экспертам', name, 'проведено', null),
      prepay: itogi.value('По экспертам', name, 'предоплат', null),
      paid: Object.values(payments.byExpert[name] ?? {}).reduce((s, v) => s + v, 0),
    },
    weeks: itogi.weeks.map((w, i) => ({
      label: w.label, from: w.from, to: w.to, done: w.to < today,
      booked: itogi.value('По экспертам', name, 'назначено', i),
      held: itogi.value('По экспертам', name, 'проведено', i),
      prepay: itogi.value('По экспертам', name, 'предоплат', i),
      paid: Object.entries(payments.byExpert[name] ?? {})
        .filter(([iso]) => iso >= w.from && iso <= w.to)
        .reduce((s, [, v]) => s + v, 0),
    })),
  }))

  // Кандидаты: вписан в нормативы листа месяца, или у него есть записи на консультацию,
  // или он звонил как хантер. Главный признак — нормативы: туда человека вписывает РОП,
  // когда он выходит на звонки. Порог наборов — подстраховка на случай, если вписать забыли,
  // и он высокий намеренно: телефония стоит у половины компании, и десятки наборов за месяц
  // набирают завучи, кураторы и руководители, которым нормы и зарплата хантера не нужны
  const CANDIDATE_DIALS = 400
  // унаследованные нормы — не признак: ушедший человек иначе предлагался бы каждый месяц
  const inNorms = (name: string) => norms.own && name in norms.byName
  const candidates: HunterCandidate[] = [...new Set([...Object.keys(norms.own ? norms.byName : {}), ...callers.keys()])]
    .filter(name => !names.has(name))
    .map(name => {
      const c = callers.get(name)
      return {
        name,
        dials: c?.dials ?? 0,
        days: c?.days.size ?? 0,
        booked: itogi.value('По хантерам', shortName(name), 'назначено', null),
        inNorms: inNorms(name),
        firstDay: norms.byName[name]?.firstDay ?? null,
      }
    })
    .filter(c => c.inNorms || c.booked > 0 || c.dials >= CANDIDATE_DIALS)
    .sort((a, b) => b.dials - a.dials)

  return {
    monthKey,
    monthLabel: monthLabel(monthKey),
    computedAt: new Date().toISOString(),
    today,
    days, weekdays,
    exceptDays: norms.except,
    normsFrom: norms.from,
    hunters,
    experts,
    settings,
    roster: hunterList,
    candidates,
    note: notes[monthKey] ?? '',
  }
}

const monthEnded = (monthKey: string) => monthKey < todayAlmaty().slice(0, 7)

/** Наборов у людей, которые есть в обоих отчётах: состав мог поменяться между расчётами. */
function dialsOf(report: HunterReport, names: Set<string>): number {
  return report.hunters.filter(h => names.has(h.name)).reduce((s, h) => s + h.officialTotal, 0)
}

/**
 * Снимок месяца. Сырые звонки прошлого месяца уезжают из листа «Звонки» в архивную
 * таблицу 4-го числа — после этого пересчитать месяц уже нечем. Поэтому законченный
 * месяц считается и кладётся в лист «Snapshots» рядом со снимками воронки, а дальше
 * читается оттуда.
 *
 * mode: 'once' — только если снимка ещё нет; 'refresh' — пересчитать и перезаписать
 * (крон 1-го и 2-го числа, кнопка «Пересобрать снимок»). Перезапись не проходит, если
 * в новом расчёте наборов меньше, чем в снимке: значит, строки уже уезжают в архив,
 * и неполный пересчёт затёр бы полный.
 */
export async function freezeHunterMonth(
  monthKey: string, mode: 'once' | 'refresh' = 'once',
): Promise<{
  status: string; hunters?: number; dials?: number; was?: number
  from?: 'live' | 'copy'; copy?: { status: string; calls?: number; was?: number; chars?: number; message?: string }
}> {
  if (!monthEnded(monthKey)) return { status: 'month-not-ended' }
  const old = (await readSnapshot(`hunters:${monthKey}`)) as unknown as HunterReport | null
  if (old && mode === 'once') return { status: 'already-frozen' }
  // Строки месяца уже уехали в архив — пересчёт идёт по копии, снятой при прошлой фиксации
  let raw = await readCallsLive(true)
  let from: 'live' | 'copy' = 'live'
  if (!hasMonthCalls(raw, monthKey)) {
    const copy = await readCallsCopy(monthKey).catch(() => null)
    if (copy) { raw = copy; from = 'copy' }
  }
  const report = await computeHunters(monthKey, raw)
  if (!report.hunters.some(h => h.officialTotal > 0)) return { status: 'no-data' }
  if (old?.hunters) {
    const both = new Set(report.hunters.map(h => h.name).filter(n => old.hunters.some(o => o.name === n)))
    const dials = dialsOf(report, both), was = dialsOf(old, both)
    if (dials < was) return { status: 'kept', dials, was }
  }
  await writeSnapshot(`hunters:${monthKey}`, report)
  // Копия — вместе со снимком и с той же защитой от неполных строк; ошибка копии снимок не отменяет
  const copy = from === 'live'
    ? await saveCallsCopy(monthKey, raw).catch((e: unknown) => ({ status: 'error', message: e instanceof Error ? e.message : String(e) }))
    : { status: 'from-copy' }
  return { status: 'frozen', from, copy, hunters: report.hunters.length, dials: report.hunters.reduce((s, h) => s + h.officialTotal, 0) }
}

/**
 * Ставки, планы записей и заметка к снимку подставляются живыми: зарплату за месяц
 * считают, когда он уже закончился, и правка ставки обязана пересчитать сумму. Факт
 * (звонки, записи, проведённые, предоплаты) при этом остаётся тем, что в снимке.
 */
async function withLiveSettings(report: HunterReport): Promise<HunterReport> {
  const [settings, notes, roster, cfg] = await Promise.all([getHunterSettings(), getHunterNotes(), getHunters(), getHunterConfig()])
  // праздник могут отметить и после закрытия месяца: рабочие дни снимка пересчитываются по настройке
  const hol = cfg.months[report.monthKey]?.holidays ?? {}
  const inRoster = new Set(roster.map(h => h.name))
  // Снимки, снятые до появления проведённых по неделям, этих чисел не содержат. «Итоги»
  // собеседований не архивируются, поэтому недостающее берётся оттуда, а снимок не трогается
  const needHeld = report.hunters.some(h => h.weeks.some(w => w.held === undefined))
  const itogi = needHeld ? await readItogi(report.monthKey) : null
  const hunters = report.hunters.map(h => {
    const live = settings[h.name]
    const filled = h.weeks.map(w => {
      if (w.held !== undefined || !itogi) return w
      const i = itogi.weeks.findIndex(x => x.from === w.from)
      return { ...w, held: i < 0 ? 0 : itogi.value('По хантерам', h.short, 'проведено', i) }
    })
    if (!live) return { ...h, weeks: filled }
    const off = schedOf(cfg, report.monthKey, h.name)
    // ndays — рабочие дни недели, которые человек отработал: они из снимка и не меняются. Сами дни —
    // последние ndays рабочих дней недели в месяце (первый рабочий день отрезает начало недели)
    const weeks: HunterWeek[] = filled.map(w => {
      if (w.plan === null) return { ...w, heldPlan: null }
      const work = weekDaysOf(w).filter(d => d.startsWith(report.monthKey) && isWorkday(d, hol, off))
      const ds = w.ndays <= work.length ? work.slice(work.length - w.ndays) : [...work, ...Array<string>(w.ndays - work.length).fill(w.to)]
      return {
        ...w,
        plan: weekPlan(ds, off, live.roles.bookDay, live.roles.bookWeek),
        heldPlan: live.roles.heldWeek ? weekPlan(ds, off, 0, live.roles.heldWeek) : null,
      }
    })
    const card = {
      ...h, weeks,
      bookPlan: weeks.filter(w => w.done && w.plan !== null).reduce((sum, w) => sum + (w.plan ?? 0), 0),
    }
    return { ...card, pay: computePay(card, live.pay, hol, off) }
  })
  // Состав — тоже настройка: добавили человека в список, и предложение «его нет в разделе»
  // должно пропасть, даже пока снимок не пересобран
  return {
    ...report, hunters, settings, roster,
    weekdays: (report.days ?? []).filter(d => isWorkday(d, hol)),
    candidates: (report.candidates ?? []).filter(c => !inRoster.has(c.name)),
    note: notes[report.monthKey] ?? report.note,
  }
}

/** Отчёт месяца без кэша: кэширует его getHunterReportV2 вместе со своими данными. */
export async function buildReport(monthKey: string): Promise<HunterReport> {
  if (monthEnded(monthKey)) {
    const snap = await readSnapshot(`hunters:${monthKey}`)
    if (snap) return withLiveSettings({ ...(snap as unknown as HunterReport), frozen: true })
  }
  const report = await computeHunters(monthKey)
  // первый, кто откроет законченный месяц до архивации, его и зафиксирует
  if (monthEnded(monthKey) && report.hunters.some(h => h.officialTotal > 0)) {
    try { await writeSnapshot(`hunters:${monthKey}`, report); return { ...report, frozen: true } } catch {}
  }
  return { ...report, frozen: false }
}
