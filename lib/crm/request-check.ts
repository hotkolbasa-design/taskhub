import { createAdminClient } from '@/lib/supabase/admin'
import { isDemo } from '@/lib/demo/mode'
import { bitrixBatch, type BatchCmd } from './students'
import type { RequestVerdicts } from './types'

/**
 * Какой вход в «Новую заявку» — настоящая заявка (замечание Марлена 09.12.2026).
 *
 * Засчитывается первый вход лида в «Новую заявку» за месяц, если лид пришёл из начала воронки:
 * карточка создана заново, «Новое обращение», «Новый лид», другая «Новая заявка», UC_SMTAOH,
 * «Инста Нет номера» (только если карточке не больше суток). Возврат из «Базы» и любых других
 * статусов — не заявка: это старый лид, его вернули в работу.
 *
 * Не заявка и новая карточка, если её завёл ответ на звонок хантера по старой карточке этого же
 * человека, которая в момент звонка лежала в «Базе»: обзвон базы, а не новый спрос.
 * Звонок ищется за 48 часов до создания карточки и 2 минуты после.
 *
 * Источник — история стадий Битрикса, а не столбец «Предыдущий статус» листа: он заполнен
 * неполно (за 1–9 декабря в нём 85 входов из «Нового обращения» против 145 по истории),
 * а «Базы» в нём нет вовсе. Вердикт пишется в lead_request_checks один раз и больше не меняется.
 */

const REQUEST = new Set(['NEW', 'UC_9UB980'])
const FROM_START = new Set(['UC_CWZ3WC', 'UC_9RF17B', 'UC_SMTAOH', 'NEW', 'UC_9UB980'])
const INSTA_NO_PHONE = 'UC_VP55T0'
const BASE = 'JUNK'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const CALL_BEFORE = 48 * HOUR
const CALL_AFTER = 2 * MIN
// Лидов за один пересчёт дашборда: список лидов и 40 историй уходят одним пакетом
export const CHECKS_PER_RUN = 40

export type RequestCheck = {
  lead_id: number
  month_key: string
  counted: boolean
  reason: 'ok' | 'not_from_start' | 'base_call' | 'no_entry' | 'no_lead'
  detail: string | null
  entry_at: string | null
}

type Hist = { CREATED_TIME: string; STATUS_ID: string }
type Phone = { VALUE: string }
type Lead = { ID: string; DATE_CREATE: string; CONTACT_ID: string | null; PHONE?: Phone[] }
type Call = { OWNER_ID: string; CREATED: string }

const ms = (s: string) => new Date(s).getTime()
// Битрикс понимает время с поясом; пишем по Алматы
const iso = (t: number) => new Date(t + 5 * HOUR).toISOString().slice(0, 19) + '+05:00'
const items = (v: unknown): Hist[] => (v as { items?: Hist[] } | undefined)?.items ?? []
const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])

function monthBounds(monthKey: string): [number, number] {
  const [y, m] = monthKey.split('-').map(Number)
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  return [ms(`${monthKey}-01T00:00:00+05:00`), ms(`${next}-01T00:00:00+05:00`)]
}

// Последние 10 цифр; тестовый номер из семёрок связывает чужих людей — не в счёт
function phone10(raw: string): string | null {
  const d = raw.replace(/\D/g, '')
  if (d.length < 10) return null
  const p = d.slice(-10)
  return p === '7777777777' ? null : p
}

/**
 * Проверка лидов за месяц (не больше 50 за вызов). Лид, по которому Битрикс не ответил или окно звонка
 * ещё не закрылось, в ответ не попадает — его проверят в следующий раз.
 */
export async function classifyLeads(ids: number[], monthKey: string, now = Date.now()): Promise<RequestCheck[]> {
  if (ids.length > 50) throw new Error('classifyLeads: не больше 50 лидов за вызов')
  const [from, to] = monthBounds(monthKey)
  const out: RequestCheck[] = []
  const verdict = (id: number, counted: boolean, reason: RequestCheck['reason'], detail: string | null, entry?: number) =>
    out.push({ lead_id: id, month_key: monthKey, counted, reason, detail, entry_at: entry ? new Date(entry).toISOString() : null })

  // 1. Карточки и история стадий внутри месяца
  const r1 = await bitrixBatch({
    leads: ['crm.lead.list', { filter: { ID: ids }, select: ['ID', 'DATE_CREATE', 'CONTACT_ID', 'PHONE'] }],
    ...Object.fromEntries(ids.map(id => [`h${id}`, ['crm.stagehistory.list', {
      entityTypeId: 1,
      filter: { OWNER_ID: id, '>=CREATED_TIME': iso(from), '<CREATED_TIME': iso(to) },
      order: { ID: 'ASC' },
      select: ['ID', 'CREATED_TIME', 'STATUS_ID'],
    }] as BatchCmd])),
  })
  if (r1.leads === undefined) throw new Error('crm.lead.list не ответил')
  const leads = new Map(list<Lead>(r1.leads).map(l => [Number(l.ID), l]))

  type State = { lead: Lead; entry: number; created: number; prev: string | null | undefined }
  const st = new Map<number, State>()
  for (const id of ids) {
    const lead = leads.get(id)
    // Карточки нет — её склеили с дублем или удалили. Остаётся как было в листе
    if (!lead) { verdict(id, true, 'no_lead', null); continue }
    if (r1[`h${id}`] === undefined) continue
    const h = items(r1[`h${id}`])
    const k = h.findIndex(x => REQUEST.has(x.STATUS_ID))
    if (k < 0) { verdict(id, true, 'no_entry', null); continue }
    const created = ms(lead.DATE_CREATE)
    if (now < created + CALL_AFTER + MIN) continue
    st.set(id, { lead, entry: ms(h[k].CREATED_TIME), created, prev: k > 0 ? h[k - 1].STATUS_ID : undefined })
  }

  // 2. Статус до месяца (если вход — первое событие месяца) и телефоны контактов
  const ctIds = [...new Set([...st.values()].map(s => s.lead.CONTACT_ID).filter((c): c is string => !!c && c !== '0'))]
  const r2 = await bitrixBatch({
    ...(ctIds.length ? { contacts: ['crm.contact.list', { filter: { ID: ctIds }, select: ['ID', 'PHONE'] }] as BatchCmd } : {}),
    ...Object.fromEntries([...st].filter(([, s]) => s.prev === undefined).map(([id]) => [`b${id}`, ['crm.stagehistory.list', {
      entityTypeId: 1,
      filter: { OWNER_ID: id, '<CREATED_TIME': iso(from) },
      order: { ID: 'DESC' },
      select: ['ID', 'STATUS_ID'],
    }] as BatchCmd])),
  })
  const contactsOk = !ctIds.length || r2.contacts !== undefined
  const ctPhones = new Map(list<{ ID: string; PHONE?: Phone[] }>(r2.contacts).map(c => [String(c.ID), (c.PHONE ?? []).map(p => p.VALUE)]))

  const fresh: number[] = []
  for (const [id, s] of st) {
    if (s.prev === undefined) {
      if (r2[`b${id}`] === undefined) { st.delete(id); continue }
      s.prev = items(r2[`b${id}`])[0]?.STATUS_ID ?? null
    }
    const age = s.entry - s.created
    const fromStart = s.prev === null || FROM_START.has(s.prev) || (s.prev === INSTA_NO_PHONE && age <= DAY)
    if (!fromStart) { verdict(id, false, 'not_from_start', s.prev, s.entry); st.delete(id); continue }
    // Звонок по «Базе» заводит карточку заново: проверяем только свежие
    if (s.prev === null || age < HOUR) {
      if (contactsOk) fresh.push(id)
      continue
    }
    verdict(id, true, 'ok', s.prev, s.entry)
  }

  // 3. Старые карточки того же человека: по телефону (лиды и контакты) и по контакту
  const phones = new Map<number, string[]>()
  const r3cmds: Record<string, BatchCmd> = {}
  for (const id of fresh) {
    const l = st.get(id)!.lead
    const raw = [...(l.PHONE ?? []).map(p => p.VALUE), ...(ctPhones.get(String(l.CONTACT_ID)) ?? [])]
    const ph = [...new Set(raw.map(phone10).filter((p): p is string => !!p))].slice(0, 20).map(p => '+7' + p)
    phones.set(id, ph)
    if (!ph.length) continue
    r3cmds[`l${id}`] = ['crm.duplicate.findbycomm', { entity_type: 'LEAD', type: 'PHONE', values: ph }]
    r3cmds[`c${id}`] = ['crm.duplicate.findbycomm', { entity_type: 'CONTACT', type: 'PHONE', values: ph }]
  }
  const r3 = Object.keys(r3cmds).length ? await bitrixBatch(r3cmds) : {}

  const cands = new Map<number, Set<number>>()
  const r4cmds: Record<string, BatchCmd> = {}
  for (const id of fresh) {
    if (phones.get(id)!.length && (r3[`l${id}`] === undefined || r3[`c${id}`] === undefined)) continue
    const l = st.get(id)!.lead
    const byLead = (r3[`l${id}`] as { LEAD?: (string | number)[] } | undefined)?.LEAD ?? []
    const byContact = (r3[`c${id}`] as { CONTACT?: (string | number)[] } | undefined)?.CONTACT ?? []
    cands.set(id, new Set(byLead.map(Number).filter(x => x < id)))
    const cts = new Set(byContact.map(String))
    if (l.CONTACT_ID && l.CONTACT_ID !== '0') cts.add(String(l.CONTACT_ID))
    if (cts.size) r4cmds[`k${id}`] = ['crm.lead.list', { filter: { CONTACT_ID: [...cts], '<ID': id }, order: { ID: 'DESC' }, select: ['ID'] }]
  }
  const r4 = Object.keys(r4cmds).length ? await bitrixBatch(r4cmds) : {}

  // 4. Последний исходящий звонок хантера по старой карточке незадолго до новой
  const r5cmds: Record<string, BatchCmd> = {}
  for (const [id, set] of cands) {
    if (r4cmds[`k${id}`]) {
      if (r4[`k${id}`] === undefined) { cands.delete(id); continue }
      for (const x of list<{ ID: string }>(r4[`k${id}`])) set.add(Number(x.ID))
    }
    const s = st.get(id)!
    if (!set.size) { verdict(id, true, 'ok', s.prev ?? null, s.entry); cands.delete(id); continue }
    r5cmds[`a${id}`] = ['crm.activity.list', {
      filter: {
        OWNER_TYPE_ID: 1, OWNER_ID: [...set], PROVIDER_ID: 'VOXIMPLANT_CALL', DIRECTION: 2,
        '>=CREATED': iso(s.created - CALL_BEFORE), '<=CREATED': iso(s.created + CALL_AFTER),
      },
      order: { CREATED: 'DESC' },
      select: ['ID', 'OWNER_ID', 'CREATED'],
    }]
  }
  const r5 = Object.keys(r5cmds).length ? await bitrixBatch(r5cmds) : {}

  // 5. Где лежала старая карточка в момент звонка
  const calls = new Map<number, Call>()
  const r6cmds: Record<string, BatchCmd> = {}
  for (const id of cands.keys()) {
    if (r5[`a${id}`] === undefined) continue
    const s = st.get(id)!
    const call = list<Call>(r5[`a${id}`]).sort((a, b) => ms(b.CREATED) - ms(a.CREATED))[0]
    if (!call) { verdict(id, true, 'ok', s.prev ?? null, s.entry); continue }
    calls.set(id, call)
    r6cmds[`s${id}`] = ['crm.stagehistory.list', {
      entityTypeId: 1,
      filter: { OWNER_ID: Number(call.OWNER_ID), '<=CREATED_TIME': iso(ms(call.CREATED)) },
      order: { ID: 'DESC' },
      select: ['ID', 'STATUS_ID'],
    }]
  }
  const r6 = Object.keys(r6cmds).length ? await bitrixBatch(r6cmds) : {}
  for (const [id, call] of calls) {
    if (r6[`s${id}`] === undefined) continue
    const s = st.get(id)!
    if (items(r6[`s${id}`])[0]?.STATUS_ID === BASE) verdict(id, false, 'base_call', String(call.OWNER_ID), s.entry)
    else verdict(id, true, 'ok', s.prev ?? null, s.entry)
  }
  return out
}

export async function saveRequestChecks(checks: RequestCheck[]): Promise<void> {
  if (!checks.length) return
  const { error } = await createAdminClient()
    .from('lead_request_checks')
    .upsert(checks.map(c => ({ ...c, checked_at: new Date().toISOString() })), { onConflict: 'lead_id,month_key' })
  if (error) throw new Error(`lead_request_checks: ${error.message}`)
}

/**
 * Вердикты месяца для дашборда: готовые — из базы, новые лиды (до CHECKS_PER_RUN за раз) проверяются
 * в Битриксе и сохраняются. Сбой Битрикса или базы дашборд не роняет: непроверенные лиды считаются
 * по запасному правилу листа (marketing.ts, requestCounts).
 */
export async function loadRequestVerdicts(monthKey: string, leadIds: string[]): Promise<RequestVerdicts> {
  const verdicts: RequestVerdicts = new Map()
  if (isDemo() || !leadIds.length) return verdicts
  try {
    const admin = createAdminClient()
    for (let start = 0; ; start += 1000) {
      const { data, error } = await admin
        .from('lead_request_checks')
        .select('lead_id, counted')
        .eq('month_key', monthKey)
        .order('lead_id')
        .range(start, start + 999)
      if (error) throw new Error(error.message)
      for (const r of data ?? []) verdicts.set(`lead-${r.lead_id}`, r.counted)
      if (!data || data.length < 1000) break
    }
    const pending = leadIds
      .filter(id => !verdicts.has(id))
      .map(id => Number(id.replace(/^lead-/, '')))
      .filter(n => n > 0)
      .sort((a, b) => b - a)
      .slice(0, CHECKS_PER_RUN)
    if (pending.length) {
      const checks = await classifyLeads(pending, monthKey)
      for (const c of checks) verdicts.set(`lead-${c.lead_id}`, c.counted)
      await saveRequestChecks(checks)
    }
  } catch (e) {
    console.error('request-check:', e instanceof Error ? e.message : e)
  }
  return verdicts
}
