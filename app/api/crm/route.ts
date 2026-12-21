import { NextRequest, NextResponse } from 'next/server'
import { t } from '@/lib/i18n'
import { revalidateTag } from 'next/cache'
import { computeDashboardData, getCachedDashboard, getAvailableMonths, crmCacheTag } from '@/lib/crm/compute'
import { readSnapshot, readSnapshots, writeSnapshot, deleteSnapshot } from '@/lib/crm/snapshots'
import { stitchWeeks, neighbourMonths, fullLeadWeeks } from '@/lib/crm/weeks'
import { saveSpendValue, saveRateValue } from '@/lib/crm/spend'
import { runAdAutofill, AUTOFILL_START } from '@/lib/crm/ad-autofill'
import { getExcludedSources, saveExcludedSources, saveMergedGroups, saveMonthPlan } from '@/lib/crm/settings'
import { normalizePlan } from '@/lib/crm/plan'
import { freezeHunterMonth } from '@/lib/crm/hunters'
import { getHunterReportV2, withAccess, isHunterMgr, patchHunterConfig, type HvPatch } from '@/lib/crm/hunters-v2'
import { getNewBase } from '@/lib/crm/hunters-newbase'
import { saveHunterSettings, saveHunterNote, saveHunters } from '@/lib/crm/settings'
import { readSheetRows } from '@/lib/crm/read-sheet'
import { dropRetiredMilestones } from '@/lib/crm/marketing'
import { getMonthsCompare } from '@/lib/crm/months-compare'
import { getMonthDays, isTestTitle } from '@/lib/crm/utils'
import { getStudentStats, syncStudentMoves } from '@/lib/crm/students'
import { unstable_cache } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { canAccessCrm } from '@/lib/utils/crm-access'
import { isDemo } from '@/lib/demo/mode'
import { isDemoReadOnly } from '@/lib/demo/read-only'
import { demoReadOnlyResponse } from '@/lib/demo/read-only-server'

type Snap = Record<string, unknown>

/**
 * Данные соседнего месяца для крайней недели: его снимок, а без снимка — живой расчёт, если
 * дни этого месяца есть в крайних неделях и месяц уже начался (будущие дни — нули и без расчёта).
 */
async function neighbourData(monthKey: string, base: Snap, snap: Snap | null | undefined): Promise<Snap | null> {
  if (snap) return snap
  const days = Array.isArray(base.daysIso) ? base.daysIso as string[] : []
  const own = new Set(days)
  const needed = fullLeadWeeks(days).flat().some(d => !own.has(d) && d.startsWith(monthKey))
  const today = new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10)  // Алматы, UTC+5
  if (!needed || `${monthKey}-01` > today) return null
  return getCachedDashboard(monthKey).then(d => d as unknown as Snap).catch(() => null)
}

// proxy.ts не проверяет /api/*, поэтому права проверяются здесь: до 24.10.2026 цифры CRM,
// отчёт по хантерам и правка планов были доступны без входа любому, кто знает адрес
async function crmUser(): Promise<string | null> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data: profile } = await createAdminClient()
    .from('profiles')
    .select('role, status, position, department')
    .eq('id', user.id)
    .maybeSingle()
  return !!profile && profile.status === 'active' && canAccessCrm(profile) ? user.id : null
}

// «Новые лиды и база» читает Битрикс по всем номерам месяца — до полуминуты без кэша
export const maxDuration = 120

const denied = () => NextResponse.json({ error: t('Нет доступа к CRM') }, { status: 401 })

// Синхронизация движений учеников ходит в Битрикс и пишет в базу. Раньше она
// запускалась на каждое открытие вкладки — кэш делает её общей на десять минут
const syncStudentsThrottled = unstable_cache(
  async () => {
    await syncStudentMoves()
    return new Date().toISOString()
  },
  ['crm-students-sync'],
  { revalidate: 600, tags: ['crm-students'] },
)

export async function GET(req: NextRequest) {
  const userId = await crmUser()
  if (!userId) return denied()
  const { searchParams } = new URL(req.url)
  const action = searchParams.get('action')

  try {
    if (action === 'months') {
      return NextResponse.json(getAvailableMonths())
    }

    // Вкладка «Месяцы»: те же цифры, что «Маркетинг РНП», за все месяцы с июля 2026
    if (action === 'months-compare') {
      return NextResponse.json(await getMonthsCompare())
    }

    if (action === 'data') {
      const month = searchParams.get('month')
      if (!month) return NextResponse.json({ error: 'month required' }, { status: 400 })

      // Крайние недели идут целиком: их чужие дни — из снимка соседнего месяца или его живого расчёта
      const { prev, next } = neighbourMonths(month)
      const snaps = await readSnapshots([month, prev, next])
      const snapshot = snaps[month]
      // fresh=1 — кнопка «Обновить»: считаем мимо кэша и обновляем его для остальных
      const fresh = searchParams.get('fresh') === '1'
      if (fresh) revalidateTag(crmCacheTag(month), 'max')

      const base: Snap = snapshot ?? await getCachedDashboard(month) as unknown as Snap
      const neighbours = await Promise.all([prev, next].map(k => neighbourData(k, base, snaps[k])))
      const data = { ...dropRetiredMilestones(stitchWeeks(base, neighbours)), frozen: !!snapshot }

      const excludedSources = await getExcludedSources()
      return NextResponse.json({ ...data, excludedSources })
    }

    if (action === 'hunters') {
      const month = searchParams.get('month')
      if (!month) return NextResponse.json({ error: 'month required' }, { status: 400 })
      // expire: 0 — следующий ответ уже свежий; 'max' сперва отдал бы старое и пересчитал в фоне
      if (searchParams.get('fresh') === '1') revalidateTag(`crm-hunters:${month}`, { expire: 0 })
      // деньги, связи аккаунтов и список «кто видит» — по правам человека, вне общего кэша
      return NextResponse.json(await withAccess(await getHunterReportV2(month), userId))
    }

    if (action === 'hunters-nb') {
      const month = searchParams.get('month')
      if (!month) return NextResponse.json({ error: 'month required' }, { status: 400 })
      // свой тег: правка норм сбрасывает crm-hunters:<месяц>, а этот расчёт от норм не зависит
      if (searchParams.get('fresh') === '1') revalidateTag(`crm-hunters-nb:${month}`, { expire: 0 })
      return NextResponse.json(await getNewBase(month))
    }

    if (action === 'students') {
      const month = searchParams.get('month') ?? new Date().toISOString().slice(0, 7)
      // Свежие движения подтягиваем при открытии вкладки: ночного прогона мало,
      // если ученика зачислили час назад и это уже хотят видеть.
      // Но не на каждое открытие — не чаще раза в десять минут на всех
      if (searchParams.get('sync') !== '0') {
        await syncStudentsThrottled().catch(e => console.error('[students] синхронизация:', e.message))
      }
      return NextResponse.json({ ...(await getStudentStats(month)), demo: isDemo() })
    }

    if (action === 'debug') {
      const month = searchParams.get('month')
      if (!month) return NextResponse.json({ error: 'month required' }, { status: 400 })
      const [yearStr, monthStr] = month.split('-')
      const days = getMonthDays(parseInt(yearStr), parseInt(monthStr) - 1)
      const monthDaySet = new Set(days)
      const [leadsRows, dealsRows] = await Promise.all([readSheetRows('Лиды'), readSheetRows('Сделки')])
      const monthLeads = leadsRows.filter(r => monthDaySet.has(r.dateKey))
      const stageCounts: Record<string, number> = {}
      for (const r of monthLeads) {
        stageCounts[r.stage] = (stageCounts[r.stage] ?? 0) + 1
      }
      const filteredByTest = monthLeads.filter(r => isTestTitle(r.title)).length
      return NextResponse.json({
        month,
        totalLeadsAllTime: leadsRows.length,
        totalDealsAllTime: dealsRows.length,
        monthLeadsTotal: monthLeads.length,
        monthLeadsAfterTestFilter: monthLeads.filter(r => !isTestTitle(r.title)).length,
        filteredByTest,
        stageCounts,
      })
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

/**
 * 4-го числа скрипт таблицы уносит строки прошлого месяца в архив. После этого месяц живёт только
 * снимком: пересчёт по рабочим листам дал бы нули, а разморозка стёрла бы единственную копию.
 */
async function monthArchived(monthKey: string): Promise<boolean> {
  const [y, m] = monthKey.split('-').map(Number)
  const days = new Set(getMonthDays(y, m - 1))
  const rows = await readSheetRows('Лиды')
  return !rows.some(r => days.has(r.dateKey))
}

const ARCHIVED_ERROR = () =>
  t('Строки этого месяца уже перенесены в архивную таблицу — пересчёт по рабочим листам обнулил бы месяц. Снимок оставлен как есть.')

export async function POST(req: NextRequest) {
  const userId = await crmUser()
  if (!userId) return denied()
  // все POST здесь — запись: заморозка, планы, расходы, группы источников
  if (isDemoReadOnly()) return demoReadOnlyResponse()
  try {
    const body = await req.json()
    const { action } = body

    // Любая правка делает кэш месяца устаревшим — сбрасываем, иначе человек
    // сохранит значение и увидит на экране старое
    const dropCache = (monthKey?: string) => {
      if (monthKey) revalidateTag(crmCacheTag(monthKey), 'max')
      else revalidateTag('crm', 'max')
    }

    if (action === 'freeze') {
      if (await readSnapshot(body.monthKey) && await monthArchived(body.monthKey)) {
        return NextResponse.json({ error: ARCHIVED_ERROR() }, { status: 409 })
      }
      const data = await computeDashboardData(body.monthKey)
      await writeSnapshot(body.monthKey, data)
      dropCache(body.monthKey)
      return NextResponse.json({ ok: true })
    }
    if (action === 'unfreeze') {
      if (await monthArchived(body.monthKey)) {
        return NextResponse.json({ error: ARCHIVED_ERROR() }, { status: 409 })
      }
      await deleteSnapshot(body.monthKey)
      dropCache(body.monthKey)
      return NextResponse.json({ ok: true })
    }
    if (action === 'saveSpend') {
      // Пустое поле (null) — снять пометку «вручную»: день канала тут же перезаполняется из выгрузки
      const value = body.value === null || body.value === '' ? null : Number(body.value) || 0
      const dateIso = String(body.dateIso ?? '')
      await saveSpendValue(dateIso, body.source, body.field, value)
      // Какой источник есть в выгрузке за этот день, знает только сама выгрузка: прогон дня трогает
      // лишь её источники, остальным стёртое поле остаётся нулём
      if (value === null && dateIso >= AUTOFILL_START && !isDemo()) {
        await runAdAutofill({ from: dateIso, to: dateIso, saveStatus: false }).catch(e => {
          console.error('[crm/saveSpend] автозаполнение дня', e instanceof Error ? e.message : e)
        })
      }
      dropCache(dateIso.slice(0, 7))
      return NextResponse.json({ ok: true })
    }
    if (action === 'saveRate') {
      await saveRateValue(body.dateIso, Number(body.rate) || 0)
      dropCache(String(body.dateIso ?? '').slice(0, 7))
      return NextResponse.json({ ok: true })
    }
    if (action === 'savePlan') {
      await saveMonthPlan(body.monthKey, normalizePlan(body.plan))
      dropCache(body.monthKey)
      return NextResponse.json({ ok: true })
    }
    if (action === 'saveExcluded') {
      await saveExcludedSources(body.excluded ?? [])
      dropCache()
      return NextResponse.json({ ok: true })
    }
    // Ставки оплаты и планы хантеров: сумма зарплаты лежит внутри отчёта,
    // поэтому после правки кэш месяца сбрасывается — иначе на экране старая сумма
    // Нормы, деньги, состав и заметка раздела «Хантеры» — только руководителям из списка «кто видит»
    const hunterWrites = ['saveHunterCfg', 'saveHunterSettings', 'saveHunters', 'saveHunterNote']
    if (hunterWrites.includes(action) && !(await isHunterMgr(userId))) {
      return NextResponse.json({ error: t('Менять настройки хантеров могут только руководители') }, { status: 403 })
    }
    if (action === 'saveHunterCfg') {
      const patch = body as HvPatch & { action: string }
      const cfg = await patchHunterConfig({
        month: patch.month, people: patch.people, grids: patch.grids,
        dates: patch.dates, links: patch.links, viewers: patch.viewers, experts: patch.experts, holidays: patch.holidays,
      })
      if (patch.month) revalidateTag(`crm-hunters:${patch.month}`, 'max')
      return NextResponse.json({ ok: true, cfg })
    }
    if (action === 'saveHunterSettings') {
      await saveHunterSettings(body.settings ?? {})
      if (body.monthKey) revalidateTag(`crm-hunters:${body.monthKey}`, 'max')
      else revalidateTag('crm', 'max')
      return NextResponse.json({ ok: true })
    }
    // Состав хантеров. Новый человек появляется в разделе сам — по звонкам и нормативам
    // листа месяца, — но считать его начинают только после добавления в список: доля ставки
    // и ставки оплаты задаются на человека, и план делится по этим долям
    if (action === 'saveHunters') {
      const raw = Array.isArray(body.hunters) ? body.hunters : null
      if (!raw) return NextResponse.json({ error: 'hunters required' }, { status: 400 })
      const seen = new Set<string>()
      const list = raw
        .map((h: { name?: unknown; share?: unknown }) => ({
          name: String(h?.name ?? '').trim(),
          share: Number(h?.share) > 0 ? Math.min(Number(h.share), 1) : 1,
        }))
        .filter((h: { name: string }) => h.name && !seen.has(h.name) && seen.add(h.name))
      await saveHunters(list)
      // список влияет и на другие вкладки (план, ёмкость) — сбрасываем весь кэш CRM
      dropCache()
      return NextResponse.json({ ok: true, hunters: list })
    }
    if (action === 'saveHunterNote') {
      await saveHunterNote(body.monthKey, String(body.note ?? ''))
      if (body.monthKey) revalidateTag(`crm-hunters:${body.monthKey}`, { expire: 0 })
      return NextResponse.json({ ok: true })
    }
    // Ручная фиксация месяца: снимок статистики, пока сырые звонки ещё не уехали в архив
    if (action === 'freezeHunters') {
      const res = await freezeHunterMonth(body.monthKey, body.force === true ? 'refresh' : 'once')
      if (body.monthKey) revalidateTag(`crm-hunters:${body.monthKey}`, 'max')
      return NextResponse.json({ ok: res.status === 'frozen', ...res })
    }
    if (action === 'saveGroups') {
      await saveMergedGroups(body.groups ?? [])
      dropCache()
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
