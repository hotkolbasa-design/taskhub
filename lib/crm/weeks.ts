import { spendRatios } from './marketing'
import { formatWeek, getLeadWeekGroups } from './utils'
import type { SpendMetrics, ValuesSet } from './types'

type Block = { milestones?: ValuesSet[]; revenue?: ValuesSet; spend?: Partial<SpendMetrics> }

// Поля расходов, которые не складываются по дням
const RATIOS = new Set(['ctr', 'costPerClick', 'costPerLeadAnalytics', 'costPerLeadCrm', 'costPerInterview', 'costPerClient', 'costPerClientKzt', 'romi'])

const isSet = (x: unknown): x is ValuesSet =>
  !!x && typeof x === 'object' && Array.isArray((x as ValuesSet).dayValues) && Array.isArray((x as ValuesSet).weekValues)

/**
 * Снимок закрытого месяца хранит недели, какими они были при заморозке (до 14.12.2026 — пн–вс).
 * Перед показом недели пересобираются по нынешнему правилу (getLeadWeekGroups), чтобы
 * закрытые месяцы сравнивались с текущим. Дни и итоги месяца не меняются: недельные суммы
 * складываются из дней, доли и цены расходов считаются заново по тем же формулам (spendRatios).
 *
 * Вызывать до dropRetiredMilestones: цена собеседования и клиента берёт этапы по месту
 * в списке, каким он был при расчёте.
 */
export function regroupWeeks<T extends Record<string, unknown>>(
  snapshot: T,
  groupDays: (days: string[]) => string[][] = getLeadWeekGroups,
): T {
  const daysIso = snapshot.daysIso
  if (!Array.isArray(daysIso) || !daysIso.length) return snapshot
  const weeks = groupDays(daysIso as string[])
  if (JSON.stringify(snapshot.weekDays) === JSON.stringify(weeks)) return snapshot

  const at = new Map((daysIso as string[]).map((d, i) => [d, i]))
  const sumWeeks = (dayValues: number[]) =>
    weeks.map(w => w.reduce((s, d) => s + (Number(dayValues[at.get(d) ?? -1]) || 0), 0))

  const out = structuredClone(snapshot) as Record<string, unknown>

  // Все счётчики и суммы снимка (воронки, этапы, выручка, хантеры, расходы) — из дней
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) { node.forEach(walk); return }
    if (!node || typeof node !== 'object') return
    if (isSet(node)) node.weekValues = sumWeeks(node.dayValues)
    for (const [key, child] of Object.entries(node)) if (!RATIOS.has(key)) walk(child)
  }
  walk(out)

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
