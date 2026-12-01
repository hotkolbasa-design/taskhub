'use client'

import type { ExpertCard, HunterCard, HunterReport, HunterRoles } from '@/lib/crm/types'
import { DEFAULT_ROLES } from '@/lib/crm/hunter-pay'
import { Section, TONE_COLOR, Tile, hm, mono, n, pctText, toneOf } from './hunters-ui'
import { plural, t } from '@/lib/i18n'

/** Будние дни недели внутри месяца, за которые уже можно спрашивать: прошедшие или вся закрытая неделя. */
function askedWeekdays(from: string, to: string, done: boolean, monthKey: string, today: string): number {
  let count = 0
  for (let k = 0; k < 7; k++) {
    const d = new Date(from + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + k)
    const iso = d.toISOString().slice(0, 10)
    if (iso > to) break
    const wd = d.getUTCDay()
    if (wd === 0 || wd === 6 || !iso.startsWith(monthKey)) continue
    if (done || iso < today) count++
  }
  return count
}

const cellBase = { borderBottom: '1px solid var(--border)', padding: '6px 10px', textAlign: 'right' as const, ...mono }

/** Клетка недели. Окрашивается только у того, у кого есть план; у остальных — просто число. */
function Cell({ value, goal, perDay, tip, bold }: {
  value: number; goal: number | null; perDay?: number | null; tip?: string; bold?: boolean
}) {
  const tone = goal && goal > 0 ? toneOf(value / goal) : null
  return (
    <td title={tip} style={{ ...cellBase, fontSize: 14, fontWeight: bold ? 600 : 400,
      color: tone ? TONE_COLOR[tone] : 'var(--text)',
      background: tone ? `color-mix(in srgb, ${TONE_COLOR[tone]} 12%, transparent)` : undefined }}>
      {n(value)}
      {perDay !== null && perDay !== undefined && (
        <span className="block text-[11px]" style={{ color: 'var(--text2)', fontWeight: 400 }}>
          {t('{v} в день', { v: n(perDay) })}
        </span>
      )}
    </td>
  )
}

function ConvCell({ prepay, held, bold }: { prepay: number; held: number; bold?: boolean }) {
  return (
    <td style={{ ...cellBase, fontSize: 14, fontWeight: bold ? 600 : 400, color: 'var(--text)', borderRight: '1px solid var(--border)' }}
      title={t('{pp} {word} с {held} проведённых', { pp: n(prepay), word: plural(prepay, 'предоплата', 'предоплаты', 'предоплат', 'crm'), held: n(held) })}>
      {held ? pctText(prepay / held) : '—'}
      {held > 0 && (
        <span className="block text-[11px]" style={{ color: 'var(--text2)', fontWeight: 400 }}>
          {t('{pp} из {held}', { pp: n(prepay), held: n(held) })}
        </span>
      )}
    </td>
  )
}

/**
 * Хантер, который сам проводит консультации, работает на два фронта: по наборам его
 * сравнивать с остальными хантерами нечестно, а по консультациям — с экспертами.
 * Поэтому у него свой блок: плитки обеих ролей и недели рядом с другими экспертами.
 */
export function HunterExpertBlock({ report }: { report: HunterReport }) {
  const both = report.hunters.filter(h => h.expertName)
  if (!both.length || !report.experts.length) return null
  return <>{both.map(h => <ExpertSection key={h.name} h={h} report={report} />)}</>
}

function ExpertSection({ h, report }: { h: HunterCard; report: HunterReport }) {
  const card = report.experts.find(e => e.name === h.expertName) as ExpertCard | undefined
  if (!card) return null
  const roles: HunterRoles = report.settings[h.name]?.roles ?? DEFAULT_ROLES
  const experts = [card, ...report.experts.filter(e => e !== card)]
  const others = experts.slice(1)

  const days = h.evalDays
  const doneWeeks = card.weeks.filter(w => w.done)
  const sales = doneWeeks.reduce((s, w) => s + w.prepay, 0)
  const salesAvg = doneWeeks.length ? sales / doneWeeks.length : 0
  const conv = card.month.held > 0 ? card.month.prepay / card.month.held : 0
  const need = roles.salesWeek && roles.conductDay ? roles.salesWeek / (roles.conductDay * 5) : null
  const normDays = (ok: number) =>
    t('норма взята {ok} {days} из {all}', { ok: n(ok), days: plural(ok, 'день', 'дня', 'дней', 'crm'), all: n(days) })
  const ratio = (fact: number, plan: number) => (plan > 0 && days > 0 ? fact / plan : null)

  const bookAvg = days ? card.month.booked / days : 0
  const heldAvg = days ? card.month.held / days : 0

  const nwd = card.weeks.map(w => askedWeekdays(w.from, w.to, w.done, report.monthKey, report.today))
  const head = { color: 'var(--text2)', background: 'var(--surface2)', fontSize: 11, fontWeight: 500,
    padding: '6px 10px', textAlign: 'right' as const, whiteSpace: 'nowrap' as const }

  return (
    <Section title={t('{name} — хантер и эксперт', { name: h.short })}
      hint={[
        t('Звонит как хантер и проводит собеседования.'),
        t('План на будний день: {list}.', { list: [
          `${n(h.norm.dials)} ${plural(h.norm.dials, 'набор', 'набора', 'наборов', 'crm')}`,
          t('{time} разговора', { time: hm(h.norm.talkMin) }),
          ...(roles.bookDay ? [t('{v} назначенных', { v: n(roles.bookDay) })] : []),
          ...(roles.conductDay ? [t('{v} проведённых', { v: n(roles.conductDay) })] : []),
        ].join(', ') }),
        roles.salesWeek ? t('Продаж — {v} в неделю.', { v: n(roles.salesWeek) }) : '',
        roles.bookDay && roles.conductDay && roles.salesWeek ? ''
          : t('Планы эксперта задаются в «Условиях оплаты» (записей в день, проведённых в день, продаж в неделю); пока какого-то нет, его клетки не окрашены.'),
      ].filter(Boolean).join(' ')}>
      <div className="grid gap-2.5 mb-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(168px, 1fr))' }}>
        <Tile label={t('Наборов в день')} value={n(h.officialAvg)}
          plan={t('план {plan}', { plan: n(h.norm.dials) })} pct={ratio(h.officialAvg, h.norm.dials)}
          note={days ? normDays(h.officialOk) : undefined} />
        <Tile label={t('Разговора в день')} value={hm(h.talkAvgMin)}
          plan={t('план {plan}', { plan: hm(h.norm.talkMin) })} pct={ratio(h.talkAvgMin, h.norm.talkMin)}
          note={days ? normDays(h.talkOk) : undefined} />
        <Tile label={t('Назначено в день')} value={n(bookAvg)}
          plan={roles.bookDay ? t('план {plan}', { plan: n(roles.bookDay) }) : t('плана нет')} pct={ratio(bookAvg, roles.bookDay)}
          note={t('за месяц {booked}; своих записей как хантер — {own}', { booked: n(card.month.booked), own: n(h.bookMonth) })} />
        <Tile label={t('Проведено в день')} value={n(heldAvg)}
          plan={roles.conductDay ? t('план {plan}', { plan: n(roles.conductDay) }) : t('плана нет')} pct={ratio(heldAvg, roles.conductDay)}
          note={t('за месяц {held}', { held: n(card.month.held) })} />
        <Tile label={t('Продажи в неделю')} value={n(salesAvg)}
          plan={roles.salesWeek ? t('план {plan}', { plan: n(roles.salesWeek) }) : t('плана нет')}
          pct={roles.salesWeek && doneWeeks.length ? salesAvg / roles.salesWeek : null}
          note={t('предоплат за закрытые недели ({weeks}) — {sales}', { weeks: n(doneWeeks.length), sales: n(sales) })} />
        <Tile label={t('Конверсия в продажу')} value={pctText(conv)}
          plan={need !== null ? t('для {sales} продаж в неделю нужно {pct}', { sales: n(roles.salesWeek), pct: pctText(need) }) : undefined}
          note={[
            t('{pp} {word} с {held} проведённых', { pp: n(card.month.prepay), word: plural(card.month.prepay, 'предоплата', 'предоплаты', 'предоплат', 'crm'), held: n(card.month.held) }),
            ...others.map(e => `${e.name} — ${e.month.held ? pctText(e.month.prepay / e.month.held) : '—'}`),
          ].join('; ')} />
      </div>

      <h4 className="text-sm font-semibold mb-2" style={{ color: 'var(--text)' }}>
        {t('Собеседования по неделям — {names}', { names: experts.map(e => e.name).join(', ') })}
      </h4>
      <div className="rounded-2xl overflow-x-auto" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
        <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 360 + experts.length * 300 }}>
          <thead>
            <tr>
              <th rowSpan={2} style={{ ...head, textAlign: 'left', minWidth: 120, position: 'sticky', left: 0, zIndex: 2,
                borderBottom: '1px solid var(--border)' }}>
                {t('Неделя')}
              </th>
              {experts.map(e => (
                <th key={e.name} colSpan={4} style={{ ...head, textAlign: 'center', color: 'var(--text)', fontSize: 12.5, fontWeight: 600,
                  borderBottom: '1px solid var(--border)', borderRight: '1px solid var(--border)' }}>
                  {e === card ? t('{name} — хантер и эксперт', { name: e.name }) : t('{name} — эксперт', { name: e.name })}
                </th>
              ))}
            </tr>
            <tr>
              {experts.map(e => {
                const own = e === card
                const sub = (main: string, small: string, last = false) => (
                  <th key={main} style={{ ...head, borderBottom: '1px solid var(--border)', borderRight: last ? '1px solid var(--border)' : undefined }}>
                    {main}
                    <span className="block text-[10px] font-normal">{small}</span>
                  </th>
                )
                return [
                  sub(t('Назначено'), own && roles.bookDay ? t('план {plan} в день', { plan: n(roles.bookDay) }) : t('плана нет')),
                  sub(t('Проведено'), own && roles.conductDay ? t('план {plan} в день', { plan: n(roles.conductDay) }) : ''),
                  sub(t('Продажи'), own && roles.salesWeek ? t('план {plan} в неделю', { plan: n(roles.salesWeek) }) : ''),
                  sub(t('Конверсия'), t('в продажу'), true),
                ]
              })}
            </tr>
          </thead>
          <tbody>
            {card.weeks.map((w, i) => (
              <tr key={w.from}>
                <th style={{ ...head, textAlign: 'left', background: 'var(--surface)', color: 'var(--text)', fontSize: 12.5, fontWeight: 600,
                  borderBottom: '1px solid var(--border)', position: 'sticky', left: 0, zIndex: 1 }}>
                  {w.label}
                  {!w.done && <span className="block text-[10px] font-normal" style={{ color: 'var(--text2)' }}>{t('идёт')}</span>}
                </th>
                {experts.map(e => {
                  const ew = e.weeks.find(x => x.from === w.from) ?? { booked: 0, held: 0, prepay: 0, paid: 0 }
                  const own = e === card && w.done && nwd[i] > 0
                  const perDay = (v: number) => (nwd[i] ? v / nwd[i] : null)
                  return [
                    <Cell key="b" value={ew.booked} perDay={perDay(ew.booked)} goal={own && roles.bookDay ? roles.bookDay * nwd[i] : null} />,
                    <Cell key="h" value={ew.held} perDay={perDay(ew.held)} goal={own && roles.conductDay ? roles.conductDay * nwd[i] : null} />,
                    <Cell key="p" value={ew.prepay} goal={own && roles.salesWeek ? roles.salesWeek * nwd[i] / 5 : null}
                      tip={t('{name}, неделя {week}: предоплат с собеседований недели — {pp}; по дню оплаты («⚙ Оплаты») — {paid}', {
                        name: e.name, week: w.label, pp: n(ew.prepay), paid: n(ew.paid) })} />,
                    <ConvCell key="c" prepay={ew.prepay} held={ew.held} />,
                  ]
                })}
              </tr>
            ))}
            <tr>
              <th style={{ ...head, textAlign: 'left', background: 'var(--surface)', color: 'var(--text)', fontSize: 12.5, fontWeight: 600,
                position: 'sticky', left: 0, zIndex: 1 }}>
                {t('За месяц')}
              </th>
              {experts.map(e => [
                <Cell key="b" value={e.month.booked} goal={null} bold />,
                <Cell key="h" value={e.month.held} goal={null} bold />,
                <Cell key="p" value={e.month.prepay} goal={null} bold
                  tip={t('по дню оплаты («⚙ Оплаты») — {paid}', { paid: n(e.month.paid) })} />,
                <ConvCell key="c" prepay={e.month.prepay} held={e.month.held} bold />,
              ])}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-[11px] mt-1.5" style={{ color: 'var(--text2)', maxWidth: 860 }}>
        {t('Назначено и проведено — по дате собеседования (пн–сб), «в день» — на будний день. Продажи — предоплаты с собеседований этой недели: оплата, пришедшая позже, идёт в неделю собеседования, поэтому последние недели ещё могут дорасти. Конверсия — эти продажи, делённые на проведённые. По дню оплаты («⚙ Оплаты») — при наведении на клетку. У экспертов, для которых в отчёте нет плана, клетки не окрашены.')}
      </p>
    </Section>
  )
}
