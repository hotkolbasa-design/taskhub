import { buildRowStat } from './pipelines'
import { isTestTitle } from './utils'
import type { MilestoneStat, SheetRow } from './types'

/**
 * Предоплата 20 тыс — бронь места с 3-й четверти (3 тыс + 17 тыс), стадия воронки «Продажи».
 * Стадию переименовывают: «3 чтв 20К» до 21.12.2026, потом «3чтв 20К++++», — поэтому по признаку
 * «20К» в имени, а не по точному названию
 */
export const PREPAY20_NAME = 'Предоплата 20 тыс получена'
const PREPAY20_STAGE = /20\s*[кk]/i
const PREPAY20_PIPELINE = 'Продажи'

export function buildPrepay20Stats(dealsRows: SheetRow[], days: string[], weeks: string[][]): MilestoneStat {
  const rows = dealsRows.filter(r =>
    r.pipeline === PREPAY20_PIPELINE && PREPAY20_STAGE.test(r.stage) && !isTestTitle(r.title))
  return buildRowStat(PREPAY20_NAME, rows, days, weeks)
}
