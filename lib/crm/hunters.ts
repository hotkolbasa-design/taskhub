import { unstable_cache } from 'next/cache'
import { sheetValuesFrom } from './sheets'
import { getHunters, getHunterSettings, getHunterNotes } from './settings'
import { computePay, DEFAULT_PAY } from './hunter-pay'
import { readSnapshot, writeSnapshot } from './snapshots'
import { serialToDateKey } from './utils'
import type {
  ExpertCard, HunterCandidate, HunterCard, HunterDayStat, HunterNorm, HunterReport, HunterWeek,
} from './types'

// Звонки телефонии и собеседования живут в отдельных таблицах Globalos, не в той,
// из которой считается воронка. У сервисного аккаунта доступ к обеим есть.
const CALLS_SHEET = '1Nq7EmiXI6r6MYoxENGX0TmIc_Qfpr9yDAVutRfNPZF8'
const SOB_SHEET = '1rticueeQT_WDFCLdAYeBEZSmQhWTfmYaVPmUdwKOYQQ'

const CACHE_SECONDS = 900

const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
                'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']

// Нормативы на случай, когда блока «НОРМАТИВЫ НА МЕСЯЦ» на листе месяца нет
// (старые месяцы). Те же числа, что в коде таблицы звонков.
const NORM_FALLBACK: HunterNorm = {
  calls: 350, dials: 300, talkMin: 60, start: 9 * 3600, end: 18 * 3600,
  hours: 8, perHour: 10, firstDay: null,
}

const monthLabel = (monthKey: string) => {
  const [y, m] = monthKey.split('-').map(Number)
  return `${MONTHS[m - 1]} ${y}`
}

/** Сегодня по Алматы: сервер живёт в UTC, а рабочий день считается местным. */
function todayAlmaty(): string {
  return new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10)
}

const shortName = (full: string) => full.trim().split(/\s+/)[0]
const num = (v: unknown): number => {
  const n = Number(String(v ?? '').replace('%', '').replace(',', '.').trim())
  return Number.isFinite(n) ? n : 0
}
const isWeekend = (iso: string) => {
  const wd = new Date(iso + 'T00:00:00Z').getUTCDay()
  return wd === 0 || wd === 6
}
const median = (a: number[]): number | null => {
  if (!a.length) return null
  const s = [...a].sort((x, y) => x - y)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Недельный план на неделю, которую человек отработал не целиком: пропорционально будним дням. */
// план недели целый: в отчёте записи и проведённые — только целые, «2 / 2 · 111 %» от плана 1,8 сбивает
const weekPlan = (perWeek: number, ndays: number) => Math.round(perWeek * ndays / 5)

function monthDays(monthKey: string): string[] {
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

type Norms = { byName: Record<string, HunterNorm>; except: Record<string, string>; from: string | null }

/**
 * Нормативы и дни вне оценки — из блока «НОРМАТИВЫ НА МЕСЯЦ» листа месяца.
 * Второго места с нормой быть не должно: в таблице её правит РОП, и по ней же лист
 * красит дни, поэтому своя копия в TaskHub разъехалась бы на первой правке.
 */
async function readNorms(monthKey: string): Promise<Norms> {
  const out: Norms = { byName: {}, except: {}, from: null }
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
        for (const part of String(row[col + 1] ?? '').split(/[,;]/)) {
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

type Itogi = {
  weeks: { label: string; from: string; to: string }[]
  value: (section: string, who: string, metric: string, week: number | null) => number
  experts: string[]
}

/**
 * Лист «Итоги» таблицы собеседований: строки «<Имя> · назначено» в секциях
 * «Всего», «По экспертам», «По хантерам»; колонки — месяц и его недели (пн–сб).
 */
async function readItogi(monthKey: string): Promise<Itogi> {
  const empty: Itogi = { weeks: [], value: () => 0, experts: [] }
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

/** Звонки WhatsApp вносятся руками: телефония их не видит, но работа это та же. */
async function readWhatsapp(monthKey: string): Promise<Record<string, { count: number; minutes: number }>> {
  const out: Record<string, { count: number; minutes: number }> = {}
  let rows: (string | number | boolean)[][] = []
  try { rows = await sheetValuesFrom(CALLS_SHEET, 'Звонки WhatsApp', 'A4:F') } catch { return out }
  for (const r of rows) {
    const serial = Number(r?.[0])
    if (!Number.isFinite(serial) || serial < 1000) continue
    if (!serialToDateKey(Math.floor(serial)).startsWith(monthKey)) continue
    const who = String(r[1] ?? '').trim()
    if (!who) continue
    // длительность вписывают словами: «8 мин», «180 сек», «1,5 мин» — число достаём из строки
    const raw = String(r[4] ?? '').trim()
    const value = num((raw.replace(',', '.').match(/[\d.]+/) ?? ['0'])[0])
    const minutes = raw.includes('сек') ? value / 60 : value
    out[who] ??= { count: 0, minutes: 0 }
    out[who].count++
    out[who].minutes += minutes
  }
  return out
}

export async function computeHunters(monthKey: string): Promise<HunterReport> {
  const today = todayAlmaty()
  const days = monthDays(monthKey)
  const weekdays = days.filter(d => !isWeekend(d))

  const hunterList = await getHunters()
  const names = new Set(hunterList.map(h => h.name))

  const [calls, norms, itogi, payments, wa, settings, notes] = await Promise.all([
    sheetValuesFrom(CALLS_SHEET, 'Звонки', 'A2:L').catch(() => []),
    readNorms(monthKey),
    readItogi(monthKey),
    readPayments(monthKey),
    readWhatsapp(monthKey),
    getHunterSettings(),
    getHunterNotes(),
  ])

  type Agg = HunterDayStat & { _err: number[] }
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
            talks: 0, talks60: 0, talkMin: 0, evaluable: false, _err: [] }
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
    d.talkMin += sec / 60
    if (outcome === 'Разговор') { d.talks++; if (sec >= 60) d.talks60++ }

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

    const dayStats: HunterDayStat[] = days.map(date => {
      const a = got.get(date)
      const base: HunterDayStat = a
        ? { ...a, official: a.out + a.inAns - a.self, real: a.out - a.self - a.err, evaluable: false }
        : { date, out: 0, inAns: 0, self: 0, err: 0, official: 0, real: 0, talks: 0, talks60: 0, talkMin: 0, evaluable: false }
      base.talkMin = Math.round(base.talkMin * 10) / 10
      base.evaluable = !isWeekend(date) && date < today && !(date in norms.except)
        && (!norm.firstDay || date >= norm.firstDay)
      return base
    })

    const ev = dayStats.filter(d => d.evaluable)
    const sum = (f: (d: HunterDayStat) => number, list = dayStats) => list.reduce((s, d) => s + f(d), 0)
    const avg = (f: (d: HunterDayStat) => number) => (ev.length ? sum(f, ev) / ev.length : 0)

    const weeks: HunterWeek[] = itogi.weeks.map((w, i) => {
      const weekDays: string[] = []
      for (let k = 0; k < 7; k++) {
        const d = new Date(w.from + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + k)
        const iso = d.toISOString().slice(0, 10)
        if (iso > w.to) break
        weekDays.push(iso)
      }
      const inMonth = weekDays.filter(d => d.startsWith(monthKey) && !isWeekend(d))
      const worked = inMonth.filter(d => !norm.firstDay || d >= norm.firstDay)
      const roles = settings[h.name]?.roles
      const perWeek = roles?.bookDay ? roles.bookDay * 5 : (roles?.bookWeek ?? 0)
      return {
        label: w.label, from: w.from, to: w.to,
        fact: itogi.value('По хантерам', short, 'назначено', i),
        plan: worked.length ? weekPlan(perWeek, worked.length) : null,
        done: w.to < today,
        ndays: worked.length,
        partial: inMonth.length < 5,
        held: itogi.value('По хантерам', short, 'проведено', i),
        heldPlan: worked.length && roles?.heldWeek ? weekPlan(roles.heldWeek, worked.length) : null,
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
      talkTotalMin: Math.round(sum(d => d.talkMin)),
      talksTotal: sum(d => d.talks), talks60Total: sum(d => d.talks60),
      weekendDays: dayStats.filter(d => isWeekend(d.date) && d.out > 0).length,
      groups: groups.get(h.name) ?? { talk: 0, self: 0, err: 0, miss: 0 },
      errNums: errNums.size,
      errTop: errNums.size ? Math.max(...errNums.values()) : 0,
      errGapSec: median(gaps),
      wa: wa[h.name] ?? { count: 0, minutes: 0 },
      weeks,
      bookFact: weeks.filter(w => w.done && w.plan !== null).reduce((s, w) => s + w.fact, 0),
      bookPlan: weeks.filter(w => w.done && w.plan !== null).reduce((s, w) => s + (w.plan ?? 0), 0),
      bookMonth: itogi.value('По хантерам', short, 'назначено', null),
      held: itogi.value('По хантерам', short, 'проведено', null),
      prepay: itogi.value('По хантерам', short, 'предоплат', null),
      expertName: itogi.experts.includes(short) ? short : null,
    }
    const pay = settings[h.name]?.pay ?? DEFAULT_PAY
    return { ...card, pay: computePay(card, pay) }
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
  const candidates: HunterCandidate[] = [...new Set([...Object.keys(norms.byName), ...callers.keys()])]
    .filter(name => !names.has(name))
    .map(name => {
      const c = callers.get(name)
      return {
        name,
        dials: c?.dials ?? 0,
        days: c?.days.size ?? 0,
        booked: itogi.value('По хантерам', shortName(name), 'назначено', null),
        inNorms: name in norms.byName,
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

/**
 * Снимок месяца. Сырые звонки прошлого месяца уезжают из листа «Звонки» в архивную
 * таблицу 4-го числа, а формулы листа месяца к этому моменту заменяются значениями, —
 * после этого пересчитать месяц уже нечем. Поэтому законченный месяц один раз считается
 * и кладётся в лист «Snapshots» рядом со снимками воронки, а дальше читается оттуда.
 */
export async function freezeHunterMonth(monthKey: string, force = false): Promise<{ status: string; hunters?: number }> {
  if (!monthEnded(monthKey) && !force) return { status: 'month-not-ended' }
  if (!force && await readSnapshot(`hunters:${monthKey}`)) return { status: 'already-frozen' }
  const report = await computeHunters(monthKey)
  if (!report.hunters.some(h => h.officialTotal > 0)) return { status: 'no-data' }
  await writeSnapshot(`hunters:${monthKey}`, report)
  return { status: 'frozen', hunters: report.hunters.length }
}

/**
 * Ставки, планы записей и заметка к снимку подставляются живыми: зарплату за месяц
 * считают, когда он уже закончился, и правка ставки обязана пересчитать сумму. Факт
 * (звонки, записи, проведённые, предоплаты) при этом остаётся тем, что в снимке.
 */
async function withLiveSettings(report: HunterReport): Promise<HunterReport> {
  const [settings, notes, roster] = await Promise.all([getHunterSettings(), getHunterNotes(), getHunters()])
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
    const perWeek = live.roles.bookDay ? live.roles.bookDay * 5 : live.roles.bookWeek
    // ndays — рабочие дни недели, которые человек отработал: они из снимка и не меняются
    const weeks: HunterWeek[] = filled.map(w => ({
      ...w,
      plan: w.plan === null ? null : weekPlan(perWeek, w.ndays),
      heldPlan: w.plan === null || !live.roles.heldWeek ? null : weekPlan(live.roles.heldWeek, w.ndays),
    }))
    const card = {
      ...h, weeks,
      bookPlan: weeks.filter(w => w.done && w.plan !== null).reduce((sum, w) => sum + (w.plan ?? 0), 0),
    }
    return { ...card, pay: computePay(card, live.pay) }
  })
  // Состав — тоже настройка: добавили человека в список, и предложение «его нет в разделе»
  // должно пропасть, даже пока снимок не пересобран
  return {
    ...report, hunters, settings, roster,
    candidates: (report.candidates ?? []).filter(c => !inRoster.has(c.name)),
    note: notes[report.monthKey] ?? report.note,
  }
}

async function buildReport(monthKey: string): Promise<HunterReport> {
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

export function getHunterReport(monthKey: string): Promise<HunterReport> {
  return unstable_cache(
    () => buildReport(monthKey),
    ['crm-hunters', monthKey],
    { revalidate: CACHE_SECONDS, tags: ['crm', `crm-hunters:${monthKey}`] },
  )()
}
