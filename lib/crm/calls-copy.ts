import { sheetValues, updateRange, appendRow, ensureSheet } from './sheets'
import { serialToDateKey } from './utils'
import { isDemo } from '@/lib/demo/mode'

/**
 * Копия сырых звонков закрытого месяца. Строки прошлого месяца 4-го числа уезжают из таблицы
 * звонков в архив, а снимок отчёта хранит уже посчитанное — по нему месяц не пересчитать,
 * если правила расчёта поменяются (новый вид раздела, другое сопоставление имён). Поэтому
 * вместе со снимком кладутся и сами строки месяца, ужатые: только столбцы, которые читает
 * расчёт, повторяющиеся строки — словарём, время — секундами от начала месяца.
 *
 * Лист CallsCopy таблицы CRM: строка на месяц — [calls:YYYY-MM, когда, сводка, куски…].
 */
const SHEET = 'CallsCopy'
const CHUNK = 45000          // ниже предела клетки в 50 000 знаков
const COLS = 120             // A ключ, B когда, C сводка, D… куски — до ~5 МБ на месяц

type Cell = string | number | boolean
/** Строки листов как их отдаёт API: «Звонки» с A2:L, «Звонки WhatsApp» с A4:F, «Пользователи» A:C. */
export type CallsRaw = { calls: Cell[][]; wa: Cell[][]; users: Cell[][] }

type Packed = {
  v: 1
  month: string
  base: number                 // серийный номер первого дня: от него отсчитывается время звонка
  dict: string[]               // направление, статус, исход, имена
  // [направление, статус, секунд от base, номер, кто, длительность, исход] — столбцы A, B, C, E, F, G, L
  calls: [number, number, number, string, number, number, number][]
  wa: Cell[][]
  users: Cell[][]
}

const str = (v: unknown) => String(v ?? '').trim()
const key = (monthKey: string) => `calls:${monthKey}`

function colName(n: number): string {
  let s = ''
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

const inMonth = (v: unknown, monthKey: string) => {
  const serial = Number(v)
  return Number.isFinite(serial) && serial >= 1000 && serialToDateKey(Math.floor(serial)).startsWith(monthKey)
}

export const hasMonthCalls = (raw: CallsRaw, monthKey: string) => raw.calls.some(r => inMonth(r?.[2], monthKey))

function pack(monthKey: string, raw: CallsRaw): Packed {
  const [y, m] = monthKey.split('-').map(Number)
  const base = Date.UTC(y, m - 1, 1) / 86400000 + 25569
  const dict: string[] = []
  const at = new Map<string, number>()
  const id = (v: unknown) => {
    const s = str(v)
    let i = at.get(s)
    if (i === undefined) { i = dict.length; dict.push(s); at.set(s, i) }
    return i
  }
  const calls: Packed['calls'] = []
  for (const r of raw.calls) {
    if (!inMonth(r?.[2], monthKey)) continue
    calls.push([id(r[0]), id(r[1]), Math.round((Number(r[2]) - base) * 86400), str(r[4]), id(r[5]),
                Number(r[6]) || 0, id(r[11])])
  }
  return {
    v: 1, month: monthKey, base, dict, calls,
    wa: raw.wa.filter(r => inMonth(r?.[0], monthKey)),
    // из «Пользователей» нужны имя и роль; столбец B не берём
    users: raw.users.map(r => [str(r?.[0]), '', str(r?.[2])]).filter(r => r[0]),
  }
}

function unpack(p: Packed): CallsRaw {
  const calls = p.calls.map(([dir, status, t, phone, who, sec, outcome]) => {
    const row: Cell[] = new Array(12).fill('')
    row[0] = p.dict[dir]; row[1] = p.dict[status]
    row[2] = (p.base * 86400 + t) / 86400
    row[4] = phone; row[5] = p.dict[who]; row[6] = sec; row[11] = p.dict[outcome]
    return row
  })
  return { calls, wa: p.wa, users: p.users }
}

async function findRow(monthKey: string): Promise<{ row: number; calls: number }> {
  const rows = await sheetValues(SHEET, 'A1:C').catch(() => [] as Cell[][])
  const i = rows.findIndex(r => str(r?.[0]) === key(monthKey))
  if (i < 0) return { row: -1, calls: 0 }
  let calls = 0
  try { calls = Number(JSON.parse(str(rows[i][2])).calls) || 0 } catch {}
  return { row: i + 1, calls }
}

export async function readCallsCopy(monthKey: string): Promise<CallsRaw | null> {
  if (isDemo()) return null
  const found = await findRow(monthKey)
  if (found.row < 0) return null
  const rows = await sheetValues(SHEET, `D${found.row}:${colName(COLS)}${found.row}`)
  const json = (rows[0] ?? []).filter((c): c is string => typeof c === 'string').join('')
  try { return unpack(JSON.parse(json) as Packed) } catch { return null }
}

/**
 * Сохранить копию месяца. Как и снимок, не затирает более полную: если в сохранённой копии
 * звонков больше, строки уже уезжают в архив.
 */
export async function saveCallsCopy(
  monthKey: string, raw: CallsRaw,
): Promise<{ status: 'saved' | 'kept' | 'empty' | 'demo'; calls?: number; was?: number; chars?: number }> {
  if (isDemo()) return { status: 'demo' }
  const packed = pack(monthKey, raw)
  if (!packed.calls.length) return { status: 'empty' }
  await ensureSheet(SHEET, COLS)
  const found = await findRow(monthKey)
  if (found.row > 0 && found.calls > packed.calls.length) return { status: 'kept', calls: packed.calls.length, was: found.calls }

  const json = JSON.stringify(packed)
  const chunks: string[] = []
  for (let i = 0; i < json.length; i += CHUNK) chunks.push(json.slice(i, i + CHUNK))
  if (chunks.length > COLS - 3) throw new Error(`calls copy too large: ${json.length} chars`)
  const summary = JSON.stringify({ calls: packed.calls.length, wa: packed.wa.length, users: packed.users.length, chars: json.length })
  // пустые строки, а не null: null API пропускает, и хвост прежней, более длинной копии остался бы
  const values: string[] = [key(monthKey), new Date().toISOString(), summary, ...chunks]
  while (values.length < COLS) values.push('')
  if (found.row > 0) await updateRange(SHEET, `A${found.row}:${colName(COLS)}${found.row}`, [values], 'RAW')
  else await appendRow(SHEET, values, 'RAW')     // append сам растит сетку вниз
  return { status: 'saved', calls: packed.calls.length, chars: json.length }
}
