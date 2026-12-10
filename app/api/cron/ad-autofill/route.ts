import { NextRequest, NextResponse } from 'next/server'
import { revalidateTag } from 'next/cache'
import { isDemoReadOnly } from '@/lib/demo/read-only'
import { crmCacheTag } from '@/lib/crm/compute'
import { runAdAutofill } from '@/lib/crm/ad-autofill'

export const maxDuration = 60

/**
 * Автозаполнение расходов рекламы из выгрузок Google Ads и Meta (lib/crm/ad-autofill.ts).
 * Крон — каждый день в 04:00 UTC = 09:00 по Алматы: к этому времени обе выгрузки обновились
 * (Google Ads ~03:30, Meta ~07:50). На тарифе Hobby Vercel запускает крон в пределах часа.
 *
 * Ручной прогон: ?key=<CRON_SECRET>; &dry=1 — только показать, что изменится;
 * &from=YYYY-MM-DD — начать не раньше этой даты.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)

  const secret = process.env.CRON_SECRET
  const authorized = req.headers.get('authorization') === `Bearer ${secret}`
    || (Boolean(secret) && searchParams.get('key') === secret)
  if (!authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (isDemoReadOnly()) return NextResponse.json({ skipped: 'demo-read-only' })

  const fromParam = searchParams.get('from')
  const from = fromParam && /^\d{4}-\d{2}-\d{2}$/.test(fromParam) ? fromParam : undefined
  const dry = searchParams.get('dry') === '1'

  try {
    const result = await runAdAutofill({ from, dry })
    if (!dry) {
      // Статус прогона показывается в разделе текущего месяца, даже если цифры не поменялись
      const current = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Almaty', year: 'numeric', month: '2-digit' }).format(new Date())
      const months = new Set([...result.months, result.to.slice(0, 7), current.slice(0, 7)])
      for (const month of months) revalidateTag(crmCacheTag(month), 'max')
    }
    if (result.errors.length) console.error('[cron/ad-autofill]', result.errors.join('; '))
    return NextResponse.json(result)
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    console.error('[cron/ad-autofill]', message)
    return NextResponse.json({ status: 'error', message }, { status: 500 })
  }
}
