// Нормы и условия оплаты раздела «Хантеры» (v2) по месяцам. Поле, заданное в месяце, действует на весь
// этот месяц и на следующие, пока его не поменяют; прошлые месяцы при этом не пересчитываются.
import type { HunterNorm, HvConfig, HvExpert, HvExtras, HvGrid, HvPersonCfg } from './types'
import { DEFAULT_OFF, normOff, type WorkSched } from '@/lib/utils/work-calendar'

/** Нормы, когда для человека ничего не задано: так считает отдел (лист месяца звонков задаёт свои). */
export const HV_DEFAULT: HvPersonCfg = {
  dials: 300, talkMin: 60, hours: 8, perHour: 30, dayStart: 9 * 60, dayEnd: 18 * 60,
  book: 25, bookUnit: 'week', heldPct: 75, off: [5, 6],
}

/** Эксперты месяца: из листа собеседований и те, кого добавили в разделе. */
export function expertsOf(v2: HvExtras | undefined, cfg: HvConfig | undefined, monthKey: string): Record<string, HvExpert> {
  const added = Object.entries(v2?.more ?? {}).filter(([name]) => (cfg?.experts?.[name] ?? '9') <= monthKey)
  return { ...v2?.experts, ...Object.fromEntries(added) }
}

const FIELDS: (keyof HvPersonCfg)[] = [
  'dials', 'talkMin', 'hours', 'perHour', 'dayStart', 'dayEnd', 'book', 'bookUnit', 'heldPct',
  'expBook', 'conduct', 'salesWeek', 'conv', 'base', 'per', 'grid', 'off',
]

const monthsUpTo = (cfg: HvConfig, monthKey: string) =>
  Object.keys(cfg.months).filter(m => m <= monthKey).sort()

/** Нормы из листа месяца звонков — запасной источник, пока в разделе норму не задали. */
export function normFallback(norm: HunterNorm | undefined): HvPersonCfg {
  if (!norm) return {}
  return {
    dials: norm.dials || undefined,
    talkMin: norm.talkMin || undefined,
    hours: norm.hours || undefined,
    perHour: norm.perHour || undefined,
    dayStart: norm.start ? Math.round(norm.start / 60) : undefined,
    dayEnd: norm.end ? Math.round(norm.end / 60) : undefined,
  }
}

/**
 * Настройки человека на месяц: по каждому полю — последнее заданное значение в этом месяце или раньше;
 * не задано нигде — из запасного источника, затем общие нормы отдела. null — «задано пустым».
 */
export function resolvePerson(cfg: HvConfig | undefined, monthKey: string, name: string,
                              fallback: HvPersonCfg = {}): HvPersonCfg {
  const out: HvPersonCfg = {}
  const months = cfg ? monthsUpTo(cfg, monthKey) : []
  for (const f of FIELDS) {
    let v: unknown = undefined
    for (const m of months) {
      const p = cfg!.months[m].people?.[name]
      if (p && p[f] !== undefined) v = p[f]
    }
    if (v === undefined) v = fallback[f]
    if (v === undefined) v = HV_DEFAULT[f]
    if (v !== undefined) (out as Record<string, unknown>)[f] = v
  }
  return out
}

const prevMonth = (mk: string) => {
  const [y, m] = mk.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

/**
 * График выходных человека на месяц. График месяца действует с даты offFrom, если её задали в этом месяце;
 * до неё — график прошлого месяца. Дата не переносится: в следующем месяце график действует с 1-го числа.
 */
export function schedOf(cfg: HvConfig | undefined, monthKey: string, name: string): WorkSched {
  const off = normOff(resolvePerson(cfg, monthKey, name).off) ?? [...DEFAULT_OFF]
  const from = cfg?.months[monthKey]?.people?.[name]?.offFrom
  if (!from || !from.startsWith(monthKey) || from <= `${monthKey}-01`) return { off }
  const prev = normOff(resolvePerson(cfg, prevMonth(monthKey), name).off) ?? [...DEFAULT_OFF]
  return prev.join(',') === off.join(',') ? { off } : { off, prev, from }
}

/** Где поле задано: в этом месяце, унаследовано из прошлого или не задано (значение по умолчанию). */
export function fieldSource(cfg: HvConfig | undefined, monthKey: string, name: string,
                            field: keyof HvPersonCfg): 'month' | 'inherited' | 'default' {
  if (!cfg) return 'default'
  if (cfg.months[monthKey]?.people?.[name]?.[field] !== undefined) return 'month'
  return monthsUpTo(cfg, monthKey).some(m => cfg.months[m].people?.[name]?.[field] !== undefined)
    ? 'inherited' : 'default'
}

/** Сетки бонуса месяца — из последнего месяца, где их задавали. */
export function resolveGrids(cfg: HvConfig | undefined, monthKey: string): HvGrid[] {
  if (!cfg) return []
  let grids: HvGrid[] = []
  for (const m of monthsUpTo(cfg, monthKey)) if (cfg.months[m].grids) grids = cfg.months[m].grids!
  return grids
}

/** Работал ли человек хотя бы день месяца: даты прихода и увольнения задаются в разделе. */
export function worksInMonth(cfg: HvConfig | undefined, name: string, first: string, last: string): boolean {
  const d = cfg?.dates[name]
  return (!d?.start || d.start <= last) && (!d?.end || d.end >= first)
}
