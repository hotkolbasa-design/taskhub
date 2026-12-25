import { buildRowStat } from './pipelines'
import { isTestTitle } from './utils'
import type { MilestoneStat, SheetRow } from './types'

/**
 * Предоплата 20 тыс — бронь места с 3-й четверти (3 тыс + 17 тыс), стадия воронки «Продажи».
 * Стадию не переименовывают, а заводят заново и переносят в неё сделки: «3 чтв 20К» (UC_UE1H42),
 * с 21.12.2026 «3чтв 20К++++» (UC_0HBV26), с 25.12.2026 «3 чт +20+++++++++» (UC_BPODEM). Поэтому
 * признак — «20К» или «+20» в имени. Пока лист «Воронки» не обновлён, интеграция пишет новую стадию
 * кодом и без воронки, поэтому коды тоже учитываются. Сделка считается раз в месяц, в день первого
 * входа, так что перенос между такими стадиями второй раз не считается
 */
export const PREPAY20_NAME = 'Предоплата 20 тыс получена'
export const PREPAY20_PAID_NAME = 'из них полная оплата есть'
export const PREPAY20_WAITING_NAME = 'из них ждём полную оплату'
const PREPAY20_STAGE = /20\s*[кk]|\+\s*20/i
const PREPAY20_CODES = new Set(['UC_0HBV26', 'UC_BPODEM'])
const PREPAY20_PIPELINE = 'Продажи'
const FULL_STAGE = 'Полная оплата есть'

const inSales = (r: SheetRow) => r.pipeline === PREPAY20_PIPELINE || !r.pipeline

export type Prepay20Stats = { prepay20: MilestoneStat; prepay20Paid: MilestoneStat; prepay20Waiting: MilestoneStat }

/**
 * Что стало с бронями (замечание 130): «полная оплата есть» — после брони сделка дошла до «Полная оплата есть»
 * в любой день, «ждём» — ещё нет. Обе строки стоят в день брони, поэтому вместе дают строку брони
 */
export function buildPrepay20Stats(dealsRows: SheetRow[], days: string[], weeks: string[][]): Prepay20Stats {
  const rows = dealsRows.filter(r =>
    inSales(r) && (PREPAY20_STAGE.test(r.stage) || PREPAY20_CODES.has(r.stage)) && !isTestTitle(r.title))

  const bookedAt = new Map<string, number>()
  for (const r of rows) {
    const was = bookedAt.get(r.id)
    if (r.id && (was === undefined || r.ts < was)) bookedAt.set(r.id, r.ts)
  }
  const paid = new Set<string>()
  for (const r of dealsRows) {
    const at = bookedAt.get(r.id)
    if (at !== undefined && r.stage === FULL_STAGE && inSales(r) && r.ts >= at) paid.add(r.id)
  }

  return {
    prepay20: buildRowStat(PREPAY20_NAME, rows, days, weeks),
    prepay20Paid: buildRowStat(PREPAY20_PAID_NAME, rows.filter(r => paid.has(r.id)), days, weeks),
    prepay20Waiting: buildRowStat(PREPAY20_WAITING_NAME, rows.filter(r => !paid.has(r.id)), days, weeks),
  }
}
