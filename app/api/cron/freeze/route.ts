import { NextRequest, NextResponse } from 'next/server'
import { revalidateTag } from 'next/cache'
import { isDemoReadOnly } from '@/lib/demo/read-only'
import { computeDashboardData } from '@/lib/crm/compute'
import { readSnapshot, writeSnapshot } from '@/lib/crm/snapshots'
import { freezeHunterMonth } from '@/lib/crm/hunters'

export const maxDuration = 60

/**
 * Фиксация прошлого месяца до того, как скрипт Битрикса уносит строки месяца в архивную
 * таблицу (4-го числа в 03:00 по Алматы). Без снимка месяц после архивации показал бы нули.
 * Крон — 1, 2 и 3-го числа в 06:00 по Алматы, один маршрут, чтобы не плодить кронов.
 *
 * Хантеры (их база — сырые листы звонков): 1-го и 2-го снимок пересобирается — ко 2-му
 * доезжают звонки последнего дня; неполный пересчёт полный снимок не затирает. 3-го — только
 * если снимка всё ещё нет.
 *
 * Воронка CRM — 3-го, идемпотентно: если снимок уже есть, ничего не перезаписываем —
 * вручную зафиксированный месяц остаётся как есть. Ручной прогон: ?month=YYYY-MM&key=…,
 * &hunters=refresh — пересобрать хантеров, &crm=0 — воронку не трогать.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)

  // Vercel Cron шлёт заголовок сам — тот же способ, что у auto-fix-sprints.
  // Ручной прогон: ?key=<CRON_SECRET>
  const secret = process.env.CRON_SECRET
  const authorized = req.headers.get('authorization') === `Bearer ${secret}`
    || (Boolean(secret) && searchParams.get('key') === secret)
  if (!authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  // демо только для просмотра: снимки месяцев там не пишутся
  if (isDemoReadOnly()) return NextResponse.json({ skipped: 'demo-read-only' })

  const now = new Date()
  const target = searchParams.get('month') ?? previousMonth(now)
  const day = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Almaty', day: 'numeric' }).format(now))
  const huntersMode = searchParams.get('hunters') === 'refresh' || day <= 2 ? 'refresh' : 'once'

  // Статистика хантеров фиксируется отдельным снимком: её считают сырые звонки
  // телефонии, а они уезжают в архивную таблицу тем же 4-м числом
  const hunters = await freezeHunterMonth(target, huntersMode)
    .catch(e => ({ status: 'error', message: String(e?.message ?? e) }))
  if (hunters.status === 'frozen') revalidateTag(`crm-hunters:${target}`, 'max')

  // 1–2-го воронку не фиксируем: стадии прошлого месяца ещё доезжают, её срок — 3-е
  const crm = searchParams.get('crm') ?? (searchParams.get('month') || day >= 3 ? '1' : '0')
  if (crm === '0') return NextResponse.json({ month: target, status: 'crm-skipped', hunters })

  try {
    const existing = await readSnapshot(target)
    if (existing) {
      return NextResponse.json({ month: target, status: 'already-frozen', hunters })
    }

    const data = await computeDashboardData(target)
    const leads = data.marketing.overall.milestones[0]?.total ?? 0

    // Пустой месяц замораживать нечем: строки уже уехали в архив или их не было
    if (leads === 0) {
      return NextResponse.json({ month: target, status: 'no-data', leads: 0, hunters }, { status: 409 })
    }

    await writeSnapshot(target, data)
    return NextResponse.json({
      month: target,
      status: 'frozen',
      leads,
      sales: data.marketing.summary.totalSales,
      revenue: data.marketing.summary.totalRevenue,
      hunters,
    })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    console.error('[cron/freeze]', message)
    return NextResponse.json({ month: target, status: 'error', message, hunters }, { status: 500 })
  }
}

function previousMonth(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}
