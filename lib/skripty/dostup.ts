// Кто открывает скрипт эксперта: админы TaskHub и почты из app_settings.skripty_eksperty (через запятую).
// Списка людей в коде нет — репозиторий открытый.
import { createAdminClient } from '@/lib/supabase/admin'
import { isDemo } from '@/lib/demo/mode'

let cache: { at: number; list: string[] } | null = null

async function ekspertEmails(): Promise<string[]> {
  if (cache && Date.now() - cache.at < 300_000) return cache.list
  const { data } = await createAdminClient().from('app_settings').select('value').eq('key', 'skripty_eksperty').maybeSingle()
  const list = String(data?.value ?? '').split(/[\s,;]+/).map(s => s.trim().toLowerCase()).filter(Boolean)
  cache = { at: Date.now(), list }
  return list
}

export async function isEkspert(profile: { role?: string | null } | null, email: string | null | undefined): Promise<boolean> {
  if (isDemo() || !profile) return false
  if (profile.role === 'admin') return true
  if (!email) return false
  return (await ekspertEmails().catch((): string[] => [])).includes(email.trim().toLowerCase())
}
