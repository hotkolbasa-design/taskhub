import { google } from 'googleapis'
import { isDemo } from '@/lib/demo/mode'
import { demoRead, demoWrite, demoAppend, demoDeleteRow } from '@/lib/demo/crm-sheets'
import { assertDemoWritable } from '@/lib/demo/read-only'

function getClient() {
  const keyRaw = process.env.GOOGLE_SERVICE_ACCOUNT_KEY
  if (!keyRaw) throw new Error('GOOGLE_SERVICE_ACCOUNT_KEY not configured')
  if (!process.env.GOOGLE_SPREADSHEET_ID) throw new Error('GOOGLE_SPREADSHEET_ID not configured')

  const credentials = JSON.parse(keyRaw)
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  })
  return google.sheets({ version: 'v4', auth })
}

const ID = () => process.env.GOOGLE_SPREADSHEET_ID!

export async function sheetValues(name: string, range: string): Promise<(string | number | boolean)[][]> {
  if (isDemo()) return demoRead(name, range)
  const sheets = getClient()
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: ID(),
    range: `'${name}'!${range}`,
    valueRenderOption: 'UNFORMATTED_VALUE',
    dateTimeRenderOption: 'SERIAL_NUMBER',
  })
  return (res.data.values ?? []) as (string | number | boolean)[][]
}

export async function updateCell(name: string, cell: string, value: string | number): Promise<void> {
  if (isDemo()) { assertDemoWritable(); return demoWrite(name, cell, [[value]]) }
  const sheets = getClient()
  await sheets.spreadsheets.values.update({
    spreadsheetId: ID(),
    range: `'${name}'!${cell}`,
    valueInputOption: 'USER_ENTERED',
    requestBody: { values: [[value]] },
  })
}

export async function updateRange(
  name: string,
  range: string,
  values: (string | number | null)[][],
  inputOption: 'USER_ENTERED' | 'RAW' = 'USER_ENTERED',
): Promise<void> {
  if (isDemo()) { assertDemoWritable(); return demoWrite(name, range, values) }
  const sheets = getClient()
  await sheets.spreadsheets.values.update({
    spreadsheetId: ID(),
    range: `'${name}'!${range}`,
    valueInputOption: inputOption,
    requestBody: { values },
  })
}

/** Несколько диапазонов одного листа одним запросом: автозаполнение рекламы правит десятки строк разом. */
export async function updateRanges(
  name: string,
  data: { range: string; values: (string | number | null)[][] }[],
  inputOption: 'USER_ENTERED' | 'RAW' = 'USER_ENTERED',
): Promise<void> {
  if (!data.length) return
  if (isDemo()) { assertDemoWritable(); for (const d of data) demoWrite(name, d.range, d.values); return }
  const sheets = getClient()
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: ID(),
    requestBody: {
      valueInputOption: inputOption,
      data: data.map(d => ({ range: `'${name}'!${d.range}`, values: d.values })),
    },
  })
}

/** Несколько строк в конец таблицы, начинающейся в A1, одним запросом. */
export async function appendRows(
  name: string,
  rows: (string | number | null)[][],
  inputOption: 'USER_ENTERED' | 'RAW' = 'USER_ENTERED',
): Promise<void> {
  if (!rows.length) return
  if (isDemo()) { assertDemoWritable(); for (const r of rows) demoAppend(name, r); return }
  const sheets = getClient()
  await sheets.spreadsheets.values.append({
    spreadsheetId: ID(),
    range: `'${name}'!A1`,
    valueInputOption: inputOption,
    requestBody: { values: rows },
  })
}

export async function appendRow(name: string, values: (string | number | null)[], inputOption: 'USER_ENTERED' | 'RAW' = 'USER_ENTERED'): Promise<void> {
  if (isDemo()) { assertDemoWritable(); return demoAppend(name, values) }
  const sheets = getClient()
  await sheets.spreadsheets.values.append({
    spreadsheetId: ID(),
    range: `'${name}'!A1`,
    valueInputOption: inputOption,
    requestBody: { values: [values] },
  })
}

export async function deleteSheetRow(name: string, rowIndex: number): Promise<void> {
  if (isDemo()) { assertDemoWritable(); return demoDeleteRow(name, rowIndex) }
  const sheets = getClient()
  const meta = await sheets.spreadsheets.get({ spreadsheetId: ID() })
  const sheet = meta.data.sheets?.find(s => s.properties?.title === name)
  const sheetId = sheet?.properties?.sheetId
  if (sheetId === undefined || sheetId === null) return
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: ID(),
    requestBody: {
      requests: [{
        deleteDimension: {
          range: { sheetId, dimension: 'ROWS', startIndex: rowIndex - 1, endIndex: rowIndex },
        },
      }],
    },
  })
}

/** Чтение из другой таблицы: звонки и прогресс хантеров живут отдельными файлами. */
export async function sheetValuesFrom(
  spreadsheetId: string,
  name: string,
  range: string,
  // как на листе: «9:00:00» и «12.11.2026» вместо 0.375 и 46003. Нужно там, где значение
  // руками пишет человек в свободной форме — блок нормативов листа месяца
  formatted = false,
): Promise<(string | number | boolean)[][]> {
  // в демо листы звонков и прогресса лежат в той же памяти: имена листов не пересекаются
  if (isDemo()) return demoRead(name, range)
  const sheets = getClient()
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `'${name}'!${range}`,
    valueRenderOption: formatted ? 'FORMATTED_VALUE' : 'UNFORMATTED_VALUE',
    ...(formatted ? {} : { dateTimeRenderOption: 'SERIAL_NUMBER' as const }),
  })
  return (res.data.values ?? []) as (string | number | boolean)[][]
}

/**
 * Служебный лист TaskHub в таблице CRM: создаётся, если его нет, и расширяется до нужного
 * числа столбцов — запись за край сетки Google отклоняет.
 */
export async function ensureSheet(name: string, columns: number): Promise<void> {
  if (isDemo()) { assertDemoWritable(); return }
  const sheets = getClient()
  const meta = await sheets.spreadsheets.get({ spreadsheetId: ID(), fields: 'sheets.properties' })
  const found = meta.data.sheets?.find(s => s.properties?.title === name)?.properties
  if (found) {
    const have = found.gridProperties?.columnCount ?? 0
    if (have >= columns || found.sheetId === undefined || found.sheetId === null) return
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: ID(),
      requestBody: { requests: [{ appendDimension: { sheetId: found.sheetId, dimension: 'COLUMNS', length: columns - have } }] },
    })
    return
  }
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: ID(),
    requestBody: { requests: [{ addSheet: { properties: { title: name, gridProperties: { rowCount: 50, columnCount: columns } } } }] },
  })
}
