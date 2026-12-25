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
const PREPAY20_STAGE = /20\s*[кk]|\+\s*20/i
const PREPAY20_CODES = new Set(['UC_0HBV26', 'UC_BPODEM'])
const PREPAY20_PIPELINE = 'Продажи'

export function buildPrepay20Stats(dealsRows: SheetRow[], days: string[], weeks: string[][]): MilestoneStat {
  const rows = dealsRows.filter(r =>
    (r.pipeline === PREPAY20_PIPELINE || !r.pipeline)
    && (PREPAY20_STAGE.test(r.stage) || PREPAY20_CODES.has(r.stage))
    && !isTestTitle(r.title))
  return buildRowStat(PREPAY20_NAME, rows, days, weeks)
}
