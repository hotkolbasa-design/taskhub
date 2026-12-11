// Скрипт консультации эксперта под аккаунтом TaskHub (раздел «Скрипты» → «Эксперта»).
// Доступ — админы и почты из app_settings.skripty_eksperty (lib/skripty/dostup.ts).
// Тексты — листы «Эксперт — …» таблицы базы подсказчика (lib/skripty/ekspert-baza.ts), нажатия — лист «Эксперт — журнал».
// Страница самостоятельная, как подсказчик хантера: эксперт держит её во вкладке рядом с видеозвонком.
import { createClient } from '@/lib/supabase/server'
import { isDemo } from '@/lib/demo/mode'
import { canAccessCrm } from '@/lib/utils/crm-access'
import { message } from '@/lib/podskazchik/handler'
import { isEkspert } from '@/lib/skripty/dostup'
import { loadEkspert, writeEkspertLog } from '@/lib/skripty/ekspert-baza'
import { EKSPERT_PAGE } from '@/lib/skripty/ekspert-page'

const TITLE = 'Скрипт эксперта'
const HTML_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
}
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } })
const almaty = () =>
  new Date().toLocaleString('ru-RU', { timeZone: 'Asia/Almaty', hour12: false }).replace(',', '')

export async function GET(req: Request) {
  if (isDemo()) return message('В демо-копии скрипта эксперта нет.', 404, TITLE)

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.redirect(new URL('/login?next=/skripty/ekspert', req.url), 307)
  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name, login, role, status, position, department')
    .eq('id', user.id)
    .maybeSingle()
  if (!profile || profile.status !== 'active' || !(await isEkspert(profile, user.email))) {
    return message('Скрипт эксперта открыт экспертам консультаций и администраторам.', 403, TITLE)
  }
  const name = profile.full_name || profile.login || 'без имени'

  const p = new URL(req.url).searchParams
  const log = p.get('log')
  if (log) {
    try {
      await writeEkspertLog([
        almaty(), name, log.slice(0, 20), (p.get('id') ?? '').slice(0, 40),
        p.get('lang') === 'kz' ? 'kz' : 'ru', (p.get('t') ?? '').slice(0, 300),
      ])
    } catch { /* журнал не должен мешать консультации */ }
    return json({ ok: true })
  }

  let baza
  try {
    baza = await loadEkspert(p.get('fresh') === '1')
  } catch {
    return message('Тексты скрипта временно недоступны, обновите страницу через минуту.', 502, TITLE)
  }
  const skripty = [...(canAccessCrm(profile) ? ['hantery'] : []), 'ekspert']
  const payload = JSON.stringify({ ...baza, skripty }).replace(/</g, '\\u003c')
  return new Response(EKSPERT_PAGE.replace('/*DATA*/null/*END*/', payload), { status: 200, headers: HTML_HEADERS })
}
