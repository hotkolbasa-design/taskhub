// Конверсия хантера в запись: новые лиды и база. Перенос расчёта утверждённого макета.
//
// Человек — номер телефона у конкретного хантера в конкретном месяце. Берём первый исходящий звонок
// хантера этому номеру в месяце и последний лид Битрикса с тем же номером на этот момент: лиду меньше
// 30 дней — новый лид, иначе база. Записи — строки «⚙ Записи» без переносов, в день создания сделки.
// Новые лиды: записи за период ÷ лиды, полученные за тот же период. База — от обзвона: сколько лидов из базы
// хантер «взял», не видно, поэтому запись засчитывается человеку, которому он звонил, в неделю и месяц первого
// звонка, когда бы его ни записали. Так числитель — часть знаменателя.
// Наружу уходят только счётчики: номера телефонов остаются внутри расчёта.
import { unstable_cache } from 'next/cache'
import { sheetValuesFrom } from './sheets'
import { CALLS_SHEET, SOB_SHEET, monthDays, shortName, todayAlmaty } from './hunters'
import { getHunters } from './settings'
import { readCallsCopy, hasMonthCalls, type CallsRaw } from './calls-copy'
import { bitrixBatch, type BatchCmd } from './students'
import { getWeekGroups } from './utils'
import { readSnapshot } from './snapshots'
import { getCachedDashboard } from './compute'
import { isDemo } from '@/lib/demo/mode'
import type { DashData, NbData, NbFunnel, NbGroup, NbGender } from './types'

type Cell = string | number | boolean
type Card = { at: number; status: string; id: string }

const DAY = 86_400_000
const WIN = 30                       // граница «новый лид» в днях
const M5 = 5 * 60_000                // лид, созданный в пределах 5 минут после звонка, ещё относится к нему
const W14 = 14 * DAY                 // звонок за 14 дней до лида — человек перезвонил или ответил нам
const REACT_STATUS = 'UC_25VSAJ'     // статус лида «Реактивация базы»
const REACT_FUNNEL = 22              // воронка сделок «Реактивация базы»

// Время храним «местным» в миллисекундах (UTC-часы = часы Алматы): так сравниваются листы и Битрикс
const serialMs = (s: number) => Math.round((s - 25569) * DAY)
const bxMs = (iso: string) => Date.parse(iso) + 5 * 3_600_000
const ymOf = (ms: number) => new Date(ms).toISOString().slice(0, 7)
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const norm = (p: unknown) => String(p ?? '').replace(/\D/g, '').slice(-10)
const prevMonth = (mk: string) => {
  const [y, m] = mk.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}
const nextMonth = (mk: string) => {
  const [y, m] = mk.split('-').map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}
const cmpCard = (a: Card, b: Card) => a.at - b.at || (a.status < b.status ? -1 : a.status > b.status ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const phonesOf = (list: unknown) =>
  (Array.isArray(list) ? list : []).map(p => norm((p as { VALUE?: unknown })?.VALUE)).filter(p => p.length === 10)

// Пакеты по 50 команд, три пакета одновременно. Команда с ошибкой («слишком часто») в ответе пакета
// отсутствует — такие повторяются после паузы; без них расчёт был бы неполным
async function batchAll(cmds: [string, BatchCmd][]): Promise<Record<string, unknown>> {
  const chunks: [string, BatchCmd][][] = []
  for (let i = 0; i < cmds.length; i += 50) chunks.push(cmds.slice(i, i + 50))
  const out: Record<string, unknown> = {}
  let next = 0
  const worker = async () => {
    while (next < chunks.length) {
      let left = chunks[next++]
      for (let attempt = 0; left.length; attempt++) {
        try {
          const res = await bitrixBatch(Object.fromEntries(left))
          Object.assign(out, res)
          left = left.filter(([k]) => !(k in res))
        } catch (e) {
          if (attempt >= 3) throw e
        }
        if (!left.length) break
        if (attempt >= 3) throw new Error(`bitrix batch: ${left.length} команд без ответа`)
        await new Promise(r => setTimeout(r, 1500 * (attempt + 1)))
      }
    }
  }
  await Promise.all([worker(), worker(), worker()])
  return out
}

const listOf = (v: unknown) => (Array.isArray(v) ? v : []) as Record<string, unknown>[]

async function listByIds(method: string, ids: string[], select: string[], tag: string) {
  const cmds: [string, BatchCmd][] = []
  for (let i = 0; i < ids.length; i += 50) cmds.push([`${tag}${i}`, [method, { filter: { '@ID': ids.slice(i, i + 50) }, select, start: -1 }]])
  const res = await batchAll(cmds)
  return Object.values(res).flatMap(listOf)
}

async function leadIdsByPhones(phones: string[]): Promise<Set<string>> {
  const cmds: [string, BatchCmd][] = []
  for (const [pre, tag] of [['+7', 'p'], ['8', 'e']] as const) {
    for (let i = 0; i < phones.length; i += 20) {
      cmds.push([`${tag}${i}`, ['crm.duplicate.findbycomm', { entity_type: 'LEAD', type: 'PHONE', values: phones.slice(i, i + 20).map(p => pre + p) }]])
    }
  }
  const res = await batchAll(cmds)
  const ids = new Set<string>()
  for (const v of Object.values(res)) {
    const lead = (v as { LEAD?: unknown[] } | null)?.LEAD
    if (Array.isArray(lead)) lead.forEach(id => ids.add(String(id)))
  }
  return ids
}

// Сделки воронки «Реактивация базы»: номер → когда сделка появилась
async function reactFunnel(): Promise<Map<string, number[]>> {
  const deals: Record<string, unknown>[] = []
  for (let last = 0; ;) {
    const res = await bitrixBatch({ f: ['crm.deal.list', { filter: { CATEGORY_ID: REACT_FUNNEL, '>ID': last }, order: { ID: 'ASC' }, select: ['ID', 'DATE_CREATE', 'CONTACT_ID'], start: -1 }] })
    const page = listOf(res.f)
    deals.push(...page)
    if (page.length < 50) break
    last = Number(page[page.length - 1].ID)
  }
  const cids = [...new Set(deals.map(d => String(d.CONTACT_ID ?? '')).filter(c => c && c !== '0'))]
  const contacts = await listByIds('crm.contact.list', cids, ['ID', 'PHONE'], 'r')
  const ph = new Map(contacts.map(c => [String(c.ID), phonesOf(c.PHONE)]))
  const out = new Map<string, number[]>()
  for (const d of deals) {
    for (const p of ph.get(String(d.CONTACT_ID)) ?? []) {
      const list = out.get(p) ?? []
      list.push(bxMs(String(d.DATE_CREATE)))
      out.set(p, list)
    }
  }
  return out
}

// Переходы лидов в статус «Реактивация базы»: id лида → когда
async function reactStatus(): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>()
  for (let start = 0; ;) {
    const res = await bitrixBatch({ h: ['crm.stagehistory.list', { entityTypeId: 1, filter: { STATUS_ID: REACT_STATUS }, select: ['OWNER_ID', 'CREATED_TIME'], start }] })
    const items = listOf((res.h as { items?: unknown } | undefined)?.items)
    for (const it of items) {
      const id = String(it.OWNER_ID)
      out.set(id, [...(out.get(id) ?? []), bxMs(String(it.CREATED_TIME))])
    }
    if (items.length < 50) break
    start += 50
  }
  return out
}

// Пол — для глаголов «обзвонила / обзвонил». Неизвестен — нейтральная форма
function genderOf(u: Record<string, unknown> | undefined, fullName: string): NbGender {
  const g = String(u?.PERSONAL_GENDER ?? '')
  if (g === 'F') return 'f'
  if (g === 'M') return 'm'
  const mid = String(u?.SECOND_NAME ?? '').toLowerCase()
  if (/(овна|евна|қызы|кызы)$/.test(mid)) return 'f'
  if (/(ович|евич|ұлы|улы)$/.test(mid)) return 'm'
  const last = String(u?.LAST_NAME || fullName.trim().split(/\s+/).slice(1).join(' ')).toLowerCase()
  if (/(ова|ева|ина)$/.test(last)) return 'f'
  if (/(ов|ев|ин)$/.test(last)) return 'm'
  return null
}

async function genders(names: string[]): Promise<Record<string, NbGender>> {
  const split = names.map(n => { const [first, ...rest] = n.trim().split(/\s+/); return { first, last: rest.join(' ') } })
  const select = ['ID', 'NAME', 'LAST_NAME', 'SECOND_NAME', 'PERSONAL_GENDER']
  const res = await batchAll(split.flatMap((s, i): [string, BatchCmd][] => [
    [`u${i}`, ['user.get', { FILTER: { NAME: s.first, LAST_NAME: s.last }, select }]],
    [`n${i}`, ['user.get', { FILTER: { NAME: s.first }, select }]],
  ])).catch(() => ({} as Record<string, unknown>))
  const out: Record<string, NbGender> = {}
  names.forEach((n, i) => {
    const exact = listOf(res[`u${i}`])
    const byName = listOf(res[`n${i}`])
    out[n] = genderOf(exact[0] ?? (byName.length === 1 ? byName[0] : undefined), n)
  })
  return out
}

// Недели пн–вс, как в плане хантеров (дашборд CRM считает сб–пт); воскресенье 1-го числа приклеивается к первой неделе
function monthWeeks(mk: string): string[][] {
  const groups = getWeekGroups(monthDays(mk))
  if (groups.length > 1 && groups[0].length === 1) groups.splice(0, 2, [...groups[0], ...groups[1]])
  return groups
}

async function callsOf(months: string[]): Promise<Cell[][]> {
  const live = await sheetValuesFrom(CALLS_SHEET, 'Звонки', 'A2:L').catch(() => [] as Cell[][])
  const liveRaw: CallsRaw = { calls: live, wa: [], users: [] }
  const out: Cell[][] = []
  for (const m of months) {
    const rows = hasMonthCalls(liveRaw, m) ? live : (await readCallsCopy(m).catch(() => null))?.calls ?? []
    for (const r of rows) {
      const s = Number(r?.[2])
      if (Number.isFinite(s) && s >= 1000 && ymOf(serialMs(s)) === m) out.push(r)
    }
  }
  return out
}

async function dashOf(mk: string): Promise<DashData | null> {
  const snap = (await readSnapshot(mk).catch(() => null)) as DashData | null
  if (snap && Array.isArray(snap.hunters) && Array.isArray(snap.daysIso)) return snap
  return getCachedDashboard(mk).catch(() => null)
}

export async function computeNewBase(mk: string, today = todayAlmaty()): Promise<NbData | null> {
  if (isDemo()) return null
  const pm = prevMonth(mk)
  const nm = nextMonth(mk)
  const live = mk >= today.slice(0, 7)
  const roster = await getHunters()
  if (!roster.length) return null
  const shortOf = new Map(roster.map(h => [h.name.trim(), shortName(h.name)]))
  const shorts = new Set(shortOf.values())

  const [rawCalls, zapRaw, dash] = await Promise.all([
    // закрытому месяцу нужны и звонки следующего: дозвон там по тому же лиду идёт в месяц первого звонка
    callsOf(live ? [pm, mk] : [pm, mk, nm]),
    sheetValuesFrom(SOB_SHEET, '⚙ Записи', 'A2:K', true),
    dashOf(mk),
  ])

  // исходящие звонки хантеров из состава
  type Call = { T: number; h: string; n: string; ok: boolean }
  const calls: Call[] = []
  const nextCalls: Call[] = []
  for (const r of rawCalls) {
    const h = shortOf.get(String(r[5] ?? '').trim())
    if (!h || String(r[0]).trim() !== 'Исходящий') continue
    const n = norm(r[4])
    if (n.length !== 10) continue
    const c = { T: serialMs(Number(r[2])), h, n, ok: String(r[1]).trim() === 'Отвечен' && Number(r[6] || 0) > 0 }
    if (ymOf(c.T) === nm) nextCalls.push(c); else calls.push(c)
  }
  const bycall = new Map<string, number[]>()
  for (const c of calls) bycall.set(c.n, [...(bycall.get(c.n) ?? []), c.T])

  // записи прошлого и этого месяца: консультация не раньше начала прошлого месяца
  const fromDay = `${pm}-01`
  const consultDay = (v: unknown) => {
    const m = /(\d\d)\.(\d\d)\.(\d{4})/.exec(String(v ?? ''))
    return m ? `${m[3]}-${m[2]}-${m[1]}` : null
  }
  const zap = zapRaw.filter(r => /^\d+$/.test(String(r[0] ?? '').trim()) && (consultDay(r[4]) ?? '') >= fromDay)
  const dealIds = [...new Set(zap.map(r => String(r[0]).trim()))]

  const phones = [...new Set(calls.map(c => c.n))].sort()
  const [phoneLeadIds, deals, react22, rhist, gender] = await Promise.all([
    leadIdsByPhones(phones),
    listByIds('crm.deal.list', dealIds, ['ID', 'LEAD_ID', 'CONTACT_ID', 'DATE_CREATE'], 'd'),
    reactFunnel(),
    reactStatus(),
    genders(roster.map(h => h.name.trim())),
  ])
  const dealLeadIds = [...new Set(deals.map(d => String(d.LEAD_ID ?? '')).filter(x => x && x !== '0'))]
  const contactIds = [...new Set(deals.map(d => String(d.CONTACT_ID ?? '')).filter(x => x && x !== '0'))]
  const [leads, contacts] = await Promise.all([
    listByIds('crm.lead.list', [...new Set([...phoneLeadIds, ...dealLeadIds])], ['ID', 'DATE_CREATE', 'STATUS_ID', 'PHONE'], 'l'),
    listByIds('crm.contact.list', contactIds, ['ID', 'PHONE'], 'c'),
  ])

  // карточки лидов по номеру, по возрастанию даты создания
  const cards = new Map<string, Card[]>()
  const leadPhones = new Map<string, string[]>()
  for (const l of leads) {
    const ps = phonesOf(l.PHONE)
    leadPhones.set(String(l.ID), ps)
    const card: Card = { at: bxMs(String(l.DATE_CREATE)), status: String(l.STATUS_ID ?? ''), id: String(l.ID) }
    for (const p of new Set(ps)) {
      const list = cards.get(p) ?? []
      if (!list.some(c => c.id === card.id)) list.push(card)
      cards.set(p, list)
    }
  }
  for (const list of cards.values()) list.sort(cmpCard)
  const contactPhones = new Map(contacts.map(c => [String(c.ID), phonesOf(c.PHONE)]))

  const cardAt = (n: string, T: number): Card | null => {
    let last: Card | null = null
    for (const c of cards.get(n) ?? []) { if (c.at <= T + M5) last = c; else break }
    return last
  }
  const byCall = (n: string, c0: number) => (bycall.get(n) ?? []).some(t => c0 - t >= 0 && c0 - t <= 180_000)
  const reason = (n: string, T: number): [string, number | null] => {
    const c = cardAt(n, T)
    if ((react22.get(n) ?? []).some(t => t < T) || (c && (rhist.get(c.id) ?? []).some(t => t < T))) {
      return ['base_react', c ? (T - c.at) / DAY : null]
    }
    if (!c) return ['base_nocard', null]
    const age = (T - c.at) / DAY
    if (byCall(n, c.at)) return ['base_bycall', age]
    if (age < WIN) return [(bycall.get(n) ?? []).some(t => c.at - W14 <= t && t < c.at) ? 'new_reply' : 'new_own', age]
    return ['base_old', age]
  }

  // первый звонок человеку у хантера в месяце
  const key = (m: string, h: string, n: string) => `${m}|${h}|${n}`
  const parts = (k: string) => k.split('|') as [string, string, string]
  const first = new Map<string, number>()
  const reached = new Set<string>()
  for (const c of calls) {
    const k = key(ymOf(c.T), c.h, c.n)
    const was = first.get(k)
    if (was === undefined || c.T < was) first.set(k, c.T)
    if (c.ok) reached.add(k)
  }
  const rs = new Map<string, string>()
  const ages = new Map<string, number | null>()
  for (const [k, T] of first) { const [r, a] = reason(parts(k)[2], T); rs.set(k, r); ages.set(k, a) }
  const cls = (k: string): NbGroup => (rs.get(k)?.startsWith('new') ? 'new' : 'base')
  const latest = (k: string) => cardAt(parts(k)[2], first.get(k)!)

  // новый лид прошлого месяца, которому звонят по тому же лиду, — не новый обзвон этого месяца
  const carry = new Map<string, NbGroup>()
  for (const k of first.keys()) {
    const [m, h, n] = parts(k)
    if (m !== mk) continue
    const p = key(pm, h, n)
    const lp = first.has(p) && cls(p) === 'new' ? latest(p) : null
    if (lp && lp.id === latest(k)?.id) carry.set(k, cls(k))
  }
  for (const k of carry.keys()) {
    const [, h, n] = parts(k)
    if (reached.has(k)) reached.add(key(pm, h, n))
    first.delete(k)
  }
  // то же правило вперёд: новый лид этого месяца, до которого хантер дозвонился уже в следующем месяце
  // по тому же лиду, считается дозвонившимся здесь. Номера следующего месяца в расчёт больше не идут
  const nextFirst = new Map<string, number>()
  const nextOk = new Set<string>()
  for (const c of nextCalls) {
    const p = key(mk, c.h, c.n)
    if (!first.has(p) || reached.has(p) || cls(p) !== 'new') continue
    const was = nextFirst.get(p)
    if (was === undefined || c.T < was) nextFirst.set(p, c.T)
    if (c.ok) nextOk.add(p)
  }
  for (const [p, T] of nextFirst) {
    const lp = latest(p)
    if (nextOk.has(p) && lp && lp.id === cardAt(parts(p)[2], T)?.id) reached.add(p)
  }

  // записи: строка «⚙ Записи» без переносов, время — создание сделки
  const dealById = new Map(deals.map(d => [String(d.ID), d]))
  const dealPhones = (d: Record<string, unknown>) => new Set([
    ...(contactPhones.get(String(d.CONTACT_ID)) ?? []),
    ...(leadPhones.get(String(d.LEAD_ID)) ?? []),
  ])
  const rows = zap
    .filter(r => String(r[6] ?? '').trim() !== '🔄' && dealById.has(String(r[0]).trim()))
    .map(r => ({ r, d: dealById.get(String(r[0]).trim())!, T: bxMs(String(dealById.get(String(r[0]).trim())!.DATE_CREATE)) }))
    .sort((a, b) => a.T - b.T)
  const bykey = new Map<string, string[]>()
  for (const k of first.keys()) {
    const [, h, n] = parts(k)
    bykey.set(`${h}|${n}`, [...(bykey.get(`${h}|${n}`) ?? []), k])
  }
  type Ev = { k: string | null; h: string; T: number; c: NbGroup }
  let ev: Ev[] = []
  const seenK = new Set<string>()
  const seenN = new Set<string>()
  for (const { r, d, T } of rows) {
    const h = String(r[10] ?? '').trim()
    if (!shorts.has(h)) continue
    const phs = dealPhones(d)
    const cand = [...phs].flatMap(p => bykey.get(`${h}|${p}`) ?? []).filter(k => first.get(k)! <= T)
    if (cand.length) {
      const top = cand.reduce((m, k) => (parts(k)[0] > m ? parts(k)[0] : m), '')
      const k = cand.filter(x => parts(x)[0] === top).reduce((a, b) => (first.get(b)! < first.get(a)! ? b : a))
      if (seenK.has(k)) continue
      seenK.add(k)
      ev.push({ k, h, T, c: 'base' })
    } else {
      const nk = `${h}|${phs.size ? [...phs].sort().join(',') : String(r[0]).trim()}`
      if (seenN.has(nk)) continue
      seenN.add(nk)
      ev.push({ k: null, h, T, c: [...phs].some(p => reason(p, T)[0].startsWith('new')) ? 'new' : 'base' })
    }
  }

  // напоминание: человек уже записан и ждёт консультацию — это не обзвон
  const upc = new Map<string, [number, string][]>()
  for (const { r, d, T } of rows) {
    const cd = consultDay(r[4])
    if (!cd) continue
    for (const p of dealPhones(d)) upc.set(p, [...(upc.get(p) ?? []), [T, cd]])
  }
  const remind = new Map<string, number>()
  for (const [k, T] of [...first]) {
    if (!(upc.get(parts(k)[2]) ?? []).some(([c, cd]) => c < T && cd >= dayOf(T))) continue
    const rk = `${parts(k)[0]}|${parts(k)[1]}|${cls(k)}`
    remind.set(rk, (remind.get(rk) ?? 0) + 1)
    first.delete(k)
  }
  ev = ev.filter(x => !x.k || first.has(x.k))
  for (const x of ev) if (x.k) x.c = cls(x.k)

  // ---- месяц отчёта
  const allWeeks = monthWeeks(mk)
  const weeksKept = live ? allWeeks.filter(w => w[0] <= today) : allWeeks
  const weekOf = new Map<string, number>()
  weeksKept.forEach((w, i) => w.forEach(d => weekOf.set(d, i)))
  const wi = (ms: number) => weekOf.get(dayOf(ms)) ?? Math.max(0, weeksKept.length - 1)
  const keys = [...first.keys()].filter(k => parts(k)[0] === mk)
  const evm = ev.filter(x => ymOf(x.T) === mk)
  // первая запись каждого человека — когда бы её ни сделали
  const bookedAt = new Map<string, number>()
  for (const x of ev) if (x.k && !bookedAt.has(x.k)) bookedAt.set(x.k, x.T)
  const quick = [0, 0]
  const dashHunter = new Map((dash?.hunters ?? []).map(h => [h.name.trim(), h]))
  const dayIdx = new Map((dash?.daysIso ?? []).map((d, i) => [d, i]))

  const hunters = roster.map(({ name }) => {
    const full = name.trim()
    const h = shortOf.get(full)!
    const group = (c: NbGroup): NbFunnel => {
      const f: NbFunnel = { called: 0, reached: 0, booked: 0, bookedReached: 0, weeks: weeksKept.map(() => [0, 0, 0, 0]) }
      for (const k of keys) {
        if (parts(k)[1] !== h || cls(k) !== c) continue
        const T0 = first.get(k)!
        const w = f.weeks[wi(T0)]
        const r = reached.has(k)
        const T = bookedAt.get(k)
        f.called++; w[0]++
        if (r) { f.reached++; w[1]++ }
        if (T === undefined) continue
        f.booked++; w[2]++
        if (r) { f.bookedReached++; w[3]++ }
        if (c === 'base') { quick[1]++; if (T - T0 < 3 * DAY) quick[0]++ }
      }
      return f
    }
    const dh = dashHunter.get(full)
    const newEv = evm.filter(x => x.h === h && x.c === 'new')
    const newBookedWeeks = weeksKept.map(() => 0)
    for (const x of newEv) newBookedWeeks[wi(x.T)]++
    return {
      name: full,
      short: h,
      gender: gender[full] ?? null,
      recv: dh?.leads.total ?? 0,
      recvWeeks: weeksKept.map(w => w.reduce((s, d) => s + (dh?.leads.dayValues[dayIdx.get(d) ?? -1] ?? 0), 0)),
      newBooked: newEv.length,
      newBookedWeeks,
      new: group('new'),
      base: group('base'),
      nocall: evm.filter(x => x.h === h && !x.k && x.c === 'base').length,
      remind: { new: remind.get(`${mk}|${h}|new`) ?? 0, base: remind.get(`${mk}|${h}|base`) ?? 0 },
    }
  })

  const reasons: Record<string, number> = {}
  const agesOut: Record<string, number> = {}
  const bucket = (a: number | null) => a === null ? 'none' : a < 1 / 24 ? 'h1' : a < 1 ? 'd1' : a < 3 ? 'd3' : a < 7 ? 'd7'
    : a < 14 ? 'd14' : a < 30 ? 'd30' : a < 90 ? 'd90' : 'old'
  for (const k of keys) {
    reasons[rs.get(k)!] = (reasons[rs.get(k)!] ?? 0) + 1
    const b = `${bucket(ages.get(k) ?? null)}|${cls(k)}`
    agesOut[b] = (agesOut[b] ?? 0) + 1
  }

  return {
    monthKey: mk,
    computedAt: new Date().toISOString(),
    live,
    today,
    weeks: weeksKept.map(w => {
      const a = w[0]
      const end = w[w.length - 1]
      const open = live && end >= today
      return { a, b: live && end > today ? today : end, open }
    }),
    hunters,
    reasons,
    ages: agesOut,
    carry: {
      new: [...carry].filter(([k, c]) => parts(k)[0] === mk && c === 'new').length,
      base: [...carry].filter(([k, c]) => parts(k)[0] === mk && c === 'base').length,
    },
    recvDept: dash?.marketing.summary.totalLeads ?? 0,
    prevmonth: evm.filter(x => x.k && x.c === 'base' && parts(x.k)[0] !== mk).length,
    quick: [quick[0], quick[1]],
  }
}

const NB_LIVE_SECONDS = 1800

/** Кэш: Битрикс и листы читаются один раз на полчаса (закрытый месяц — на сутки). */
export function getNewBase(mk: string): Promise<NbData | null> {
  const live = mk >= todayAlmaty().slice(0, 7)
  const slot = live ? String(Math.floor(Date.now() / 1000 / NB_LIVE_SECONDS)) : ''
  return unstable_cache(() => computeNewBase(mk), ['crm-hunters-nb2', mk, slot], {
    revalidate: live ? NB_LIVE_SECONDS : 86_400,
    tags: ['crm', `crm-hunters-nb:${mk}`],
  })()
}
