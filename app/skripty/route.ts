// Пункт меню «Скрипты»: ведёт к скрипту хантера (/podskazchik, адрес прежний) или эксперта (/skripty/ekspert).
// Кому открыты оба, переключается в шапке страницы; страница запоминает выбор cookie `skripty`, сюда он и приходит.
// Без запомненного выбора эксперт попадает к своему скрипту, остальные — к хантерскому.
import { createClient } from '@/lib/supabase/server'
import { isEkspert } from '@/lib/skripty/dostup'
import { canAccessCrm } from '@/lib/utils/crm-access'

export async function GET(req: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.redirect(new URL('/login?next=/skripty', req.url), 307)
  const { data: profile } = await supabase
    .from('profiles')
    .select('role, position, department')
    .eq('id', user.id)
    .maybeSingle()

  const ekspert = await isEkspert(profile, user.email)
  const hantery = !!profile && canAccessCrm(profile)
  const last = req.headers.get('cookie')?.match(/(?:^|;\s*)skripty=(hantery|ekspert)/)?.[1]
  const toEkspert = ekspert && (!hantery || (last ? last === 'ekspert' : profile?.role !== 'admin'))
  return Response.redirect(new URL(toEkspert ? '/skripty/ekspert' : '/podskazchik', req.url), 307)
}
