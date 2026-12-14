import { sheetValues, updateRanges, appendRow } from './sheets'
import { serialToDateKey } from './utils'
import type { SpendMap, SpendManualMap, RateMap } from './types'

export const SPEND_SHEET = 'МаркетингРасходы'
const SHEET = SPEND_SHEET

export function parseDateKey(raw: string | number | boolean | undefined): string {
  if (typeof raw === 'number' && raw >= 1) return serialToDateKey(raw)
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  return ''
}

export function dateIsoToSerial(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / 86400000 + 25569)
}

export async function readSpendMap(): Promise<SpendMap> {
  return (await readSpendSheet()).map
}

/**
 * Расходы и ручные пометки одним чтением. manual — поля, внесённые руками в TaskHub (колонка G),
 * по ключу «дата|источник»; у повторов ключа пометки складываются.
 */
export async function readSpendSheet(): Promise<{ map: SpendMap; manual: SpendManualMap }> {
  let values: (string | number | boolean)[][] = []
  try { values = await sheetValues(SHEET, 'A2:G') } catch { return { map: {}, manual: {} } }
  const map: SpendMap = {}
  const manual: SpendManualMap = {}
  for (const row of values) {
    const dateKey = parseDateKey(row[0])
    const source = String(row[1] ?? '').trim()
    if (!dateKey || !source) continue
    const key = `${dateKey}|${source}`
    const prev = map[key] ?? { spent: 0, impressions: 0, clicks: 0, fbLeads: 0 }
    // Merge rows with same key: keep last non-zero per field (handles duplicate rows from old broken saves)
    map[key] = {
      spent: (Number(row[2]) || 0) || prev.spent,
      impressions: (Number(row[3]) || 0) || prev.impressions,
      clicks: (Number(row[4]) || 0) || prev.clicks,
      fbLeads: (Number(row[5]) || 0) || prev.fbLeads,
    }
    const fields = parseManualFields(row[6])
    if (fields.size) manual[key] = SPEND_FIELDS.filter(f => fields.has(f) || manual[key]?.includes(f))
  }
  return { map, manual }
}

export async function readRateMap(): Promise<RateMap> {
  let values: (string | number | boolean)[][] = []
  try { values = await sheetValues(SHEET, 'H2:I') } catch { return {} }
  const map: RateMap = {}
  for (const row of values) {
    const dateKey = parseDateKey(row[0])
    const rate = Number(row[1]) || 0
    if (dateKey && rate) map[dateKey] = rate
  }
  return map
}

export type SpendField = 'spent' | 'impressions' | 'clicks' | 'fbLeads'
export const SPEND_FIELDS: SpendField[] = ['spent', 'impressions', 'clicks', 'fbLeads']
const FIELD_COL: Record<SpendField, string> = { spent: 'C', impressions: 'D', clicks: 'E', fbLeads: 'F' }

/**
 * Колонка G — кто заполнил строку: «авто · Meta» / «авто · Google» ставит автозаполнение из выгрузок
 * рекламных кабинетов, «вручную: Клики, Лиды» — правка в TaskHub. Поля из «вручную» автозаполнение
 * не перезаписывает.
 */
const FIELD_MARK: Record<SpendField, string> = { spent: 'Потрачено', impressions: 'Показы', clicks: 'Клики', fbLeads: 'Лиды' }
export const MARK_HEADER = 'Заполнено'
export const MARK_DUPLICATE = 'дубль'

export function parseManualFields(mark: unknown): Set<SpendField> {
  const out = new Set<SpendField>()
  const m = String(mark ?? '').match(/вручную:\s*([^;]*)/i)
  if (!m) return out
  for (const part of m[1].split(',')) {
    const field = SPEND_FIELDS.find(f => FIELD_MARK[f].toLowerCase() === part.trim().toLowerCase())
    if (field) out.add(field)
  }
  return out
}

// Канал Google автозаполнения — источник на листе расходов
export const GOOGLE_SOURCE = 'Googl'

export type AutoPlatform = 'Google' | 'Meta'

/** Площадка из пометки «авто · Meta». Пометки до 14.12.2026 писались без площадки: Google вёл только «Googl». */
export function markPlatform(mark: unknown, source: string): AutoPlatform | null {
  const s = String(mark ?? '')
  if (!/авто/i.test(s)) return null
  if (/google/i.test(s)) return 'Google'
  if (/meta/i.test(s)) return 'Meta'
  return source === GOOGLE_SOURCE ? 'Google' : 'Meta'
}

export function formatMark(auto: AutoPlatform | null, manual: Set<SpendField>): string {
  const parts: string[] = []
  if (auto) parts.push(`авто · ${auto}`)
  const fields = SPEND_FIELDS.filter(f => manual.has(f))
  if (fields.length) parts.push(`вручную: ${fields.map(f => FIELD_MARK[f]).join(', ')}`)
  return parts.join('; ')
}

/**
 * value: null — поле стёрли: пометка «вручную» снимается, и автозаполнение снова ведёт его само
 * (у дней до него или у каналов без выгрузки остаётся 0).
 */
export async function saveSpendValue(dateIso: string, source: string, field: string, value: number | null): Promise<void> {
  if (!SPEND_FIELDS.includes(field as SpendField)) throw new Error(`Unknown field: ${field}`)
  const f = field as SpendField

  let rows: (string | number | boolean)[][] = []
  try { rows = await sheetValues(SHEET, 'A2:G') } catch {}

  for (let i = 0; i < rows.length; i++) {
    const rowDate = parseDateKey(rows[i][0])
    const rowSource = String(rows[i][1] ?? '').trim()
    if (rowDate === dateIso && rowSource === source) {
      const mark = String(rows[i][6] ?? '')
      const manual = parseManualFields(mark)
      if (value === null) manual.delete(f)
      else manual.add(f)
      await updateRanges(SHEET, [
        { range: `${FIELD_COL[f]}${i + 2}`, values: [[value ?? 0]] },
        { range: `G${i + 2}`, values: [[formatMark(markPlatform(mark, source), manual)]] },
      ], 'RAW')
      return
    }
  }

  if (value === null) return
  // Write RAW with date serial so source names starting with "+" aren't interpreted as formulas
  const rowData: (string | number | null)[] = [dateIsoToSerial(dateIso), source, 0, 0, 0, 0, formatMark(null, new Set([f]))]
  rowData[SPEND_FIELDS.indexOf(f) + 2] = value
  await appendRow(SHEET, rowData, 'RAW')
}

export async function saveRateValue(dateIso: string, rate: number): Promise<void> {
  let rows: (string | number | boolean)[][] = []
  try { rows = await sheetValues(SHEET, 'H2:I') } catch {}

  let free = -1
  for (let i = 0; i < rows.length; i++) {
    const rowDate = parseDateKey(rows[i][0])
    if (rowDate === dateIso) {
      await updateRanges(SHEET, [{ range: `I${i + 2}`, values: [[rate]] }], 'RAW')
      return
    }
    if (free < 0 && !rows[i][0] && !rows[i][1]) free = i
  }

  // Не appendRow: values.append с адресом A1 кладёт строку в A:B, к расходам. Так курс
  // июля–октября 2026 оказался в колонках «Дата | Источник» и в расчёт не попал
  const row = (free >= 0 ? free : rows.length) + 2
  await updateRanges(SHEET, [{ range: `H${row}:I${row}`, values: [[dateIsoToSerial(dateIso), rate]] }], 'RAW')
}
