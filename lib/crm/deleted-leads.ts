import { isDemo } from '@/lib/demo/mode'
import { bitrixBatch, type BatchCmd } from './students'
import type { SheetRow } from './types'

/**
 * Лист «Лиды» — журнал событий: когда лид удаляют в Битриксе, его строки остаются, и пробные
 * карточки продолжали числиться в статусах (декабрь 2026: семь пробных лидов в «Партнёрке» за
 * 08–09.12, до старта программы). Поэтому перед расчётом лиды месяца сверяются с Битриксом.
 *
 * Удалённым считается лид, которого в Битриксе нет и который не бывал в «Дубле». Склеенный дубль
 * тоже исчезает из Битрикса, но остаётся в расчёте как раньше: «Дубль» не вычитается (замечание 94).
 *
 * Если Битрикс не ответил или упала отдельная команда пакета, её лиды считаются как раньше:
 * лучше лишний пробный лид, чем пропавшие настоящие.
 */

const DUPLICATE = 'Дубль'
const PER_CMD = 50     // crm.lead.list отдаёт не больше 50 карточек на команду
const PER_BATCH = 50   // команд в одном пакетном запросе
const TIMEOUT_MS = 10_000
const MAX_DELETED = 50

// Пакет, который не ответил вовремя или упал, даёт пустой ответ: его лиды считаются как раньше
async function batchOrEmpty(cmds: Record<string, BatchCmd>): Promise<Record<string, unknown>> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      bitrixBatch(cmds),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS) }),
    ])
  } catch (e) {
    console.error('crm: сверка лидов с Битриксом не прошла, удалённые не вычтены:', e instanceof Error ? e.message : e)
    return {}
  } finally {
    clearTimeout(timer)
  }
}

export async function findDeletedLeads(rows: SheetRow[], days: string[]): Promise<Set<string>> {
  if (isDemo()) return new Set()
  const monthDays = new Set(days)
  // id строки — «lead-62904», Битриксу нужен номер; только лиды с номером, иначе их «не найдёт»
  const ids = [...new Set(rows.filter(r => /^lead-\d+$/.test(r.id) && monthDays.has(r.dateKey)).map(r => r.id))]
  if (!ids.length) return new Set()
  const num = (id: string) => id.slice('lead-'.length)

  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += PER_CMD) chunks.push(ids.slice(i, i + PER_CMD))
  const cmds = chunks.map((chunk, i) =>
    [`c${i}`, ['crm.lead.list', { filter: { ID: chunk.map(num) }, select: ['ID'] }] as BatchCmd] as const)
  // за месяц набегает до 6 тыс. лидов — пакеты уходят параллельно, а не друг за другом
  const parts: Record<string, BatchCmd>[] = []
  for (let i = 0; i < cmds.length; i += PER_BATCH) parts.push(Object.fromEntries(cmds.slice(i, i + PER_BATCH)))
  const res: Record<string, unknown> = Object.assign({}, ...(await Promise.all(parts.map(batchOrEmpty))))

  const duplicates = new Set(rows.filter(r => r.stage === DUPLICATE).map(r => r.id))
  const deleted = new Set<string>()
  chunks.forEach((chunk, i) => {
    const found = res[`c${i}`]
    if (!Array.isArray(found)) return
    const present = new Set(found.map(l => String((l as { ID: string }).ID)))
    for (const id of chunk) if (!present.has(num(id)) && !duplicates.has(id)) deleted.add(id)
  })
  // Удаляют единицы (пробные, ошибочные). Если «удалёнными» вышла заметная доля месяца — сломан
  // запрос или ответ Битрикса, и вычитать нельзя: так 14.12.2026 из-за формата ID пропали почти все лиды
  if (deleted.size > Math.max(MAX_DELETED, ids.length * 0.05)) {
    console.error(`crm: сверка лидов дала ${deleted.size} удалённых из ${ids.length} — похоже на сбой, не вычитаю`)
    return new Set()
  }
  return deleted
}
