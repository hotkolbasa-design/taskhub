import { NextRequest, NextResponse } from 'next/server'
import { isDemoReadOnly } from '@/lib/demo/read-only'
import { computeDashboardData } from '@/lib/crm/compute'
import { readSnapshot, writeSnapshot } from '@/lib/crm/snapshots'
import { freezeHunterMonth } from '@/lib/crm/hunters'

export const maxDuration = 60

/**
 * Фиксация прошлого месяца. Запускается 3-го числа — за сутки до того, как скрипт
 * Битрикса уносит строки месяца в архивную таблицу и удаляет их из рабочих листов
 * (4-го числа в 03:00 по Алматы). Без снимка месяц после архивации показал бы нули.
 *
 * Вызов идемпотентный: если снимок уже есть, ничего не перезаписываем — вручную
 * зафиксированный месяц остаётся как есть.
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

  // Статистика хантеров фиксируется отдельным снимком: её считают сырые звонки
  // телефонии, а они уезжают в архивную таблицу тем же 4-м числом
  const hunters = await freezeHunterMonth(target).catch(e => ({ status: 'error', message: String(e?.message ?? e) }))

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
