import { getCachedDashboard } from './compute'
import { readSnapshots } from './snapshots'
import { dropRetiredMilestones } from './marketing'
import type { DashData, MilestoneStat, SpendMetrics, ValuesSet } from './types'

/** Счётчики месяца по дням — из тех же данных, что показывает «Маркетинг РНП». */
export type MonthSeries = {
  leads: number[]; booked: number[]; held: number[]; prepay: number[]; full: number[]
  prepay20: number[]   // только у общего итога; до декабря 2026 этой стадии не было — нули
  revenue: number[]; kzt: number[]
}

export type MonthsCompare = {
  current: string      // идущий месяц, по Алматы
  elapsed: number      // какое сегодня число: столько дней идущего месяца уже в «Итоге» РНП, с ними сравниваются прошлые
  months: { key: string; overall: MonthSeries }[]
  // Группы «Маркетинга РНП», где в идущем или прошлом месяце было хоть что-то: новая группа появится сама, без правки кода
  groups: { name: string; byMonth: (MonthSeries | null)[]; lost: boolean[] }[]
}

// Раньше июля 2026 снимков нет; показываем не больше года
const FIRST = '2026-07'
const MAX_MONTHS = 12

type Block = { milestones?: MilestoneStat[]; revenue?: ValuesSet; spend?: Partial<SpendMetrics> }
type Snap = Pick<DashData, 'daysIso' | 'marketing' | 'prepay20'>

function series(b: Block | undefined, days: number, prepay20?: MilestoneStat): MonthSeries {
  const ms = b?.milestones ?? []
  const day = (v?: { dayValues?: number[] }) => Array.from({ length: days }, (_, i) => Number(v?.dayValues?.[i]) || 0)
  // Этапы — по месту в списке, как строки «Маркетинга РНП»: заявка, назначено, проведено, предоплата, оплата
  return {
    leads: day(ms[0]), booked: day(ms[1]), held: day(ms[2]), prepay: day(ms[3]), full: day(ms[4]),
    prepay20: day(prepay20),
    revenue: day(b?.revenue), kzt: day(b?.spend?.budgetKzt),
  }
}

const sum = (a: number[]) => a.reduce((s, x) => s + x, 0)

// Группа под разными именами в разные месяцы («квиз» и «Квиз», «Google» и «Googl») — одна строка
const groupKey = (name: string) => {
  const k = name.trim().toLowerCase()
  return k === 'googl' ? 'google' : k
}
const groupLabel = (name: string) => name.trim().toLowerCase() === 'googl' ? 'Google' : name.trim()

function monthKeys(current: string): string[] {
  const keys: string[] = []
  let [y, m] = current.split('-').map(Number)
  while (keys.length < MAX_MONTHS) {
    const k = `${y}-${String(m).padStart(2, '0')}`
    if (k < FIRST) break
    keys.unshift(k)
    if (--m === 0) { m = 12; y-- }
  }
  return keys
}

export async function getMonthsCompare(): Promise<MonthsCompare> {
  const today = new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10)  // Алматы, UTC+5
  const current = today.slice(0, 7)
  const keys = monthKeys(current)
  const snaps = await readSnapshots(keys)
  const raw = await Promise.all(keys.map(async k =>
    (snaps[k] as unknown as Snap | null) ?? await getCachedDashboard(k).catch(() => null)))

  let months = keys.map((key, i) => {
    const d = raw[i] ? dropRetiredMilestones(raw[i] as unknown as Record<string, unknown>) as unknown as Snap : null
    const days = d?.daysIso?.length ?? 0
    return { key, d, days, overall: series(d?.marketing?.overall, days, d?.prepay20) }
  })
  // Месяцы до начала данных (демо, новый лист) не показываем
  while (months.length > 1 && !sum(months[0].overall.leads)) months = months.slice(1)

  const order: string[] = []
  const names = new Map<string, string>()
  for (const m of months) for (const g of m.d?.marketing?.groups ?? []) {
    const k = groupKey(g.source)
    if (!names.has(k)) order.push(k)
    names.set(k, groupLabel(g.source))   // имя — из последнего месяца, где группа есть
  }
  const recent = months.slice(-2)
  const groups = order
    .map(k => {
      const byMonth = months.map(m => {
        const g = m.d?.marketing?.groups?.find(x => groupKey(x.source) === k)
        return g ? series(g, m.days) : null
      })
      // Заявки есть, а расхода нет вовсе: расход месяца записан мимо группы, итог месяца при этом верный
      const lost = byMonth.map(s => !!s && sum(s.kzt) === 0 && sum(s.leads) >= 10)
      return { name: names.get(k)!, byMonth, lost, active: recent.some(m => {
        const g = m.d?.marketing?.groups?.find(x => groupKey(x.source) === k)
        return !!g && Object.values(series(g, m.days)).some(a => sum(a) > 0)
      }) }
    })
    .filter(g => g.active)
    .map(g => ({ name: g.name, byMonth: g.byMonth, lost: g.lost }))

  // Порядок групп — как в последнем месяце
  const last = months[months.length - 1]?.d?.marketing?.groups?.map(g => groupKey(g.source)) ?? []
  const pos = (name: string) => { const i = last.indexOf(groupKey(name)); return i < 0 ? 999 : i }
  groups.sort((a, b) => pos(a.name) - pos(b.name))

  return {
    current,
    // По сегодня включительно, чтобы идущий месяц совпадал с «Итогом» РНП
    elapsed: Number(today.slice(8, 10)),
    months: months.map(({ key, overall }) => ({ key, overall })),
    groups,
  }
}
