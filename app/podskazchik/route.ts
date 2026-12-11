// Подсказчик хантера под аккаунтом TaskHub. Без входа proxy.ts уводит на /login?next=/podskazchik.
// Доступ — как к CRM (canAccessCrm): админы, маркетологи, отделы «Управление», «Маркетинг» и «Отдел продаж».
// Страница самостоятельная (не в layout дашборда): хантер держит её во вкладке рядом с Битриксом.
import { createClient } from '@/lib/supabase/server'
import { canAccessCrm } from '@/lib/utils/crm-access'
import { getBaza, message, respond, respondPost } from '@/lib/podskazchik/handler'
import { isEditor } from '@/lib/podskazchik/redaktor'
import { isEkspert } from '@/lib/skripty/dostup'

async function whoAmI() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, full_name, login, role, status, position, department')
    .eq('id', user.id)
    .maybeSingle()
  if (!profile || profile.status !== 'active' || !canAccessCrm(profile)) return 'denied' as const
  return {
    id: profile.id as string, name: profile.full_name || profile.login || 'без имени', code: '', tester: profile.role === 'admin',
    editor: await isEditor(profile, user.email),
    skripty: ['hantery', ...((await isEkspert(profile, user.email)) ? ['ekspert'] : [])],
  }
}

export async function GET(req: Request) {
  const who = await whoAmI()
  if (!who) return Response.redirect(new URL('/login?next=/podskazchik', req.url), 307)
  if (who === 'denied') {
    return message('Подсказчик открыт отделу продаж и маркетингу. Попросите администратора указать в вашем профиле отдел «Отдел продаж».', 403)
  }

  const p = new URL(req.url).searchParams
  const baza = await getBaza(p.get('fresh') === '1')
  if (baza instanceof Response) return baza
  return respond(p, baza, who)
}

export async function POST(req: Request) {
  const who = await whoAmI()
  if (!who || who === 'denied') return new Response('{"ok":false,"error":"Нет доступа."}', { status: 403 })
  return respondPost(req, who)
}
