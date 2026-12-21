// Раздел «Хантеры», вид v2: данные таблицы «Собеседования» по дням, связи аккаунтов, права на деньги.
// Звонки по дням берутся из обычного отчёта (lib/crm/hunters.ts) — здесь только то, чего в нём нет.
// Сам счёт норм, недель и заработка идёт на странице (lib/crm/hunters-v2-view.ts): правка нормы
// перекрашивает клетки сразу, без пересчёта на сервере.
import { unstable_cache } from 'next/cache'
import { sheetValuesFrom } from './sheets'
import { getHunterConfig, saveHunterConfig } from './settings'
import { CALLS_SHEET, SOB_SHEET, buildReport, monthLabel, monthDays, num, readItogi, shortName, todayAlmaty } from './hunters'
import { createAdminClient } from '@/lib/supabase/admin'
import { canAccessCrm } from '@/lib/utils/crm-access'
import { isDemo } from '@/lib/demo/mode'
import { bitrix } from './students'
import { expertsOf } from './hunters-v2-cfg'
import { normOff } from '@/lib/utils/work-calendar'
import type {
  HunterReport, HvAccess, HvAccount, HvConfig, HvDayMap, HvExpert, HvExtras, HvLink, HvPersonCfg, HvSheetPay, HvGrid,
} from './types'

type Row = (string | number | boolean)[]
const str = (v: unknown) => String(v ?? '').trim()
const add = (m: HvDayMap, iso: string, n: number) => { m[iso] = (m[iso] ?? 0) + n }

// «07.10.2026 09:00» → «2026-10-07»
function dmyIso(text: unknown): string | null {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(str(text))
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null
}

// «1:00:00», «0:20» → минуты
function hms(x: unknown): number {
  const p = str(x).split(':').filter(v => /^\d+$/.test(v)).map(Number)
  return p.length >= 2 ? p[0] * 60 + p[1] + (p[2] ?? 0) / 60 : 0
}
const digits = (x: unknown) => Number(str(x).replace(/\D/g, '') || 0)
const numOrNull = (x: unknown) => (/\d/.test(str(x)) ? digits(x) : null)   // «—» и пусто — значения нет

const SOB_METRICS = ['Назначено', 'Проведено', 'Не состоялось', 'Перенесено', 'Предоплаты', 'Оплата по факту']

/**
 * Лист месяца «Собеседования»: блоки недель, в каждом строки «<Эксперт> · итоги» и, после строки
 * «Итоги недели · по хантерам», те же показатели по хантерам. Ключ — (exp|hunt, имя, показатель).
 */
function parseSobMonth(rows: Row[], monthKey: string): Map<string, HvDayMap> {
  const [yy, mm] = monthKey.split('-').map(Number)
  const out = new Map<string, HvDayMap>()
  let dates: string[] = []
  let who: string | null = null
  let kind = 'exp'
  for (let i = 0; i < rows.length; i++) {
    const r = [...(rows[i] ?? []).map(str), ...Array(30).fill('')]
    if (r[2].startsWith('Неделя')) {
      dates = []; who = null; kind = 'exp'
      const nxt = [...(rows[i + 1] ?? []).map(str), ...Array(30).fill('')]
      for (let k = 0; k < 6; k++) {
        const m = /^(\d{1,2})\.(\d{1,2})$/.exec(nxt[2 + 4 * k])
        if (!m) continue
        const mo = Number(m[2])
        const y = yy + (mm - mo > 6 ? 1 : 0) - (mo - mm > 6 ? 1 : 0)
        dates[k] = `${y}-${String(mo).padStart(2, '0')}-${m[1].padStart(2, '0')}`
      }
      continue
    }
    if (r[2].includes('по хантерам')) { kind = 'hunt'; continue }
    if (r[0]) who = r[0].replace('· итоги', '').trim()
    if (!who || !dates.length || !SOB_METRICS.includes(r[1])) continue
    const key = `${kind}|${who}|${r[1]}`
    const m = out.get(key) ?? {}
    dates.forEach((d, k) => {
      if (!d) return
      const v = Number(r[2 + 4 * k].replace(',', '.') || 0)
      if (Number.isFinite(v) && v) add(m, d, Math.trunc(v))
    })
    out.set(key, m)
  }
  return out
}

/** Блок «ПЛАН И ФАКТ» листа месяца звонков: строка с ФИО начинает человека, ниже — метки и значения справа от них. */
function parseSheetPay(rows: Row[], names: Set<string>): Record<string, HvSheetPay> {
  const out: Record<string, HvSheetPay> = {}
  let cur: string | null = null
  for (const raw of rows) {
    const r = (raw ?? []).map(str)
    if (names.has(r[0] ?? '')) {
      cur = r[0]
      out[cur] = { base: null, pay: null, hasPayRow: false, fact: 0, wa: 0, days: 0, plan: 0 }
    }
    if (!cur) continue
    const p = out[cur]
    for (let j = 0; j < r.length - 1; j++) {
      const k = r[j]
      if (k === 'Оклад за месяц, ₸') p.base = numOrNull(r[j + 1])
      else if (k === 'К выплате, ₸') { p.pay = numOrNull(r[j + 1]); p.hasPayRow = true }
      else if (k === 'Факт разговоров') p.fact = hms(r[j + 1])
      else if (k === 'из них по WhatsApp') p.wa = hms(r[j + 1])
      else if (k === 'Рабочих дней') p.days = digits(r[j + 1])
      else if (k === 'План разговоров') p.plan = hms(r[j + 1])
    }
  }
  return out
}

// Эксперт в «⚙ Записи» — id пункта списочного поля сделки «На кого записано собеседование»,
// а не id пользователя: имя берётся из пунктов этого поля
const EXPERT_FIELD = 'UF_CRM_DEAL_AMO_BYPOLPHDHOMEEESA'
const bitrixExperts = unstable_cache(async (): Promise<Record<string, string>> => {
  type Field = { items?: { ID: string | number; VALUE?: string }[] }
  const body = await bitrix<{ result?: Record<string, Field> }>('crm.deal.fields', {})
  const out: Record<string, string> = {}
  for (const i of body.result?.[EXPERT_FIELD]?.items ?? []) if (i.VALUE) out[String(i.ID)] = shortName(i.VALUE)
  return out
}, ['crm-hv2-experts'], { revalidate: 300, tags: ['crm'] })

export async function readHunterExtras(monthKey: string, roster: string[]): Promise<HvExtras> {
  const label = monthLabel(monthKey)
  const days = monthDays(monthKey)
  const first = days[0], last = days[days.length - 1]
  const none: Row[] = []
  const readCallsMonth = async () => {
    for (const name of [`${label}: Звонки`, `Звонки ${label}`]) {
      try {
        const rows = await sheetValuesFrom(CALLS_SHEET, name, 'A1:DZ300', true)
        if (rows.length) return rows
      } catch {}
    }
    return none
  }
  const [itogi, sobRows, zap, pay, users, callsMonth, bxExperts] = await Promise.all([
    readItogi(monthKey),
    sheetValuesFrom(SOB_SHEET, label, 'A1:Z800', true).catch(() => none),
    sheetValuesFrom(SOB_SHEET, '⚙ Записи', 'A2:K', true).catch(() => none),
    sheetValuesFrom(SOB_SHEET, '⚙ Оплаты', 'A2:H', true).catch(() => none),
    sheetValuesFrom(CALLS_SHEET, 'Пользователи', 'A2:C', true).catch(() => none),
    readCallsMonth(),
    isDemo() ? Promise.resolve({} as Record<string, string>) : bitrixExperts().catch(() => ({} as Record<string, string>)),
  ])
  const sob = parseSobMonth(sobRows, monthKey)

  // имя эксперта по id из «⚙ Записи»: пункты поля Битрикса, запасной — «Пользователи» таблицы звонков
  // (в демо Битрикса нет, там id эксперта совпадает с id в «Пользователях»)
  const idName: Record<string, string> = {}
  for (const r of users) if (str(r[1])) idName[str(r[1])] = shortName(str(r[0]))
  const expertOf = (id: string) => bxExperts[id] ?? idName[id] ?? id

  const weeks = itogi.weeks.map(w => ({ from: w.from, to: w.to }))
  const experts: HvExtras['experts'] = {}
  const expNames = new Set(itogi.experts)
  for (const key of sob.keys()) {
    const [kind, who] = key.split('|')
    if (kind === 'exp' && who !== 'Все') expNames.add(who)
  }
  const blank = (name: string): HvExpert => ({
    booked: sob.get(`exp|${name}|Назначено`) ?? {},
    held: sob.get(`exp|${name}|Проведено`) ?? {},
    prepay: sob.get(`exp|${name}|Предоплаты`) ?? {},
    done: {}, zapBooked: {}, sales: {}, salesPrev: 0,
  })
  for (const name of expNames) experts[name] = blank(name)
  // новый эксперт: пункт в Битриксе уже есть, а лист месяца собран до него
  const more: Record<string, HvExpert> = {}
  for (const name of Object.values(bxExperts)) if (!expNames.has(name)) more[name] = blank(name)

  // «⚙ Записи»: дата консультации, значок (✅ пришёл, 💵 предоплата, 🔄 перенос), эксперт, хантер
  const bookedTo: HvExtras['bookedTo'] = {}
  const zapPrepay: Record<string, HvDayMap> = {}
  const zapAhead: Record<string, HvDayMap> = {}      // значка ещё нет — время консультации не наступило
  for (const r of zap) {
    const iso = dmyIso(r[4])
    if (!iso) continue
    const icon = str(r[6]), hunter = str(r[10]), expert = expertOf(str(r[8]))
    if (icon === '💵' && hunter) add(zapPrepay[hunter] ??= {}, iso, 1)
    if (iso < first || iso > last) continue
    if (!icon && hunter) add(zapAhead[hunter] ??= {}, iso, 1)
    if (icon !== '🔄' && hunter) {
      const to = (bookedTo[hunter] ??= {})
      to[expert] = (to[expert] ?? 0) + 1
    }
    const e = experts[expert] ?? more[expert]
    if (!e) continue
    if (icon === '✅' || icon === '💵') add(e.done, iso, 1)
    if (icon !== '🔄') add(e.zapBooked, iso, 1)
  }

  // Продажи — фактические, по дню, когда пришли деньги
  const prefix = monthKey.replace('-', '')
  for (const r of pay) {
    const day = str(r[1])
    if (!day.startsWith(prefix)) continue
    const e = experts[str(r[3])] ?? more[str(r[3])]
    if (!e) continue
    const n = num(r[7]) || 1
    add(e.sales, `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`, n)
    if (str(r[6]).slice(0, 6) < prefix) e.salesPrev += n
  }

  // записи эксперта, которого в листе нет, таблица кладёт в блок первого эксперта: там их быть не должно
  const host = experts[[...sob.keys()].map(k => k.split('|')).find(([k, who]) => k === 'exp' && who !== 'Все')?.[1] ?? '']
  const minus = (m: HvDayMap, x: HvDayMap) => Object.fromEntries(Object.entries(m).map(([d, n]) => [d, Math.max(0, n - (x[d] ?? 0))]))
  for (const e of Object.values(more)) {
    e.booked = e.zapBooked
    e.held = e.done
    if (!host) continue
    host.booked = minus(host.booked, e.zapBooked)
    host.held = minus(host.held, e.done)
  }

  const hunters: HvExtras['hunters'] = {}
  for (const name of roster) {
    const short = shortName(name)
    const fromZap = !itogi.has('По хантерам', short, 'проведено')
    let wk: { fact: number; held: number; prepay: number; ahead?: number }[]
    const sum = (m: HvDayMap | undefined, a: string, b: string) =>
      Object.entries(m ?? {}).reduce((s, [d, n]) => (d >= a && d <= b ? s + n : s), 0)
    if (!fromZap) {
      wk = itogi.weeks.map((_, i) => ({
        fact: itogi.value('По хантерам', short, 'назначено', i),
        held: itogi.value('По хантерам', short, 'проведено', i),
        prepay: itogi.value('По хантерам', short, 'предоплат', i),
      }))
    } else {
      // Строк хантера в «Итогах» нет (новый человек): записи и пришедшие — из блока «по хантерам»
      // листа месяца, предоплаты — 💵 в «⚙ Записи», как их считают сами «Итоги»
      wk = itogi.weeks.map(w => {
        const a = w.from > first ? w.from : first
        const b = w.to < last ? w.to : last
        return {
          fact: sum(sob.get(`hunt|${short}|Назначено`), a, b),
          held: sum(sob.get(`hunt|${short}|Проведено`), a, b),
          prepay: sum(zapPrepay[short], a, b),
        }
      })
    }
    wk.forEach((w, i) => { w.ahead = sum(zapAhead[short], itogi.weeks[i].from, itogi.weeks[i].to) })
    const total = (k: 'fact' | 'held' | 'prepay') => wk.reduce((s, w) => s + w[k], 0)
    hunters[name] = {
      fromZap, weeks: wk,
      // месяц — сумма недель: недели «Итогов» уже обрезаны границей месяца, и столбец месяца в листе
      // считается так же (=сумма недель); у строки, добавленной позже, формула месяца бывает сбита
      month: { booked: total('fact'), held: total('held'), prepay: total('prepay') },
    }
  }

  return { weeks, hunters, experts, more, bookedTo, sheetPay: parseSheetPay(callsMonth, new Set(roster)) }
}

// ── Аккаунты, связи и права ─────────────────────────────────────────────────────────────

const words = (s: string) => s.toLowerCase().replace(/ё/g, 'е').split(/[^\p{L}]+/u).filter(Boolean)

// Кириллица и латиница логина — к одному грубому виду: «Иванова» и «ivanova», «Юля» и «ula» совпадают
const CYR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh',
  ы: 'y', э: 'e', ю: 'yu', я: 'ya', ә: 'a', і: 'i', ң: 'n', ғ: 'g', ү: 'u', ұ: 'u', қ: 'k', ө: 'o', һ: 'h',
}
const latin = (s: string) => [...s.toLowerCase()].map(ch => CYR[ch] ?? ch).join('')
  .replace(/[^a-z]/g, '').replace(/([szck])h/g, '$1').replace(/ts/g, 'c')
  .replace(/[yji]a/g, 'a').replace(/[yji]u/g, 'u').replace(/[yj]/g, 'i').replace(/w/g, 'v').replace(/q/g, 'k')

type Profile = { id: string; full_name: string | null; login: string | null; role: string | null
                 status: string | null; position: string | null; department: string | null }

async function crmProfiles(): Promise<Profile[]> {
  const { data } = await createAdminClient()
    .from('profiles')
    .select('id, full_name, login, role, status, position, department')
    .eq('status', 'active')
  return ((data ?? []) as Profile[]).filter(p => canAccessCrm(p))
}

const isSales = (p: Profile) => /продаж|маркетинг|sales|marketing/i.test(p.department ?? '')

function accountOf(p: Profile): HvAccount {
  const login = (p.login ?? '').trim().split('@')[0]
  return {
    id: p.id,
    name: p.full_name || login,
    // у отдела продаж в подсказке логин — так их различают, у остальных роль
    sub: isSales(p) ? login : p.role === 'admin' ? 'админ' : (p.position || p.department || login),
    admin: p.role === 'admin',
  }
}

/** Подбор аккаунта по имени и фамилии; явная связь из настроек главнее. */
function resolveLinks(people: string[], profiles: Profile[], cfg: HvConfig): Record<string, HvLink> {
  const out: Record<string, HvLink> = {}
  for (const name of people) {
    if (name in cfg.links) {
      const id = cfg.links[name]
      out[name] = { account: id || null, status: id ? 'manual' : 'none', note: id ? 'выбран вручную' : 'не выбран' }
      continue
    }
    const w = words(name)
    const full = profiles.filter(p => { const pw = words(p.full_name ?? ''); return w.length > 1 && w.every(x => pw.includes(x)) })
    if (full.length === 1) { out[name] = { account: full[0].id, status: 'full', note: 'совпали имя и фамилия' }; continue }
    // в профиле бывает одно имя, а фамилия — только в логине латиницей
    const byLogin = profiles.filter(p => { const l = latin(p.login ?? ''); return w.length > 1 && !!l && w.every(x => l.includes(latin(x))) })
    if (byLogin.length === 1) { out[name] = { account: byLogin[0].id, status: 'full', note: 'фамилия и имя совпали с логином' }; continue }
    const first = w[0]
    const byName = profiles.filter(p => words(p.full_name ?? '').includes(first))
    if (byName.length === 1) out[name] = { account: byName[0].id, status: 'name', note: 'совпало только имя — проверьте' }
    else if (byName.length > 1) out[name] = { account: null, status: 'none', note: `${byName.length === 2 ? 'два аккаунта' : 'несколько аккаунтов'} «${name.split(/\s+/)[0]}» — выберите` }
    else out[name] = { account: null, status: 'none', note: 'не выбран' }
  }
  return out
}

const MONEY: (keyof HvPersonCfg)[] = ['base', 'per', 'grid']
const CONSULT: (keyof HvPersonCfg)[] = ['expBook', 'conduct', 'salesWeek', 'conv']

/**
 * Настройки и права поверх отчёта. Руководителям (список «кто видит», по умолчанию — админы) —
 * всё. Остальным — нормы всех (по ним окрашены клетки), но деньги только свои: оклад, ставка
 * и сетка других людей, связи, список аккаунтов и лист оплаты отдела из ответа убираются.
 * Консультации экспертов видят руководители и сами эксперты; у остальных хантеров их в ответе нет.
 */
export async function withAccess(report: HunterReport, userId: string): Promise<HunterReport> {
  const cfg = await getHunterConfig()
  const profiles = isDemo() ? [] : await crmProfiles().catch(() => [])
  const meProfile = profiles.find(p => p.id === userId)
  const isAdmin = meProfile?.role === 'admin' || (isDemo() && !profiles.length)
  const mgr = cfg.viewers ? cfg.viewers.includes(userId) || (isDemo() && isAdmin) : isAdmin

  const experts = expertsOf(report.v2, cfg, report.monthKey)
  const people = [...report.roster.map(h => h.name), ...Object.keys(experts)
    .filter(e => !report.roster.some(h => shortName(h.name) === e))]
  const links = resolveLinks(people, profiles, cfg)
  const me = Object.entries(links).find(([, l]) => l.account === userId)?.[0] ?? null
  const exp = mgr || (!!me && (me in experts || shortName(me) in experts))
  const access: HvAccess = { mgr, me, self: userId, exp }

  if (mgr) {
    return { ...report, cfg, links, accounts: profiles.map(accountOf), access }
  }

  // не руководитель: чужие деньги вырезаются
  const months: HvConfig['months'] = {}
  const myGrids = new Set<string>()
  for (const [mk, m] of Object.entries(cfg.months)) {
    const ppl: Record<string, HvPersonCfg> = {}
    for (const [name, p] of Object.entries(m.people ?? {})) {
      if (!exp && name in experts && !report.roster.some(h => h.name === name)) continue
      if (name === me) { ppl[name] = p; if (p.grid) myGrids.add(p.grid); continue }
      const copy = { ...p }
      for (const k of exp ? MONEY : [...MONEY, ...CONSULT]) delete copy[k]
      ppl[name] = copy
    }
    months[mk] = { people: ppl, grids: m.grids, holidays: m.holidays }
  }
  for (const m of Object.values(months)) {
    if (m.grids) m.grids = m.grids.filter((g: HvGrid) => myGrids.has(g.id))
  }
  const zeroPay = { base: 0, baseFull: 0, baseShare: 0, talkFact: 0, talkNorm: 0, normDays: 0, normDaysSum: 0,
    dials: 0, dialsSum: 0, booked: 0, bookedSum: 0, held: 0, heldSum: 0, prepay: 0, prepaySum: 0, adjust: 0, total: 0 }
  // метка «хантер и эксперт» держится на именах — их и оставляем, без цифр и без экспертов, которые не звонят
  const marks = Object.fromEntries(Object.keys(experts).filter(e => report.roster.some(h => shortName(h.name) === e))
    .map(e => [e, { booked: {}, held: {}, prepay: {}, done: {}, zapBooked: {}, sales: {}, salesPrev: 0 } as HvExpert]))
  return {
    ...report,
    hunters: report.hunters.map(h => (h.name === me ? h : { ...h, share: 1, pay: zeroPay })),
    roster: report.roster.map(h => (h.name === me ? h : { ...h, share: 1 })),
    experts: exp ? report.experts : [],
    settings: {},
    v2: report.v2 ? { ...report.v2, sheetPay: {}, ...(exp ? { experts, more: {} } : { experts: marks, more: {}, bookedTo: {} }) } : undefined,
    cfg: { months, dates: cfg.dates, links: {}, viewers: null, experts: {} },
    access,
  }
}

export async function isHunterMgr(userId: string): Promise<boolean> {
  const cfg = await getHunterConfig()
  if (cfg.viewers) return cfg.viewers.includes(userId)
  if (isDemo()) return true
  const { data } = await createAdminClient().from('profiles').select('role').eq('id', userId).maybeSingle()
  return data?.role === 'admin'
}

export type HvPatch = {
  month?: string
  people?: Record<string, HvPersonCfg>       // поля нормы и оплаты месяца; null — «не задано»
  grids?: HvGrid[]                           // сетки месяца целиком
  dates?: Record<string, { start?: string | null; end?: string | null }>
  links?: Record<string, string | null>      // null — вернуть автоподбор
  viewers?: string[]
  experts?: Record<string, string | null>    // имя → месяц, с которого показывать; null — убрать
  holidays?: Record<string, string | null>   // праздники месяца: дата → название; null — убрать
}

/** Правка настроек: читается свежая копия, меняются только присланные поля. */
export async function patchHunterConfig(patch: HvPatch): Promise<HvConfig> {
  const cfg = await getHunterConfig()
  if (patch.month && (patch.people || patch.grids)) {
    const m = (cfg.months[patch.month] ??= {})
    if (patch.people) {
      m.people ??= {}
      for (const [name, fields] of Object.entries(patch.people)) {
        const f = { ...fields }
        if ('off' in f) { const o = normOff(f.off); if (o) f.off = o; else delete f.off }
        // дата смены графика — только внутри этого месяца; пусто — график с 1-го числа
        if ('offFrom' in f) {
          const d = f.offFrom
          f.offFrom = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && d.startsWith(patch.month) && !d.endsWith('-01') ? d : null
        }
        m.people[name] = { ...(m.people[name] ?? {}), ...f }
      }
    }
    if (patch.grids) m.grids = patch.grids
  }
  if (patch.month && patch.holidays) {
    const m = (cfg.months[patch.month] ??= {})
    const hol = (m.holidays ??= {})
    for (const [d, name] of Object.entries(patch.holidays)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !d.startsWith(patch.month)) continue
      if (name === null) delete hol[d]; else hol[d] = String(name).slice(0, 80)
    }
    if (!Object.keys(hol).length) delete m.holidays
  }
  if (patch.dates) {
    for (const [name, d] of Object.entries(patch.dates)) cfg.dates[name] = { ...(cfg.dates[name] ?? {}), ...d }
  }
  if (patch.links) {
    for (const [name, id] of Object.entries(patch.links)) {
      if (id === null) delete cfg.links[name]; else cfg.links[name] = id
    }
  }
  if (patch.viewers) cfg.viewers = patch.viewers
  if (patch.experts) {
    for (const [name, from] of Object.entries(patch.experts)) {
      if (from === null) delete cfg.experts[name]; else cfg.experts[name] = from
    }
  }
  await saveHunterConfig(cfg)
  return cfg
}

const LIVE_SECONDS = 300

/**
 * Отчёт месяца с данными v2. На идущий месяц хантеры смотрят в течение дня, а unstable_cache после срока сперва
 * отдаёт старое и пересчитывает в фоне, — поэтому у него отметка времени в ключе: данные не старше пяти минут.
 */
export function getHunterReportV2(monthKey: string): Promise<HunterReport> {
  const live = monthKey >= todayAlmaty().slice(0, 7)
  const slot = live ? String(Math.floor(Date.now() / 1000 / LIVE_SECONDS)) : ''
  return unstable_cache(
    async () => {
      const report = await buildReport(monthKey)
      const v2 = await readHunterExtras(monthKey, report.roster.map(h => h.name)).catch(e => {
        console.error('Хантеры: данные собеседований не прочитаны', e)
        return undefined
      })
      return { ...report, v2 }
    },
    ['crm-hunters-v2', monthKey, slot],
    { revalidate: live ? LIVE_SECONDS : 900, tags: ['crm', `crm-hunters:${monthKey}`] },
  )()
}
