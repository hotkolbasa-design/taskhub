'use client'

import type { ExpertCard, HunterReport } from '@/lib/crm/types'
import { DEFAULT_ROLES } from '@/lib/crm/hunter-pay'
import { Section, Tile, mono, n, n1, pctText, toneOf } from './hunters-ui'
import { t } from '@/lib/i18n'

/**
 * Хантер, который сам проводит консультации, работает на два фронта: по наборам его
 * сравнивать с остальными хантерами нечестно, а по консультациям — с экспертами.
 * Поэтому у него свой блок, где рядом стоят оба счёта.
 */
export function HunterExpertBlock({ report }: { report: HunterReport }) {
  const both = report.hunters.filter(h => h.expertName)
  if (!both.length || !report.experts.length) return null

  const weeks = report.experts[0].weeks
  const doneWeeks = weeks.filter(w => w.done).length || 1

  return (
    <>
      {both.map(h => {
        const card = report.experts.find(e => e.name === h.expertName) as ExpertCard | undefined
        if (!card) return null
        const roles = report.settings[h.name]?.roles ?? DEFAULT_ROLES
        const days = h.evalDays || 1
        const bookDay = card.month.booked / days
        const heldDay = card.month.held / days
        const salesWeek = card.month.prepay / doneWeeks
        const conv = card.month.held > 0 ? card.month.prepay / card.month.held : 0

        return (
          <Section key={h.name}
            title={t('{name}: хантер и эксперт', { name: h.short })}
            hint={t('Он и набирает, и сам проводит консультации, поэтому норма наборов у него своя, а записи и продажи сравниваются с другими экспертами. Средние — за будние дни, которые он отработал ({days}).', { days: n(h.evalDays) })}>
            <div className="grid gap-2.5 mb-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(146px, 1fr))' }}>
              <Tile label={t('Наборов в день')} value={n1(h.officialAvg)} plan={n(h.norm.dials)}
                tone={toneOf(h.norm.dials ? h.officialAvg / h.norm.dials : 0)} />
              <Tile label={t('Разговора в день')} value={n1(h.talkAvgMin)} plan={n(h.norm.talkMin)} unit={t('минут')}
                tone={toneOf(h.norm.talkMin ? h.talkAvgMin / h.norm.talkMin : 0)} />
              <Tile label={t('Назначено к нему в день')} value={n1(bookDay)} plan={roles.bookDay ? n(roles.bookDay) : undefined}
                tone={roles.bookDay ? toneOf(bookDay / roles.bookDay) : undefined} />
              <Tile label={t('Проведено в день')} value={n1(heldDay)} plan={roles.conductDay ? n(roles.conductDay) : undefined}
                tone={roles.conductDay ? toneOf(heldDay / roles.conductDay) : undefined} />
              <Tile label={t('Продаж в неделю')} value={n1(salesWeek)} plan={roles.salesWeek ? n(roles.salesWeek) : undefined}
                tone={roles.salesWeek ? toneOf(salesWeek / roles.salesWeek) : undefined} />
              <Tile label={t('Конверсия в продажу')} value={pctText(conv)} unit={t('предоплат к проведённым')} />
            </div>

            <div className="rounded-2xl overflow-x-auto" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 560 }}>
                <thead>
                  <tr>
                    <th className="px-3 py-2.5 text-left text-[10px] uppercase tracking-wider"
                      style={{ color: 'var(--text2)', background: 'var(--surface2)', borderBottom: '1px solid var(--border)', minWidth: 132 }}>
                      {t('Эксперт')}
                    </th>
                    {weeks.map(w => (
                      <th key={w.from} className="px-3 py-2.5 text-right text-[11px] font-semibold whitespace-nowrap"
                        style={{ color: w.done ? 'var(--text)' : 'var(--text2)', background: 'var(--surface2)', borderBottom: '1px solid var(--border)' }}>
                        {w.label}
                        {!w.done && <span className="block text-[10px] font-normal" style={{ color: 'var(--text2)' }}>{t('идёт')}</span>}
                      </th>
                    ))}
                    <th className="px-3 py-2.5 text-right text-[11px] font-semibold"
                      style={{ color: 'var(--text)', background: 'var(--surface2)', borderBottom: '1px solid var(--border)' }}>
                      {t('За месяц')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {report.experts.map(e => {
                    const self = e.name === h.expertName
                    const cell = (booked: number, held: number, prepay: number, paid: number) => (
                      <div style={{ ...mono, fontSize: 12, lineHeight: 1.45 }}
                        title={paid ? t('Оплачено по дате платежа: {paid}', { paid: n(paid) }) : undefined}>
                        <div>{n(booked)} <span style={{ color: 'var(--text2)' }}>{t('назн.')}</span></div>
                        <div>{n(held)} <span style={{ color: 'var(--text2)' }}>{t('пров.')}</span></div>
                        <div style={{ color: prepay ? 'var(--text)' : 'var(--text2)' }}>
                          {n(prepay)} <span style={{ color: 'var(--text2)' }}>{t('прод.')}</span>
                        </div>
                        <div style={{ color: 'var(--text2)' }}>{held > 0 ? pctText(prepay / held) : '—'}</div>
                      </div>
                    )
                    return (
                      <tr key={e.name} style={{ opacity: self ? 1 : 0.72 }}>
                        <td className="px-3 py-2 text-sm whitespace-nowrap" style={{ borderBottom: '1px solid var(--border)' }}>
                          {self ? <b>{e.name}</b> : e.name}
                          {e.isHunter && <span className="block text-[10px]" style={{ color: 'var(--text2)' }}>{t('хантер и эксперт')}</span>}
                        </td>
                        {e.weeks.map(w => (
                          <td key={w.from} className="px-3 py-2 text-right" style={{ borderBottom: '1px solid var(--border)' }}>
                            {cell(w.booked, w.held, w.prepay, w.paid)}
                          </td>
                        ))}
                        <td className="px-3 py-2 text-right" style={{ borderBottom: '1px solid var(--border)' }}>
                          {cell(e.month.booked, e.month.held, e.month.prepay, e.month.paid)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] mt-1.5" style={{ color: 'var(--text2)' }}>
              {t('Продажи — предоплаты по неделе собеседования, тем же счётом, что в конверсии. Оплаты по дате платежа лежат в подсказке клетки: по ним недели не сходятся с конверсией.')}
            </p>
          </Section>
        )
      })}
    </>
  )
}
