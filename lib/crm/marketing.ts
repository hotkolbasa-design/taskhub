import type { SheetRow, Hunter, HunterStat, MilestoneDef, MilestoneStat, ValuesSet, SpendMetrics, SourceData, GroupSourceData, MergedGroup, SpendMap, RateMap, RequestVerdicts } from './types'
import { isTestTitle, safeDiv } from './utils'

const MARKETING_MILESTONES: MilestoneDef[] = [
  { name: 'Новая заявка (WhatsApp)', source: 'leads' },
  { name: 'Собеседование назначено', source: 'leads' },
  { name: 'Собеседование проведено', source: 'deals', pipeline: 'Собеседование' },
  { name: 'Предоплата получена', source: 'deals', pipeline: 'Собеседование' },
  { name: 'Полная оплата есть', source: 'deals', pipeline: 'Продажи' },
]

const OVERALL_MILESTONES: MilestoneDef[] = [
  { name: ['Новая заявка (WhatsApp)', 'Новая заявка (Instagram)'], label: 'Новая заявка (WhatsApp)', source: 'leads' },
  { name: 'Собеседование назначено', source: 'leads' },
  { name: 'Собеседование проведено', source: 'deals', pipeline: 'Собеседование' },
  // Только воронка «Собеседование»: менеджер ставит предоплату там, а дальше карточка
  // уезжает в «Продажи» с той же стадией. Считать обе — значит посчитать одно событие
  // дважды, и дедупликация тут не спасает: повторная отметка приходит другим месяцем
  { name: 'Предоплата получена', source: 'deals', pipeline: 'Собеседование' },
  { name: 'Полная оплата есть', source: 'deals', pipeline: 'Продажи' },
]

// Этапы, убранные из воронки маркетинга: CV под «Предоплатой» — сразу к полной оплате.
// В замороженных месяцах они ещё лежат в снимке — прячем при чтении
const RETIRED_MILESTONES = new Set(['Одобрен педсоветом'])

type WithMilestones = { milestones?: MilestoneStat[] }

export function dropRetiredMilestones<T extends Record<string, unknown>>(snapshot: T): T {
  const mk = snapshot.marketing as { overall?: WithMilestones; sources?: WithMilestones[]; groups?: WithMilestones[] } | undefined
  if (!mk) return snapshot
  const clean = <S extends WithMilestones>(x: S): S =>
    x.milestones ? { ...x, milestones: x.milestones.filter(m => !RETIRED_MILESTONES.has(m.name)) } : x
  return {
    ...snapshot,
    marketing: {
      ...mk,
      overall: mk.overall && clean(mk.overall),
      sources: mk.sources?.map(clean),
      groups: mk.groups?.map(clean),
    },
  }
}

const REVENUE_STAGE = 'Полная оплата есть'
const REVENUE_PIPELINE = 'Продажи'

const NEW_REQUEST_STAGES = ['Новая заявка (WhatsApp)', 'Новая заявка (Instagram)']
// Стадии, уход в которые ПОСЛЕ «Новой заявки» снимает лид с заявок:
// «Перенести в зачисление» — звонок показал, что человек уже учится у нас.
// «Дубль» не вычитается (решение 09.12.2026): карточки от звонков по «Базе» и так сняты проверкой входа
const DROP_AFTER_REQUEST_STAGES = ['Перенести в зачисление']

// Начало воронки — вход отсюда в «Новую заявку» и есть заявка. Это запасное правило по листу,
// пока лид не проверен по истории Битрикса (request-check.ts): там тот же список по кодам стадий
const FROM_START_STAGES = ['Новое обращение', 'Новый лид', ...NEW_REQUEST_STAGES]
const INSTA_NO_PHONE = 'Инста Нет номера'

/**
 * Засчитан ли вход в «Новую заявку». Вердикт Битрикса главнее листа: «Предыдущий статус» в листе
 * заполнен неполно, а возврат из «Базы» приходит с пустым. Такой возврат выдаёт возраст карточки:
 * новая заявка — карточка не старше суток.
 */
function requestCounts(r: SheetRow, verdicts: RequestVerdicts): boolean {
  const v = verdicts.get(r.id)
  if (v !== undefined) return v
  if (FROM_START_STAGES.includes(r.prevStage)) return true
  const young = !r.created || r.ts - r.created <= 1
  if (r.prevStage === INSTA_NO_PHONE) return young
  return !r.prevStage && young
}

/**
 * Засчитана ли заявка: вход из начала воронки (requestCounts) и лид не увели после неё
 * в «Перенести в зачисление». Одно правило на «Маркетинг», «Хантеров» и «Воронки»
 */
export function isCountedRequest(r: SheetRow, dropped: Map<string, number>, verdicts: RequestVerdicts): boolean {
  if (!requestCounts(r, verdicts)) return false
  const movedAt = dropped.get(r.id)
  return movedAt === undefined || movedAt < r.ts
}

// Фильтр для «Воронок»: стадии «Новой заявки» считаются по правилу заявки, остальные — как есть
export function requestStageFilter(dropped: Map<string, number>, verdicts: RequestVerdicts) {
  return (stage: string, r: SheetRow) => !NEW_REQUEST_STAGES.includes(stage) || isCountedRequest(r, dropped, verdicts)
}

// Лиды с «Новой заявкой» в месяце — их и проверяет request-check.ts
export function requestLeadIds(leadsRows: SheetRow[], days: string[]): string[] {
  const daySet = new Set(days)
  return [...new Set(leadsRows
    .filter(r => r.id.startsWith('lead-') && daySet.has(r.dateKey) && NEW_REQUEST_STAGES.includes(r.stage) && !isTestTitle(r.title))
    .map(r => r.id))]
}

// Последняя такая отметка по каждому лиду
export function buildDropAfterRequestMap(leadsRows: SheetRow[]): Map<string, number> {
  const latest = new Map<string, number>()
  for (const r of leadsRows) {
    if (!DROP_AFTER_REQUEST_STAGES.includes(r.stage) || !r.id) continue
    const prev = latest.get(r.id)
    if (prev === undefined || r.ts > prev) latest.set(r.id, r.ts)
  }
  return latest
}

/**
 * Лист «Сделки» — лог событий, а не список сделок: одна карточка даёт строку на
 * каждое изменение стадии. Предоплату, например, отмечают в воронке «Собеседование»,
 * а после перехода карточки — ещё раз в «Продажах». Считаем сделку один раз, по
 * первому событию: предоплата получена тогда, когда получена, а не когда повторена.
 */
function uniqueDeals(rows: SheetRow[]): SheetRow[] {
  const first = new Map<string, SheetRow>()
  const withoutId: SheetRow[] = []
  for (const r of rows) {
    if (!r.id) { withoutId.push(r); continue }
    const prev = first.get(r.id)
    if (!prev || r.ts < prev.ts) first.set(r.id, r)
  }
  return [...first.values(), ...withoutId]
}

/**
 * Лист «Лиды» — журнал событий, одна карточка проходит стадию по несколько раз
 * (из «Новое обращение» лид уезжает в «Новая заявка» автоматически, и так по кругу).
 * Оставляем одно событие на карточку — самое раннее, за его днём лид и числится.
 * Для «Новой заявки» (передан verdicts) вдобавок:
 * - лид должен прийти из начала воронки и не от звонка по «Базе» — requestCounts;
 * - убираем тех, кого ПОСЛЕ заявки увели в «Перенести в зачисление»: заявка засчиталась авансом,
 *   а потом выяснилось, что человек уже наш. Отметка до заявки не в счёт.
 */
function uniqueLeads(rows: SheetRow[], dropped: Map<string, number>, verdicts: RequestVerdicts | null): SheetRow[] {
  const firstByLead = new Map<string, SheetRow>()
  const withoutId: SheetRow[] = []

  for (const r of rows) {
    if (!r.id) { withoutId.push(r); continue }  // без ссылки карточку не опознать — считаем как есть
    const prev = firstByLead.get(r.id)
    if (!prev || r.ts < prev.ts) firstByLead.set(r.id, r)
  }

  const kept = verdicts
    ? [...firstByLead.values()].filter(r => isCountedRequest(r, dropped, verdicts))
    : [...firstByLead.values()]

  return [...kept, ...withoutId]
}

function getMilestonesForSource(src: string): MilestoneDef[] {
  if (src === 'Instagram') {
    return [
      { name: 'Новая заявка (Instagram)', source: 'leads', noSourceFilter: true },
      ...MARKETING_MILESTONES.slice(1),
    ]
  }
  return MARKETING_MILESTONES
}

function makeSourceFilter(src: string): (r: SheetRow) => boolean {
  if (src === 'Instagram') return r => /instagram/i.test(r.tags)
  return r => r.source === src
}

function countOnDay(rows: SheetRow[], dateKey: string): number {
  return rows.filter(r => r.dateKey === dateKey).length
}

function sumForWeek(rows: SheetRow[], weekDays: string[]): number {
  const set = new Set(weekDays)
  return rows.filter(r => set.has(r.dateKey)).length
}

function sumAmountOnDay(rows: SheetRow[], dateKey: string): number {
  return rows.filter(r => r.dateKey === dateKey).reduce((s, r) => s + r.amount, 0)
}

function sumAmountForWeek(rows: SheetRow[], weekDays: string[]): number {
  const set = new Set(weekDays)
  return rows.filter(r => set.has(r.dateKey)).reduce((s, r) => s + r.amount, 0)
}

function buildMilestones(
  leadsRows: SheetRow[],
  dealsRows: SheetRow[],
  days: string[],
  weeks: string[][],
  sourceFilter: ((r: SheetRow) => boolean) | null,
  list: MilestoneDef[],
  dropped: Map<string, number>,
  verdicts: RequestVerdicts,
): MilestoneStat[] {
  const daySet = new Set(days)
  return list.map(m => {
    const rows = m.source === 'leads' ? leadsRows : dealsRows
    const names = Array.isArray(m.name) ? m.name : [m.name]
    const pipelines = m.pipeline ? (Array.isArray(m.pipeline) ? m.pipeline : [m.pipeline]) : null
    let matching = rows.filter(r => {
      const pipelineOk = pipelines ? pipelines.includes(r.pipeline) : true
      const sourceOk = m.noSourceFilter ? true : (sourceFilter ? sourceFilter(r) : true)
      return names.includes(r.stage) && pipelineOk && sourceOk && !isTestTitle(r.title)
    })
    if (m.source === 'deals') {
      matching = uniqueDeals(matching.filter(r => daySet.has(r.dateKey)))
    }
    if (m.source === 'leads') {
      // Уникальность считаем внутри месяца: иначе лид, заходивший в прошлом месяце,
      // выпал бы из текущего, а цифры месяца зависели бы от соседнего
      matching = uniqueLeads(
        matching.filter(r => daySet.has(r.dateKey)),
        dropped,
        names.some(n => NEW_REQUEST_STAGES.includes(n)) ? verdicts : null,
      )
    }
    const dayValues = days.map(d => countOnDay(matching, d))
    const weekValues = weeks.map(w => sumForWeek(matching, w))
    const total = dayValues.reduce((a, b) => a + b, 0)
    return { name: m.label ?? names[0], dayValues, weekValues, total }
  })
}

function buildRevenue(
  dealsRows: SheetRow[],
  days: string[],
  weeks: string[][],
  sourceFilter: ((r: SheetRow) => boolean) | null
): ValuesSet {
  const matching = uniqueDeals(dealsRows.filter(r =>
    r.stage === REVENUE_STAGE && r.pipeline === REVENUE_PIPELINE &&
    !isTestTitle(r.title) && (sourceFilter ? sourceFilter(r) : true)
  ))
  const dayValues = days.map(d => sumAmountOnDay(matching, d))
  const weekValues = weeks.map(w => sumAmountForWeek(matching, w))
  return { dayValues, weekValues, total: dayValues.reduce((a, b) => a + b, 0) }
}

/**
 * sources: null — все строки листа (общая карточка); список — сумма этих источников
 * (у группы — её источники и строка с именем группы, куда расход писали до 14.12.2026).
 */
function buildSpend(
  sources: string[] | null,
  days: string[],
  weeks: string[][],
  spendMap: SpendMap,
  rateMap: RateMap,
  leadsMilestone: MilestoneStat,
  interviewMilestone: MilestoneStat | undefined,
  salesMilestone: MilestoneStat,
  revenue: ValuesSet
): SpendMetrics {
  function getRaw(field: keyof SpendMap[string]): ValuesSet {
    const dayValues = days.map(dateKey => {
      if (sources === null) {
        const prefix = dateKey + '|'
        return Object.keys(spendMap).filter(k => k.startsWith(prefix)).reduce((s, k) => s + spendMap[k][field], 0)
      }
      return sources.reduce((s, src) => s + (spendMap[dateKey + '|' + src]?.[field] ?? 0), 0)
    })
    const weekValues = weeks.map(w =>
      w.reduce((s, d) => { const i = days.indexOf(d); return s + (i >= 0 ? dayValues[i] : 0) }, 0)
    )
    return { dayValues, weekValues, total: dayValues.reduce((a, b) => a + b, 0) }
  }

  const spent = getRaw('spent')
  const impressions = getRaw('impressions')
  const clicks = getRaw('clicks')
  const fbLeads = getRaw('fbLeads')

  const budgetDays = days.map((dateKey, i) => spent.dayValues[i] * (rateMap[dateKey] ?? 0))
  const budgetWeeks = weeks.map(w =>
    w.reduce((s, d) => { const i = days.indexOf(d); return s + (i >= 0 ? budgetDays[i] : 0) }, 0)
  )
  const budgetKzt: ValuesSet = { dayValues: budgetDays, weekValues: budgetWeeks, total: budgetDays.reduce((a, b) => a + b, 0) }

  return {
    spent, impressions, clicks, fbLeads, budgetKzt,
    ...spendRatios({ spent, impressions, clicks, fbLeads, budgetKzt }, leadsMilestone, interviewMilestone, salesMilestone, revenue),
  }
}

type SpendRaw = Pick<SpendMetrics, 'spent' | 'impressions' | 'clicks' | 'fbLeads' | 'budgetKzt'>
type SpendRatios = Omit<SpendMetrics, keyof SpendRaw>

/**
 * Доли и цены из сумм расходов и этапов воронки. Одни формулы для расчёта месяца и для
 * пересборки недель в снимках закрытых месяцев (lib/crm/weeks.ts)
 */
export function spendRatios(
  raw: SpendRaw,
  leads: ValuesSet,
  interview: ValuesSet | undefined,
  sales: ValuesSet,
  revenue: ValuesSet,
): SpendRatios {
  const div = (a: number[], b: number[], mult: number) => a.map((x, i) => safeDiv(x, b[i] ?? 0) * mult)
  const metric = (a: ValuesSet, b: ValuesSet, mult = 1): ValuesSet => ({
    dayValues: div(a.dayValues, b.dayValues, mult),
    weekValues: div(a.weekValues, b.weekValues, mult),
    total: safeDiv(a.total, b.total) * mult,
  })
  const { spent, impressions, clicks, fbLeads, budgetKzt } = raw
  const romi = (a: number[], b: number[]) => a.map((x, i) => safeDiv(x - (b[i] ?? 0), b[i] ?? 0) * 100)
  return {
    ctr: metric(clicks, impressions, 100),
    costPerClick: metric(spent, clicks),
    costPerLeadAnalytics: metric(spent, fbLeads),
    costPerLeadCrm: metric(spent, leads),
    costPerInterview: metric(spent, interview ?? leads),
    costPerClient: metric(spent, sales),
    costPerClientKzt: metric(budgetKzt, sales),
    romi: {
      dayValues: romi(revenue.dayValues, budgetKzt.dayValues),
      weekValues: romi(revenue.weekValues, budgetKzt.weekValues),
      total: safeDiv(revenue.total - budgetKzt.total, budgetKzt.total) * 100,
    },
  }
}

function collectSources(leadsRows: SheetRow[], dealsRows: SheetRow[]): string[] {
  const all = [...leadsRows, ...dealsRows]
  const set = new Set<string>()
  for (const r of all) { if (r.source) set.add(r.source) }
  if (all.some(r => /instagram/i.test(r.tags))) set.add('Instagram')
  return Array.from(set).sort()
}

/**
 * Разбивка работы хантеров. Заявка закрепляется за тем, кто значится
 * ответственным в её первом событии, назначенное собеседование — за тем,
 * кто стоит на строке назначения: это разные люди, если карточку передали.
 * Считаем карточки, а не строки, иначе повторные касания раздуют цифры.
 */
export function buildHunterStats(
  leadsRows: SheetRow[],
  dealsRows: SheetRow[],
  days: string[],
  weeks: string[][],
  hunters: Hunter[],
  dropped: Map<string, number>,
  verdicts: RequestVerdicts = new Map(),
): HunterStat[] {
  const daySet = new Set(days)
  const byPerson = (stages: string[], request: RequestVerdicts | null) => (name: string) => {
    const rows = leadsRows.filter(r =>
      stages.includes(r.stage) &&
      !isTestTitle(r.title) &&
      String(r.responsible ?? '').trim() === name &&
      daySet.has(r.dateKey)
    )
    return uniqueLeads(rows, dropped, request)
  }
  const newRequests = byPerson(NEW_REQUEST_STAGES, verdicts)
  const appointments = byPerson(['Собеседование назначено'], null)

  const toSet = (rows: SheetRow[]): ValuesSet => {
    const dayValues = days.map(d => countOnDay(rows, d))
    return { dayValues, weekValues: weeks.map(w => sumForWeek(rows, w)), total: dayValues.reduce((a, b) => a + b, 0) }
  }

  // Доходимость считаем по сделкам: только там есть обе стадии на одной карточке
  const dealsInMonth = dealsRows.filter(r => daySet.has(r.dateKey) && !isTestTitle(r.title) && r.pipeline === 'Собеседование')
  const heldIds = new Set(dealsInMonth.filter(r => r.stage === 'Собеседование проведено').map(r => r.id))
  const bookedBy = (name: string) => new Set(
    dealsInMonth.filter(r => r.stage === 'Собеседование назначено' && r.responsible === name).map(r => r.id)
  )

  return hunters.map(h => {
    const booked = bookedBy(h.name)
    return {
      name: h.name,
      share: h.share,
      leads: toSet(newRequests(h.name)),
      appointed: toSet(appointments(h.name)),
      bookedDeals: booked.size,
      heldDeals: [...booked].filter(id => heldIds.has(id)).length,
    }
  })
}

export function buildMarketingStats(
  leadsRows: SheetRow[],
  dealsRows: SheetRow[],
  days: string[],
  weeks: string[][],
  spendMap: SpendMap,
  rateMap: RateMap,
  groups: MergedGroup[] = [],
  verdicts: RequestVerdicts = new Map(),
) {
  const sources = collectSources(leadsRows, dealsRows)

  const dropped = buildDropAfterRequestMap(leadsRows)

  const monthDaySet = new Set(days)
  const totalLeads = uniqueLeads(
    leadsRows.filter(r =>
      monthDaySet.has(r.dateKey) &&
      NEW_REQUEST_STAGES.includes(r.stage) &&
      !isTestTitle(r.title)
    ),
    dropped,
    verdicts,
  ).length
  const totalSalesRows = uniqueDeals(dealsRows.filter(r =>
    monthDaySet.has(r.dateKey) &&
    r.stage === REVENUE_STAGE &&
    !isTestTitle(r.title)
  ))
  const totalRevenue = totalSalesRows.reduce((s, r) => s + r.amount, 0)

  const overallMilestones = buildMilestones(leadsRows, dealsRows, days, weeks, null, OVERALL_MILESTONES, dropped, verdicts)
  const overallRevenue = buildRevenue(dealsRows, days, weeks, null)
  const overallSpend = buildSpend(null, days, weeks, spendMap, rateMap, overallMilestones[0], overallMilestones[2], overallMilestones[overallMilestones.length - 1], overallRevenue)

  const sourceStats: SourceData[] = sources.map(src => {
    const filter = makeSourceFilter(src)
    const list = getMilestonesForSource(src)
    const milestones = buildMilestones(leadsRows, dealsRows, days, weeks, filter, list, dropped, verdicts)
    const revenue = buildRevenue(dealsRows, days, weeks, filter)
    const spend = buildSpend([src], days, weeks, spendMap, rateMap, milestones[0], milestones[2], milestones[milestones.length - 1], revenue)
    return { source: src, milestones, revenue, spend }
  })

  const zero = (): ValuesSet => ({
    dayValues: days.map(() => 0),
    weekValues: weeks.map(() => 0),
    total: 0,
  })

  const groupStats: GroupSourceData[] = groups.map(group => {
    const groupSources = sourceStats.filter(s => group.sources.includes(s.source))

    const templateMilestones = groupSources[0]?.milestones ?? MARKETING_MILESTONES.map(m => ({
      name: typeof m.name === 'string' ? m.name : (m.label ?? (m.name as string[])[0]),
      dayValues: days.map(() => 0),
      weekValues: weeks.map(() => 0),
      total: 0,
    }))

    const mergedMilestones: MilestoneStat[] = templateMilestones.map((m, idx) => ({
      name: m.name,
      dayValues: days.map((_, di) => groupSources.reduce((s, src) => s + (src.milestones[idx]?.dayValues[di] ?? 0), 0)),
      weekValues: weeks.map((_, wi) => groupSources.reduce((s, src) => s + (src.milestones[idx]?.weekValues[wi] ?? 0), 0)),
      total: groupSources.reduce((s, src) => s + (src.milestones[idx]?.total ?? 0), 0),
    }))

    const mergedRevenue: ValuesSet = groupSources.length > 0 ? {
      dayValues: days.map((_, di) => groupSources.reduce((s, src) => s + (src.revenue?.dayValues[di] ?? 0), 0)),
      weekValues: weeks.map((_, wi) => groupSources.reduce((s, src) => s + (src.revenue?.weekValues[wi] ?? 0), 0)),
      total: groupSources.reduce((s, src) => s + (src.revenue?.total ?? 0), 0),
    } : zero()

    const leadsMilestone = mergedMilestones[0] ?? { name: '', dayValues: days.map(() => 0), weekValues: weeks.map(() => 0), total: 0 }
    const salesMilestone = mergedMilestones[mergedMilestones.length - 1] ?? leadsMilestone

    return {
      source: group.name,
      sources: group.sources,
      milestones: mergedMilestones,
      revenue: mergedRevenue,
      spend: buildSpend([...new Set([...group.sources, group.name])], days, weeks, spendMap, rateMap, leadsMilestone, mergedMilestones[2], salesMilestone, mergedRevenue),
    }
  })

  return {
    summary: { totalLeads, totalSales: totalSalesRows.length, totalRevenue },
    overall: { milestones: overallMilestones, revenue: overallRevenue, spend: overallSpend },
    sources: sourceStats,
    groups: groupStats,
    unlinked: unlinkedSpend(spendMap, days, sources, groups),
  }
}

/**
 * Расход за месяц, который не попал ни в одну карточку: источника нет среди заявок и сделок
 * (по ссылке ещё не было заявок, объявление без ссылки) и это не имя группы. В общей карточке
 * эти деньги есть — список показывает, откуда они.
 */
function unlinkedSpend(spendMap: SpendMap, days: string[], sources: string[], groups: MergedGroup[]): { source: string; spent: number }[] {
  const daySet = new Set(days)
  const known = new Set([...sources, ...groups.map(g => g.name)])
  const out = new Map<string, number>()
  for (const [key, v] of Object.entries(spendMap)) {
    const cut = key.indexOf('|')
    const source = key.slice(cut + 1)
    if (!daySet.has(key.slice(0, cut)) || known.has(source) || !v.spent) continue
    out.set(source, (out.get(source) ?? 0) + v.spent)
  }
  return [...out]
    .map(([source, spent]) => ({ source, spent: Math.round(spent * 100) / 100 }))
    .filter(u => u.spent > 0)
    .sort((a, b) => b.spent - a.spent)
}
