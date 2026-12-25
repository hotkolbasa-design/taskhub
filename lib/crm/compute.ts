import { unstable_cache } from 'next/cache'
import { readSheetRows } from './read-sheet'
import { loadPipelineDefinitions, buildPipelineStats } from './pipelines'
import { buildPrepay20Stats } from './prepay20'
import { buildMarketingStats, buildHunterStats, buildDropAfterRequestMap, requestLeadIds, requestStageFilter } from './marketing'
import { loadRequestVerdicts } from './request-check'
import { findDeletedLeads } from './deleted-leads'
import { readSpendSheet, readRateMap } from './spend'
import { readAdAutofillStatus } from './ad-autofill'
import { getMergedGroups, getMonthPlans, getHunters } from './settings'
import { DEFAULT_PLAN } from './plan'
import { getMonthDays, getLeadWeekGroups, formatDay, formatWeek } from './utils'
import type { DashData } from './types'
import { t } from '@/lib/i18n'

// Fetch USD→KZT rate from free CDN (fawazahmed0, no API key, updated daily)
async function fetchUsdKztRate(): Promise<number> {
  try {
    const res = await fetch(
      'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json',
      { next: { revalidate: 3600 } }
    )
    if (!res.ok) return 0
    const data = await res.json()
    const kzt = data?.usd?.kzt
    return kzt ? Math.round(kzt) : 0
  } catch {
    return 0
  }
}

/**
 * Тег кэша месяца. Любое сохранение (расход, курс, план, группы, источники)
 * сбрасывает его — иначе правка не появилась бы на экране до истечения срока.
 */
export const crmCacheTag = (monthKey: string) => `crm:${monthKey}`

/**
 * Кэшированный расчёт месяца. Полный пересчёт читает «Лиды», «Сделки», расходы,
 * курс и настройки, а затем строит воронку по дням и неделям для всех источников —
 * это основная статья процессорного времени проекта. Без кэша он повторялся на
 * каждое открытие вкладки, и пять сотрудников давали пять одинаковых пересчётов.
 */
export function getCachedDashboard(monthKey: string): Promise<DashData> {
  return unstable_cache(
    () => computeDashboardData(monthKey),
    ['crm-dashboard', monthKey],
    { revalidate: CRM_CACHE_SECONDS, tags: ['crm', crmCacheTag(monthKey)] },
  )()
}

export const CRM_CACHE_SECONDS = 300

export async function computeDashboardData(monthKey: string): Promise<DashData> {
  const [yearStr, monthStr] = monthKey.split('-')
  const year = parseInt(yearStr)
  const month = parseInt(monthStr) - 1  // 0-indexed

  const days = getMonthDays(year, month)
  const weeks = getLeadWeekGroups(days)

  // Fetch all data in parallel (including auto exchange rate)
  // Прошлые месяцы живут снапшотами: 3-го числа их фиксирует /api/cron/freeze,
  // 4-го скрипт Битрикса уносит строки в архив. Здесь — только рабочие листы
  const [pipelineDefs, allLeadsRows, rawDealsRows, spendSheet, rateMap, groups, autoRate, monthPlans, hunterList, adAutofill] = await Promise.all([
    loadPipelineDefinitions(),
    readSheetRows('Лиды'),
    readSheetRows('Сделки'),
    readSpendSheet(),
    readRateMap(),
    getMergedGroups(),
    fetchUsdKztRate(),
    getMonthPlans(),
    getHunters(),
    readAdAutofillStatus(),
  ])
  const spendMap = spendSheet.map

  const plan = monthPlans[monthKey] ?? DEFAULT_PLAN

  // Fill days that have no manually-set rate with the auto-fetched rate
  if (autoRate > 0) {
    for (const day of days) {
      if (!rateMap[day]) rateMap[day] = autoRate
    }
  }

  // Какие входы в «Новую заявку» — настоящие заявки: проверка по истории стадий Битрикса.
  // Правило одно для «Воронок», «Маркетинга» и «Хантеров»
  // Удалённые в Битриксе лиды (пробные, ошибочные) остаются в журнале — их не считает ни один раздел
  const [verdicts, deletedLeads] = await Promise.all([
    loadRequestVerdicts(monthKey, requestLeadIds(allLeadsRows, days)),
    findDeletedLeads(allLeadsRows, days),
  ])
  const leadsRows = deletedLeads.size ? allLeadsRows.filter(r => !deletedLeads.has(r.id)) : allLeadsRows
  const dropped = buildDropAfterRequestMap(leadsRows)

  // Новую стадию скрипт Битрикса пишет без воронки, пока её нет в листе «Воронки» (21.12.2026 — 48 строк
  // «Продаж»), и «Воронки CRM» их теряли. Воронку берём из листа, если стадия живёт ровно в одной
  const stagePipeline = new Map<string, string | null>()
  for (const dp of pipelineDefs.dealPipelines) for (const st of dp.stages) {
    const was = stagePipeline.get(st)
    stagePipeline.set(st, was === undefined || was === dp.name ? dp.name : null)
  }
  const dealsRows = rawDealsRows.map(r => r.pipeline ? r : { ...r, pipeline: stagePipeline.get(r.stage) ?? '' })

  const pipelines = [
    buildPipelineStats('Лиды', pipelineDefs.leadStages, leadsRows, days, weeks, () => true, requestStageFilter(dropped, verdicts)),
    ...pipelineDefs.dealPipelines.map(dp =>
      buildPipelineStats(dp.name, dp.stages, dealsRows, days, weeks, r => r.pipeline === dp.name)
    ),
  ]

  const marketing = buildMarketingStats(leadsRows, dealsRows, days, weeks, spendMap, rateMap, groups, verdicts)
  const hunters = buildHunterStats(leadsRows, dealsRows, days, weeks, hunterList, dropped, verdicts)
  const { prepay20, prepay20Paid, prepay20Waiting } = buildPrepay20Stats(dealsRows, days, weeks)

  return {
    monthKey,
    days: days.map(formatDay),
    daysIso: days,
    weeks: weeks.map(formatWeek),
    weekDays: weeks,
    pipelines,
    marketing,
    prepay20,
    prepay20Paid,
    prepay20Waiting,
    hunters,
    rateMap,
    plan,
    spendManual: Object.fromEntries(Object.entries(spendSheet.manual).filter(([k]) => k.startsWith(monthKey))),
    adAutofill,
    computedAt: new Date().toISOString(),  // из кэша придёт время расчёта, а не ответа
  }
}

const MONTH_NAMES_RU = [
  'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
]

// Следующий месяц идёт первым, чтобы план можно было выставить до его начала.
// Он помечен future: дашборд по умолчанию открывает всё равно текущий месяц.
export function getAvailableMonths(): { key: string; label: string; future?: boolean }[] {
  const months: { key: string; label: string; future?: boolean }[] = []
  const now = new Date()
  for (let i = -1; i < 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const y = d.getFullYear()
    const m = d.getMonth()
    const future = i < 0
    months.push({
      key: `${y}-${String(m + 1).padStart(2, '0')}`,
      label: `${t(MONTH_NAMES_RU[m])} ${y}${future ? t(' · план') : ''}`,
      ...(future ? { future: true } : {}),
    })
  }
  return months
}
