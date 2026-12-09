// Чтение «Чужих чатов». Без unstable_cache: заявки закрывает и разбор мимо приложения
// (сервисным ключом), кеш без срока жизни показывал бы старые статусы.
import { createAdminClient } from '@/lib/supabase/admin'
import { sortComplaints, type Complaint } from '@/lib/chaty/types'

/** authorId — только свои (сотрудник); без него — все (руководитель). */
export async function listComplaints(authorId?: string): Promise<Complaint[]> {
  let q = createAdminClient()
    .from('chat_complaints')
    .select('*, author:profiles!chat_complaints_author_id_fkey(position)')
    .order('id', { ascending: false })
    .limit(500)
  if (authorId) q = q.eq('author_id', authorId)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  return sortComplaints((data ?? []).map(({ author, ...c }) => ({
    ...c,
    author_position: (author as { position: string | null } | null)?.position ?? null,
  })) as Complaint[])
}

export async function countNewComplaints(): Promise<number> {
  const { count } = await createAdminClient()
    .from('chat_complaints')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'new')
  return count ?? 0
}

/** Подсказки для поля «Кто должен вести этот чат». */
export async function listColleagues(): Promise<{ name: string; position: string | null }[]> {
  const { data } = await createAdminClient()
    .from('profiles')
    .select('full_name, position')
    .eq('status', 'active')
    .not('full_name', 'is', null)
    .order('full_name')
  return (data ?? []).map(p => ({ name: p.full_name as string, position: p.position ?? null }))
}
