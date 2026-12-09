'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { countNewComplaints } from '@/lib/queries/chaty'
import { REASONS, STATUS_MY, normalizePhone, type Complaint, type ComplaintStatus } from '@/lib/chaty/types'
import { t } from '@/lib/i18n'

type Caller = { id: string; isAdmin: boolean; name: string }

async function requireCaller(): Promise<Caller> {
  const supabase = await createClient()
  // getUser(), а не getSession(): личность подтверждает Auth-сервер, а не кука
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error(t('Не авторизован'))
  const { data: profile } = await supabase
    .from('profiles').select('id, role, full_name, login').eq('id', user.id).maybeSingle()
  if (!profile) throw new Error(t('Не авторизован'))
  return { id: profile.id, isAdmin: profile.role === 'admin', name: profile.full_name || profile.login || user.email || '' }
}

async function requireAdmin(): Promise<Caller> {
  const c = await requireCaller()
  if (!c.isAdmin) throw new Error(t('Это может только администратор'))
  return c
}

const clean = (s: string | undefined, max: number) => (s ?? '').trim().slice(0, max) || null

export type SubmitResult =
  | { index: number; ok: true; item: Complaint }
  | { index: number; ok: false; error: string }

/** Каждая пара «номер + подпись чата» — отдельная заявка. */
export async function submitComplaints(input: {
  chats: { phone: string; chatName: string }[]
  reason: string
  shouldOwn: string
  comment: string
}): Promise<SubmitResult[]> {
  const caller = await requireCaller()
  if (!(REASONS as readonly string[]).includes(input.reason)) throw new Error(t('Выберите, что не так'))
  const chats = input.chats.slice(0, 20)
  if (!chats.length) throw new Error(t('Укажите номер из шапки чата'))

  const results: SubmitResult[] = []
  const toInsert: { index: number; phone: string; raw: string; chatName: string }[] = []
  const seen = new Set<string>()
  chats.forEach((c, index) => {
    if (!c.phone.trim()) return results.push({ index, ok: false, error: t('Укажите номер из шапки чата') })
    const phone = normalizePhone(c.phone)
    if (!phone) return results.push({ index, ok: false, error: t('Номер не похож на казахстанский — проверьте цифры') })
    if (seen.has(phone)) return results.push({ index, ok: false, error: t('Этот номер уже есть выше') })
    seen.add(phone)
    toInsert.push({ index, phone, raw: c.phone.trim(), chatName: c.chatName })
  })

  const admin = createAdminClient()
  // Повтор: у того же автора по этому номеру уже есть открытая заявка
  if (toInsert.length) {
    const { data: open } = await admin
      .from('chat_complaints').select('phone, status')
      .eq('author_id', caller.id).in('status', ['new', 'queued']).in('phone', toInsert.map(r => r.phone))
    const openStatus = new Map((open ?? []).map(o => [o.phone as string, o.status as ComplaintStatus]))
    for (let i = toInsert.length - 1; i >= 0; i--) {
      const st = openStatus.get(toInsert[i].phone)
      if (!st) continue
      results.push({ index: toInsert[i].index, ok: false, error: t('Эта заявка уже у нас, статус: {s}', { s: t(STATUS_MY[st].label).toLowerCase() }) })
      toInsert.splice(i, 1)
    }
  }

  if (toInsert.length) {
    const { data, error } = await admin
      .from('chat_complaints')
      .insert(toInsert.map(r => ({
        author_id: caller.id,
        author_name: caller.name,
        phone: r.phone,
        phone_raw: r.raw.slice(0, 60),
        chat_name: clean(r.chatName, 200),
        reason: input.reason,
        should_own: clean(input.shouldOwn, 200),
        comment: clean(input.comment, 2000),
      })))
      .select('*')
    if (error) throw new Error(error.message)
    const byPhone = new Map((data as Complaint[]).map(c => [c.phone, c]))
    for (const r of toInsert) {
      const item = byPhone.get(r.phone)
      if (item) results.push({ index: r.index, ok: true, item })
    }
    revalidatePath('/chaty')
  }
  return results.sort((a, b) => a.index - b.index)
}

/** «Отдать на разбор»: отмеченные новые → в очередь. Время очереди ставит триггер базы. */
export async function queueComplaints(ids: number[]): Promise<number[]> {
  await requireAdmin()
  if (!ids.length) return []
  const { data, error } = await createAdminClient()
    .from('chat_complaints')
    .update({ status: 'queued' })
    .in('id', ids.slice(0, 500))
    .eq('status', 'new')
    .select('id')
  if (error) throw new Error(error.message)
  revalidatePath('/chaty')
  return (data ?? []).map(r => r.id as number)
}

/** Закрыть вручную. Уведомление автору шлёт триггер базы — так же, как при закрытии разбором. */
export async function closeComplaint(id: number, status: 'fixed' | 'rejected', answer: string) {
  const caller = await requireAdmin()
  if (status !== 'fixed' && status !== 'rejected') throw new Error(t('Неизвестный статус'))
  const patch: Record<string, string> = { status, resolved_by: caller.name, resolved_at: new Date().toISOString() }
  const a = answer.trim().slice(0, 1000)
  if (a) patch.answer = a // пустое поле не стирает ответ, который уже записал разбор
  const { data, error } = await createAdminClient()
    .from('chat_complaints').update(patch).eq('id', id).in('status', ['new', 'queued']).select('id')
  if (error) throw new Error(error.message)
  if (!data?.length) throw new Error(t('Заявку уже закрыли — обновите страницу'))
  revalidatePath('/chaty')
}

/** Счётчик новых у пункта меню — только администраторам. */
export async function getNewComplaintsCount(): Promise<number> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return 0
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()
  if (profile?.role !== 'admin') return 0
  return countNewComplaints()
}
