// Раздел «Скрипты»: «Хантеров» — подсказчик хантера (/podskazchik, адрес прежний), «Эксперта» — /skripty/ekspert.
// Общий адрес ведёт туда, что человеку нужнее: эксперта — к своему скрипту, остальных — к хантерскому.
import { createClient } from '@/lib/supabase/server'
import { isEkspert } from '@/lib/skripty/dostup'

export async function GET(req: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.redirect(new URL('/login?next=/skripty', req.url), 307)
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()
  const toEkspert = profile?.role !== 'admin' && (await isEkspert(profile, user.email))
  return Response.redirect(new URL(toEkspert ? '/skripty/ekspert' : '/podskazchik', req.url), 307)
}
