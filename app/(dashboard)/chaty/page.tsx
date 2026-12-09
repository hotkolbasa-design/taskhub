import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { listComplaints, listColleagues } from '@/lib/queries/chaty'
import ChatyClient from '@/components/chaty/chaty-client'

// «Чужие чаты»: сотрудник сообщает, что ему приходит чат чужого клиента. Видят все, кто вошёл
// (менторам CRM не открыта, поэтому не canAccessCrm); вид решает роль: администратор — весь список
// и очередь на разбор, остальные — форма и свои заявки.
export default async function ChatyPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login?next=/chaty')

  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()
  const isAdmin = profile?.role === 'admin'

  const [items, colleagues] = await Promise.all([
    listComplaints(isAdmin ? undefined : user.id).catch(() => []),
    isAdmin ? Promise.resolve([]) : listColleagues().catch(() => []),
  ])
  return <ChatyClient isAdmin={isAdmin} items={items} colleagues={colleagues} />
}
