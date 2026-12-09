// «Чужие чаты» (/chaty): таблица chat_complaints. Модуль общий для сервера и браузера.
// Значения reason и status — данные (их пишет и разбор мимо приложения), переводятся только при выводе.

export type ComplaintStatus = 'new' | 'queued' | 'fixed' | 'rejected'

export const REASONS = [
  'Клиент не мой',
  'Чат должен быть у ментора',
  'Старый или отчисленный ученик',
  'Дубль чата',
  'Другое',
] as const
export type Reason = (typeof REASONS)[number]

export type Complaint = {
  id: number
  created_at: string
  author_id: string | null
  author_name: string
  /** profiles.position автора — только в списке руководителя */
  author_position?: string | null
  phone: string
  phone_raw: string | null
  chat_name: string | null
  reason: string
  should_own: string | null
  comment: string | null
  status: ComplaintStatus
  queued_at: string | null
  sees: string | null
  diagnosis: string | null
  plan: string | null
  done: string | null
  answer: string | null
  resolved_at: string | null
  resolved_by: string | null
}

// Подпись и цвет статуса: руководитель видит работу, сотрудник — что с его заявкой
export const STATUS_ADMIN: Record<ComplaintStatus, { label: string; color: string }> = {
  new:      { label: 'Новая',         color: 'var(--yellow)' },
  queued:   { label: 'На разборе',    color: 'var(--accent)' },
  fixed:    { label: 'Исправлено',    color: 'var(--green)' },
  rejected: { label: 'Не наш случай', color: 'var(--text2)' },
}
export const STATUS_MY: Record<ComplaintStatus, { label: string; color: string }> = {
  new:      { label: 'Отправлена',     color: 'var(--yellow)' },
  queued:   { label: 'Разбираем',      color: 'var(--accent)' },
  fixed:    { label: 'Исправлено',     color: 'var(--green)' },
  rejected: { label: 'Нужно уточнить', color: 'var(--text2)' },
}

// Порядок списка: новые, на разборе, закрытые; внутри — свежие сверху
const ORDER: Record<ComplaintStatus, number> = { new: 0, queued: 1, fixed: 2, rejected: 2 }
export function sortComplaints(list: Complaint[]): Complaint[] {
  return [...list].sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.id - a.id)
}

/**
 * Номер из шапки чата → 11 цифр: «+7 707 123 45 67», «8 707 123 4567», «7071234567» → «77071234567».
 * null — номер не похож на казахстанский (код страны 7, дальше 6xx или 7xx; российские 9xx, 4xx… — нет).
 */
export function normalizePhone(raw: string): string | null {
  let d = raw.replace(/\D/g, '')
  if (d.length === 11 && d[0] === '8') d = '7' + d.slice(1)
  if (d.length === 10) d = '7' + d
  return /^7[67]\d{9}$/.test(d) ? d : null
}

// 77081234567 → +7 708 123 4567
export function formatPhone(p: string): string {
  return /^\d{11}$/.test(p) ? `+${p[0]} ${p.slice(1, 4)} ${p.slice(4, 7)} ${p.slice(7)}` : p
}
