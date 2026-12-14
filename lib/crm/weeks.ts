import { spendRatios } from './marketing'
import { formatWeek, getLeadWeekGroups } from './utils'
import type { SpendMetrics, ValuesSet } from './types'

type Block = { milestones?: ValuesSet[]; revenue?: ValuesSet; spend?: Partial<SpendMetrics> }
type Obj = Record<string, unknown>

// Поля расходов, которые не складываются по дням
const RATIOS = new Set(['ctr', 'costPerClick', 'costPerLeadAnalytics', 'costPerLeadCrm', 'costPerInterview', 'costPerClient', 'costPerClientKzt', 'romi'])

const isSet = (x: unknown): x is ValuesSet =>
  !!x && typeof x === 'object' && Array.isArray((x as ValuesSet).dayValues) && Array.isArray((x as ValuesSet).weekValues)

const shiftDay = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10)

/**
 * Недели месяца целиком, с субботы по пятницу (Марлен 14.12.2026): крайние захватывают дни
 * соседних месяцев — декабрь 2026 начинается неделей 28.11–04.12 и кончается 26.12–01.01.
 */
export function fullLeadWeeks(daysIso: string[]): string[][] {
  const weeks = getLeadWeekGroups(daysIso).map(w => [...w])
  if (!weeks.length) return weeks
  const first = weeks[0]
  while (first.length < 7) first.unshift(shiftDay(first[0], -1))
  const last = weeks[weeks.length - 1]
  while (last.length < 7) last.push(shiftDay(last[last.length - 1], 1))
  return weeks
}

/** Соседние месяцы, чьи дни входят в крайние недели месяца. */
export function neighbourMonths(monthKey: string): { prev: string; next: string } {
  const [y, m] = monthKey.split('-').map(Number)
  const key = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
  return { prev: key(new Date(Date.UTC(y, m - 2, 1))), next: key(new Date(Date.UTC(y, m, 1))) }
}

// Один и тот же ряд в данных двух месяцев: этап, источник, группа, хантер — по имени, не по месту
function idOf(x: unknown, i: number): string {
  if (x && typeof x === 'object') {
    const o = x as Obj
    for (const k of ['name', 'source', 'key', 'id']) if (typeof o[k] === 'string') return `${k}:${o[k]}`
  }
  return `#${i}`
}

/**
 * Недели месяца — целиком, с днями соседних месяцев. Расчёт месяца и его снимок держат только
 * свои дни: итог, план и прогноз считаются по ним. Здесь, при выдаче, недели пересобираются
 * по нынешнему правилу (снимки до 14.12.2026 хранят пн–вс), а крайние добирают чужие дни из
 * данных соседа — его снимка или живого расчёта (neighbours). Ряд соседа ищется по имени; нет
 * такого ряда или соседа — чужие дни идут нулём. Доли и цены расходов недели считаются заново
 * по тем же формулам (spendRatios).
 *
 * Вызывать до dropRetiredMilestones: цена собеседования и клиента берёт этапы по месту
 * в списке, каким он был при расчёте.
 */
export function stitchWeeks<T extends Obj>(data: T, neighbours: (Obj | null | undefined)[] = []): T {
  const daysIso = data.daysIso
  if (!Array.isArray(daysIso) || !daysIso.length) return data
  const weeks = fullLeadWeeks(daysIso as string[])

  const own = new Map((daysIso as string[]).map((d, i) => [d, i]))
  const foreign = new Map<string, { k: number; idx: number }>()
  neighbours.forEach((nb, k) => {
    const nd = nb?.daysIso
    if (Array.isArray(nd)) (nd as string[]).forEach((d, idx) => { if (!own.has(d)) foreign.set(d, { k, idx }) })
  })

  const out = structuredClone(data) as Obj

  const walk = (node: unknown, peers: unknown[]): void => {
    if (Array.isArray(node)) {
      const maps = peers.map(p => Array.isArray(p) ? new Map(p.map((y, j) => [idOf(y, j), y])) : null)
      node.forEach((item, i) => walk(item, maps.map(m => m?.get(idOf(item, i)))))
      return
    }
    if (!node || typeof node !== 'object') return
    if (isSet(node)) {
      node.weekValues = weeks.map(w => w.reduce((s, d) => {
        const i = own.get(d)
        if (i !== undefined) return s + (Number(node.dayValues[i]) || 0)
        const f = foreign.get(d)
        const peer = f ? peers[f.k] : undefined
        return s + (isSet(peer) ? Number(peer.dayValues[f!.idx]) || 0 : 0)
      }, 0))
    }
    for (const [key, child] of Object.entries(node)) {
      if (RATIOS.has(key) || key === 'dayValues' || key === 'weekValues') continue
      walk(child, peers.map(p => p && typeof p === 'object' ? (p as Obj)[key] : undefined))
    }
  }
  walk(out, neighbours)

  // Доли и цены не складываются — считаются из новых недельных сумм
  const mk = out.marketing as { overall?: Block; sources?: Block[]; groups?: Block[] } | undefined
  for (const b of [mk?.overall, ...(mk?.sources ?? []), ...(mk?.groups ?? [])]) {
    const sp = b?.spend
    const ms = b?.milestones ?? []
    if (!sp || !ms.length || !b?.revenue) continue
    const { spent, impressions, clicks, fbLeads, budgetKzt } = sp
    if (!spent || !impressions || !clicks || !fbLeads || !budgetKzt) continue
    const fresh = spendRatios({ spent, impressions, clicks, fbLeads, budgetKzt }, ms[0], ms[2], ms[ms.length - 1], b.revenue)
    for (const [key, v] of Object.entries(fresh) as [keyof typeof fresh, ValuesSet][]) {
      const kept = sp[key]
      if (kept) kept.weekValues = v.weekValues
    }
  }

  out.weekDays = weeks
  out.weeks = weeks.map(formatWeek)
  return out as T
}
