import { sheetValues, updateRange, appendRow, deleteSheetRow } from './sheets'
import { serialToDateKey } from './utils'

const SHEET = 'Snapshots'
const CHUNK = 45000          // stay well under 50 000-char cell limit
const MAX_COLS = 26          // A–Z

/**
 * Ключ месяца в колонке A. Часть строк записана до перехода на RAW — там
 * вместо «2026-09» лежит серийный номер даты (46266), такие тоже узнаём.
 */
function rowMonth(cell: string | number | boolean | undefined): string {
  if (typeof cell === 'number' && cell > 1000) return serialToDateKey(cell).slice(0, 7)
  return String(cell ?? '')
}

async function findRow(monthKey: string): Promise<number> {
  let values: (string | number | boolean)[][] = []
  // Read from row 1 (no assumed header row in Snapshots sheet)
  try { values = await sheetValues(SHEET, 'A1:A') } catch { return -1 }
  for (let i = 0; i < values.length; i++) {
    if (rowMonth(values[i]?.[0]) === monthKey) return i + 1  // 1-indexed
  }
  return -1
}

/** Месяц закрыт снимком: экран берёт цифры из него, правка рабочих листов ничего не изменит. */
export async function hasSnapshot(monthKey: string): Promise<boolean> {
  return (await findRow(monthKey)) > 0
}

export async function readSnapshot(monthKey: string): Promise<Record<string, unknown> | null> {
  return (await readSnapshots([monthKey]))[monthKey] ?? null
}

/** Несколько снимков одним чтением листа: месяц и его соседи для крайних недель. */
export async function readSnapshots(monthKeys: string[]): Promise<Record<string, Record<string, unknown> | null>> {
  const out: Record<string, Record<string, unknown> | null> = Object.fromEntries(monthKeys.map(k => [k, null]))
  let values: (string | number | boolean)[][] = []
  // Read from row 1 so we don't miss data written to the first row
  try { values = await sheetValues(SHEET, 'A1:Z') } catch { return out }
  const wanted = new Set(monthKeys)
  for (const row of values) {
    const key = rowMonth(row[0])
    if (!wanted.has(key)) continue
    wanted.delete(key)  // первая строка месяца, как и раньше
    // Columns D (index 3) onward hold JSON chunks
    const chunks = row
      .slice(3)
      .filter((c): c is string => typeof c === 'string' && c.length > 0)
    const json = chunks.join('')
    if (!json) continue
    try { out[key] = JSON.parse(json) } catch { /* битый снимок — как нет снимка */ }
  }
  return out
}

export async function writeSnapshot(monthKey: string, data: unknown): Promise<void> {
  const json = JSON.stringify(data)
  const chunks: string[] = []
  for (let i = 0; i < json.length; i += CHUNK) {
    chunks.push(json.slice(i, i + CHUNK))
  }

  const now = new Date().toISOString()
  // [monthKey, now, 'system', chunk0, chunk1, ...]
  // Хвост — пустыми строками, не null: null API пропускает, и куски прежнего, более длинного
  // снимка остались бы в строке — склеенный JSON не разобрался бы, и месяц показал бы нули
  const dataValues: (string | null)[] = [monthKey, now, 'system', ...chunks]
  while (dataValues.length < MAX_COLS) dataValues.push('')
  const rowValues = dataValues.slice(0, MAX_COLS)  // cap at Z

  // Только RAW: с USER_ENTERED ключ «2026-09» Google превращает в дату (46266),
  // строка перестаёт находиться по месяцу, и замороженный месяц пропадает из дашборда
  const row = await findRow(monthKey)
  if (row > 0) {
    await updateRange(SHEET, `A${row}:Z${row}`, [rowValues as (string | number | null)[]], 'RAW')
  } else {
    await appendRow(SHEET, rowValues as (string | number | null)[], 'RAW')
  }
}

export async function deleteSnapshot(monthKey: string): Promise<void> {
  const row = await findRow(monthKey)
  if (row > 0) await deleteSheetRow(SHEET, row)
}
