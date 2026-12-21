// Раздел CRM → «Хантеры», вид v2: страница одной HTML-строкой по утверждённому макету. Функция чистая —
// без DOM и сети: те же данные дают ту же разметку, поэтому после каждой правки страницу можно перерисовать
// целиком, а поведение (components/crm/hunters-v2-behaviour.ts) навесить заново.
import type { HunterCard, HunterReport, HvExpert, HvGrid, HvLink, HvPersonCfg, NbData, NbFunnel, NbGender, NbGroup, NbHunter } from './types'
import { HV_DEFAULT, expertsOf, normFallback, resolveGrids, resolvePerson, schedOf, worksInMonth } from './hunters-v2-cfg'
import { LOCALE, numericDate, plural, t } from '@/lib/i18n'
import { DEFAULT_OFF, isOffDay, isWorkday, normOff, perWeekOn, rkHolidays, type Holidays, type Sched, type WorkSched } from '@/lib/utils/work-calendar'

// ── форматирование ────────────────────────────────────────────────────────────────

const NB = ' '
export const DEC = LOCALE === 'en' ? '.' : ','

export function esc(x: unknown): string {
  return String(x ?? '').replace(/[&<>"']/g, c =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#x27;')
}

/** Только целые — правило раздела: десятые на странице не показываются. */
export function fmt(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  const r = Math.round(n)
  const s = String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, LOCALE === 'en' ? ',' : NB)
  return r < 0 ? `−${s}` : s
}

export const pct = (x: number | null | undefined) => `${Math.round((x && Number.isFinite(x) ? x : 0) * 100)}%`

/** Минуты → «ЧЧ:ММ»: 62 → 01:02. */
export function hm(mins: number | null | undefined): string {
  const m = Math.max(0, Math.round(mins || 0))
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/** Дробное число плана: 4,4 — без лишних нулей. */
const num1 = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1).replace('.', DEC))

export type St = 'ok' | 'warn' | 'bad' | 'na'

export function status(p: number | null | undefined): [St, string] {
  if (p == null || !Number.isFinite(p)) return ['na', '']
  if (p >= 1) return ['ok', '✓']
  if (p >= 0.8) return ['warn', '!']
  return ['bad', '✕']
}

/**
 * Оценка, когда период ещё идёт: left — сколько плана приходится на оставшееся время. План выполнен — ✓,
 * отставания от прошедшей части нет — без оценки, иначе — по прошедшей части. При left = 0 — обычная оценка.
 */
function pace(fact: number, plan: number | null, left: number): [St, string] {
  if (!plan) return ['na', '']
  if (fact >= plan) return status(1)
  const due = plan - left
  return due <= 1e-9 || fact >= due ? ['na', ''] : status(fact / due)
}

/** Значок нормы и процент: цвет несёт только значок, цифра — цветом текста. */
export function mark(p: number | null | undefined, shown?: number | null, big = false, [st, ic] = status(p)): string {
  return `<span class="pc${big ? ' big' : ''}"><span class="st ${st}" aria-hidden="true">${ic}</span>${pct(shown ?? p)}</span>`
}

export const barWidth = (p: number | null | undefined) =>
  (Math.min(Math.max(p && Number.isFinite(p) ? p : 0, 0), 1.25) / 1.25 * 100).toFixed(1)

function bar(p: number | null | undefined, st: St): string {
  return `<div class="track"><div class="fill ${st === 'na' ? 'now' : st}" style="width:${barWidth(p)}%"></div><div class="tick"></div></div>`
}

/** Кусок карточки и сколько строк общей сетки он занимает. */
type Block = { html: string; rows: number }

/**
 * Показатель карточки «план и факт»: подпись, факт против плана, полоса до 125%, заметки. Без плана — без значка и полосы.
 * Строк у всех хантеров поровну: пустая заметка держит место, иначе полосы соседних карточек разъезжаются по высоте.
 */
function metric(label: string, fact: string, plan: string | null, p: number | null, notes: string[] = [], sub = '',
  noPlan = t('норма не задана'), st = status(p)): Block {
  const rows = 3 + notes.length
  const subH = sub ? `<span class="m-s">${sub}</span>` : ''
  const head = plan == null
    ? `<div class="m-v"><b>${fact}</b><span class="m-p">${noPlan}</span></div><div></div>`
    : `<div class="m-v"><b>${fact}</b><span class="m-p">/ ${plan}</span>${p == null ? '' : mark(p, p, false, st)}</div>${bar(p, st[0])}`
  return {
    rows,
    html: `<div class="m" style="--r:${rows}"><div class="m-l">${esc(label)}${subH}</div>${head}${notes.map(x => `<div class="m-n">${x}</div>`).join('')}</div>`,
  }
}

/** «в 17 днях из 21» — предложный падеж: в 1 дне, в 21 дне, в остальных — днях. */
function inDays(ok: number, n: number): string {
  const k = Math.round(ok || 0)
  return k % 10 === 1 && k % 100 !== 11
    ? t('в {ok} дне из {n}', { ok: fmt(k), n: fmt(n) })
    : t('в {ok} днях из {n}', { ok: fmt(k), n: fmt(n) })
}
const daysOk = (ok: number, n: number) => t('норма выполнена {days}', { days: inDays(ok, n) })

/** Перерыв между звонками: «1 мин 57 с». Не ЧЧ:ММ — перерыв короче минуты бывает. */
function brk(sec: number | null): string {
  if (sec == null) return '—'
  const s = Math.round(sec)
  const m = Math.floor(s / 60)
  return m ? t('{m} мин {s} с', { m, s: String(s % 60).padStart(2, '0') }) : t('{s} с', { s })
}

const pl = (n: number, one: string, few: string, many: string) => plural(Math.round(n || 0), one, few, many, 'crm')
const short = (full: string) => full.trim().split(/\s+/)[0] || full

// ── даты: ключи «ГГГГ-ММ-ДД» без часового пояса ─────────────────────────────────

const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`)
const addDays = (iso: string, k: number) => {
  const d = toDate(iso)
  d.setUTCDate(d.getUTCDate() + k)
  return d.toISOString().slice(0, 10)
}
/** День недели: понедельник — 0. */
const wday = (iso: string) => (toDate(iso).getUTCDay() + 6) % 7
const dd = (iso: string) => iso.slice(8, 10)
const ddmm = (iso: string) => numericDate(`${iso.slice(8, 10)}.${iso.slice(5, 7)}`, toDate(iso), false, true)
const ddmmyyyy = (iso: string) =>
  numericDate(`${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`, toDate(iso), true, true)
const span2 = (a: string, b: string) => (a === b ? ddmm(a) : `${ddmm(a)}–${ddmm(b)}`)
const hhmm = (sec: number) => `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor(sec % 3600 / 60)).padStart(2, '0')}`

const WD = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс']
const WDN = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье']
/** Выходные по графику: «сб, вс»; без выходных — так и пишется. */
export function offLabel(off: readonly number[]): string {
  return off.length ? off.map(i => t(WD[i])).join(', ') : t('без выходных')
}
/** График не стандартный (не сб и вс) — о нём стоит сказать в подсказке. */
const offOwn = (off: readonly number[]) => off.join(',') !== DEFAULT_OFF.join(',')

const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь']

// ── план человека на месяц ───────────────────────────────────────────────────────

const pos = (v: number | null | undefined) => (v != null && Number.isFinite(v) && v > 0 ? v : null)

/** «3» или «3–4» → нижняя и верхняя граница. */
export function parseConduct(s: string | null | undefined): [number, number] | null {
  const m = /^(\d+)(?:\s*[–-]\s*(\d+))?$/.exec(String(s ?? '').trim())
  if (!m) return null
  const lo = Number(m[1])
  const hi = m[2] ? Number(m[2]) : lo
  return lo > 0 ? [lo, Math.max(lo, hi)] : null
}

type Plan = {
  dials: number | null; talkMin: number | null; hours: number | null; perHour: number
  dayStart: number; dayEnd: number; h0: number; h1: number; span: number
  daily: boolean; book: number | null; bookDay: number | null; bookWeek: number | null
  held: number | null
  expBook: number | null; conduct: [number, number] | null; salesWeek: number | null; conv: number | null
  base: number | null; per: number | null; grid: string
  off: number[]                         // выходные дни недели по его графику: 0 — пн … 6 — вс
  perWeek: number                       // рабочих дней в его неделе: план недели ÷ на них
  sched: WorkSched                      // график по дням: если сменился посреди месяца, до from — prev
  prev: number[] | null; from: string | null
}

/** План записей на этот день: недельный делится на рабочие дни недели по графику, который действовал в этот день. */
const bookDayOn = (p: Plan, d: string) => (p.book == null ? 0 : p.daily ? p.book : p.book / perWeekOn(p.sched, d))

function planOf(c: HvPersonCfg, ws?: WorkSched): Plan {
  const dayStart = c.dayStart ?? HV_DEFAULT.dayStart!
  const dayEnd = c.dayEnd ?? HV_DEFAULT.dayEnd!
  const h0 = Math.floor(dayStart / 60)
  const h1 = Math.max(h0, Math.ceil(dayEnd / 60))
  const daily = c.bookUnit === 'day'
  const book = pos(c.book)
  const off = normOff(ws?.off ?? c.off) ?? [...DEFAULT_OFF]
  const perWeek = 7 - off.length
  const prev = ws?.prev && ws.from ? [...ws.prev] : null
  const from = prev ? ws!.from! : null
  return {
    dials: pos(c.dials), talkMin: pos(c.talkMin), hours: pos(c.hours),
    perHour: pos(c.perHour) ?? HV_DEFAULT.perHour!,
    dayStart, dayEnd, h0, h1, span: h1 - h0,
    daily, book,
    bookDay: book == null ? null : daily ? book : book / perWeek,
    bookWeek: book == null ? null : daily ? book * perWeek : book,
    held: pos(c.heldPct) == null ? null : c.heldPct! / 100,
    expBook: pos(c.expBook), conduct: parseConduct(c.conduct), salesWeek: pos(c.salesWeek), conv: pos(c.conv),
    base: c.base ?? null, per: c.per ?? null, grid: c.grid ?? '',
    off, perWeek, prev, from,
    sched: { off, prev, from },
  }
}

// ── день хантера: телефония и WhatsApp вместе ────────────────────────────────────

type Day = {
  out: number; inAns: number; self: number; err: number
  official: number; real: number; talks: number; talks60: number
  sec: number; hr: number[]; t0: number | null; t1: number | null
  wa: number; waMin: number
}

/** День с работой: были исходящие по телефонии или звонки по WhatsApp. */
const workedOn = (x: Day) => !!(x.out || x.wa)

const EMPTY_DAY: Day = {
  out: 0, inAns: 0, self: 0, err: 0, official: 0, real: 0, talks: 0, talks60: 0,
  sec: 0, hr: [], t0: null, t1: null, wa: 0, waMin: 0,
}

function daysOf(card: HunterCard | undefined): Map<string, Day> {
  const out = new Map<string, Day>()
  for (const d of card?.days ?? []) {
    const wa = d.waN || 0
    const waMin = d.waMin || 0
    out.set(d.date, {
      out: d.out || 0, inAns: d.inAns || 0, self: d.self || 0, err: d.err || 0,
      official: (d.official || 0) + wa, real: (d.real || 0) + wa,
      talks: (d.talks || 0) + (d.waTalks || 0), talks60: (d.talks60 || 0) + (d.waTalks60 || 0),
      sec: (d.sec ?? (d.talkMin || 0) * 60) + waMin * 60,
      hr: d.hr ?? [], t0: d.t0 ?? null, t1: d.t1 ?? null, wa, waMin,
    })
  }
  return out
}

/** Часы с работой и средний перерыв, сек: от первого звонка до последнего ÷ промежутки между исходящими — как лист месяца. */
function hoursOf(p: Plan, c: Day): [number, number | null] {
  let n = 0
  for (let x = p.h0; x < p.h1; x++) if ((c.hr[x] || 0) >= p.perHour) n++
  const b = c.out > 1 && c.t0 != null && c.t1 != null && c.t1 > c.t0 ? (c.t1 - c.t0) / (c.out - 1) : null
  return [n, b]
}

// ── неделя записей и агрегаты хантера ────────────────────────────────────────────

type Week = {
  label: string; from: string; to: string; ca: string; cb: string
  done: boolean; works: boolean          // works — хотя бы один его рабочий по графику день недели в месяце
  plan: number | null                     // план записей по его рабочим дням; null — план не задан или не работал
  ndays: number; partial: boolean; start: boolean
  all: number                             // рабочих дней во всей неделе по его графику, с праздниками
  mix: boolean                            // в эту неделю сменился график
  hol: string[]                           // праздники недели внутри месяца: план без них
  fact: number; held: number; prepay: number
  soon: boolean                           // ещё не началась
  left: number                            // план записей на оставшиеся дни, сегодня в них входит
  ahead: number                           // записаны, но время консультации ещё не наступило
}

type Stat = {
  days: number
  weDone: string[]            // прошедшие выходные с работой: идут в среднее как отработка
  hrsAvg: number; hrsOk: number; brkAvg: number | null
  offAvg: number; realAvg: number; talkAvg: number
  offOk: number; talkOk: number
  offTotal: number; realTotal: number; talkTotal: number
  weekendDays: number
  past: { off: number; talk: number; weekend: number; wa: [number, number] }  // по вчерашний день, с выходными
  weeks: Week[]
  // записи — за начавшиеся недели на текущий момент, как в таблице собеседований
  begun: Week[]
  bookFact: number; bookPlan: number | null; bookNdays: number; bookHeld: number; bookPrepay: number
  bookLeft: number; bookAhead: number; bookNext: number
  bookMonth: number; held: number; prepay: number
  groups: { talk: number; miss: number; self: number; err: number; wa: number }
  errN: number; errNums: number; errTop: number; errGap: number | null
  wa: [number, number]
  fromZap: boolean
}

type Person = {
  name: string                // ФИО — ключ норм, дат и связей
  short: string
  card?: HunterCard
  p: Plan
  start: string; end: string  // рабочие дни внутри месяца
  startSet: string | null; endSet: string | null
  day: Map<string, Day>
  wd: string[]; wdSet: Set<string>   // его рабочие дни месяца: по его графику, без праздников
  ev: string[]                // прошедшие рабочие дни, за которые спрашивают норму
  s: Stat
  expKey: string | null       // хантер-эксперт: его имя среди экспертов
}

type Ctx = {
  r: HunterReport
  first: string; last: string; today: string
  weekdays: string[]; wdSet: Set<string>  // рабочие дни по общему графику пн–пт: экспертам и где хантера нет
  hol: Holidays                         // праздники месяца из настроек: дата → название
  fails: Record<string, string>
  mk: string; mon: string
  mgr: boolean
  exp: boolean                          // видит консультации экспертов
  experts: Record<string, HvExpert>
  hunters: Person[]
  weeks: { from: string; to: string }[]
}

/** Праздники среди дней — их руководители отмечают в настройках месяца; с графиком — только выпавшие на его рабочие дни. */
const holidaysIn = (c: Ctx, days: string[], s?: Sched) => days.filter(d => d in c.hol && !(s && isOffDay(d, s)))

/** «16.12 — День Независимости»; праздник без названия — одна дата. */
function holText(c: Ctx, d: string): string {
  const n = c.hol[d]
  return n ? t('{date} — {name}', { date: ddmm(d), name: t(n) }) : ddmm(d)
}

function statOf(c: Ctx, h: Omit<Person, 's' | 'ev'>): { s: Stat; ev: string[] } {
  const { p, day } = h
  const ev = h.wd.filter(d => d < c.today && h.start <= d && d <= h.end)
  const get = (d: string) => day.get(d) ?? EMPTY_DAY
  // Выходной по его графику, в который человек работал, — отработка: цифры идут в среднее, делитель — его рабочие дни
  const we = c.r.days?.filter(d => !h.wdSet.has(d) && d < c.today && h.start <= d && d <= h.end && workedOn(get(d))) ?? []
  const xd = [...ev, ...we]
  const off = xd.map(d => get(d).official)
  const real = xd.map(d => get(d).real)
  const talk = xd.map(d => get(d).sec / 60)
  const hrs = xd.map(d => hoursOf(p, get(d)))
  const brks = hrs.map(x => x[1]).filter((x): x is number => x != null)
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
  const avg = (a: number[]) => (ev.length ? sum(a) / ev.length : 0)
  const okN = (a: number[], goal: number | null) => (goal ? Math.min(ev.length, a.filter(x => x >= goal).length) : 0)
  const all = [...day.entries()].filter(([d]) => d >= c.first && d <= c.last)
  const past = all.filter(([d]) => d < c.today)
  const weekend = (xs: typeof all) => xs.filter(([d, x]) => !h.wdSet.has(d) && workedOn(x)).length

  const v2h = c.r.v2?.hunters[h.name]
  const weeks: Week[] = c.weeks.map((w, i) => {
    const inM = (x: string) => c.first <= x && x <= c.last
    const emp = (x: string) => h.start <= x && x <= h.end
    const a7 = [0, 1, 2, 3, 4, 5, 6].map(k => addDays(w.from, k))
    const d7 = a7.filter(inM)
    const all = a7.filter(x => !isOffDay(x, p.sched)).length   // рабочих дней во всей неделе по его графику
    const sched = d7.filter(x => !isOffDay(x, p.sched))   // дни недели по его графику, с праздниками
    // план — по его рабочим дням недели: праздник уменьшает, у кого суббота рабочая — она в плане
    const full = d7.filter(x => h.wdSet.has(x))
    const work = full.filter(emp)
    const ca = w.from > c.first ? w.from : c.first
    const cb = w.to < c.last ? w.to : c.last
    const ww = v2h?.weeks[i]
    const done = cb < c.today
    return {
      label: span2(ca, cb), from: w.from, to: w.to, ca, cb,
      done, works: sched.some(emp) || work.length > 0,
      plan: work.length && p.bookWeek != null ? work.reduce((a, x) => a + bookDayOn(p, x), 0) : null,
      ndays: work.length, all, partial: sched.length < all, start: work.length < full.length,
      mix: !!p.from && a7[0] < p.from && p.from <= a7[6],
      hol: holidaysIn(c, d7, p.sched),
      fact: ww?.fact || 0, held: ww?.held || 0, prepay: ww?.prepay || 0,
      soon: ca > c.today,
      left: work.filter(x => x >= c.today).reduce((a, x) => a + bookDayOn(p, x), 0),
      ahead: done ? 0 : ww?.ahead || 0,
    }
  })
  const begun = weeks.filter(w => !w.soon && w.works)
  const g = h.card?.groups ?? { talk: 0, self: 0, err: 0, miss: 0 }
  let waTalks = 0, waN = 0, waMin = 0
  for (const d of h.card?.days ?? []) { waTalks += d.waTalks || 0; waN += d.waN || 0; waMin += d.waMin || 0 }
  const wa: [number, number] = h.card?.wa ? [h.card.wa.count, h.card.wa.minutes] : [waN, waMin]
  return {
    ev,
    s: {
      days: ev.length, weDone: we,
      hrsAvg: avg(hrs.map(x => x[0])),
      hrsOk: okN(hrs.map(x => x[0]), p.hours),
      brkAvg: brks.length ? sum(brks) / brks.length : null,
      offAvg: avg(off), realAvg: avg(real), talkAvg: avg(talk),
      offOk: okN(off, p.dials),
      talkOk: okN(talk, p.talkMin),
      offTotal: sum(all.map(([, x]) => x.official)),
      realTotal: sum(all.map(([, x]) => x.real)),
      talkTotal: sum(all.map(([, x]) => x.sec)) / 60,
      weekendDays: weekend(all),
      past: {
        off: sum(past.map(([, x]) => x.official)),
        talk: sum(past.map(([, x]) => x.sec)) / 60,
        weekend: weekend(past),
        wa: c.today > c.last ? wa : [sum(past.map(([, x]) => x.wa)), sum(past.map(([, x]) => x.waMin))],
      },
      weeks,
      begun,
      bookFact: sum(begun.map(w => w.fact)),
      bookPlan: p.bookWeek == null ? null : sum(begun.map(w => w.plan || 0)),
      bookNdays: sum(begun.map(w => w.ndays)),
      bookHeld: sum(begun.map(w => w.held)),
      bookPrepay: sum(begun.map(w => w.prepay)),
      bookLeft: sum(begun.map(w => w.left)),
      bookAhead: sum(begun.map(w => w.ahead)),
      bookNext: sum(weeks.filter(w => w.soon).map(w => w.fact)),
      bookMonth: v2h?.month.booked || 0, held: v2h?.month.held || 0, prepay: v2h?.month.prepay || 0,
      groups: { talk: g.talk + waTalks, miss: g.miss + Math.max(0, waN - waTalks), self: g.self, err: g.err, wa: waN },
      errN: g.err, errNums: h.card?.errNums || 0, errTop: h.card?.errTop || 0, errGap: h.card?.errGapSec ?? null,
      wa,
      fromZap: !!v2h?.fromZap,
    },
  }
}

function buildCtx(r: HunterReport, today: string): Ctx {
  const days = r.days ?? []
  const first = days[0] ?? `${r.monthKey}-01`
  const last = days[days.length - 1] ?? first
  const mk = r.monthKey
  // рабочие дни — из праздников в настройках: после правки страница пересчитывается сразу, не дожидаясь отчёта
  const hol = r.cfg?.months[mk]?.holidays ?? {}
  const weekdays = days.length && r.cfg ? days.filter(d => isWorkday(d, hol)) : r.weekdays ?? []
  const m = Number(mk.slice(5, 7))
  const c: Ctx = {
    r, first, last, today, weekdays, wdSet: new Set(weekdays), hol,
    fails: Object.fromEntries(Object.entries(r.exceptDays ?? {}).filter(([d]) => d >= first && d <= last)),
    mk, mon: t(MONTHS[m - 1] ?? ''),
    mgr: !!r.access?.mgr,
    exp: !!r.access?.exp,
    experts: expertsOf(r.v2, r.cfg, mk),
    hunters: [],
    weeks: r.v2?.weeks ?? [],
  }
  const experts = Object.keys(c.experts)
  for (const { name } of r.roster ?? []) {
    if (!worksInMonth(r.cfg, name, first, last)) continue
    const card = (r.hunters ?? []).find(h => h.name === name)
    const p = planOf(resolvePerson(r.cfg, mk, name, normFallback(card?.norm)), schedOf(r.cfg, mk, name))
    // его рабочие дни — по его графику выходных: у кого-то суббота рабочая, у кого-то воскресенье;
    // график сменился посреди месяца — до даты смены по прежнему
    const wd = days.length && r.cfg ? days.filter(d => isWorkday(d, hol, p.sched)) : weekdays
    const dt = r.cfg?.dates[name]
    const startSet = dt?.start || null
    const endSet = dt?.end || null
    const sh = card?.short || short(name)
    const base = {
      name, short: sh, card, p, wd, wdSet: new Set(wd),
      start: startSet && startSet > first ? startSet : first,
      end: endSet && endSet < last ? endSet : last,
      startSet, endSet,
      day: daysOf(card),
      expKey: experts.includes(short(name)) ? short(name) : null,
    }
    c.hunters.push({ ...base, ...statOf(c, base) })
  }
  return c
}

// ── «План и факт за месяц»: карточка на хантера ──────────────────────────────────

const nbsp = (n: number, one: string, few: string, many: string) => `${fmt(n)} ${pl(n, one, few, many)}`

function monthLine(fact: string, plan: string | null, p: number | null): string {
  return `<span>${t('За месяц, с выходными:')}</span><span class="nw"><b>${fact}</b>${plan == null ? '' : ` / ${plan} ${mark(p)}`}</span>`
}

function card(c: Ctx, h: Person): string {
  const { s, p } = h
  const nd = s.days
  const tags: string[] = []
  if (h.startSet && h.startSet >= c.first && h.startSet <= c.last) tags.push(t('с {date}', { date: ddmm(h.startSet) }))
  if (h.endSet && h.endSet >= c.first && h.endSet <= c.last) tags.push(t('по {date}', { date: ddmm(h.endSet) }))
  if (h.expKey) tags.push(t('хантер и эксперт'))
  if (s.past.weekend) tags.push(t('звонки в выходные: {n}', { n: nbsp(s.past.weekend, 'день', 'дня', 'дней') }))
  const tagH = tags.map(x => `<span class="tag">${esc(x)}</span>`).join('')
  const [wn, wm] = s.past.wa
  // первый рабочий день месяца: прошедших дней ещё нет, оценивать нечего
  const of = (v: string) => (nd ? v : '—')
  const rateOf = (v: number, goal: number | null) => (nd && goal ? v / goal : null)

  const mplan = p.dials ? p.dials * nd : 0
  const dials = metric(t('В среднем наборов в рабочий день'), of(fmt(s.offAvg)), p.dials ? fmt(p.dials) : null,
    rateOf(s.offAvg, p.dials), [
      p.dials && nd ? daysOk(s.offOk, nd) : '',
      nd ? t('из них дошли до телефона клиента: {n} в день', { n: fmt(s.realAvg) }) : '',
      monthLine(fmt(s.past.off), mplan ? fmt(mplan) : null, mplan ? s.past.off / mplan : null),
      wn ? t('в том числе по WhatsApp: {n}', { n: nbsp(wn, 'звонок', 'звонка', 'звонков') }) : '',
    ])

  const tplan = p.talkMin ? p.talkMin * nd : 0
  const talk = metric(t('Средняя длительность разговоров в день'), of(hm(s.talkAvg)), p.talkMin ? hm(p.talkMin) : null,
    rateOf(s.talkAvg, p.talkMin), [
      p.talkMin && nd ? daysOk(s.talkOk, nd) : '',
      monthLine(hm(s.past.talk), tplan ? hm(tplan) : null, tplan ? s.past.talk / tplan : null),
      wn ? t('в том числе по WhatsApp: {time}', { time: hm(wm) }) : '',
    ])

  const hours = metric(t('В среднем часов с работой в рабочий день'), of(fmt(s.hrsAvg)),
    p.hours ? t('{n} из {span}', { n: num1(p.hours), span: p.span }) : null, rateOf(s.hrsAvg, p.hours), [
      p.hours && nd ? daysOk(s.hrsOk, nd) : '',
      nd ? t('перерыв между звонками в среднем: {brk}, справочно', { brk: brk(s.brkAvg) }) : '',
    ], '', t('из {span} · норма не задана', { span: p.span }))

  const wl = s.begun
  const period = wl.length ? span2(wl[0].ca, wl[wl.length - 1].cb) : ''
  const live = wl.some(w => !w.done)
  let pnote: string
  if (p.book == null) pnote = t('план записей не задан')
  else if (p.daily) pnote = t('план {n} в рабочий день × {days}', { n: num1(p.bookDay!), days: nbsp(s.bookNdays, 'день', 'дня', 'дней') })
  else {
    pnote = t('план {n} в неделю', { n: num1(p.bookWeek!) })
    // неполная неделя — на стыке месяцев или с первого рабочего дня: план по его рабочим дням в ней, числом
    for (const w of wl) {
      if (!w.plan || (w.ndays >= w.all && !w.mix)) continue
      const hol = w.hol.length ? t(', праздник {dates}', { dates: andList(w.hol.map(ddmm)) }) : ''
      pnote += w.mix
        ? t(', за {week} — {plan}: с {date} новый график{hol}', { week: w.label, plan: fmt(w.plan), date: ddmm(p.from!), hol })
        : t(', за {week} — {plan} ({days} из {all}{hol})', { week: w.label, plan: fmt(w.plan), days: nbsp(w.ndays, 'рабочий день', 'рабочих дня', 'рабочих дней'), all: w.all, hol })
    }
  }
  if (s.bookNext) pnote += t('; записей на следующие недели: {n}', { n: fmt(s.bookNext) })
  const bf = s.bookFact
  const bpl = wl.length ? s.bookPlan : null
  const n0 = (n: number) => (s.weeks.length ? fmt(n) : '—')   // нет недель — нет данных, а не ноль
  const book = metric(t('Записи на консультацию'), n0(bf), bpl == null ? null : fmt(bpl), bpl == null ? null : bpl ? bf / bpl : 0,
    [pnote], live ? t('{period}, на текущий момент', { period }) : period,
    wl.length ? t('норма не задана') : !s.weeks.length ? t('нет данных из таблицы собеседований')
      : s.weeks.some(w => w.works) ? t('неделя ещё не началась') : t('ещё не работал(-а)'), pace(bf, bpl, s.bookLeft))

  const hd = s.bookHeld
  const pp = s.bookPrepay
  const rate = bf ? hd / bf : 0
  const HELD = p.held
  const FUN_ROWS = 4 // заголовок, «Записали», «Пришли», «Внесли предоплату»
  const fun = `<div class="fun" style="--r:${FUN_ROWS}" aria-label="${esc(t('Сколько записанных пришли на консультацию'))}">`
    + `<div class="fun-t">${t('Сколько записанных пришли')}<small>${live ? t('за те же дни, на текущий момент') : t('за те же дни')}</small></div>`
    + `<div class="fs"><div class="fs-top"><span>${t('Записали')}</span><b>${n0(bf)}</b></div>`
    + `<div class="fb"><i style="width:${bf ? 100 : 0}%"></i></div></div>`
    + `<div class="fs"><div class="fs-top"><span>${t('Пришли')}</span>`
    + `<span class="nw"><b>${n0(hd)}</b>${bf ? ` · ${mark(null, rate, true, pace(hd, HELD ? HELD * bf : null, s.bookAhead))}` : ''}</span></div>`
    + `<div class="fb"><i style="width:${(rate * 100).toFixed(1)}%"></i>${HELD ? `<u style="left:${(HELD * 100).toFixed(0)}%"></u>` : ''}</div>`
    + `<div class="fs-n">${HELD
      ? t('доходимость: какая часть записанных пришла; норма {pct} — черта на полосе', { pct: pct(HELD) })
      : t('доходимость: какая часть записанных пришла; норма не задана')}${s.bookAhead
      ? t('; ещё впереди: {n}', { n: nbsp(s.bookAhead, 'консультация', 'консультации', 'консультаций') }) : ''}</div></div>`
    + `<div class="fs"><div class="fs-top"><span>${t('Внесли предоплату')}</span><span><b>${n0(pp)}</b>${hd ? ` · ${pct(pp / hd)}` : ''}</span></div>`
    + `<div class="fb"><i style="width:${(bf ? pp / bf * 100 : 0).toFixed(1)}%"></i></div>`
    + `<div class="fs-n">${t('из пришедших; продаёт эксперт, хантеру не в норму')}</div></div></div>`
  const blocks: Block[] = [dials, talk, hours, book, { html: fun, rows: FUN_ROWS }]
  return `<article class="card" style="--r:${1 + blocks.reduce((a, b) => a + b.rows, 0)}">`
    + `<div class="card-h"><h3>${esc(h.short)}</h3><div class="tags">${tagH}</div></div>`
    + `${blocks.map(b => b.html).join('')}</article>`
}

// ── наборы, разговор и часы по дням: клетки-плитки ───────────────────────────────

type Kind = 'dials' | 'talk' | 'hours'

// причина дня сбоя: в листе месяца её могут не написать, тогда просто «сбой телефонии»
// «А и Б», «А, Б и В»
const andList = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')}${t(' и ')}${xs[xs.length - 1]}`)
const failWhy = (w: string) => w.trim().replace(/\.+$/, '') || t('сбой телефонии')

const why = (s: string) => {
  const x = s.trim().replace(/\.+$/, '')
  return x.charAt(0).toUpperCase() + x.slice(1)
}

function heat(c: Ctx, kind: Kind): string {
  // все дни месяца: в выходной хантер бывает на линии — отрабатывает рабочий день, когда отпрашивался
  const cols = c.r.days?.length ? c.r.days : c.weekdays
  // выходной столбец — день, нерабочий у всех: график выходных у каждого хантера свой
  const isWe = (d: string) => (c.hunters.length ? !c.hunters.some(h => h.wdSet.has(d)) : !c.wdSet.has(d))
  const inWork = (h: Person, d: string) => h.start <= d && d <= h.end && d <= c.today
  const busy = new Set(cols.filter(d => isWe(d) && c.hunters.some(h => inWork(h, d) && workedOn(h.day.get(d) ?? EMPTY_DAY))))
  // выходной, в который никто не работал, — узкий столбец: месяц не растягивается вбок
  const hols = new Set(holidaysIn(c, cols))
  const narrow = (d: string) => isWe(d) && !busy.has(d) && !hols.has(d)   // праздник — пошире: над ним слово «праздник»
  const th = cols.map(d => {
    const f = isWe(d) ? undefined : c.fails[d]
    const hol = hols.has(d)
    const cls = [f != null ? 'fail' : '', isWe(d) ? 'we' : '', d === c.today ? 'today' : d > c.today ? 'now' : ''].filter(Boolean).join(' ')
    const tip = f != null
      ? ` data-tip="${esc(t('{date} — {why}. День остаётся в плане: недобор хантер добирает в другие дни.', { date: ddmm(d), why: failWhy(f) }))}"`
      : hol
        ? ` data-tip="${esc(holText(c, d) + '. ' + t('Праздник: руководитель отметил его в нормах месяца. Нерабочий день, в план и норму оклада не входит. Работа в этот день — отработка.'))}"`
        : ''
    const em = f != null ? `<em>${t('сбой')}</em>` : hol ? `<em class="hol">${t('праздник')}</em>` : ''
    return `<th class="${cls}"${tip}>${em}${t(WD[wday(d)])}<br>${dd(d)}</th>`
  })
  th.push(`<th class="avgh">${t('Среднее')}<br>${t('за рабочий день')}</th>`)
  const body = c.hunters.map(h => {
    const { p, s } = h
    const goal = kind === 'dials' ? p.dials : kind === 'talk' ? p.talkMin : p.hours
    const who = esc(h.short)
    const cells = cols.map(d => {
      const x = h.day.get(d) ?? EMPTY_DAY
      const we = !h.wdSet.has(d)
      const f = we ? undefined : c.fails[d]
      const fail = f != null ? ' fail' : ''
      if (d < h.start) return `<td class="c off" data-tip="${esc(t('{who}, {date}: ещё не работал(-а)', { who: h.short, date: ddmm(d) }))}">·</td>`
      if (d > h.end) return `<td class="c off" data-tip="${esc(t('{who}, {date}: уже не работает', { who: h.short, date: ddmm(d) }))}">·</td>`
      if (we && (d > c.today || !workedOn(x))) {
        const tip = hols.has(d) ? t('{who}, {date}: праздник, нерабочий день', { who: h.short, date: holText(c, d) })
          : isWe(d) ? t('{who}, {date}: выходной', { who: h.short, date: ddmm(d) })
            : t('{who}, {date}: выходной по своему графику', { who: h.short, date: ddmm(d) })
        return `<td class="c we" data-tip="${esc(tip)}">${t('вых')}</td>`
      }
      if (d > c.today) return `<td class="c now" data-tip="${esc(t('{who}, {date}: день ещё не наступил', { who: h.short, date: ddmm(d) }))}"></td>`
      const waT = x.wa
        ? ' ' + (x.waMin
          ? t('Из них по WhatsApp — {n}, разговор {time}.', { n: nbsp(x.wa, 'звонок', 'звонка', 'звонков'), time: hm(x.waMin) })
          : t('Из них по WhatsApp — {n}.', { n: nbsp(x.wa, 'звонок', 'звонка', 'звонков') }))
        : ''
      const at = { who: h.short, date: ddmm(d) }
      let v: number, txt: string, tip: string
      if (kind === 'dials') {
        v = x.official
        txt = `<b>${fmt(v)}</b><small>${fmt(x.real)}</small>`
        tip = (goal
          ? t('{who}, {date}: зачтено {v} из плана {goal}.', { ...at, v: fmt(v), goal: fmt(goal) })
          : t('{who}, {date}: зачтено {v}, норма не задана.', { ...at, v: fmt(v) }))
          + ' ' + t('Исходящих по телефонии {out}, принято входящих {inAns}, сброшено до ответа {self}, не дошли до клиента из-за связи {err}.',
            { out: fmt(x.out), inAns: fmt(x.inAns), self: fmt(x.self), err: fmt(x.err) })
          + waT + ' ' + t('Дошли до телефона клиента — {real}. Разговоров {talks}.', { real: fmt(x.real), talks: fmt(x.talks) })
      } else if (kind === 'talk') {
        v = x.sec / 60
        txt = `<b>${hm(v)}</b>`
        tip = (goal
          ? t('{who}, {date}: разговор {v} из плана {goal};', { ...at, v: hm(v), goal: hm(goal) })
          : t('{who}, {date}: разговор {v}, норма не задана;', { ...at, v: hm(v) }))
          + ' ' + t('разговоров {n}, из них дольше минуты {n60}.', { n: fmt(x.talks), n60: fmt(x.talks60) }) + waT
      } else {
        const [n, b] = hoursOf(p, x)
        v = n
        const hrs: number[] = []
        for (let k = p.h0; k < p.h1; k++) if ((x.hr[k] || 0) >= p.perHour) hrs.push(k)
        txt = `<b>${fmt(v)}</b>`
        tip = t('{who}, {date}: часов с работой {v} из {span}', { ...at, v, span: p.span })
          + (goal ? t(', норма {goal}', { goal: num1(goal) }) : t(', норма не задана')) + '. '
          + (hrs.length
            ? t('Засчитаны часы: {list}.', { list: hrs.map(k => `${k}:00`).join(', ') }) + ' '
            : t('Ни в одном часе не набралось {n} наборов.', { n: p.perHour }) + ' ')
          + (x.t1 != null && x.t0 != null
            ? t('Первый звонок {t0}, последний {t1}, перерыв между звонками в среднем {brk}.', { t0: hhmm(x.t0), t1: hhmm(x.t1), brk: brk(b) })
            : t('Звонков не было.'))
      }
      if (f != null) tip += ' ' + t('{why} — день всё равно в плане.', { why: why(f) })
      if (we) {
        // плана на выходной нет: зелёным — если вышел полный день, иначе без оценки
        const st = `${goal && v >= goal ? 'ok' : 'plain'} wed${d === c.today ? ' today' : ''}`
        tip = (hols.has(d)
          ? t('Праздник, отработка: цифры дня идут в «Среднее за рабочий день», плана на праздник нет.')
          : t('Выходной, отработка: цифры дня идут в «Среднее за рабочий день», плана на выходной нет.')) + ' ' + tip
        return `<td class="c ${st}" data-tip="${esc(tip)}">${txt}</td>`
      }
      let st: string = goal ? status(v / goal)[0] : 'plain'
      if (d === c.today) {
        // день идёт: зелёный — норма уже есть, красным недобор станет только завтра
        st = `${goal && v >= goal ? 'ok' : 'plain'} today`
        if (goal && v < goal) {
          tip = t('День идёт, до нормы осталось {n}.', {
            n: kind === 'dials' ? nbsp(goal - v, 'набор', 'набора', 'наборов')
              : kind === 'talk' ? hm(Math.ceil(goal - v)) : nbsp(Math.ceil(goal - v), 'час', 'часа', 'часов'),
          }) + ' ' + tip
        } else if (goal) tip = t('День идёт, норма уже выполнена.') + ' ' + tip
      }
      return `<td class="c ${st}${fail}" data-tip="${esc(tip)}">${txt}</td>`
    })
    let avg: number, ok: number, num: string
    if (kind === 'dials') { avg = s.offAvg; ok = s.offOk; num = `<b>${fmt(avg)}</b><small>${fmt(s.realAvg)}</small>` }
    else if (kind === 'talk') { avg = s.talkAvg; ok = s.talkOk; num = `<b>${hm(avg)}</b>` }
    else { avg = s.hrsAvg; ok = s.hrsOk; num = `<b>${fmt(avg)}</b>` }
    const nd = s.days
    const brkT = kind === 'hours'
      ? `<span class="av-b" data-tip="${esc(t('{who}: средний перерыв между звонками за рабочий день — {brk}. Справочный, цветом не оценивается.', { who: h.short, brk: brk(s.brkAvg) }))}">${t('перерыв')}<b>${brk(s.brkAvg)}</b></span>`
      : ''
    if (!nd) {
      cells.push('<td class="avg"><div class="av"><span class="av-m c plain"><span class="av-n"><b>—</b></span>'
        + `<span class="av-s"><span>${t('полных дней')}<br>${t('ещё нет')}</span></span></span></div></td>`)
    } else if (goal) {
      const [ast, aic] = status(avg / goal)
      const weT = s.weDone.length
        ? '. ' + t('С отработкой в выходные и праздники ({dates}): их цифры прибавлены, делится на рабочие дни.', { dates: andList(s.weDone.map(ddmm)) })
        : ''
      cells.push(`<td class="avg" data-tip="${esc(t('{who}: в среднем за {days} — {pct} нормы', { who: h.short, days: nbsp(nd, 'рабочий день', 'рабочих дня', 'рабочих дней'), pct: pct(avg / goal) }) + weT)}">`
        + `<div class="av"><span class="av-m c ${ast}"><span class="av-n">${num}</span><span class="av-s">`
        + `<span class="st ${ast}" aria-hidden="true">${aic}</span><span>${t('норма выполнена')}<br>${inDays(ok, nd)}</span>`
        + `</span></span>${brkT}</div></td>`)
    } else {
      cells.push(`<td class="avg"><div class="av"><span class="av-m c plain"><span class="av-n">${num}</span>`
        + `<span class="av-s"><span>${t('норма')}<br>${t('не задана')}</span></span></span>${brkT}</div></td>`)
    }
    const goalTxt = goal == null ? '' : kind === 'dials' ? fmt(goal) : kind === 'talk' ? hm(goal) : t('{n} из {span}', { n: num1(goal), span: p.span })
    const offTip = p.from ? ` data-tip="${esc(t('{who}: выходные — {days} с {date}, до этого — {prev}', { who: h.short, days: offLabel(p.off), date: ddmm(p.from), prev: offLabel(p.prev!) }))}"`
      : offOwn(p.off) ? ` data-tip="${esc(t('{who}: выходные — {days}', { who: h.short, days: offLabel(p.off) }))}"` : ''
    return `<tr><th class="who"${offTip}>${who}<small>${goal ? t('норма {goal}', { goal: goalTxt }) : t('без нормы')}</small></th>${cells.join('')}</tr>`
  })
  const colg = `<colgroup><col class="cw">${cols.map(d => (narrow(d) ? '<col class="we">' : hols.has(d) ? '<col class="hol">' : '<col>')).join('')}<col class="ca"></colgroup>`
  const nn = cols.filter(narrow).length
  return `<div class="scroll"><table class="heat days" style="--n:${cols.length - nn * 0.25 + hols.size * 0.4}">${colg}<thead><tr><th class="who"></th>${th.join('')}</tr></thead>`
    + `<tbody>${body.join('')}</tbody></table></div>`
}

/** Условие «часа с работой» для подписей: как задано у большинства хантеров месяца. */
function hourRuleOf(c: Ctx): { h0: number; h1: number; n: number } {
  const usual = (pick: (p: Plan) => number, dflt: number) => {
    const cnt = new Map<number, number>()
    for (const h of c.hunters) cnt.set(pick(h.p), (cnt.get(pick(h.p)) ?? 0) + 1)
    return [...cnt].sort((a, b) => b[1] - a[1])[0]?.[0] ?? dflt
  }
  return {
    h0: usual(p => p.h0, HV_DEFAULT.dayStart! / 60), h1: usual(p => p.h1, HV_DEFAULT.dayEnd! / 60),
    n: usual(p => p.perHour, HV_DEFAULT.perHour!),
  }
}

function heatLegend(c: Ctx, kind: Kind): string {
  const items: [St, string, string][] = [['ok', '✓', t('норма выполнена')], ['warn', '!', t('80–99% нормы')], ['bad', '✕', t('меньше 80%')]]
  let lg = items.map(([k, i, x]) => `<span><span class="sw ${k}"><span class="st ${k}">${i}</span></span>${x}</span>`).join('')
  lg += `<span><span class="sw off">·</span>${t('ещё не работал(-а)')}</span>`
  lg += `<span><span class="sw we">${t('вых')}</span>${t('выходной по графику хантера; если хантер работал — в клетке цифры дня: это отработка, она идёт в «Среднее»')}</span>`
  const mh = holidaysIn(c, c.r.days ?? [])
  if (mh.length) {
    lg += `<span><span class="sw we hol">${t('праздник')}</span>${t('{list}: праздник — его отмечает руководитель в нормах месяца; нерабочий день, в план и норму оклада не входит; работа в этот день — отработка', { list: mh.map(d => holText(c, d)).join('; ') })}</span>`
  }
  lg += `<span><span class="sw fail"></span>${t('сбой телефонии, день остаётся в плане')}</span>`
  if (c.hunters.length ? c.hunters.some(h => h.wdSet.has(c.today)) : c.wdSet.has(c.today)) lg += `<span><span class="sw today"></span>${t('сегодня, на текущий момент; в «Среднее» войдёт завтра')}</span>`
  const s0 = c.hunters[0]?.s
  let extra = ''
  if (kind === 'dials') {
    extra = `<p class="cellkey"><span class="ck"><b>${fmt(s0?.offAvg ?? 0)}</b><small>${fmt(s0?.realAvg ?? 0)}</small></span>`
      + t('В клетке сверху — наборы, зачтённые в план, вместе со звонками по WhatsApp. Снизу серым — сколько из них дошли до телефона клиента: без звонков, оборванных ошибкой связи. 0 — таких наборов не было.')
      + '</p>'
  }
  if (kind === 'hours') {
    extra = `<p class="cellkey"><span class="ck brk">${t('перерыв')}<b>${brk(s0?.brkAvg ?? null)}</b></span>`
      + t('Час с работой — час с {h0}:00 до {h1}:00, в котором не меньше {n} наборов. Мало часов при выполненной норме наборов значит, что наборы сделаны рывком, а остальное время простой. Перерыв — от первого звонка до последнего, делённое на число промежутков между исходящими; показан серой плиткой справа от «Среднего»: он справочный, цветом не оценивается.',
        hourRuleOf(c))
      + '</p>'
  }
  return `<div class="hl">${lg}</div>${extra}`
}

// ── записи по неделям: две строки на человека ────────────────────────────────────

/** Доходимость: пришли ÷ записали. ahead — консультации, время которых ещё не наступило. */
function heldTd(p: Plan, held: number, booked: number, ahead: number, extra = '', attrs = ''): string {
  const [st, ic] = pace(held, p.held ? p.held * booked : null, ahead)
  return `<td class="c ${st === 'na' ? 'plain' : st}${extra}"${attrs}><b class="big">${ic ? `<span class="st ${st}" aria-hidden="true">${ic}</span>` : ''}`
    + `${pct(held / booked)}</b><small>${t('{held} из {n}', { held: fmt(held), n: fmt(booked) })}</small></td>`
}

function weeksTable(c: Ctx): string {
  const W = c.weeks.length
  const wth = c.weeks.map(w => {
    const ca = w.from > c.first ? w.from : c.first
    const cb = w.to < c.last ? w.to : c.last
    const inM = (x: string) => c.first <= x && x <= c.last
    const a7 = [0, 1, 2, 3, 4, 5, 6].map(k => addDays(w.from, k))
    const d7 = a7.filter(inM)
    // неделя на стыке месяцев: в месяце не все дни чьего-то графика; число рабочих дней — если у всех одно
    const hs: { s: Sched; set: Set<string> }[] = c.hunters.length ? c.hunters.map(h => ({ s: h.p.sched, set: h.wdSet }))
      : [{ s: DEFAULT_OFF, set: c.wdSet }]
    const cross = hs.some(h => a7.some(x => !inM(x) && !isOffDay(x, h.s)))
    const fulls = [...new Set(hs.map(h => d7.filter(x => h.set.has(x)).length))]
    const full = fulls.length === 1 ? fulls[0] : null
    const hol = holidaysIn(c, d7)
    const run = ca <= c.today && c.today <= cb
    const sub = (run ? `<small class="run">${t('идёт')}</small>` : '')
      + (hol.length ? `<small>${t('праздник {dates}', { dates: andList(hol.map(ddmm)) })}</small>` : '')
      + (cross && full != null ? `<small>${t('в месяце {n}', { n: nbsp(full, 'рабочий день', 'рабочих дня', 'рабочих дней') })}</small>`
        : cross ? `<small>${t('на стыке месяцев')}</small>` : '')
    return `<th>${span2(ca, cb)}${sub}</th>`
  }).join('')
  const begun = c.weeks.filter(w => w.from <= c.today)
  const span = begun.length
    ? span2(begun[0].from > c.first ? begun[0].from : c.first, begun[begun.length - 1].to < c.last ? begun[begun.length - 1].to : c.last)
    : ''
  const cls = (st: St) => (st === 'na' ? 'plain' : st)
  const rows = c.hunters.map(h => {
    const { s, p } = h
    const who = h.short
    const r1: string[] = []
    const r2: string[] = []
    for (const w of s.weeks) {
      if (!w.works) {
        const gone = w.ca > h.end
        const txt = gone ? t('уже не работает') : t('ещё не работал(-а)')
        r1.push(`<td class="c off" data-tip="${esc(gone ? t('{who}: в эту неделю уже не работает', { who }) : t('{who}: в эту неделю ещё не работал(-а)', { who }))}">${txt}</td>`)
        r2.push('<td class="c off"></td>')
        continue
      }
      const at = { who, week: w.label }
      if (w.soon) {
        r1.push(w.fact
          ? `<td class="c now" data-tip="${esc(t('{who}, {week}: неделя ещё не началась, уже записали {n}', { ...at, n: fmt(w.fact) }))}"><b>${fmt(w.fact)}</b></td>`
          : `<td class="c now" data-tip="${esc(t('{who}, {week}: неделя ещё не началась', at))}"></td>`)
        r2.push('<td class="c now"></td>')
        continue
      }
      const go = w.done ? '' : t(' · неделя идёт')
      if (w.plan == null) {
        const none = !w.ndays && w.hol.length
          ? t('{who}, {week}: записали {n}; рабочих дней нет — праздники, плана нет', { ...at, n: fmt(w.fact) })
          : t('{who}, {week}: записали {n}, план записей не задан', { ...at, n: fmt(w.fact) })
        r1.push(`<td class="c plain" data-tip="${esc(none + go)}"><b>${fmt(w.fact)}</b></td>`)
      } else {
        const st = pace(w.fact, w.plan, w.left)
        const cut = (w.start ? t(' · план урезан по дням с выхода') : w.partial ? t(' · неделя на стыке месяцев') : '')
          + (w.hol.length ? t(' · праздник {dates}: план за {days}', { dates: andList(w.hol.map(ddmm)), days: nbsp(w.ndays, 'рабочий день', 'рабочих дня', 'рабочих дней') }) : '')
        r1.push(`<td class="c ${cls(st[0])}" data-tip="${esc(t('{who}, {week}: записали {n} из плана {plan}', { ...at, n: fmt(w.fact), plan: fmt(w.plan) }) + cut + go)}">`
          + `<b>${fmt(w.fact)}</b><span class="of">/ ${fmt(w.plan)}</span>${mark(w.plan ? w.fact / w.plan : 0, null, false, st)}</td>`)
      }
      if (!w.fact) {
        r2.push(`<td class="c na" data-tip="${esc(t('Записей нет — доходимость не считается'))}"><b>—</b><small>${t('записей нет')}</small></td>`)
        continue
      }
      const tip = t('{who}, {week}: пришли {held} из {n} записанных — {pct}', { ...at, held: fmt(w.held), n: fmt(w.fact), pct: pct(w.held / w.fact) })
        + (p.held ? t(', норма {pct}', { pct: pct(p.held) }) : t(', норма не задана'))
        + (w.ahead ? t('; ещё впереди: {n}', { n: nbsp(w.ahead, 'консультация', 'консультации', 'консультаций') }) : '') + go
      r2.push(heldTd(p, w.held, w.fact, w.ahead, '', ` data-tip="${esc(tip)}"`))
    }
    const bf = s.bookFact
    const bpl = s.bookPlan
    if (!s.begun.length) r1.push('<td class="c tot plain"><b>—</b></td>')
    else if (bpl == null) r1.push(`<td class="c tot plain"><b>${fmt(bf)}</b></td>`)
    else {
      const st = pace(bf, bpl, s.bookLeft)
      r1.push(`<td class="c tot ${cls(st[0])}"><b>${fmt(bf)}</b><span class="of">/ ${fmt(bpl)}</span>${mark(bpl ? bf / bpl : 0, null, false, st)}</td>`)
    }
    r2.push(bf ? heldTd(p, s.bookHeld, bf, s.bookAhead, ' tot') : `<td class="c tot na"><b>—</b><small>${t('записей нет')}</small></td>`)
    const plab = p.book == null ? t('план не задан')
      : p.daily ? t('план {n} в рабочий день', { n: num1(p.bookDay!) }) : t('план {n} в неделю', { n: num1(p.bookWeek!) })
    const hl = p.held ? t('доходимость, норма {pct}', { pct: pct(p.held) }) : t('доходимость, норма не задана')
    return `<tr class="r1"><th class="who" rowspan="2">${esc(who)}</th><th class="rl">${t('Записали')}<small>${plab}</small></th>`
      + `${r1.join('')}</tr><tr class="r2"><th class="rl">${t('Пришли')}<small>${hl}</small></th>`
      + `${r2.join('')}</tr><tr class="gap"><td colspan="${W + 3}"></td></tr>`
  }).join('')
  return `<div class="scroll"><table class="wk" style="--n:${W}"><colgroup><col class="cw"><col class="cr">${'<col>'.repeat(W)}<col class="ct"></colgroup>`
    + `<thead><tr><th class="who"></th><th></th>${wth}<th class="toth">${t('Итого')}<small>${span}</small></th></tr></thead>`
    + `<tbody>${rows}</tbody></table></div>`
}

// ── из чего состоят наборы ───────────────────────────────────────────────────────

type SegKey = 'talk' | 'miss' | 'self' | 'err'

function stacks(c: Ctx): { stacks: string; legend: string; errs: string } {
  const SEG: [SegKey, string, string, string][] = [
    ['talk', t('Разговор'), 'var(--seg-talk)', t('клиент ответил')],
    ['miss', t('Не ответили'), 'var(--seg-miss)', t('гудки без ответа, отклонили, номера нет')],
    ['self', t('Сброшено до ответа'), 'var(--seg-self)', t('звонок закончен до ответа клиента, в наборы не идёт')],
    ['err', t('Не дошли до клиента'), 'var(--seg-err)', t('ошибка связи или запрет оператора; в наборы идёт')],
  ]
  const rows = c.hunters.map(h => {
    const g = h.s.groups
    const sum = g.talk + g.miss + g.self + g.err
    const tot = sum || 1
    const who = h.short
    const segs = SEG.filter(([k]) => g[k]).map(([k, name, col]) =>
      `<div class="seg" style="flex:${g[k]} 0 0;background:${col}" `
      + `data-tip="${esc(t('{who}: {name} — {n} из {tot} звонков, {pct}', { who, name, n: fmt(g[k]), tot: fmt(tot), pct: pct(g[k] / tot) }))}"></div>`).join('')
    const parts = SEG.map(([k, name, col]) =>
      `<span class="sp"><span class="sp-n"><i style="background:${col}"></i>${esc(name)}</span>`
      + `<span class="sp-v"><b>${pct(g[k] / tot)}</b><small>${fmt(g[k])}</small></span></span>`).join('')
    const total = g.wa
      ? t('{n}, из них {wa} по WhatsApp', { n: nbsp(sum, 'звонок', 'звонка', 'звонков'), wa: fmt(g.wa) })
      : nbsp(sum, 'звонок', 'звонка', 'звонков')
    const aria = `${who}: ${SEG.map(([k, name]) => `${name} ${pct(g[k] / tot)}`).join(', ')}`
    return `<div class="srow"><div class="sname">${esc(who)}<small>${total}</small></div>`
      + `<div class="sbody"><div class="stack" role="img" aria-label="${esc(aria)}">${segs}</div><div class="sparts">${parts}</div></div></div>`
  }).join('')
  const legend = SEG.map(([, n, col, d]) => `<span class="lg"><span class="lg-n"><i style="background:${col}"></i><b>${n}</b></span>${d}</span>`).join('')
  const errs = c.hunters.filter(h => h.s.errN >= 200).map(h => {
    const s = h.s
    const gap = s.errGap == null ? ''
      : t(', между ними в среднем {gap}', { gap: nbsp(s.errGap, 'секунда', 'секунды', 'секунд') })
    return `<li><b>${esc(h.short)}</b>: `
      + t('{n} не дошли до клиента из-за связи на {nums}, до {top} на один номер{gap}.', {
        n: nbsp(s.errN, 'набор', 'набора', 'наборов'), nums: nbsp(s.errNums, 'номер', 'номера', 'номеров'),
        top: `${fmt(s.errTop)} ${pl(s.errTop, 'набора', 'наборов', 'наборов')}`, gap,
      })
      + ' ' + t('В план они идут: зачтено {off}, до телефона клиента дошли {real}.', { off: fmt(s.offTotal), real: fmt(s.realTotal) })
      + '</li>'
  }).join('')
  return { stacks: rows, legend, errs }
}

// ── хантер-эксперт: сам звонит и сам проводит консультации ────────────────────────

const sumDays = (m: Record<string, number> | undefined, days: string[]) => days.reduce((a, d) => a + (m?.[d] || 0), 0)
const conductTxt = (cd: [number, number] | null) => (cd ? (cd[0] === cd[1] ? String(cd[0]) : `${cd[0]}–${cd[1]}`) : null)

/** Ключ плана записей для подписей и перекраски: план бывает недельным и дневным. */
const bookKey = (p: Plan) => (p.daily ? 'book_day' : 'book_week')

function expertBlock(c: Ctx): string {
  const own = c.hunters.find(h => h.expKey)
  const X = c.experts
  if (!c.exp || !own) return ''
  const ownX = own.expKey!
  const EXP = [ownX, ...Object.keys(X).filter(x => x !== ownX)]
  const other = EXP.slice(1)
  // хантеров-экспертов бывает несколько: у каждого свои записи и нормы по ФИО
  const hun = new Map(EXP.map(x => [x, c.hunters.find(h => h.expKey === x)]))
  const pk = (x: string) => hun.get(x)?.name ?? x
  const xplans = new Map(EXP.map(x => [x, hun.get(x)?.p ?? planOf(resolvePerson(c.r.cfg, c.mk, x, {}))]))
  const xp = (x: string) => xplans.get(x)!
  const { s, p } = own
  const allDays = c.r.days ?? []
  const mdays = allDays.filter(d => d <= c.today)

  // продажи по дню оплаты: воскресенье — к своей неделе пн–сб
  const salesWeek = (x: string, i: number) => {
    const w = c.weeks[i]
    if (!w) return 0
    return allDays.filter(d => c.weeks.findIndex(v => v.from <= d && d <= addDays(v.to, 1)) === i)
      .reduce((a, d) => a + (X[x]?.sales[d] || 0), 0)
  }
  const salesTotal = (x: string) => sumDays(X[x]?.sales, allDays)
  const conv = new Map(EXP.map(x => [x, [salesTotal(x), sumDays(X[x]?.held, mdays)] as [number, number]]))
  const [cpp, ch] = conv.get(ownX)!

  const convTd = (x: string, pp: number, gh: number, done: boolean, tip: string, extra = '') => {
    const cn = (xp(x).conv || 0) / 100
    if (!gh) return `<td class="c plain${extra} conv"><b>—</b></td>`
    const r = pp / gh
    // неделя идёт: часть проведённых ещё оплатит, поэтому недобор цветом не отмечается
    const cls = cn && (done || r >= cn) ? status(r / cn)[0] : 'plain'
    const live = done ? ` data-x="${esc(pk(x))}" data-k="conv" data-v="${r.toFixed(6)}" data-n="1"` : ''
    return `<td class="c ${cls}${extra} conv"${live} data-tip="${esc(tip)}"><b>${pct(r)}</b><small>${t('{a} из {b}', { a: fmt(pp), b: fmt(gh) })}</small></td>`
  }
  const wdays = (i: number) => {
    const w = c.weeks[i]
    return [0, 1, 2, 3, 4, 5].map(k => addDays(w.from, k)).filter(d => c.first <= d && d <= c.last)
  }

  const ev = own.ev
  const nd = ev.length
  const doneDays = ev.map(d => X[ownX]?.done[d] || 0)
  const doneSum = doneDays.reduce((a, b) => a + b, 0)
  const sales = sumDays(X[ownX]?.sales, allDays.filter(d => d < c.today))
  const sweeks = nd / 5
  const doneNow = X[ownX]?.done[c.today] || 0
  const cnorm = (p.conv || 0) / 100
  const crate = ch ? cpp / ch : 0
  const settled = s.weeks.some(w => w.done)   // пока ни одна неделя не закончилась, недобор по конверсии не отмечается
  const bdays = s.bookNdays
  const bper = s.begun.length ? span2(s.begun[0].ca, s.begun[s.begun.length - 1].cb) : ''
  const toOther = other.map(x => [x, c.r.v2?.bookedTo[ownX]?.[x] || 0] as const)
  const cd = p.conduct
  const sw = p.salesWeek

  type Tile = [string, string, string, number | null, string, [St, string]?]
  const tiles: Tile[] = [
    [t('Наборов в день'), fmt(s.offAvg), p.dials ? t('план {n}', { n: fmt(p.dials) }) : t('план не задан'),
      p.dials && nd ? s.offAvg / p.dials : null, p.dials && nd ? daysOk(s.offOk, nd) : ''],
    [t('Разговора в день'), hm(s.talkAvg), p.talkMin ? t('план {n}', { n: hm(p.talkMin) }) : t('план не задан'),
      p.talkMin && nd ? s.talkAvg / p.talkMin : null, p.talkMin && nd ? daysOk(s.talkOk, nd) : ''],
    [t('Назначил(-а) в будний день'), fmt(bdays ? s.bookFact / bdays : 0),
      p.bookDay != null ? t('план {n}', { n: num1(p.bookDay) }) : t('план не задан'),
      s.bookPlan ? s.bookFact / s.bookPlan : null,
      (s.bookPlan != null
        ? t('за {span}: {f} из плана {p}', { span: bper, f: fmt(s.bookFact), p: fmt(s.bookPlan) })
        : t('за {span}: {f}', { span: bper, f: fmt(s.bookFact) }))
      + t('; за месяц — {n}', { n: fmt(s.bookMonth) })
      + (toOther.length ? t(', из них к другим экспертам: {list}', { list: toOther.map(([x, n]) => `${x} — ${fmt(n)}`).join(', ') }) : ''),
      pace(s.bookFact, s.bookPlan, s.bookLeft)],
    [t('Проведено в день'), fmt(nd ? doneSum / nd : 0), cd ? t('план {n}', { n: conductTxt(cd)! }) : t('план не задан'),
      cd && nd ? doneSum / nd / cd[0] : null,
      (cd
        ? t('за {days}: {sum} из плана {plan}; от {lo} в день — {k} из {n}', {
          days: nbsp(nd, 'будний день', 'будних дня', 'будних дней'), sum: fmt(doneSum), plan: fmt(cd[0] * nd), lo: cd[0],
          k: fmt(doneDays.filter(x => x >= cd[0]).length), n: nbsp(nd, 'дня', 'дней', 'дней'),
        })
        : t('за {days}: {sum}', { days: nbsp(nd, 'будний день', 'будних дня', 'будних дней'), sum: fmt(doneSum) }))
      + (c.wdSet.has(c.today) ? t('; сегодня — {n}', { n: fmt(doneNow) }) : '')],
    [t('Продажи в среднем за неделю'), fmt(sweeks ? sales / sweeks : 0), sw ? t('план {n}', { n: fmt(sw) }) : t('план не задан'),
      sw && sweeks ? sales / sweeks / sw : null,
      sw
        ? t('оплаты по дню, когда пришли деньги, за {days}: {n} из плана {plan}', { days: nbsp(nd, 'будний день', 'будних дня', 'будних дней'), n: fmt(sales), plan: fmt(sw * sweeks) })
        : t('оплаты по дню, когда пришли деньги, за {days}: {n}', { days: nbsp(nd, 'будний день', 'будних дня', 'будних дней'), n: fmt(sales) })],
    [t('Конверсия в продажу'), pct(crate), cnorm ? t('норма {pct}', { pct: pct(cnorm) }) : t('норма не задана'),
      cnorm && ch ? crate / cnorm : null,
      t('за месяц {n} на {h} проведённых', { n: nbsp(cpp, 'оплата', 'оплаты', 'оплат'), h: fmt(ch) })
      + (sw && cd ? t('; для {sw} продаж в неделю нужно {lo}–{hi}', { sw, lo: pct(sw / (cd[1] * 5)), hi: pct(sw / (cd[0] * 5)) }) : '')
      + (other.length
        ? t('; у других экспертов: {list}', { list: other.map(x => { const [a, b] = conv.get(x)!; return `${x} — ${pct(b ? a / b : 0)}` }).join(', ') })
        : ''),
      settled || crate >= cnorm ? undefined : ['na', '']],
  ]
  const tl = tiles.map(([a, b, cc, pc, n, st]) =>
    `<div class="tile"><div class="t-l">${esc(a)}</div><div class="t-v">${esc(b)}</div>`
    + (pc != null ? `<div class="t-p">${mark(pc, pc, false, st)}<span>${esc(cc)}</span></div>` : `<div class="t-p">${esc(cc)}</div>`)
    + `<div class="t-n">${esc(n)}</div></div>`).join('')

  // клетка «факт / план»: план — норма на день × будни недели; «Проведено» — по нижней границе
  const dayGoal = (key: string, val: number | null) => (key === 'sales_week' || key === 'book_week' ? (val || 0) / 5 : val || 0)
  const planCell = (x: string, v: number, key: string, val: number | null, n: number, left: number, o: { live?: boolean; small?: string; cls?: string }) => {
    const goal = dayGoal(key, val) * n
    const st = pace(v, goal, dayGoal(key, val) * left)[0]
    const live = o.live && n ? ` data-x="${esc(pk(x))}" data-k="${key}" data-v="${v}" data-n="${n}"` : ''
    return `<td class="c ${st === 'na' ? 'plain' : st}${o.cls ?? ''}"${live}><b>${fmt(v)}</b>`
      + `<span class="of">${goal ? `/ ${fmt(goal)}` : ''}</span>${o.small ? `<small>${o.small}</small>` : ''}</td>`
  }
  const tot = new Map(EXP.map(x => [x, { b: 0, h: 0 }]))
  let allN = 0, allLeft = 0   // будни начавшихся недель: по ним план строки «Итого»
  const rows = s.weeks.map((w, i) => {
    const wd = wdays(i)
    const run = !w.done && !w.soon
    const full = wd.filter(d => c.wdSet.has(d))   // рабочие дни: праздник план не увеличивает
    const nwd = full.length
    const gone = full.filter(d => d <= c.today).length   // у идущей недели проведённое делится на дни по сегодня
    const left = full.filter(d => d >= c.today).length
    if (!w.soon) { allN += nwd; allLeft += left }
    const tds: string[] = []
    for (const x of EXP) {
      if (tds.length) tds.push('<td class="gs"></td>')
      const me = hun.get(x)
      const gb = me ? me.s.weeks[i]?.fact ?? 0 : sumDays(X[x]?.booked, wd)
      const gh = sumDays(X[x]?.held, wd)
      const swk = salesWeek(x, i)
      const tt = tot.get(x)!
      if (!w.soon) { tt.b += gb; tt.h += gh }
      const q = xp(x)
      const cell = (v: number, key: string, val: number | null, per = nwd) => (w.soon
        ? `<td class="c now">${v ? `<b>${fmt(v)}</b>` : ''}</td>`
        : planCell(x, v, key, val, nwd, run ? left : 0, { live: w.done, small: per ? t('{n} в день', { n: fmt(v / per) }) : '' }))
      tds.push(me ? cell(gb, bookKey(q), q.book) : cell(gb, 'book_day', q.expBook))
      tds.push(cell(gh, 'conduct_day', q.conduct?.[0] ?? null, run ? gone : nwd))
      tds.push(cell(swk, 'sales_week', q.salesWeek, 0))
      if (w.soon) { tds.push('<td class="c now conv"></td>'); continue }
      tds.push(convTd(x, swk, gh, w.done && nwd > 0,
        t('{who}, неделя {week}: {n} на {h} проведённых', { who: x, week: w.label, n: nbsp(swk, 'оплата', 'оплаты', 'оплат'), h: fmt(gh) })))
    }
    return `<tr><th class="who">${w.label}${run ? `<small>${t('идёт')}</small>` : ''}</th>${tds.join('')}</tr>`
  })
  const ttd: string[] = []
  for (const x of EXP) {
    if (ttd.length) ttd.push('<td class="gs"></td>')
    const tt = tot.get(x)!
    const st = salesTotal(x)
    const q = xp(x)
    const all = (v: number, key: string, val: number | null) => planCell(x, v, key, val, allN, allLeft, { live: !allLeft, cls: ' tot' })
    ttd.push(hun.get(x) ? all(tt.b, bookKey(q), q.book) : all(tt.b, 'book_day', q.expBook),
      all(tt.h, 'conduct_day', q.conduct?.[0] ?? null), all(st, 'sales_week', q.salesWeek),
      convTd(x, st, tt.h, settled, t('{who}, за месяц: {n} на {h} проведённых', { who: x, n: nbsp(st, 'оплата', 'оплаты', 'оплат'), h: fmt(tt.h) }), ' tot'))
  }
  rows.push(`<tr class="totrow"><th class="who">${t('Итого')}<small>${bper}</small></th>${ttd.join('')}</tr>`)

  const edit = c.mgr ? `<a class="edit mgr" href="#normy">${t('✎ изменить план')}</a>` : ''
  const grp = EXP.map(x => `<th colspan="4" class="grp">${esc(x)}${hun.get(x) ? t(' — хантер и эксперт') : t(' — эксперт')}${edit}</th>`)
    .join('<th class="gs" rowspan="2"></th>')
  const sub = EXP.map(x => {
    const q = xp(x)
    const k = esc(pk(x))
    const ph = (key: string, val: string | null, unit: string, word: 'план' | 'норма' = 'план') =>
      `<small>${t(word)} <span data-plan="${k}:${key}">${val ?? (word === 'норма' ? t('не задана') : t('не задан'))}</span>`
      + `<span class="pu"${val ? '' : ' hidden'}>${unit === '%' ? '' : ' '}${unit}</span></small>`
    const isOwn = !!hun.get(x)
    const bookPh = isOwn
      ? ph(bookKey(q), q.book ? num1(q.book) : null, q.daily ? t('в день') : t('в неделю'))
      : ph('book_day', q.expBook ? num1(q.expBook) : null, t('в день'))
    return `<th>${isOwn ? t('Назначил(-а)') : t('Назначено к эксперту')}${bookPh}</th>`
      + `<th>${t('Проведено')}${ph('conduct_day', conductTxt(q.conduct), t('в день'))}</th>`
      + `<th>${t('Продажи')}${ph('sales_week', q.salesWeek ? num1(q.salesWeek) : null, t('в неделю'))}</th>`
      + `<th>${t('Конверсия')}${ph('conv', q.conv ? num1(q.conv) : null, '%', 'норма')}</th>`
  }).join('')
  const dash = (v: string | number | null) => (v == null ? '—' : String(v))
  const lead = t('Сам(-а) звонит как хантер и проводит консультации. План на будний день: {dials} наборов, {talk} разговора, {book} назначенных, {conduct} проведённых консультаций; в неделю — {sales} продаж.', {
    dials: dash(p.dials), talk: p.talkMin ? hm(p.talkMin) : '—',
    book: p.bookDay == null ? '—' : num1(p.bookDay), conduct: dash(conductTxt(cd)), sales: dash(sw),
  })
  return `<section><h2>${esc(own.short)}${t(' — хантер и эксперт')}</h2><p class="lead">${lead}</p>`
    + `<div class="tiles">${tl}</div>`
    + `<h3 class="sub3">${t('Консультации по неделям')} — ${esc(andList([ownX, ...other]))}`
    + `${c.mgr ? `<a class="edit mgr" href="#eksperty">${t('+ Добавить эксперта')}</a>` : ''}</h3>`
    + `<div class="scroll"><table class="heat exp" style="--n:${4 * EXP.length}"><colgroup><col class="cw">`
    + EXP.map(() => '<col><col><col><col>').join('<col class="gs">') + '</colgroup>'
    + `<thead><tr><th rowspan="2" class="who">${t('Неделя')}</th>${grp}</tr><tr>${sub}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
    + `<p class="note"><b>${t('Назначил(-а)')}</b> ${t('— собственные записи хантера-эксперта, к себе и к другим экспертам.')} `
    + `<b>${t('Назначено к эксперту')}</b> ${t('— записи к эксперту от всех хантеров.')} `
    + `<b>${t('Проведено')}</b> ${t('— все консультации, которые провёл эксперт, кто бы ни записал. Всё это — по дате консультации (пн–сб), «в день» — на будний день.')}</p>`
    + `<p class="note"><b>${t('Продажи')}</b> ${t('— фактические оплаты по дню, когда пришли деньги.')} `
    + `<b>${t('Конверсия')}</b> ${t('— эти же оплаты, делённые на проведённые консультации за ту же неделю или месяц. Клетка конверсии окрашена по норме эксперта (в шапке столбца).')}`
    + (c.mgr ? ` <span class="mgr">${t('План каждого эксперта задаётся в разделе')} <a href="#normy">${t('«Нормы и условия оплаты»')}</a>${t(', клетки перекрашиваются по нему.')}</span>` : '')
    + '</p></section>'
}

// ── нормы и условия оплаты: столбцы — люди раздела, строки — меры (только руководителям) ──

type Col = {
  key: string                 // ключ норм, дат и связи: ФИО хантера или имя эксперта
  label: string
  cfg: HvPersonCfg            // как задано на месяц, с запасными значениями
  p: Plan
  h: Person | null            // null — эксперт, который сам не звонит
  exp: boolean                // проводит консультации
}

function columns(c: Ctx): Col[] {
  const X = Object.keys(c.experts)
  const cols: Col[] = c.hunters.map(h => {
    const cfg = resolvePerson(c.r.cfg, c.mk, h.name, normFallback(h.card?.norm))
    return { key: h.name, label: h.short, cfg, p: h.p, h, exp: !!h.expKey }
  })
  for (const x of X) {
    if (c.hunters.some(h => h.expKey === x)) continue
    const cfg = resolvePerson(c.r.cfg, c.mk, x, {})
    cols.push({ key: x, label: x, cfg, p: planOf(cfg), h: null, exp: true })
  }
  return cols
}

const CAL = '<svg class="pk-i" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">'
  + '<rect x="1" y="2" width="12" height="11" rx="1.5" stroke="currentColor" stroke-width="1.2"/>'
  + '<path d="M4 1v2M10 1v2M1 5.5h12" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>'

/** Поле нормы — только цифры: int — целое, pct — до 100, range — число или «от–до». */
function inp(col: Col, field: string, val: string | number | null | undefined, label: string, ph: string,
  f: 'int' | 'pct' | 'range' = 'int', extra = '', td = true): string {
  const v = val == null || val === '' ? '' : esc(val)
  const x = esc(col.key)
  const h = `<input class="ni" type="text" inputmode="numeric" autocomplete="off" data-f="${f}" value="${v}" placeholder="${esc(ph)}" `
    + `aria-label="${esc(`${col.label}: ${label}`)}" data-x="${x}" data-field="${field}" data-fk="${x}|${field}"${extra}>`
  return td ? `<td>${h}</td>` : h
}

/** Мера, которой у человека нет (эксперт не звонит): поле видно, но не правится. */
function inpOff(col: Col, label: string, ph: string): string {
  return `<td><input class="ni" type="text" value="" placeholder="${esc(ph)}" aria-label="${esc(`${col.label}: ${label}`)}" disabled></td>`
}

function datePk(col: Col, d: string, role: 'start' | 'end' | 'offFrom', ph: string, label: string, extra = ''): string {
  const x = esc(col.key)
  const aria = esc(`${col.label}: ${label}`)
  return `<td><span class="pkw"><button type="button" class="ni pk pk-d" data-pick="date" data-role="${role}" data-x="${x}"${extra} `
    + `data-v="${esc(d)}" data-ph="${esc(ph)}" data-fk="${x}|${role}" aria-haspopup="dialog" aria-expanded="false" aria-label="${aria}">${CAL}`
    + `<span class="pk-t${d ? '' : ' pk-ph'}">${d ? (role === 'offFrom' ? ddmm(d) : ddmmyyyy(d)) : esc(ph)}</span></button>`
    + `<button type="button" class="pk-x" data-fk="${x}|${role}|x" aria-label="${esc(t('Очистить: {what}', { what: `${col.label}: ${label}` }))}"${d ? '' : ' hidden'}>×</button></span></td>`
}

function timePk(col: Col, v: string, kind: 'time' | 'dur', role: string, field: string, label: string, extra = ''): string {
  const x = esc(col.key)
  return `<button type="button" class="ni pk pk-tm${v ? '' : ' pk-ph'}" data-pick="${kind}" data-role="${role}" data-x="${x}" data-v="${v}" `
    + `data-field="${field}" data-fk="${x}|${field}" aria-haspopup="dialog" aria-expanded="false" aria-label="${esc(`${col.label}: ${label}`)}"${extra}>`
    + `${v || t('не задана')}</button>`
}

function money(col: Col, field: 'base' | 'per', v: number | null, label: string): string {
  const x = esc(col.key)
  return `<td><input class="ni money" type="text" inputmode="numeric" value="${v == null ? '' : fmt(v)}" placeholder="—" `
    + `aria-label="${esc(`${col.label}: ${label}`)}" data-pay="${field}" data-x="${x}" data-field="${field}" data-fk="${x}|${field}"></td>`
}

const nna = (txt: string) => `<td class="nna">${esc(txt)}</td>`

function gridName(g: string, grids: HvGrid[]): string {
  if (g === '0') return t('без бонуса')
  const gr = grids.find(x => x.id === g)
  return gr ? gr.name.trim() || t('Без названия') : t('не выбрана')
}

/** Ступень сетки — строкой таблицы: та же разметка нужна поведению, когда ступень добавляют. */
export function gridRowHtml(gid: string, title: string, i: number, from: number | null, sum: number | null): string {
  const n = i + 1
  const g = esc(gid)
  return `<tr><td><input class="ni" type="text" inputmode="numeric" autocomplete="off" value="${from ?? ''}" data-g="from" data-fk="grid|${g}|${i}|from" `
    + `aria-label="${esc(t('«{name}», ступень {n}: пришли за неделю, от', { name: title, n }))}"></td>`
    + `<td><input class="ni money" type="text" inputmode="numeric" autocomplete="off" value="${sum ? fmt(sum) : ''}" data-g="sum" data-fk="grid|${g}|${i}|sum" `
    + `aria-label="${esc(t('«{name}», ступень {n}: бонус за неделю', { name: title, n }))}"></td>`
    + `<td><button type="button" class="xbtn" aria-label="${esc(t('Убрать ступень {n}', { n }))}">×</button></td></tr>`
}

/** Карточка сетки бонуса; who — у кого выбрана. Пустая сетка показывается с одной пустой ступенью. */
export function gridCardHtml(g: HvGrid, who: string[], canDelete: boolean): string {
  const title = g.name.trim() || t('Без названия')
  const steps = g.steps.length ? g.steps : [{ from: null, sum: null }]
  const gid = esc(g.id)
  return `<div class="gridc" data-gid="${gid}"><input class="gname" type="text" maxlength="40" value="${esc(g.name)}" data-fk="grid|${gid}|name" aria-label="${esc(t('Название сетки'))}">`
    + `<div class="g-who">${esc(who.length ? t('Выбрана у: {list}', { list: who.join(', ') }) : t('Пока ни у кого не выбрана'))}</div>`
    + `<table class="gridt"><thead><tr><th>${t('Пришли за неделю, от')}</th><th>${t('Бонус за неделю, ₸')}</th><th></th></tr></thead>`
    + `<tbody>${steps.map((s, i) => gridRowHtml(g.id, title, i, s.from, s.sum)).join('')}</tbody></table>`
    + `<div class="g-f"><button type="button" class="btn sm g-add">${t('+ Ступень')}</button>`
    + `<button type="button" class="lnk g-del"${canDelete ? '' : ' hidden'}>${t('Удалить сетку')}</button></div></div>`
}

function gridCard(g: HvGrid, grids: HvGrid[], cols: Col[]): string {
  return gridCardHtml(g, cols.filter(cl => cl.h && cl.p.grid === g.id).map(cl => cl.label), grids.length >= 2)
}

/** Сетка для того, кто нормы только смотрит: без полей и кнопок. */
function rosterBlock(c: Ctx): string {
  const roster = c.r.roster ?? []
  const head = `<div id="sostav"><h3>${t('Состав хантеров')}</h3>`
    + `<p>${t('Список задаёт, с кого спрашивают нормы и кому считают зарплату. Доля ставки нужна тем, кто занят не только звонками: по ней делится месячный план записей. Хранится список в таблице маркетинга, в коде имён нет.')}</p>`
    + `<p>${t('Новый хантер появится здесь сам, под таблицей, — после первых звонков или записей. Нажмите «Добавить», затем выше заполните его столбец: нормы, первый рабочий день, оклад, ставку и сетку.')}</p>`
  const cand = (c.r.candidates ?? []).filter(x => !roster.some(h => h.name === x.name))
  const rows = roster.map(h => {
    const n = esc(h.name)
    return `<tr data-name="${n}"><td>${n}</td>`
      + `<td><input class="ni rs" type="text" inputmode="decimal" autocomplete="off" value="${esc(String(h.share).replace('.', DEC))}" `
      + `data-share="${h.share}" data-fk="roster|${n}" aria-label="${esc(`${h.name}, ${t('доля ставки')}`)}"></td>`
      + `<td class="r-act"><button type="button" class="btn sm r-drop">${t('Убрать')}</button>`
      + `<span class="r-sure" hidden><button type="button" class="btn sm danger r-yes">${t('Точно убрать')}</button>`
      + `<button type="button" class="lnk r-no">${t('Отмена')}</button></span></td></tr>`
  }).join('')
  const empty = roster.length ? '' : `<tr><td colspan="3" class="r-empty">${t('Список пуст.')}</td></tr>`
  const candH = cand.length
    ? `<div class="cand"><h4>${t('Не в списке')}</h4><p>${t('Нашлись по звонкам телефонии, блоку нормативов листа месяца и записям на консультацию. Добавить — и человек считается наравне с остальными: доля ставки ставится полной, ставки оплаты задаются ниже.')}</p>`
      + cand.map(x => {
        const tag = x.inNorms
          ? `<span class="tag">${esc(x.firstDay ? t('в нормативах, с {date}', { date: ddmm(x.firstDay) }) : t('есть в нормативах листа'))}</span>`
          : ''
        return `<div class="cand-r"><span class="cand-n">${esc(x.name)}</span><span class="cand-s">`
          + t('{dials} за {days}', { dials: nbsp(x.dials, 'набор', 'набора', 'наборов'), days: nbsp(x.days, 'день', 'дня', 'дней') })
          + (x.booked > 0 ? ` · ${t('записей {booked}', { booked: fmt(x.booked) })}` : '')
          + `</span>${tag}<button type="button" class="btn sm r-add" data-name="${esc(x.name)}">${t('Добавить')}</button></div>`
      }).join('') + '</div>'
    : ''
  return head + `<div class="rwrap"><table class="rost"><thead><tr><th>${t('Хантер')}</th><th>${t('Доля ставки')}</th><th></th></tr></thead>`
    + `<tbody>${rows}${empty}</tbody></table></div>${candH}</div>`
}

/** Эксперты: кто проводит консультации и как добавить нового. Только руководителям. */
function expertsBlock(c: Ctx): string {
  if (!c.mgr) return ''
  const own = c.r.v2?.experts ?? {}
  const all = c.r.v2?.more ?? {}
  const rows = Object.keys(c.experts).map(x => {
    const n = esc(x)
    const sheet = x in own
    return `<tr data-name="${n}"><td>${n}</td><td>${sheet ? t('есть в таблице собеседований') : t('добавлен здесь')}</td><td class="r-act">`
      + (sheet ? '' : `<button type="button" class="btn sm x-drop" data-name="${n}">${t('Убрать')}</button>`) + '</td></tr>'
  }).join('')
  const cand = Object.keys(all).filter(x => !(x in c.experts))
  const candH = cand.map(x => {
    const n = sumDays(all[x].booked, c.r.days ?? [])
    return `<div class="cand-r"><span class="cand-n">${esc(x)}</span><span class="cand-s">${t('записей {booked}', { booked: fmt(n) })}</span>`
      + `<button type="button" class="btn sm x-add" data-name="${esc(x)}">${t('Добавить')}</button></div>`
  }).join('')
  return `<div id="eksperty"><h3>${t('Эксперты')}</h3>`
    + `<p>${t('Кто проводит консультации. По ним строится таблица «Консультации по неделям» и столбцы норм выше.')}</p>`
    + `<div class="rwrap"><table class="rost"><thead><tr><th>${t('Эксперт')}</th><th>${t('Откуда')}</th><th></th></tr></thead>`
    + `<tbody>${rows || `<tr><td colspan="3" class="r-empty">${t('Список пуст.')}</td></tr>`}</tbody></table></div>`
    + `<div class="cand"><h4>${t('Как добавить эксперта')}</h4><ol class="steps">`
    + `<li>${t('В Битриксе, в карточке сделки, откройте настройки поля «На кого записано собеседование» и добавьте в список имя и фамилию.')}</li>`
    + `<li>${t('Здесь нажмите «Пересчитать» вверху страницы: имя появится ниже, рядом будет кнопка «Добавить».')}</li>`
    + `<li>${t('Заполните его столбец в нормах выше.')}</li>`
    + `<li>${t('В таблице собеседований, на листе «⚡ Кнопки», нажмите «Пересобрать лист текущего месяца» — там у эксперта появится свой блок.')}</li></ol>`
    + (candH || `<p class="r-empty">${t('Новых имён в Битриксе сейчас нет.')}</p>`) + '</div></div>'
}

/** Нормы и оплата глазами самого сотрудника: один человек, карточками, без чужих столбцов. */
function myNorms(c: Ctx): string {
  const cl = columns(c).find(x => x.key === c.r.access?.me)
  if (!cl) return ''
  const { p, h } = cl
  const d = c.r.cfg?.dates?.[cl.key]
  const n = (v: number | null | undefined) => (v == null ? '—' : fmt(v))
  const big = (a: [string, string][]) =>
    `<div class="mn-big">${a.map(([v, l]) => `<div><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('')}</div>`
  const dl = (a: ([string, string] | null)[]) => {
    const rows = a.filter(x => x !== null)
    return rows.length ? `<dl>${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''
  }
  const box = (title: string, body: string, cls = '') => `<div class="card${cls}"><h3>${esc(title)}</h3>${body}</div>`
  const cards: string[] = []

  if (h) {
    cards.push(box(t('Звонки за рабочий день'),
      big([[n(p.dials), t('наборов, с WhatsApp')], [p.talkMin ? hm(p.talkMin) : '—', t('разговора')]])
      + dl([
        [t('Рабочий день'), `${hm(p.dayStart)}–${hm(p.dayEnd)}`],
        [t('Выходные дни'), p.from
          ? t('{days} с {date}, до этого — {prev}', { days: offLabel(p.off), date: ddmm(p.from), prev: offLabel(p.prev!) })
          : offLabel(p.off)],
        p.hours ? [t('Часов с работой'), fmt(p.hours)] : null,
        [t('Час засчитывается'), t('от {n} наборов', { n: p.perHour })],
        d?.start ? [t('Первый рабочий день'), ddmmyyyy(d.start)] : null,
        d?.end ? [t('Последний рабочий день'), ddmmyyyy(d.end)] : null,
      ])))
    const pct = pos(cl.cfg.heldPct)
    // проценты целые: доля 0.55 в дробях дала бы лишнего человека при округлении вверх
    const come = p.book != null && pct != null ? Math.ceil(p.book * pct / 100) : null
    cards.push(box(p.daily ? t('Записи за рабочий день') : t('Записи на консультацию за неделю'),
      big([[n(p.book), t('записать')], [n(come), t('должны прийти')]])
      + (pct != null ? `<div class="mn-bar"><i style="width:${Math.min(100, pct)}%"></i></div>` : '')
      + dl([pct != null ? [t('Доходимость'), `${pct}%`] : null, [t('Эксперт'), t('любой')]])))
  }
  if (cl.exp && c.exp) {
    cards.push(box(t('Ваши консультации'),
      big([[p.conduct ? (p.conduct[0] === p.conduct[1] ? fmt(p.conduct[0]) : `${p.conduct[0]}–${p.conduct[1]}`) : '—', t('провести в день')],
        [n(p.salesWeek), t('продаж в неделю')]])
      + dl([
        !h && p.expBook ? [t('Назначено к вам в будний день'), fmt(p.expBook)] : null,
        p.conv ? [t('Конверсия в продажу'), `${p.conv}%`] : null,
      ])))
  }
  const cols = Math.max(2, cards.length)
  if (h) cards.push(myPay(c, p))

  return `<section id="normy"><h2>${h ? t('Ваши нормы и условия оплаты') : t('Ваши нормы')}</h2>`
    + `<p class="lead">${t('На {mon} {year} года. Их задаёт руководитель: если поменяет посреди месяца, весь месяц пересчитается по новым.', { mon: c.mon, year: c.mk.slice(0, 4) })}</p>`
    + `<div class="mn" style="--n:${cols}">${cards.join('')}</div></section>`
}

function myPay(c: Ctx, p: Plan): string {
  const grid = resolveGrids(c.r.cfg, c.mk).find(g => g.id === p.grid)
  if (!p.base && !p.per && !grid) {
    return `<div class="card mn-pay"><h3>${t('Оплата за работу хантера')}</h3>`
      + `<p class="mn-n">${t('Оклад, ставка за пришедших и бонус вам не назначены.')}</p></div>`
  }
  const steps = (grid?.steps ?? []).flatMap(x => (x.from && x.from > 0 && x.sum ? [{ from: x.from, sum: x.sum }] : []))
    .sort((a, b) => a.from - b.from)
  const max = Math.max(...steps.map(x => x.sum))
  const ladder = `<div class="lad">${steps.map((x, i) =>
    `<div><b>${fmt(x.sum)} ₸</b><i style="height:${Math.round(x.sum / max * 52)}px;opacity:${(0.4 + 0.6 * (i + 1) / steps.length).toFixed(2)}"></i>`
    + `<span>${t('от {n} человек', { n: x.from })}</span></div>`).join('')}</div>`
  const no = t('Пока не назначен.')
  const col = (k: string, sum: number | null, note: string) =>
    `<div><div class="mn-k">${k}</div><div class="mn-s">${fmt(sum || 0)} ₸</div><p class="mn-n">${note}</p></div>`
  return `<div class="card mn-pay"><h3>${t('Оплата')}</h3><div class="mn-cols">`
    + col(t('Оклад за месяц'), p.base, !p.base ? no : p.talkMin
      ? t('Полный, если в среднем за рабочий день вышло {time} разговора. Вышло меньше — оклад меньше в той же доле.', { time: hm(p.talkMin) })
      : t('Норма разговора не задана, поэтому оклад не начисляется.'))
    + col(t('За каждого, кто пришёл'), p.per, p.per ? t('На консультацию по вашей записи.') : t('Пока не назначена.'))
    + (steps.length
      ? `<div><div class="mn-k">${t('Бонус за неделю, если по вашим записям пришли')}</div>${ladder}`
        + `<p class="mn-n">${t('С понедельника по субботу. Начисляется одна ступень, самая высокая из взятых.')}</p></div>`
      : `<div><div class="mn-k">${t('Бонус за неделю')}</div><p class="mn-n">${p.grid === '0' ? t('Без бонуса') : no}</p></div>`)
    + '</div></div>'
}

function norms(c: Ctx): string {
  if (!c.mgr) return myNorms(c)
  const cols = columns(c)
  const grids = resolveGrids(c.r.cfg, c.mk)
  const accounts = c.r.accounts ?? []
  const links = c.r.links ?? {}
  const viewers = c.r.cfg?.viewers ?? null
  const dates = c.r.cfg?.dates ?? {}
  const live = (cl: Col, key: string) => (cl.exp ? ` data-live="${esc(cl.key)}:${key}"` : '')

  const visible = viewers ? accounts.filter(a => viewers.includes(a.id)) : accounts.filter(a => a.admin)
  const vis = `<div class="visbar"><span>${t('Править нормы и видеть заработок всех могут:')}</span><span id="vis-list" class="nw">`
    + (visible.length ? visible.map(a => `<span class="chip">${esc(a.name)}</span>`).join(' ') : `<span class="chip">${t('руководители')}</span>`)
    + `</span><button class="btn sm" type="button" id="vis-edit" aria-haspopup="true" aria-expanded="false"${accounts.length ? '' : ' disabled'}>${t('Изменить')}</button></div>`

  type Cell = (cl: Col) => string
  const nrow = (label: string, hint: string, fn: Cell) =>
    `<tr><th class="nl">${esc(label)}<small>${esc(hint)}</small></th>${cols.map(fn).join('')}</tr>`

  const cfgLinks = c.r.cfg?.links ?? {}
  const accCell: Cell = cl => {
    // после сохранения обёртка обновляет только cfg, поэтому ручная связь берётся оттуда, как на сервере
    const l: HvLink | undefined = cl.key in cfgLinks
      ? { account: cfgLinks[cl.key] || null, status: cfgLinks[cl.key] ? 'manual' : 'none', note: cfgLinks[cl.key] ? 'выбран вручную' : 'не выбран' }
      : links[cl.key]
    const acc = l?.account ? accounts.find(a => a.id === l.account) : undefined
    const st = !l || !l.account ? 'bad' : l.status === 'name' ? 'warn' : 'ok'
    // сервер вставляет имя прямо в заметку — для перевода его надо вынуть
    const many = l?.note?.match(/^(?:несколько аккаунтов|два аккаунта) «(.+)» — выберите$/)
    const two = l?.note?.startsWith('два ')
    const note = l?.status === 'name' ? t('совпало только имя — проверьте')
      : many ? t(two ? 'два аккаунта «{name}» — выберите' : 'несколько аккаунтов «{name}» — выберите', { name: many[1] })
      : l?.note ? t(l.note) : t('не выбран')
    const x = esc(cl.key)
    return `<td><button type="button" class="dd acc" data-x="${x}" data-acc="${esc(l?.account ?? '')}" data-fk="${x}|acc" aria-haspopup="listbox" aria-expanded="false" `
      + `aria-label="${esc(`${cl.label}: ${t('аккаунт в TaskHub')}`)}"><span class="acc-n">${esc(acc?.name ?? t('не выбран'))}</span></button>`
      + `<span class="acc-s" data-x="${x}"><span class="st ${st}" aria-hidden="true">${status(st === 'ok' ? 1 : st === 'warn' ? 0.9 : 0)[1]}</span>`
      + `<span>${esc(note)}</span></span></td>`
  }
  const calls = (field: 'hours' | 'perHour', label: string): Cell => cl =>
    cl.h ? inp(cl, field, cl.cfg[field], label, t('не задана')) : inpOff(cl, label, t('не звонит'))
  const expLive = (field: 'expBook' | 'conduct' | 'salesWeek' | 'conv', key: string, label: string): Cell => cl =>
    inp(cl, field, cl.cfg[field], label, t('не задан'), field === 'conduct' ? 'range' : field === 'conv' ? 'pct' : 'int', live(cl, key))
  const hunterOnly = (fn: Cell): Cell => cl => (cl.h ? fn(cl) : nna(t('не хантер')))

  const bookCell: Cell = cl => {
    const label = t('план записей')
    if (!cl.h) return inpOff(cl, label, t('не задан'))
    const daily = cl.p.daily
    const key = daily ? 'book_day' : 'book_week'
    const x = esc(cl.key)
    return '<td><span class="bwrap">'
      + inp(cl, 'book', cl.cfg.book, label, t('не задан'), 'int', `${live(cl, key)} data-book="${x}" data-unit="${daily ? 'day' : 'week'}"`, false)
      + `<span class="segc" role="group" aria-label="${esc(`${cl.label}: ${t('план записей — за что')}`)}" data-pay="bunit" data-x="${x}" data-pw="${cl.p.perWeek}">`
      + ([['week', t('в неделю')], ['day', t('в день')]] as const).map(([v, tx]) =>
        `<button type="button" data-v="${v}" data-fk="${x}|bookUnit|${v}" aria-pressed="${(v === 'day') === daily}">${tx}</button>`).join('')
      + '</span></span></td>'
  }
  // с какой даты действует график месяца: выбрать можно только день этого месяца
  const offFromCell: Cell = cl => {
    if (!cl.h) return nna(t('не звонит'))
    const d = c.r.cfg?.months[c.mk]?.people?.[cl.key]?.offFrom || ''
    return datePk(cl, d, 'offFrom', t('С 1-го числа'), t('график действует с'), ` data-min="${c.first}" data-max="${c.last}"`)
  }
  const offCell: Cell = cl => {
    if (!cl.h) return nna(t('не звонит'))
    const x = esc(cl.key)
    const off = cl.p.off
    return `<td><button type="button" class="dd offd" data-x="${x}" data-label="${esc(cl.label)}" data-off="${off.join(',')}" data-fk="${x}|off" `
      + `aria-haspopup="dialog" aria-expanded="false" aria-label="${esc(`${cl.label}: ${t('выходные дни')}`)}">`
      + `<span class="offd-n">${esc(offLabel(off))}</span></button></td>`
  }
  const workDay: Cell = cl => {
    if (!cl.h) return nna(t('не звонит'))
    return `<td><span class="tmw">${timePk(cl, hm(cl.p.dayStart), 'time', 'from', 'dayStart', t('рабочий день, с'))}`
      + `<span aria-hidden="true">–</span>${timePk(cl, hm(cl.p.dayEnd), 'time', 'to', 'dayEnd', t('рабочий день, до'))}</span></td>`
  }
  const gsel: Cell = cl => {
    const g = cl.p.grid
    const x = esc(cl.key)
    return `<td><button type="button" class="dd gsel${g ? '' : ' none'}" data-pay="grid" data-x="${x}" data-label="${esc(cl.label)}" data-g="${esc(g)}" data-fk="${x}|grid" `
      + `aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(`${cl.label}: ${t('сетка бонуса за неделю')}`)}">`
      + `<span class="gsel-n">${esc(gridName(g, grids))}</span></button></td>`
  }

  const money2 = (field: 'base' | 'per', label: string): Cell => hunterOnly(cl => {
    const v = cl.p[field]
    return money(cl, field, v, label)
  })
  const date2 = (role: 'start' | 'end', ph: string, label: string): Cell => cl => {
    const d = dates[cl.key]?.[role] || ''
    return datePk(cl, d, role, ph, label)
  }

  const groups: [string, string, string[]][] = [
    ['acc', t('Аккаунт'), [
      nrow(t('Аккаунт в TaskHub'), t('чей столбец: человек видит свой заработок'), accCell)]],
    ['calls', t('Звонки'), [
      nrow(t('Наборов в рабочий день'), t('зачтённых, с WhatsApp'), cl => (cl.h
        ? inp(cl, 'dials', cl.cfg.dials, t('наборов в рабочий день'), t('не задана'), 'int', ` data-pay="dials"`)
        : inpOff(cl, t('наборов в рабочий день'), t('не звонит')))),
      nrow(t('Разговор в рабочий день'), t('часы и минуты; от него считается оклад'), cl => {
        if (!cl.h) return nna(t('не звонит'))
        const v = cl.p.talkMin ? hm(cl.p.talkMin) : ''
        return `<td>${timePk(cl, v, 'dur', 'talk', 'talkMin', t('разговор в рабочий день'), ' data-pay="talk"')}</td>`
      }),
      nrow(t('Часов с работой'), t('за рабочий день'), calls('hours', t('часов с работой'))),
      nrow(t('Наборов, чтобы час засчитался'), t('порог в час'), calls('perHour', t('наборов, чтобы час засчитался'))),
      nrow(t('Рабочий день'), t('с — до'), workDay),
      nrow(t('Выходные дни'), t('дни недели без плана; работа в них — отработка'), offCell),
      nrow(t('График действует с'), t('с этого дня — выходные выше, до него — как в прошлом месяце'), offFromCell),
      nrow(t('Первый рабочий день'), t('с этого месяца человек в разделе; средние — с этого дня, норма для оклада — за весь месяц'),
        date2('start', t('С 1-го числа'), t('первый рабочий день'))),
      nrow(t('Последний рабочий день'), t('со следующего месяца человека в разделе нет; средние — по этот день, норма для оклада — за весь месяц'),
        date2('end', t('Работает'), t('последний рабочий день')))]],
    ['book', t('Записи на консультацию'), [
      nrow(t('План записей'), t('сколько записал к любому эксперту — в неделю или в рабочий день'), bookCell),
      nrow(t('Доходимость'), t('пришли из записанных, %'), cl => (cl.h
        ? inp(cl, 'heldPct', cl.cfg.heldPct, t('доходимость'), t('не задана'), 'pct')
        : inpOff(cl, t('доходимость'), t('не задана'))))]],
    ...(c.exp ? [['exp', t('Консультации — для того, кто их проводит'), [
      nrow(t('Назначено к эксперту в будний день'), t('записи к нему от всех хантеров'), cl => (cl.h
        ? nna(t('свои записи — в строке «План записей»'))
        : expLive('expBook', 'book_day', t('назначено к эксперту в будний день'))(cl))),
      nrow(t('Проведено в будний день'), t('одно число или «от–до»'), expLive('conduct', 'conduct_day', t('проведено в будний день'))),
      nrow(t('Продаж в неделю'), t('оплат'), expLive('salesWeek', 'sales_week', t('продаж в неделю'))),
      nrow(t('Конверсия в продажу'), t('оплат от проведённых, %'), expLive('conv', 'conv', t('конверсия в продажу')))]] as [string, string, string[]]] : []),
    ['pay', t('Оплата хантера, тенге'), [
      nrow(t('Оклад за месяц'), t('полный — при норме разговора за все рабочие дни месяца; у нового 0, пока не впишут'),
        money2('base', t('оклад за месяц'))),
      nrow(t('За каждого, кто пришёл'), t('на консультацию по записи хантера'),
        money2('per', t('за каждого, кто пришёл'))),
      nrow(t('Сетка бонуса за неделю'), t('сетки — под таблицей; новому выбирают вручную'), hunterOnly(gsel))]],
  ]
  const nrows: string[] = []
  for (const [gid, title, rows] of groups) {
    nrows.push(`<tr class="ng"><th colspan="${cols.length + 1}"><button type="button" class="ngb" data-g="${gid}" aria-expanded="true">`
      + `${esc(title)}<small>${nbsp(rows.length, 'строка', 'строки', 'строк')}</small></button></th></tr>`)
    nrows.push(...rows)
  }
  const head = cols.map(cl => `<th>${esc(cl.label)}<small>${cl.h ? (cl.exp ? t('хантер и эксперт') : t('хантер')) : t('эксперт')}</small></th>`).join('')
  const table = `<div class="nwrap"><table class="norms"><thead><tr><th class="nl"></th>${head}</tr></thead><tbody>${nrows.join('')}</tbody></table></div>`
  const gridLead = `<p>${t('Сколько записанных хантером пришли на консультацию за неделю, с понедельника по субботу, и бонус за эту неделю. Неделя на стыке месяцев делится по границе месяца: каждый месяц считает только свои дни. Засчитывается одна ступень — самая высокая из взятых. Какая сетка у хантера, выбирается в строке «Сетка бонуса за неделю» выше.')}</p>`
  const gridH = `<div id="grids"><h3>${t('Сетки бонуса за неделю')}</h3>${gridLead}`
      + `<div class="grids">${grids.map(g => gridCard(g, grids, cols)).join('')}</div>`
      + `<button type="button" class="btn sm" id="grid-new">${t('+ Новая сетка')}</button></div>`
  return `<section id="normy"><h2>${t('Нормы и условия оплаты')}</h2>${vis}`
    + `<p class="lead">${t('Все планы и ставки задаются здесь, по каждому человеку. По ним окрашиваются клетки страницы и считается заработок. Пустое поле — норма не задана: по ней ничего не окрашивается и не начисляется. Группу строк можно свернуть щелчком по её названию.')}</p>`
    + `<p class="lead"><b>${t('Нормы задаются на месяц.')}</b> ${t('Поменяли посреди месяца — новая норма действует на весь этот месяц: клетки, недели и оклад пересчитываются. Прошлые месяцы остаются по своим нормам. Следующий месяц начинается с норм последнего, пока их не поменяют.')}</p>`
    + holBlock(c) + table + gridH + rosterBlock(c) + expertsBlock(c) + '</section>'
}

/**
 * Праздники месяца ставят руководители сами: календарь РК только подсказывает, что добавить.
 * Отмеченный день — нерабочий у всех: он уходит из нормы оклада, планов недели и месяца того, у кого он рабочий по графику.
 */
function holBlock(c: Ctx): string {
  const days = new Set(c.r.days ?? [])
  const set = Object.keys(c.hol).filter(d => days.has(d)).sort()
  const chips = set.map(d => `<span class="chip hol-c">${esc(holText(c, d))}<button type="button" class="hol-x" data-hol-del="${d}" `
    + `aria-label="${esc(t('Убрать праздник {date}', { date: ddmm(d) }))}">×</button></span>`)
  const sug = rkHolidays(c.mk).filter(o => !(o.date in c.hol))
  const sugB = sug.map(o => `<button type="button" class="btn sm hol-sug" data-hol-add="${o.date}" data-hol-name="${esc(o.name)}"`
    + (o.from ? ` title="${esc(t('Перенесённый выходной: {name} {from} пришёлся на выходной', { name: t(o.name), from: ddmm(o.from) }))}"` : '')
    + `>${esc(t('+ {date} {name}', { date: ddmm(o.date), name: t(o.name) }))}</button>`)
  return `<div id="hol" class="holbar">`
    + `<div class="visbar"><span>${t('Праздники месяца:')}</span><span id="hol-list" class="nw">`
    + (chips.length ? chips.join(' ') : `<span class="chip none">${t('не отмечены')}</span>`) + '</span>'
    + `<span class="hol-n">${t('Праздник — нерабочий день: в норму оклада и планы не входит. Рабочих дней в месяце при выходных в сб и вс — {n}.', { n: c.weekdays.length })}</span></div>`
    + `<div class="visbar">${sug.length ? `<span>${t('По календарю РК:')}</span>${sugB.join('')}` : ''}`
    + `<button type="button" class="btn sm" id="hol-other" aria-haspopup="dialog" aria-expanded="false">${t('+ Другой день')}</button></div>`
    + '</div>'
}

// ── заработок за месяц: оклад от разговора, ставка за пришедших, сетка недели ──────

/** Ступень сетки: засчитывается одна — самая высокая из взятых. */
function stepOf(n: number, g: HvGrid | undefined): number {
  let s = 0
  for (const x of g?.steps ?? []) if (x.from && x.from > 0 && n >= x.from && (x.sum || 0) > s) s = x.sum || 0
  return s
}

function pmRow(key: string, label: string, factT: string, planT: string, p: number): string {
  return `<div class="pm"><div class="pm-h"><span>${esc(label)}</span><span class="nw"><b data-o="${key}f">${factT}</b> ${t('из')} `
    + `<span data-o="${key}p">${planT}</span> <span data-o="${key}m">${mark(p)}</span></span></div>`
    + `<div class="track"><div class="fill ${status(p)[0]}" data-o="${key}w" style="width:${barWidth(p)}%"></div><div class="tick"></div></div></div>`
}

const sdiffTxt = (d: number) => (d === 0 ? t('Совпадает с окладом здесь')
  : d > 0 ? t('Здесь на {sum} ₸ больше', { sum: fmt(Math.abs(d)) }) : t('Здесь на {sum} ₸ меньше', { sum: fmt(Math.abs(d)) }))

function earnCard(c: Ctx, h: Person, grids: HvGrid[]): string {
  const { p, s } = h
  const sp = c.r.v2?.sheetPay?.[h.name]
  const base = p.base || 0                // 0 и пусто — оклад не вписан
  const per = p.per || 0
  const gid = p.grid
  const grid = gid && gid !== '0' ? grids.find(g => g.id === gid) : undefined
  const wd = s.weekendDays
  const dall = h.wd.length                // норма оклада — за все его рабочие дни месяца по графику (без праздников), и в месяц прихода
  const planM = (p.talkMin || 0) * dall
  const mhol = holidaysIn(c, c.r.days ?? [], p.sched)
  const talk = s.talkTotal
  const share = planM ? Math.min(1, talk / planM) : 0
  const dplanM = (p.dials || 0) * dall
  const dfact = s.offTotal
  const okl = Math.round(base * share)
  const wks = s.weeks.map(w => [w.label, w.held, !w.done && !w.soon] as const)
  const held = wks.reduce((a, w) => a + w[1], 0)
  const bon = wks.reduce((a, w) => a + stepOf(w[1], grid), 0)
  const total = okl + held * per + bon
  const own = !base && !per && gid === '0'
  const bonT = gid ? fmt(bon) : '—'
  const gnote = grid ? t('По сетке «{name}»', { name: grid.name.trim() || t('Без названия') })
    : gid === '0' ? t('Без бонуса') : t('Сетка не выбрана — выберите в «Нормах и условиях оплаты»')
  const wrows = wks.map(([lbl, n, now]) => {
    const st = stepOf(n, grid)
    return `<tr${st ? ' class="got"' : ''}><td>${lbl}${now ? ` · ${t('идёт')}` : ''}</td>`
      + `<td>${nbsp(n, 'пришёл', 'пришли', 'пришли')}</td><td data-o="wb">${st ? fmt(st) : '—'}</td></tr>`
  }).join('')

  // сверка с листом месяца звонков: там «К выплате» — только оклад, разговор — телефония и WhatsApp
  let cmp = ''
  if (c.mgr && sp) {
    if (own && sp.hasPayRow && sp.pay == null) {
      cmp = `<div class="pay-cmp mgr"><div class="pay-cr"><span>${t('В листе отдела «К выплате»')}</span><b>—</b></div>`
        + `<div class="pay-cd">${t('Как здесь: своя схема, по общей формуле не считается')}</div></div>`
    } else if (sp.pay != null) {
      const waM = s.wa[1]
      const why: string[] = []
      if (own) {
        why.push(t('своя схема оплаты, а лист считает по общей: оклад {base}, норма разговора {plan} за месяц',
          { base: fmt(sp.base || 0), plan: hm(sp.plan || 0) }))
      } else {
        if (!sp.wa && waM && Math.abs(sp.fact - (talk - waM)) < 1) {
          why.push(t('WhatsApp там не считается: разговор {a} вместо {b}', { a: hm(talk - waM), b: hm(talk) })
            + (talk - waM >= planM ? t(' — норма выполнена и без него') : ''))
        } else if (Math.abs(sp.fact - talk) >= 1) {
          why.push(t('разговор там {a} вместо {b}', { a: hm(sp.fact), b: hm(talk) }))
        }
        if (sp.base != null && sp.base !== base) why.push(t('оклад там {a} вместо {b}', { a: fmt(sp.base), b: fmt(base) }))
        if (sp.plan && Math.round(sp.plan) !== Math.round(planM)) {
          why.push(t('норма разговора там {a} вместо {b}', { a: hm(sp.plan), b: hm(planM) })
            + (sp.days && sp.days !== dall && (offOwn(p.off) || (p.prev && offOwn(p.prev)))
              ? t(': лист считает {a} — по графику с выходными в сб и вс', { a: nbsp(sp.days, 'рабочий день', 'рабочих дня', 'рабочих дней') })
              : sp.days && sp.days !== dall && mhol.length
                ? t(': лист считает {a}, праздник {dates} не вычтен', { a: nbsp(sp.days, 'рабочий день', 'рабочих дня', 'рабочих дней'), dates: andList(mhol.map(ddmm)) })
                : ''))
        }
      }
      cmp = `<div class="pay-cmp mgr" data-sheet="${sp.pay}"><div class="pay-cr"><span>${t('В листе отдела «К выплате»')}</span><b>${fmt(sp.pay)}</b></div>`
        + `<div class="pay-cd no-own" data-o="sdiff">${sdiffTxt(okl - sp.pay)}</div>`
        + (why.length ? `<div class="pay-cd">${t('Чем лист отличается:')}</div><ul>${why.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : '')
        + '</div>'
    }
  }
  const mgrNotes = c.mgr
    ? `<div class="pay-n mgr no-own"><span data-o="base">${base ? fmt(base) : '—'}</span> × <span data-o="share">${pct(share)}</span> `
      + `${t('нормы разговора. Считается только от разговора, наборы на сумму не влияют. Видят руководители.')}</div>`
      + `<div class="pay-n mgr no-own nobase" data-o="nobase"${base ? ' hidden' : ''}><b>${t('Оклад не вписан:')}</b> `
      + `${t('у нового хантера сумма не подставляется — «—», пока её не впишут в «Нормах и условиях оплаты».')}</div>`
    : ''
  const weeksJ = esc(JSON.stringify(wks.map(([lbl, n]) => [lbl, n])))
  return `<article class="card${own ? ' own' : ''}" data-x="${esc(h.name)}" data-talk="${talk.toFixed(6)}" data-dials="${Math.round(dfact)}" `
    + `data-dall="${dall}" data-weeks="${weeksJ}">`
    + `<div class="card-h"><h3>${esc(h.short)}</h3></div>`
    + `<div class="m-l" style="margin-top:4px">${t('Заработок за {mon}', { mon: c.mon })}</div>`
    + `<div class="pay-own">${t('Своя схема оплаты — здесь не считается. Ниже — план и факт работы за месяц.')}</div>`
    + `<div class="pay-b"><div class="pay-r"><span class="pay-k"><span class="pay-i" aria-hidden="true">1</span>`
    + `<span class="no-own">${t('Оклад')}</span><span class="if-own">${t('План и факт за месяц')}</span></span>`
    + `<b class="no-own" data-o="okl">${base ? fmt(okl) : '—'}</b></div>`
    + pmRow('d', t('Наборы за месяц'), fmt(dfact), fmt(dplanM), dplanM ? dfact / dplanM : 0)
    + pmRow('t', t('Разговор за месяц'), hm(talk), hm(planM), planM ? talk / planM : 0)
    + `<div class="pay-n">${t('Норма — {n}.', { n: nbsp(dall, 'рабочий день', 'рабочих дня', 'рабочих дней') })} `
    + (mhol.length ? t(mhol.length > 1 ? 'Праздники {dates} в норму не входят.' : 'Праздник {dates} в норму не входит.', { dates: andList(mhol.map(ddmm)) }) + ' ' : '')
    + (wd
      ? t('В факт вошли и звонки в выходные: {n}.', { n: nbsp(wd, 'день', 'дня', 'дней') })
      : t('Звонки в выходные тоже идут в факт, за {mon} их не было.', { mon: c.mon }))
    + `</div>${mgrNotes}${cmp}</div>`
    + `<div class="pay-b no-own"><div class="pay-r"><span class="pay-k"><span class="pay-i" aria-hidden="true">2</span>`
    + `${t('За пришедших на консультацию')}</span><b data-o="hp">${fmt(held * per)}</b></div>`
    + `<div class="pay-n"><span data-o="held">${fmt(held)}</span> ${pl(held, 'пришёл', 'пришли', 'пришли')} × `
    + `<span data-o="per">${fmt(per)}</span> ₸</div></div>`
    + `<div class="pay-b no-own"><div class="pay-r"><span class="pay-k"><span class="pay-i" aria-hidden="true">3</span>`
    + `${t('Бонус за план недели')}</span><b data-o="bon">${bonT}</b></div>`
    + `<div class="pay-n${gid ? '' : ' nobase'}" data-o="gname">${esc(gnote)}</div>`
    + `<table class="pwk"><tbody>${wrows}</tbody></table></div>`
    + `<div class="pay-sum no-own"><div class="pay-r"><span>${t('Итого за {mon}', { mon: c.mon })}</span>`
    + `<b><span data-o="total">${fmt(total)}</span> ₸</b></div>`
    + `<div class="pay-n"><span data-o="s1">${base ? fmt(okl) : '—'}</span> + <span data-o="s2">${fmt(held * per)}</span> + `
    + `<span data-o="s3">${bonT}</span></div></div></article>`
}

function earn(c: Ctx): string {
  const grids = resolveGrids(c.r.cfg, c.mk)
  const me = c.r.access?.me ?? null
  const shown = c.mgr ? c.hunters : c.hunters.filter(h => h.name === me)
  // связан, но не хантер (эксперт): заработка по этой схеме у него нет — раздела тоже
  if (!c.mgr && me && !shown.length) return ''
  const cuts: string[] = []
  for (const w of c.weeks) {
    const ca = w.from > c.first ? w.from : c.first
    const cb = w.to < c.last ? w.to : c.last
    if (ca === w.from && cb === w.to) continue
    const part = ca === cb ? `${t(WDN[wday(ca)])} ${ddmm(ca)}` : t('дни {span}', { span: `${ddmm(ca)}–${ddmm(cb)}` })
    cuts.push(t('от недели {week} — только {part}', { week: `${ddmm(w.from)}–${ddmm(w.to)}`, part }))
  }
  const note = t('В заработок за месяц идут только его дни: неделя на стыке месяцев делится по границе месяца')
    + (cuts.length
      ? t(', остальные её дни уходят в соседний месяц. За {mon}: {list}.', { mon: c.mon, list: cuts.join('; ') })
      : '.')
  const empty = shown.length ? ''
    : `<div class="empty" id="earn-empty">${c.mgr
      ? t('В составе этого месяца нет хантеров.')
      : t('Ваш аккаунт ещё не связан с сотрудником CRM, поэтому заработок не показан. Связь задаёт руководитель в разделе «Нормы и условия оплаты».')}</div>`
  return `<section id="zarabotok"><h2 id="earn-h">${c.mgr ? t('Заработок за {mon}', { mon: c.mon }) : t('Ваш заработок за {mon}', { mon: c.mon })}</h2>`
    + `<p class="lead">${c.mgr
      ? `<span class="mgr">${t('Все карточки видят те, кто правит «Нормы и условия оплаты»; хантер видит только свою. Оклад считается только от разговора за месяц: наборы показаны рядом как план и факт работы, на сумму они не влияют.')} </span>`
      : ''}${t('В карточке — оклад и план с фактом за месяц по наборам и разговору, ставка за каждого записанного родителя, который пришёл на консультацию, и бонус за план недели по сетке.')}</p>`
    + `<div class="cards earn">${shown.map(h => earnCard(c, h, grids)).join('')}</div>${empty}`
    + `<p class="note">${note}</p></section>`
}

// ── как считалось ─────────────────────────────────────────────────────────────────

function method(c: Ctx): string {
  const zap = c.hunters.filter(h => h.s.fromZap).map(h => h.short)
  const zapli = zap.length
    ? t('. Для {list} строк в «Итогах» нет — записи и пришедшие взяты из листа месяца той же таблицы (блок «Итоги недели · по хантерам»), предоплаты — отметки 💵 в «⚙ Записи»', { list: zap.join(', ') })
    : ''
  const fails = Object.entries(c.fails).sort(([a], [b]) => a.localeCompare(b)).map(([d, w]) => `${ddmm(d)} — ${failWhy(w)}`).join('; ')
  const wa = c.hunters.filter(h => h.s.wa[0]).map(h =>
    t('{who} — {n}, разговор {time}', { who: h.short, n: nbsp(h.s.wa[0], 'звонок', 'звонка', 'звонков'), time: hm(h.s.wa[1]) })).join('; ')
  const hourRule = t('час с {h0}:00 до {h1}:00, в котором не меньше {n} наборов (у каждого человека свои значения)', hourRuleOf(c))
  const items = [
    t('Звонки — записи телефонии из таблицы звонков; записи, пришедшие и предоплаты — «Итоги» таблицы собеседований, раздел «По хантерам»{zap}.', { zap: zapli }),
    t('Набор — исходящий звонок или принятый входящий, из которых вычтены сброшенные самим сотрудником до ответа, плюс звонки по WhatsApp. Вторая цифра в клетке — сколько из них дошли до телефона клиента: без звонков, оборванных ошибкой связи, кодом оператора или запретом.'),
    t('Наборы, разговор и часы в карточке — по вчерашний день включительно: сегодняшний день не входит ни в план, ни в факт, пока не закончится. Норма — за прошедшие рабочие дни (будни без праздников), с первого рабочего дня человека. Работа в выходной или праздник — отработка: её цифры прибавляются к рабочим дням, а делится всё на их число; плана на выходные и праздники нет. Сегодняшние цифры — в таблицах по дням.'),
    t('День сбоя телефонии остаётся в плане и в оценке: недобор хантер добирает в другие дни. В этом месяце: {list}.', { list: fails || t('нет') }),
    t('Записи и доходимость — на текущий момент, по тем же числам, что таблица собеседований: идущая неделя считается целиком, вместе с записями на её оставшиеся дни. Пока неделя идёт, цвет показывает отставание только за прошедшие дни, а консультации, время которых ещё не наступило, не портят доходимость.'),
    t('Неделя записей — по дате консультации, с понедельника по субботу, как в «Итогах». Первая неделя новенького урезает план по дням с выхода.'),
    t('Звонки по WhatsApp телефония не видит, их вносят руками. Они идут в факт: в наборы, в разговоры и в их минуты. Время звонка у них не записывается, поэтому в часы с работой и в перерыв они не попадают. Строка листа месяца «Наборы без сброса» WhatsApp не включает, поэтому наборы на странице больше неё. В этом месяце: {list}.', { list: wa || t('нет') }),
    t('Заработок — оклад, умноженный на долю нормы разговора за месяц (не больше 100%; разговор вместе с WhatsApp), плюс ставка за каждого, кто пришёл на консультацию по записи хантера, плюс бонус по сетке за каждую неделю. Норма месяца — дневная норма, умноженная на все рабочие дни месяца: будни без праздников, отмеченных в нормах месяца, и у новенького тоже. В заработок за месяц идут только его дни: неделя на стыке месяцев делится по границе месяца. Наборы в карточке — план и факт работы, на сумму не влияют.'),
    t('Оклад сверяется с листом месяца таблицы звонков (блок «План и факт», строка «К выплате» — там только оклад). Формула та же, разговор — исходящие, принятые входящие и WhatsApp, как там. Если суммы разойдутся, руководитель видит в карточке обе и причину: другой разговор, другой оклад или другая норма.'),
    t('Час с работой — {rule}: исходящих без сброса и принятых входящих. Перерыв — время от первого звонка до последнего, делённое на число промежутков между исходящими; за неделю и месяц — среднее по дням. Так считает лист месяца.', { rule: hourRule }),
  ]
  return `<section><h2>${t('Как считалось')}</h2><ul class="method">${items.map(x => `<li>${esc(x)}</li>`).join('')}</ul></section>`
}

// ── страница ───────────────────────────────────────────────────────────────────────

function main(c: Ctx): string {
  const note = c.r.note ?? ''
  const body = c.mgr
    ? `<textarea class="note-in" data-fk="note" rows="4" aria-label="${esc(t('Главное'))}" `
      + `placeholder="${esc(t('Что важно знать про этот месяц: кто вытащил план, где провалились, что меняем.'))}">${esc(note)}</textarea>`
    : note.trim()
      ? `<div class="note-tx">${esc(note)}</div>`
      : `<div class="note-tx empty">${t('Выводов за этот месяц пока нет.')}</div>`
  return `<section><h2>${t('Главное')}</h2><p class="lead">${t('Выводы за месяц — пишутся руками и сохраняются вместе с месяцем.')}</p>${body}</section>`
}

// ── «Конверсия в запись: новые лиды и база» ─────────────────────────────────────────
// Новые лиды — поток: записи новых лидов за период ÷ полученные лиды за тот же период, каждое по своей дате, норма.
// База — от обзвона: скольким людям из базы хантер впервые позвонил и скольких из них записал; запись идёт
// в неделю и месяц первого звонка, поэтому числитель — часть знаменателя. Нормы у базы нет.

const NB_NORM = 30   // %, новые лиды
const NB_MIN = 10    // меньше 10 лидов за неделю — процент не оцениваем
const MONTHS_IN = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре']
const NB_GROUPS: Record<NbGroup, [string, string]> = {
  new: ['Новые лиды', 'лид создан меньше месяца назад'],
  base: ['База', 'лиды старше месяца и номера без лида'],
}

/** Доля целым процентом; ненулевая доля меньше половины процента — «<1%», а не «0%». Текст, не HTML. */
function pc2(a: number, b: number): string {
  if (!b) return '—'
  const p = Math.round(a / b * 100)
  return a && !p ? '<1%' : `${p}%`
}
const pcH = (a: number, b: number) => esc(pc2(a, b))
const pw2 = (a: number, b: number) => (b ? Math.round(a / b * 1000) / 10 : 0)

/** Шкала та же, что у всей страницы, но по показанному целому проценту. */
function nbStatus(bk: number, base: number): [St, string] {
  return base < NB_MIN ? ['na', ''] : status(Math.round(bk / base * 100) / NB_NORM)
}

/** judged = false — процент без оценки: база и неделя, которая ещё идёт. */
function nbMark(bk: number, base: number, judged = true, big = false): [string, St] {
  const [st, ic]: [St, string] = judged ? nbStatus(bk, base) : ['na', '']
  const badge = ic ? `<span class="st ${st}" aria-hidden="true">${ic}</span>` : ''
  return [`<span class="pc${big ? ' big' : ''}">${badge}${pcH(bk, base)}</span>`, st]
}

/** Глагол по полу хантера; пол неизвестен — «обзвонил(-а)». */
const gv = (g: NbGender, f: string, m: string, n: string) => t(g === 'f' ? f : g === 'm' ? m : n)

const CONS_RE = /[бвгджзклмнпрстфхцчшщ]$/i
/** Родительный падеж имени для «у …». Пол неизвестен — имя как есть. */
function genOf(name: string, g: NbGender): string {
  if (LOCALE === 'en' || !g) return name
  const last = name.slice(-1)
  const stem = name.slice(0, -1)
  const hush = /[гкхжшщч]$/i.test(stem)
  if (last === 'я') return `${stem}и`
  if (last === 'а') return `${stem}${hush ? 'и' : 'ы'}`
  if (g === 'm' && (last === 'й' || last === 'ь')) return `${stem}я`
  if (g === 'm' && CONS_RE.test(name)) return `${name}а`
  return name
}

/** Глаголы карточки: h = null — весь отдел, во множественном числе. */
function nbVerbs(h: NbHunter | null) {
  return h
    ? {
      got: gv(h.gender, 'Получила новых лидов', 'Получил новых лидов', 'Получил(-а) новых лидов'),
      called: gv(h.gender, 'Обзвонила из базы', 'Обзвонил из базы', 'Обзвонил(-а) из базы'),
      booked: gv(h.gender, 'Записала на консультацию', 'Записал на консультацию', 'Записал(-а) на консультацию'),
      reachedTo: gv(h.gender, 'дозвонилась до {r}', 'дозвонился до {r}', 'дозвонился(-ась) до {r}'),
      ofThem: gv(h.gender, 'из них записала {b}', 'из них записал {b}', 'из них записал(-а) {b}'),
    }
    : {
      got: t('Получили новых лидов'), called: t('Обзвонили из базы'), booked: t('Записали на консультацию'),
      reachedTo: t('дозвонились до {r}'), ofThem: t('из них записали {b}'),
    }
}

/** Заголовок группы над её конверсией. */
const nbGroupH = (g: NbGroup, how: string) =>
  `<h4 class="gh"><span class="gd ${g}" aria-hidden="true"></span>${t(NB_GROUPS[g][0])}<small>${how}</small></h4>`

/** Новые лиды: получил лидов → записал новых лидов · %, с нормой. */
function nbConvNew(recv: number, booked: number, h: NbHunter | null): string {
  const v = nbVerbs(h)
  const [big, st] = nbMark(booked, recv, true, true)
  // норма засчитана, когда показанный целый процент не ниже нормы, — так число и значок не спорят
  const need = Math.ceil((NB_NORM - 0.5) * recv / 100 - 1e-9)
  const d = booked - need
  const gap = d < 0 ? t('не хватает {n}', { n: fmt(-d) }) : d === 0 ? t('норма выполнена') : t('на {n} больше нормы', { n: fmt(d) })
  const norm = t('норма {p}%', { p: NB_NORM })
  return `<div class="cv${h ? ' cvh' : ''}"><div class="cv-row">`
    + `<div class="cv-n"><span>${v.got}</span><b>${fmt(recv)}</b></div><span class="cv-ar" aria-hidden="true">→</span>`
    + `<div class="cv-n"><span>${v.booked}</span><b>${fmt(booked)}</b></div>`
    + `<div class="cv-p">${big}<small>${norm}</small></div></div>`
    + `<div class="fb cv-b"><i class="${st}" style="width:${Math.min(pw2(booked, recv), 100)}%"></i>`
    + `<span class="tk" style="left:${NB_NORM}%" title="${norm}"></span></div>`
    + `<div class="fs-n">${t('По норме — {need} {bookings} от {recv} {leads}: {gap}', {
      need: fmt(need), bookings: pl(need, 'запись', 'записи', 'записей'), recv: fmt(recv), leads: pl(recv, 'лида', 'лидов', 'лидов'), gap,
    })}</div></div>`
}

/** База: обзвонил из базы → записал из них · %, без нормы; ниже — от дозвонившихся. */
function nbConvBase(f: NbFunnel, h: NbHunter | null): string {
  const v = nbVerbs(h)
  const [big] = nbMark(f.booked, f.called, false, true)
  const reach = `${v.reachedTo.replace('{r}', `<b>${fmt(f.reached)}</b>`)} · ${pcH(f.reached, f.called)}`
    + `, ${v.ofThem.replace('{b}', `<b>${fmt(f.bookedReached)}</b>`)} — <b>${pcH(f.bookedReached, f.reached)}</b>`
  return `<div class="cv cvb${h ? ' cvh' : ''}"><div class="cv-row">`
    + `<div class="cv-n"><span>${v.called}</span><b>${fmt(f.called)}</b></div><span class="cv-ar" aria-hidden="true">→</span>`
    + `<div class="cv-n"><span>${v.booked}</span><b>${fmt(f.booked)}</b></div>`
    + `<div class="cv-p">${big}<small>${t('без нормы')}</small></div></div>`
    + `<div class="fb cv-b"><i style="width:${Math.min(pw2(f.booked, f.called), 100)}%"></i></div>`
    + `<div class="fs-n">${t('Скольких из обзвонённых записали — в любой день после первого звонка')}</div>`
    + `<div class="cv-2">${t('От дозвона: {text}', { text: reach })}</div></div>`
}

function nbSplit(title: string, a: number, b: number, la: string, lb: string): string {
  const s = a + b
  const tip = (l: string, x: number) => esc(t('{label}: {n} из {total} — {p}', { label: l, n: fmt(x), total: fmt(s), p: pc2(x, s) }))
  return `<div class="sb"><div class="sb-t">${title}<b>${fmt(s)}</b></div><div class="sb-bar">`
    + `<span class="new" style="flex:${a || 0.0001}" data-tip="${tip(la, a)}"></span>`
    + `<span class="base" style="flex:${b || 0.0001}" data-tip="${tip(lb, b)}"></span></div>`
    + `<div class="sb-l"><span><i class="gd new"></i>${la} <b>${fmt(a)}</b> · ${pcH(a, s)}</span>`
    + `<span><i class="gd base"></i>${lb} <b>${fmt(b)}</b> · ${pcH(b, s)}</span></div></div>`
}

const nbCalled = (h: NbHunter) => h.new.called + h.base.called

/** Хантеры месяца в порядке страницы; кто есть в расчёте, но не в составе, — в конце, если работал. */
function nbPeople(c: Ctx, nb: NbData): { h: NbHunter; exp: boolean }[] {
  const left = new Map(nb.hunters.map(h => [h.name, h]))
  const out: { h: NbHunter; exp: boolean }[] = []
  for (const p of c.hunters) {
    const h = left.get(p.name)
    if (!h) continue
    out.push({ h, exp: !!p.expKey })
    left.delete(p.name)
  }
  for (const h of left.values()) if (h.recv || h.newBooked || nbCalled(h)) out.push({ h, exp: false })
  return out
}

function nbWeeks(nb: NbData, people: { h: NbHunter }[]): string {
  const W = nb.weeks
  const nw = W.length
  const period = nb.live ? t('месяц по {date}', { date: ddmm(nb.today) }) : t('месяц')
  let s = `<div class="nb-scroll"><table class="wk" style="--n:${nw}"><colgroup><col class="cw"><col class="cr">${'<col>'.repeat(nw)}<col class="ct"></colgroup>`
    + '<thead><tr><th class="who"></th><th></th>'
  for (const w of W) {
    const small = w.open ? `<small>${t('неделя идёт')}</small>` : w.a === w.b ? `<small>${t('в месяце 1 день')}</small>` : ''
    s += `<th>${span2(w.a, w.b)}${small}</th>`
  }
  s += `<th class="toth">${t('Итого')}<small>${nb.live ? t('по {date}', { date: ddmm(nb.today) }) : t('за месяц')}</small></th></tr></thead><tbody>`
  people.forEach(({ h }, i) => {
    const who = h.short
    const wrote = gv(h.gender, 'записала', 'записал', 'записал(-а)')
    const got = gv(h.gender, 'получила', 'получил', 'получил(-а)')
    const called = gv(h.gender, 'обзвонила', 'обзвонил', 'обзвонил(-а)')
    const newTip = (lead: string, bk: number, rv: number) => t('{lead}, новые лиды: {got} {rv} {leads}, {wrote} {bk} — {p} при норме {norm}', {
      lead, got, rv: fmt(rv), leads: pl(rv, 'лид', 'лида', 'лидов'), wrote, bk: fmt(bk), p: pc2(bk, rv), norm: `${NB_NORM}%`,
    })
    // строка 1 — новые лиды: записи ÷ полученные лиды, каждое по своей дате, с цветом нормы
    s += `<tr class="r1"><th class="who" rowspan="2">${esc(who)}</th>`
      + `<th class="rl"><span class="gd new" aria-hidden="true"></span>${t(NB_GROUPS.new[0])}`
      + `<small>${t('{wrote} / {got} лидов', { wrote: `<i>${wrote}</i>`, got: `<i>${got}</i>` })}</small></th>`
    W.forEach((w, k) => {
      const lab = span2(w.a, w.b)
      const rv = h.recvWeeks[k] ?? 0
      const bk = h.newBookedWeeks[k] ?? 0
      if (!rv && !bk) {
        s += `<td class="c off" data-tip="${esc(t('{who}, {week}: новых лидов и записей не было', { who, week: lab }))}">${t('лидов не было')}</td>`
        return
      }
      const tip = newTip(`${who}, ${lab}`, bk, rv)
        + (w.open ? t(' — неделя идёт, не оцениваем') : rv < NB_MIN ? t(' — меньше 10 лидов, не оцениваем') : '')
      const [pc, st] = nbMark(bk, rv, !w.open)
      // «na» не ставим классом: общий стиль страницы красит такие клетки серым
      s += `<td class="c all${st === 'na' ? '' : ` ${st}`}" data-tip="${esc(tip)}"><b>${fmt(bk)}</b><span class="of">/ ${fmt(rv)}</span>${pc}</td>`
    })
    {
      const [pc, st] = nbMark(h.newBooked, h.recv)
      const tip = newTip(t('{who} за {period}', { who, period }), h.newBooked, h.recv)
        + (h.recv < NB_MIN ? t(' — меньше 10 лидов, не оцениваем') : '')
      s += `<td class="c tot all${st === 'na' ? '' : ` ${st}`}" data-tip="${esc(tip)}"><b>${fmt(h.newBooked)}</b><span class="of">/ ${fmt(h.recv)}</span>${pc}</td></tr>`
    }
    // строка 2 — база: скольким впервые позвонил за неделю и скольких из них записал, без нормы
    const baseTip = (lead: string, [c, r, bk, bkr]: number[]) => t('{lead}, база: впервые {first} {c} {people}, {reached} до {r}, {wrote} из них {bk} — {p1} к обзвонённым, {p2} к дозвонившимся; без нормы', {
      lead, first: gv(h.gender, 'позвонила', 'позвонил', 'позвонил(-а)'), c: fmt(c), people: pl(c, 'человеку', 'людям', 'людям'),
      reached: gv(h.gender, 'дозвонилась', 'дозвонился', 'дозвонился(-ась)'), r: fmt(r), wrote, bk: fmt(bk), p1: pc2(bk, c), p2: pc2(bkr, r),
    })
    s += `<tr class="r2"><th class="rl"><span class="gd base" aria-hidden="true"></span>${t(NB_GROUPS.base[0])}<small><i>${wrote}</i> / <i>${called}</i></small></th>`
    W.forEach((w, k) => {
      const lab = span2(w.a, w.b)
      const x = h.base.weeks[k] ?? [0, 0, 0, 0]
      if (!x[0]) {
        s += `<td class="c off" data-tip="${esc(t('{who}, {week}: базу не обзванивали', { who, week: lab }))}">${t('звонков не было')}</td>`
        return
      }
      const [pc] = nbMark(x[2], x[0], false)
      s += `<td class="c base" data-tip="${esc(baseTip(`${who}, ${lab}`, x))}"><b>${fmt(x[2])}</b><span class="of">/ ${fmt(x[0])}</span>${pc}</td>`
    })
    {
      const b = h.base
      const [pc] = nbMark(b.booked, b.called, false)
      const tip = baseTip(t('{who} за {period}', { who, period }), [b.called, b.reached, b.booked, b.bookedReached])
      s += `<td class="c tot base" data-tip="${esc(tip)}"><b>${fmt(b.booked)}</b><span class="of">/ ${fmt(b.called)}</span>${pc}</td></tr>`
    }
    if (i < people.length - 1) s += `<tr class="gap"><td colspan="${nw + 3}"></td></tr>`
  })
  s += '</tbody></table></div>'
  const lo = Math.ceil(NB_NORM * 0.8)
  const lg = ([['ok', '✓', t('новые лиды: записано {p}% от полученных лидов и больше — норма выполнена', { p: NB_NORM })],
    ['warn', '!', t('{a}–{b}% — 80–99% нормы', { a: lo, b: NB_NORM - 1 })], ['bad', '✕', t('меньше {p}%', { p: lo })]] as const)
    .map(([k, ic, x]) => `<span><span class="sw ${k}"><span class="st ${k}">${ic}</span></span>${x}</span>`).join('')
  return s + `<div class="hl">${lg}`
    + `<span><span class="sw all"></span>${t('без цвета: меньше 10 лидов за неделю или неделя ещё идёт')}</span>`
    + `<span><span class="sw base"></span>${t('база — без нормы')}</span>`
    + `<span><span class="sw off"></span>${t('лидов или звонков не было')}</span></div>`
}

function newBaseBlock(c: Ctx, nb: NbData | 'loading' | 'error' | null | undefined): string {
  if (!nb) return ''
  const head = `<section class="nb"><h2>${t('Конверсия в запись: новые лиды и база')}</h2>`
  if (nb === 'loading') return `${head}<p class="empty">${t('Считаем по звонкам, лидам и записям месяца — это до минуты.')}</p></section>`
  if (nb === 'error') return `${head}<p class="empty">${t('Не получилось посчитать: Битрикс или таблица звонков не ответили. Нажмите «Пересчитать» вверху страницы.')}</p></section>`
  const people = nbPeople(c, nb)
  if (!people.length) return `${head}<p class="empty">${t('В составе этого месяца нет хантеров.')}</p></section>`
  const mi = Number(nb.monthKey.slice(5, 7)) - 1
  const mon = LOCALE === 'en' ? t(MONTHS[mi] ?? '') : MONTHS_IN[mi] ?? ''
  const sum = (f: (h: NbHunter) => number) => people.reduce((a, { h }) => a + f(h), 0)
  const base: NbFunnel = {
    called: sum(h => h.base.called), reached: sum(h => h.base.reached), booked: sum(h => h.base.booked),
    bookedReached: sum(h => h.base.bookedReached), weeks: [],
  }
  const rvAll = sum(h => h.recv)
  const bkNew = sum(h => h.newBooked)
  const hNew = nbGroupH('new', t('от полученных заявок · норма {p}%', { p: NB_NORM }))
  const hBase = nbGroupH('base', t('от обзвона · без нормы'))
  const out: string[] = [head]

  out.push(`<p class="lead">${t('<b>Новые лиды и база считаются по-разному.</b> <b>Новые лиды</b> — сколько человек хантер записал на консультацию ÷ сколько новых заявок получил за тот же период. Норма — {p}%: получил за неделю 50 лидов, записал 15 — конверсия 30%. <b>Получил лидов</b> — те же «Заявки», что в разделе «План» → «Хантеры». <b>Записал</b> — записи новых лидов в день, когда их сделали. <b>База</b> — скольким людям из базы хантер позвонил и скольких из них записал: сколько базы он взял в работу, видно только по звонкам. Каждый человек считается один раз, его запись идёт в неделю и месяц первого звонка, даже если записали позже. Нормы у базы нет. <b>Новый лид</b> — лид в Битриксе создан меньше месяца (30 дней) назад; <b>база</b> — все остальные: лиды старше месяца, «Реактивация базы», номера из загруженной базы. Как отличаем одних от других — в конце блока.', { p: NB_NORM })}</p>`)

  // весь отдел
  out.push(`<div class="card dep"><h3>${t('Весь отдел')}</h3><div class="two-cv">`
    + `<div>${hNew}${nbConvNew(rvAll, bkNew, null)}</div><div>${hBase}${nbConvBase(base, null)}</div></div>`
    + nbSplit(t('Кому звонили в {mon}, человек', { mon }), sum(h => h.new.called), base.called, t('Новые лиды'), t('База'))
    + '</div>')

  // хантеры
  out.push(`<h3 class="sub3">${t('По хантерам')}</h3><div class="cards two">`)
  for (const { h, exp } of people) {
    const calls = nbCalled(h)
    const tags = (calls ? `<span class="tag">${t('{verb} {n} {people}: новых лидов {a}, базы {b}', {
      verb: gv(h.gender, 'обзвонила', 'обзвонил', 'обзвонил(-а)'), n: fmt(calls), people: pl(calls, 'человека', 'человека', 'человек'),
      a: pcH(h.new.called, calls), b: pcH(h.base.called, calls),
    })}</span>` : '') + (exp ? `<span class="tag">${t('ещё и эксперт: проводит консультации, звонит меньше')}</span>` : '')
    out.push(`<article class="card"><div class="card-h"><h3>${esc(h.short)}</h3><div class="tags">${tags}</div></div>`
      + hNew + nbConvNew(h.recv, h.newBooked, h) + hBase + nbConvBase(h.base, h) + '</article>')
  }
  out.push('</div>')
  const pm = nb.prevmonth
  const noc = sum(h => h.nocall)
  const [q3, qn] = nb.quick
  out.push(`<p class="note"><span class="gd new" aria-hidden="true"></span>${t('<b>Новые лиды:</b> лиды и записи считаются каждые по своей дате — полученные лиды по дню заявки, записи по дню записи. Поэтому в неделю, когда заявок мало, а хантер дописывает пришедших раньше, конверсия выше обычной, а в неделю большого потока — ниже; за месяц колебания сглаживаются.')}`
    + t(' Весь отдел — сумма по хантерам: {n} {leads}, а заявок в разделе «Маркетинг РНП» — {dept}. Заявку, которую передали от одного хантера другому, считают у обоих.', {
      n: fmt(rvAll), leads: pl(rvAll, 'лид', 'лида', 'лидов'), dept: fmt(nb.recvDept),
    }) + '</p>')
  out.push(`<p class="note"><span class="gd base" aria-hidden="true"></span>${t('<b>База:</b> запись засчитывается в неделю и месяц, когда хантер впервые позвонил человеку, а не в день записи: так записанные — часть обзвонённых.')}`
    + (qn ? t(' Из {n} {bookings} из базы в {mon} {q} сделаны в первые 3 дня после первого звонка, поэтому неделя, которая идёт, ещё немного дорастёт.', {
      n: fmt(qn), bookings: pl(qn, 'записи', 'записей', 'записей'), mon, q: fmt(q3),
    }) : '')
    + (pm ? t(' Ещё {n} {people} из базы в {mon} записали из тех, кому впервые позвонили в прошлом месяце, — они засчитаны прошлому месяцу.', { n: fmt(pm), people: pl(pm, 'человека', 'человека', 'человек'), mon }) : '')
    + (noc ? t(' {n} {bookings} из базы перепиской, без звонка, в конверсию базы не входят.', { n: fmt(noc), bookings: pl(noc, 'запись', 'записи', 'записей') }) : '')
    + (nb.live ? t(' Месяц идёт: цифры по {date}.', { date: ddmm(nb.today) }) : '') + '</p>')

  // недели
  out.push(`<h3 class="sub3">${t('По неделям')}</h3><p class="lead">${t('Неделя — с понедельника по воскресенье: заявки приходят и в выходные. <b>Верхняя строка хантера</b> — новые лиды: сколько записал за неделю ÷ сколько лидов получил за ту же неделю, цвет — по норме {p}%. <b>Нижняя</b> — база: скольким людям из базы впервые позвонил за неделю и скольких из них записал, даже если записал позже; без нормы. Неделю, которая идёт, не оцениваем.', { p: NB_NORM })}</p>`)
  out.push(nbWeeks(nb, people))

  // как отличаем
  const R = nb.reasons
  const carry = nb.carry.new + nb.carry.base
  const ncalled = Object.values(R).reduce((a, b) => a + b, 0)
  const rows: [string, NbGroup, string][] = [
    ['new_own', 'new', 'Лид создан меньше 30 дней назад'],
    ['new_reply', 'new', 'Лид создан меньше 30 дней назад, но после нашего звонка: человек перезвонил или написал в ответ'],
    ['base_bycall', 'base', 'Лид создал сам звонок хантера: Битрикс заводит карточку, когда звонят на номер, которого в нём нет'],
    ['base_old', 'base', 'Лид создан больше 30 дней назад'],
    ['base_react', 'base', 'Номер из «Реактивации базы» — статуса лида или воронки сделок'],
    ['base_nocard', 'base', 'Лида нет — номер только в контактах, из старой базы'],
  ]
  out.push(`<h3 class="sub3">${t('Как отличаем новый лид от базы')}</h3><div class="rule card"><div class="rule-t">`
    + t('<p>Для каждого человека берём <b>первый звонок хантера ему в этом месяце</b> и смотрим в Битриксе последний лид с тем же номером телефона.</p><ul><li><span class="gd new" aria-hidden="true"></span><b>Новый лид</b> — лид создан меньше 30 дней до этого звонка. Его запись идёт в конверсию новых лидов.</li><li><span class="gd base" aria-hidden="true"></span><b>База</b> — все остальные: лид старше 30 дней, лид или сделка в «Реактивации базы», лида нет или его создал сам звонок хантера. Его запись идёт в конверсию базы.</li></ul><p>Если хантер записал человека перепиской, не позвонив, группа — по карточке лида на момент записи.</p>')
    + `<p>${t('<b>Новый лид прошлого месяца</b>, которому хантер звонит и в этом месяце по тому же лиду, в обзвон базы не попадает: это продолжение работы с ним, а не база.')}`
    + (carry ? t(' В {mon} таких {n} {people}.', { mon, n: fmt(carry), people: pl(carry, 'человек', 'человека', 'человек') }) : '')
    + `${t(' Оставит новую заявку — снова станет новым лидом.')}</p></div>`
    + `<table class="why"><thead><tr><th>${t('Что видно в Битриксе на момент первого звонка')}</th><th>${t('Группа')}</th><th class="num">${t('Людей в {mon}', { mon })}</th></tr></thead><tbody>`
    + rows.map(([k, g, x]) => `<tr><td>${t(x)}</td><td class="grp"><span class="gd ${g}" aria-hidden="true"></span>${t(NB_GROUPS[g][0])}</td>`
      + `<td class="num"><b>${fmt(R[k] ?? 0)}</b> <small>${pcH(R[k] ?? 0, ncalled)}</small></td></tr>`).join('')
    + `<tr class="tr-tot"><td>${t('Всего людей, которым звонили хантеры')}</td><td></td><td class="num"><b>${fmt(ncalled)}</b></td></tr></tbody></table></div>`)

  // сколько прошло от заявки до звонка
  const AG = nb.ages
  const buckets: [string, string][] = [['h1', 'до часа'], ['d1', 'час — сутки'], ['d3', '1–3 дня'], ['d7', '3–7 дней'], ['d14', '7–14 дней'],
    ['d30', '14–30 дней'], ['d90', '1–3 месяца'], ['old', 'больше 3 месяцев'], ['none', 'карточки нет']]
  const vals = buckets.map(([k, lab]) => ({ k, lab: t(lab), a: AG[`${k}|new`] ?? 0, b: AG[`${k}|base`] ?? 0 }))
  const top = Math.max(...vals.map(v => v.a + v.b)) || 1
  out.push(`<div class="age card"><div class="age-h"><h4>${t('Сколько прошло от последней заявки до первого звонка хантера')}</h4><p>`
    + t('Людей в {mon}, по первому звонку каждого хантера. Звонки делятся на две горки: свежие заявки обзванивают в первые дни, старые — спустя месяцы. Граница в 30 дней проходит по провалу между ними.', { mon })
    + '</p></div><div class="bars">'
    + vals.map(({ k, lab, a, b }) => {
      const n = a + b
      const segs = (b ? `<span class="base" style="flex:${b}"></span>` : '') + (a ? `<span class="new" style="flex:${a}"></span>` : '')
      return `<div class="bc${k === 'd90' ? ' cut' : ''}${k === 'none' ? ' gapl' : ''}"${k === 'd90' ? ` data-cut="${esc(t('30 дней'))}"` : ''}`
        + ` data-tip="${esc(t('{label}: {n} — новые лиды {a}, база {b}', { label: lab, n: fmt(n), a: fmt(a), b: fmt(b) }))}"><div class="bw">`
        + `<div class="bst" style="height:${Math.max(n / top * 100, n ? 0.8 : 0).toFixed(1)}%"><div class="bv">${fmt(n)}</div>`
        + `<div class="bseg">${segs}</div></div></div><div class="bl">${lab}</div></div>`
    }).join('')
    + `</div><div class="hl"><span><span class="sw new"></span>${t('новый лид')}</span><span><span class="sw base"></span>${t('база (в первых столбцах — лид создал сам звонок хантера или номер из «Реактивации базы»)')}</span>`
    + `<span><span class="sw cutk"></span>${t('граница 30 дней')}</span></div></div>`)

  // где ошибается и что не считается
  const rem = sum(h => h.remind.new + h.remind.base)
  const remExp = people.filter(x => x.exp && x.h.remind.new + x.h.remind.base)
    .map(({ h }) => t(', из них {n} у {name}: {pron} звонит записанным как эксперт', {
      n: fmt(h.remind.new + h.remind.base), name: esc(genOf(h.short, h.gender)),
      pron: h.gender === 'f' ? t('она') : h.gender === 'm' ? t('он') : esc(h.short),
    })).join('')
  const reply = R.new_reply ?? 0
  out.push(`<div class="cols2"><div class="card"><h4>${t('Где правило может ошибиться')}</h4><ul class="method">`
    + `<li>${t('Человек из базы ответил на наш звонок или шаблон в WhatsApp, и у него появился свежий лид, — он считается новым. В {mon} таких {n} {people}. Если он заявку не оставлял, а лид завёл сам звонок, — это база, такие лиды правило отличает.', {
      mon, n: fmt(reply), people: pl(reply, 'человек', 'человека', 'человек'),
    })}</li>`
    + `<li>${t('Человек оставил заявку с другого номера: старую карточку не найдём, и он тоже будет новым лидом.')}</li>`
    + `<li>${t('Свежую заявку отметили «Дублем» — это всё равно новый лид: человек сам написал ещё раз.')}</li></ul></div>`
    + `<div class="card"><h4>${t('Что сюда не входит и как считается')}</h4><ul class="method">`
    + `<li>${t('<b>Получил лидов</b> — лид пришёл в «Новая заявка (WhatsApp)» или «Новая заявка (Instagram)» из начала воронки, ответственный — хантер; возврат из «Базы» и переданные в зачисление не считаются. Это те же «Заявки», что в разделе «План».')}</li>`
    + `<li>${t('<b>Записали</b> — по листу «⚙ Записи», без переносов 🔄. Новые лиды — в день записи, со звонком и перепиской. База — человека записал тот же хантер, который ему звонил, в любой день после первого звонка; запись идёт неделе и месяцу первого звонка.')}</li>`
    + `<li>${t('<b>Записи из базы перепиской, без звонка</b>, в конверсию базы не входят: человека нет среди обзвонённых. В {mon} таких записей — {n}.', { mon, n: fmt(noc) })}</li>`
    + `<li>${t('<b>Напоминания</b> — звонок человеку, который уже записан и ждёт консультацию, — не обзвон. В {mon} таких {n} {people}', {
      mon, n: fmt(rem), people: pl(rem, 'человек', 'человека', 'человек'),
    })}${remExp}.</li>`
    + `<li>${t('<b>Дозвонились</b> — хотя бы один исходящий звонок человеку со статусом «Отвечен».')}</li>`
    + `<li>${t('«Назначено» в разделе «План» считает переходы лидов в «Собеседование назначено», здесь — записи из «⚙ Записи». Поэтому числа не совпадают.')}</li>`
    + `<li>${t('Человек, которому звонили два хантера, считается у каждого.')}</li>`
    + `<li>${t('Чем отличается от «Записей на консультацию по неделям»: там записи считаются по дате консультации, здесь — новые лиды по дню записи, база по неделе первого звонка. Поэтому итоги двух блоков расходятся.')}</li></ul></div></div>`)
  out.push('</section>')
  return out.join('')
}

/**
 * Страница раздела «Хантеры» (v2) без корня: обёртка кладёт её в `<div class="hv2">`.
 * today — «ГГГГ-ММ-ДД»: средние и «план и факт» — по вчерашний день, таблицы по дням и записи — на текущий момент.
 */
export function renderHunters2(report: HunterReport, today: string, nb?: NbData | 'loading' | 'error' | null): string {
  const c = buildCtx(report, today)
  const st = stacks(c)
  const none = `<p class="empty">${t('В составе этого месяца нет хантеров.')}</p>`
  const has = c.hunters.length > 0
  const heatSec = (title: string, lead: string, kind: Kind) =>
    `<section><h2>${title}</h2><p class="lead">${lead}</p>${has ? heat(c, kind) + heatLegend(c, kind) : none}</section>`
  return main(c)
    + `<section><h2>${t('План и факт за месяц')}</h2><p class="lead">${c.today > c.last || c.today <= c.first ? ''
      : `${t('Наборы, разговор и часы — по вчерашний день, {date}: сегодня не входит ни в план, ни в факт. Записи и пришедшие — на текущий момент.', { date: ddmm(addDays(c.today, -1)) })} `}${t('Норма спрашивается за каждый прошедший рабочий день, включая день сбоя телефонии: недобор хантер добирает в другие дни. Черта на полосе — 100% плана.')}</p>`
    + (has ? `<div class="cards pf">${c.hunters.map(h => card(c, h)).join('')}</div>` : none) + '</section>'
    + heatSec(t('Наборы по дням'), t('Сколько наборов хантер сделал за каждый день месяца против дневной нормы, выходные тоже. Наведите на клетку — там разбивка звонков за день.'), 'dials')
    + heatSec(t('Время разговора по дням'), t('Сколько минут хантер проговорил с клиентами за день, часы:минуты, против дневной нормы.'), 'talk')
    + heatSec(t('Часы с работой по дням'), t('Сколько часов рабочего дня хантер действительно звонил. Норму наборов можно набрать рывком за пару часов — эта таблица показывает, был ли он на линии весь день. Справа от «Среднего», серой плиткой — средний перерыв между звонками.'), 'hours')
    + `<section><h2>${t('Записи на консультацию по неделям')}</h2><p class="lead">${t('Верхняя строка — сколько родителей хантер записал на консультацию против недельного плана. Нижняя — доходимость: какая часть записанных пришла. Неделя считается по дате консультации, с понедельника по субботу; неделя на стыке месяцев — только дни этого месяца, план по ним урезан.')}</p>`
    + (has && c.weeks.length ? weeksTable(c) : `<p class="empty">${has ? t('Недель записей за этот месяц нет: таблица собеседований не ответила.') : t('В составе этого месяца нет хантеров.')}</p>`) + '</section>'
    + newBaseBlock(c, nb)
    + `<section><h2>${t('Из чего состоят наборы')}</h2><p class="lead">${t('Все исходящие звонки за месяц, вместе со звонками по WhatsApp, по тому, чем они закончились. Большая доля «Не дошли до клиента» значит, что план набран повторными звонками, которые клиент так и не увидел.')}</p>`
    + (has ? `<div class="stacks"><div class="legend">${st.legend}</div>${st.stacks}</div>${st.errs ? `<ul class="errs">${st.errs}</ul>` : ''}` : none) + '</section>'
    + expertBlock(c)
    + norms(c)
    + earn(c)
    + method(c)
    + '<div class="hv2-tip" role="tooltip"></div><div class="hv2-pop" hidden></div><div class="hv2-msg" role="status" hidden></div>'
}
