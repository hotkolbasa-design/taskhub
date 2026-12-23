import { sheetValues } from './sheets'
import { stripPipeline, isTestTitle } from './utils'
import type { SheetRow, MilestoneStat, PipelineStat, PipelineDefinitions } from './types'

export async function loadPipelineDefinitions(): Promise<PipelineDefinitions> {
  const data = await sheetValues('Воронки', 'A2:B')
  const leadStages: string[] = []
  const dealPipelines: { name: string; stages: string[] }[] = []
  let current: { name: string; stages: string[] } | null = null
  let inLeads = false

  for (const row of data) {
    const name = stripPipeline(String(row[0] ?? ''))
    const id = String(row[1] ?? '').trim()
    const isPipeline = id === 'LEADS' || id === '0' || /^[0-9]+$/.test(id)

    if (isPipeline) {
      if (id === 'LEADS') { inLeads = true; current = null }
      else { inLeads = false; current = { name, stages: [] }; dealPipelines.push(current) }
      continue
    }
    if (!name && !id) continue
    if (inLeads) leadStages.push(name)
    else if (current) current.stages.push(name)
  }

  return { leadStages, dealPipelines }
}

function countOnDay(rows: SheetRow[], dateKey: string): number {
  return rows.filter(r => r.dateKey === dateKey).length
}

function sumForWeek(rows: SheetRow[], weekDays: string[]): number {
  const set = new Set(weekDays)
  return rows.filter(r => set.has(r.dateKey)).length
}

/**
 * Листы «Лиды» и «Сделки» — лог событий: карточка, которую роботы Битрикса гоняют по кругу между
 * двумя стадиями, даёт тысячи строк за вечер (октябрь и ноябрь 2026: до 2 800 строк на один лид).
 * Поэтому карточка считается в стадии один раз за месяц — в день первого входа, как в «Маркетинге»
 * и в истории стадий Битрикса. Строки без ссылки опознать нельзя — они идут как есть.
 */
function firstEntries(rows: SheetRow[], monthDays: Set<string>): SheetRow[] {
  const first = new Map<string, SheetRow>()
  const withoutId: SheetRow[] = []
  for (const r of rows) {
    if (!monthDays.has(r.dateKey)) continue
    if (!r.id) { withoutId.push(r); continue }
    const prev = first.get(r.id)
    if (!prev || r.ts < prev.ts) first.set(r.id, r)
  }
  return [...first.values(), ...withoutId]
}

/** Счётчик по своему отбору строк: карточка один раз за месяц, в день первого входа. */
export function buildRowStat(name: string, rows: SheetRow[], days: string[], weeks: string[][]): MilestoneStat {
  const matching = firstEntries(rows, new Set(days))
  const dayValues = days.map(d => countOnDay(matching, d))
  const weekValues = weeks.map(w => sumForWeek(matching, w))
  return { name, dayValues, weekValues, total: dayValues.reduce((a, b) => a + b, 0) }
}

/**
 * keep — отбор после первого входа. Им «Лиды» считают «Новую заявку» по правилу «Маркетинга»
 * (requestStageFilter): без него сюда попадали возвраты из «Базы» и ушедшие в «Перенести
 * в зачисление», и одна мера в двух разделах расходилась
 */
export function buildPipelineStats(
  name: string,
  stages: string[],
  rows: SheetRow[],
  days: string[],
  weeks: string[][],
  pipelineFilter: (r: SheetRow) => boolean,
  keep?: (stage: string, r: SheetRow) => boolean,
): PipelineStat {
  const monthDays = new Set(days)
  const stageStats: MilestoneStat[] = stages.map(stageName => {
    let matching = firstEntries(rows.filter(r =>
      r.stage === stageName && pipelineFilter(r) && !isTestTitle(r.title)
    ), monthDays)
    // строки без ссылки на карточку не опознать — идут как есть, как в «Маркетинге»
    if (keep) matching = matching.filter(r => !r.id || keep(stageName, r))
    const dayValues = days.map(d => countOnDay(matching, d))
    const weekValues = weeks.map(w => sumForWeek(matching, w))
    const total = dayValues.reduce((a, b) => a + b, 0)
    return { name: stageName, dayValues, weekValues, total }
  })
  return { name, stages: stageStats }
}
