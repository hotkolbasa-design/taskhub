'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Hunter, HunterCard, HunterDayStat, HunterPay, HunterReport, HunterRoles, HunterSettings, HunterWeek } from '@/lib/crm/types'
import { DEFAULT_PAY, DEFAULT_ROLES } from '@/lib/crm/hunter-pay'
import { HunterPayBlock } from './hunters-pay'
import { HunterExpertBlock } from './hunters-expert'
import { HunterRosterBlock, HunterRosterNotice } from './hunters-roster'
import { Bar, FactPlan, Metric, Section, TONE_COLOR, TONE_MARK, hm, mono, n, n1, pctText, toneOf } from './hunters-ui'
import { INTL_LOCALE, plural, t, tc } from '@/lib/i18n'

const dayNum = (iso: string) => String(Number(iso.slice(8, 10)))
const weekdayShort = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(INTL_LOCALE, { weekday: 'short', timeZone: 'UTC' })
const dateFull = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(INTL_LOCALE, { day: 'numeric', month: 'long', timeZone: 'UTC' })

const SEG: { key: 'talk' | 'miss' | 'self' | 'err'; label: string; color: string }[] = [
  { key: 'talk', label: 'Разговор', color: 'var(--seg-talk)' },
  { key: 'miss', label: 'Не дозвонились', color: 'var(--seg-miss)' },
  { key: 'self', label: 'Сбросил сам', color: 'var(--seg-self)' },
  { key: 'err', label: 'Сбой связи', color: 'var(--seg-err)' },
]

const monthWord = () => tc('hunters', 'за месяц')

/** План записей за месяц: дневной план × оценённые дни или сумма планов закрытых недель. */
const bookMonthPlan = (h: HunterCard, roles: HunterRoles) =>
  roles.bookDay > 0 ? roles.bookDay * h.evalDays : h.bookPlan

/** Проведённые из записей хантера за закрытые недели — с планом, если он задан. */
function heldClosed(h: HunterCard) {
  const closed = h.weeks.filter(w => w.done && w.plan !== null)
  return {
    fact: closed.reduce((s, w) => s + (w.held ?? 0), 0),
    plan: closed.reduce((s, w) => s + (w.heldPlan ?? 0), 0),
  }
}

export function HuntersView({ monthKey }: { monthKey: string }) {
  const [report, setReport] = useState<HunterReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [freezing, setFreezing] = useState(false)
  const [settings, setSettings] = useState<Record<string, HunterSettings>>({})
  const [freezeMsg, setFreezeMsg] = useState('')
  // Состав, показанный до ответа сервера: пересчёт месяца занимает десятки секунд,
  // и всё это время список не должен выглядеть так, будто кнопку не нажали
  const [rosterDraft, setRosterDraft] = useState<Hunter[] | null>(null)
  const noteRef = useRef<HTMLTextAreaElement | null>(null)

  const load = useCallback(async (fresh: boolean) => {
    if (fresh) setRefreshing(true); else setLoading(true)
    try {
      const res = await fetch(`/api/crm?action=hunters&month=${monthKey}${fresh ? '&fresh=1' : ''}`)
      const data = (await res.json()) as HunterReport
      setReport(data)
      setSettings(data.settings ?? {})
      if (noteRef.current) noteRef.current.value = data.note ?? ''
    } finally { setLoading(false); setRefreshing(false) }
  }, [monthKey])

  useEffect(() => { let alive = true
    ;(async () => { await load(false); if (!alive) return })()
    return () => { alive = false }
  }, [load])

  // Ставки правятся часто, поэтому сумма считается здесь же, тем же кодом, что на сервере:
  // ждать пересчёта месяца ради одной цифры незачем
  const saveSettings = useCallback(async (next: Record<string, HunterSettings>) => {
    setSettings(next); setSaving(true)
    try {
      await fetch('/api/crm', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'saveHunterSettings', settings: next, monthKey }) })
    } finally { setSaving(false) }
  }, [monthKey])

  const patchPay = useCallback((name: string, patch: Partial<HunterPay>) => {
    const cur = settings[name] ?? { pay: DEFAULT_PAY, roles: DEFAULT_ROLES }
    saveSettings({ ...settings, [name]: { ...cur, pay: { ...cur.pay, ...patch } } })
  }, [settings, saveSettings])

  const patchRoles = useCallback((name: string, patch: Partial<HunterRoles>) => {
    const cur = settings[name] ?? { pay: DEFAULT_PAY, roles: DEFAULT_ROLES }
    saveSettings({ ...settings, [name]: { ...cur, roles: { ...cur.roles, ...patch } } })
  }, [settings, saveSettings])

  // Состав меняется редко, но меняет всё: пересчитываем месяц сразу, иначе новый человек
  // появится в списке, а в карточках и зарплате его не будет до следующего обновления
  const saveRoster = useCallback(async (list: Hunter[]) => {
    setRosterDraft(list); setSaving(true)
    try {
      await fetch('/api/crm', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'saveHunters', hunters: list }) })
      await load(true)
    } finally { setSaving(false); setRosterDraft(null) }
  }, [load])

  const saveNote = useCallback(async (text: string) => {
    setSaving(true)
    try {
      await fetch('/api/crm', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'saveHunterNote', monthKey, note: text }) })
    } finally { setSaving(false) }
  }, [monthKey])

  const freeze = useCallback(async () => {
    setFreezing(true); setFreezeMsg('')
    try {
      const res = await fetch('/api/crm', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'freezeHunters', monthKey, force: true }) })
      const out = (await res.json()) as { status?: string }
      // Сырые звонки прошлых месяцев уезжают в архивную таблицу: пересобрать снимок
      // можно только пока они на месте, и прежний снимок при этом остаётся целым
      setFreezeMsg(out.status === 'frozen' ? t('Снимок пересобран.')
        : out.status === 'no-data' ? t('Пересобрать не из чего: звонки этого месяца уже в архиве. Прежний снимок остался как был.')
        : out.status === 'kept' ? t('Звонков этого месяца в таблице уже меньше, чем в снимке, — часть ушла в архив. Прежний снимок остался как был.')
        : t('Снимок не сохранён.'))
      if (out.status === 'frozen') await load(true)
    } finally { setFreezing(false) }
  }, [monthKey, load])

  const monthOver = useMemo(() => !!report && report.monthKey < report.today.slice(0, 7), [report])

  const roster = rosterDraft ?? report?.roster ?? []
  // Кого добавили, того в предложении уже нет, даже пока месяц пересчитывается
  const candidates = (report?.candidates ?? []).filter(c => !roster.some(h => h.name === c.name))

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-16 justify-center text-sm" style={{ color: 'var(--text2)' }}>
        <span className="w-4 h-4 rounded-full border-2 border-white/20 border-t-white/70 animate-spin" />
        {t('Считаем звонки за месяц…')}
      </div>
    )
  }

  if (!report || !report.hunters.length) {
    return (
      <div>
        <div className="rounded-2xl p-6 text-sm" style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text2)' }}>
          {t('За этот месяц звонков нет. Список хантеров задаётся в таблице маркетинга, звонки приходят из таблицы телефонии.')}
        </div>
        {report && (
          <HunterRosterBlock roster={roster} candidates={candidates}
            saving={saving || refreshing} onSave={saveRoster} />
        )}
      </div>
    )
  }

  return (
    <div>
      {/* Шапка: когда посчитано, откуда нормативы, закрыт ли месяц снимком */}
      <div className="flex items-center justify-between gap-3 flex-wrap mb-1">
        <div className="text-xs" style={{ color: 'var(--text2)' }}>
          {t('Данные на {time}', { time: new Date(report.computedAt).toLocaleString(INTL_LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) })}
          {report.normsFrom && ` · ${t('нормативы с листа «{sheet}»', { sheet: report.normsFrom })}`}
          {saving && ` · ${t('сохраняем…')}`}
        </div>
        <div className="flex items-center gap-2">
          {monthOver && (
            <button onClick={freeze} disabled={freezing} className="text-xs px-3 py-1.5 rounded-lg"
              title={report.frozen ? t('Нужно после изменения состава: снимок пересчитается по сырым звонкам, пока они не уехали в архив.') : undefined}
              style={{ background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)', cursor: freezing ? 'default' : 'pointer' }}>
              {freezing ? t('Фиксируем…') : report.frozen ? t('Пересобрать снимок') : t('Зафиксировать месяц')}
            </button>
          )}
          <button onClick={() => load(true)} disabled={refreshing} className="text-xs px-3 py-1.5 rounded-lg flex items-center gap-1.5"
            style={{ background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)', cursor: refreshing ? 'default' : 'pointer' }}>
            {refreshing && <span className="w-3 h-3 rounded-full border-2 border-white/20 border-t-white/70 animate-spin" />}
            {refreshing ? t('Пересчитываем…') : t('Пересчитать')}
          </button>
        </div>
      </div>

      {report.frozen && (
        <div className="rounded-xl px-3 py-2 text-xs mb-2" style={{ background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text2)' }}>
          {t('Месяц закрыт: цифры взяты из снимка. Сырые звонки прошлых месяцев уезжают в архивную таблицу, поэтому пересчитать их заново нельзя.')}
          {' '}
          {t('Состав, ставки и выводы правятся и здесь: после изменения состава снимок пересобирается кнопкой наверху.')}
        </div>
      )}

      {freezeMsg && (
        <div className="rounded-xl px-3 py-2 text-xs mb-2" style={{ background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)' }}>
          {freezeMsg}
        </div>
      )}

      <HunterRosterNotice candidates={candidates} />

      {/* Главное — выводы руками: цифры их не заменяют */}
      <Section title={t('Главное')} hint={t('Выводы за месяц — пишутся руками и сохраняются вместе с месяцем.')}>
        <textarea ref={noteRef} defaultValue={report.note} rows={4}
          placeholder={t('Что важно знать про этот месяц: кто вытащил план, где провалились, что меняем.')}
          onBlur={e => { if (e.target.value !== report.note) saveNote(e.target.value) }}
          style={{ font: 'inherit', fontSize: 13, lineHeight: 1.55, width: '100%', resize: 'vertical',
            padding: '10px 12px', borderRadius: 14, border: '1px solid var(--border)',
            background: 'var(--surface)', color: 'var(--text)', outline: 'none' }} />
      </Section>

      {/* План и факт: по карточке на человека */}
      <Section title={t('План и факт за месяц')}
        hint={t('Нормы спрашиваются только за прошедшие будние дни. Наборы — исходящие и принятые входящие без сброшенных самим: тот же счёт, что в таблице звонков и в зарплате.')}>
        <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(268px, 1fr))' }}>
          {report.hunters.map(h => {
            const roles = settings[h.name]?.roles ?? DEFAULT_ROLES
            const bookDay = roles.bookDay > 0
            const idle = h.evalDays === 0
            const held = heldClosed(h)
            const reach = h.bookMonth > 0
              ? t('дошли до консультации {held} из {booked} — {pct}', { held: n(h.held), booked: n(h.bookMonth), pct: pctText(h.held / h.bookMonth) })
              : undefined
            return (
              <div key={h.name} className="rounded-2xl p-4" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
                <div className="flex items-baseline justify-between gap-2">
                  <b style={{ fontSize: 15, color: 'var(--text)' }}>{h.short}</b>
                  <span className="text-[11px]" style={{ color: 'var(--text2)' }}>
                    {h.share < 1 ? t('доля ставки {share}', { share: n1(h.share) }) : ''}
                  </span>
                </div>
                <div className="flex gap-1.5 flex-wrap mt-1">
                  {h.norm.firstDay && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded-md" style={{ background: 'var(--surface2)', color: 'var(--text2)' }}>
                      {t('с {date}', { date: dateFull(h.norm.firstDay) })}
                    </span>
                  )}
                  {h.expertName && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded-md" style={{ background: 'var(--surface2)', color: 'var(--text2)' }}>
                      {t('хантер и эксперт')}
                    </span>
                  )}
                  {h.weekendDays > 0 && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded-md" style={{ background: 'var(--surface2)', color: 'var(--text2)' }}>
                      {t('звонил в выходные: {days}', { days: n(h.weekendDays) })}
                    </span>
                  )}
                </div>

                <Metric label={t('Наборов в будний день')} fact={h.officialAvg} plan={h.norm.dials} idle={idle}
                  month={{ fact: h.officialTotal, plan: h.norm.dials * h.evalDays, label: monthWord() }} />
                <Metric label={t('Разговора в будний день')} fact={h.talkAvgMin} plan={h.norm.talkMin} format={hm} idle={idle}
                  month={{ fact: h.talkTotalMin, plan: h.norm.talkMin * h.evalDays, label: monthWord() }} />
                {bookDay
                  ? <Metric label={t('Записей на консультацию в будний день')} fact={idle ? 0 : h.bookMonth / h.evalDays}
                      plan={roles.bookDay} idle={idle} note={reach}
                      month={{ fact: h.bookMonth, plan: bookMonthPlan(h, roles), label: monthWord() }} />
                  : <Metric label={t('Записей на консультацию · закрытые недели')} fact={h.bookFact} plan={h.bookPlan}
                      note={held.plan > 0 ? undefined : reach}
                      month={{ fact: h.bookMonth, plan: bookMonthPlan(h, roles), label: monthWord() }} />}
                {held.plan > 0 && (
                  <Metric label={t('Пришли на консультацию · закрытые недели')} fact={held.fact} plan={held.plan} note={reach}
                    month={{ fact: h.held, plan: held.plan, label: monthWord() }} />
                )}

                <div className="text-[11px] mt-3 pt-2.5" style={{ borderTop: '1px solid var(--border)', color: 'var(--text2)' }}>
                  {idle
                    ? t('Спрашивать пока не с чего: прошедших будних дней в месяце нет.')
                    : <>
                        {t('Норма наборов — {a} из {b}, разговора — {c} из {b}.', { a: n(h.officialOk), b: n(h.evalDays), c: n(h.talkOk) })}
                        {' '}
                        {t('Без сбоев связи: {real} в день.', { real: n(h.realAvg) })}
                      </>}
                  {h.wa.count > 0 && ` ${t('Плюс {calls} по WhatsApp, разговор {time}.', { calls: n(h.wa.count), time: hm(h.wa.minutes) })}`}
                </div>
              </div>
            )
          })}
        </div>
      </Section>

      <Heat report={report} metric="dials" />
      <Heat report={report} metric="talk" />

      {/* Записи на консультацию: спрашиваются неделями, а не днями */}
      <Section title={t('Записи на консультацию по неделям')}
        hint={t('Источник — «Итоги» таблицы собеседований, раздел «По хантерам», неделя считается по дате собеседования. В клетке — записи против недельного плана и сколько из них пришли на консультацию; доходимость — пришедшие от записанных. Неполная неделя новенького урезает и план.')}>
        <div className="rounded-2xl overflow-x-auto" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 720 }}>
            <thead>
              <tr>
                <th className="px-3 py-2.5 text-left text-[10px] uppercase tracking-wider"
                  style={{ color: 'var(--text2)', background: 'var(--surface2)', borderBottom: '1px solid var(--border)', minWidth: 132 }}>
                  {t('Хантер')}
                </th>
                {report.hunters[0].weeks.map(w => (
                  <th key={w.from} className="px-3 py-2.5 text-right text-[11px] font-semibold whitespace-nowrap"
                    style={{ color: w.done ? 'var(--text)' : 'var(--text2)', background: 'var(--surface2)', borderBottom: '1px solid var(--border)' }}>
                    {w.label}
                    {!w.done && <span className="block text-[10px] font-normal">{t('идёт')}</span>}
                    {w.partial && w.done && <span className="block text-[10px] font-normal" style={{ color: 'var(--text2)' }}>{t('неполная')}</span>}
                  </th>
                ))}
                {[t('За месяц'), t('Пришли'), t('Предоплат')].map(label => (
                  <th key={label} className="px-3 py-2.5 text-right text-[11px] font-semibold whitespace-nowrap"
                    style={{ color: 'var(--text)', background: 'var(--surface2)', borderBottom: '1px solid var(--border)' }}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.hunters.map(h => {
                const roles = settings[h.name]?.roles ?? DEFAULT_ROLES
                const held = heldClosed(h)
                const cell = { borderBottom: '1px solid var(--border)' } as const
                return (
                  <tr key={h.name}>
                    <td className="px-3 py-2 text-sm whitespace-nowrap" style={cell}>
                      {h.short}
                      <span className="block text-[10px]" style={{ color: 'var(--text2)' }}>
                        {roles.bookDay > 0
                          ? t('план {plan} в день', { plan: n(roles.bookDay) })
                          : t('план {plan} в неделю', { plan: n(roles.bookWeek) })}
                      </span>
                      {roles.heldWeek > 0 && (
                        <span className="block text-[10px]" style={{ color: 'var(--text2)' }}>
                          {t('пришли — {plan} в неделю', { plan: n(roles.heldWeek) })}
                        </span>
                      )}
                    </td>
                    {h.weeks.map(w => <WeekCell key={w.from} w={w} bookDay={roles.bookDay} />)}
                    <td className="px-3 py-2 text-right whitespace-nowrap" style={cell}>
                      <FactPlan fact={h.bookMonth} plan={bookMonthPlan(h, roles)} size={13} />
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap" style={cell}>
                      {held.plan > 0
                        ? <FactPlan fact={h.held} plan={held.plan} size={13} />
                        : <span style={{ ...mono, fontSize: 13 }}>{n(h.held)}</span>}
                      {h.bookMonth > 0 && (
                        <span className="block text-[11px]" style={{ ...mono, color: 'var(--text2)' }}>
                          {t('доходимость {pct}', { pct: pctText(h.held / h.bookMonth) })}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right" style={{ ...cell, ...mono, fontSize: 13 }}>{n(h.prepay)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Section>

      {/* Состав наборов: один и тот же набор может быть разговором, недозвоном или обрывом связи */}
      <Section title={t('Из чего состоят наборы')}
        hint={t('Исходящие за месяц по исходу. Высокая доля «сбоя связи» значит, что план набран повторными наборами, которые не дошли до клиента. «Сбросил сам» вычитается из наборов целиком, как в зарплате.')}>
        <div className="rounded-2xl px-4 py-3" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
          <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-xs mb-1" style={{ color: 'var(--text2)' }}>
            {SEG.map(g => (
              <span key={g.key} className="flex items-center gap-1.5">
                <span style={{ width: 10, height: 10, borderRadius: 2, background: g.color }} />{t(g.label)}
              </span>
            ))}
          </div>
          {report.hunters.map(h => {
            const total = SEG.reduce((sum, g) => sum + h.groups[g.key], 0)
            const segs = SEG.filter(g => h.groups[g.key] > 0)
            return (
              <div key={h.name} className="grid items-center gap-3 my-2.5"
                style={{ gridTemplateColumns: 'minmax(86px, 120px) 1fr minmax(58px, 74px)' }}>
                <div>
                  <b className="text-[13px]" style={{ color: 'var(--text)' }}>{h.short}</b>
                  <span className="block text-[11px]" style={{ ...mono, color: 'var(--text2)' }}>
                    {t('{total} исходящих', { total: n(total) })}
                  </span>
                </div>
                <div className="flex" style={{ gap: 2, height: 18 }}>
                  {segs.map((g, i) => (
                    <div key={g.key}
                      title={`${h.short}: ${t(g.label)} — ${t('{part} из {total}', { part: n(h.groups[g.key]), total: n(total) })} (${pctText(h.groups[g.key] / total)})`
                        + (g.key === 'talk' ? `; ${t('дольше минуты {long}', { long: n(h.talks60Total) })}` : '')}
                      style={{ flex: `${h.groups[g.key]} 0 0`, background: g.color,
                        borderRadius: `${i === 0 ? 4 : 0}px ${i === segs.length - 1 ? 4 : 0}px ${i === segs.length - 1 ? 4 : 0}px ${i === 0 ? 4 : 0}px` }} />
                  ))}
                </div>
                <div className="text-right font-semibold" style={{ ...mono, color: 'var(--text)' }}>
                  {total ? pctText(h.groups.err / total) : '—'}
                  <span className="block text-[11px] font-normal" style={{ color: 'var(--text2)' }}>{t('сбой связи')}</span>
                </div>
              </div>
            )
          })}
        </div>
        {report.hunters.some(h => h.groups.err >= 200) && (
          <ul className="text-[12.5px] mt-3 flex flex-col gap-1.5" style={{ color: 'var(--text2)', paddingLeft: 18, listStyle: 'disc', maxWidth: 860 }}>
            {report.hunters.filter(h => h.groups.err >= 200).map(h => (
              <li key={h.name}>
                <b style={{ color: 'var(--text)' }}>{h.short}</b>:{' '}
                {t('{err} {dials} со сбоем связи на {nums} {numbers}, до {top} {topDials} на один номер', {
                  err: n(h.groups.err), dials: plural(h.groups.err, 'набор', 'набора', 'наборов', 'crm'),
                  nums: n(h.errNums), numbers: plural(h.errNums, 'номер', 'номера', 'номеров', 'crm'),
                  top: n(h.errTop), topDials: plural(h.errTop, 'набора', 'наборов', 'наборов', 'crm'),
                })}
                {h.errGapSec !== null && `, ${t('между ними в среднем {sec} с', { sec: n(h.errGapSec) })}`}.{' '}
                {t('В зачёт плана они идут: зачтено {official}, без сбоев связи {real}.', { official: n(h.officialTotal), real: n(h.realTotal) })}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <HunterExpertBlock report={report} />

      <HunterPayBlock hunters={report.hunters} settings={settings} saving={saving}
        onPay={patchPay} onRoles={patchRoles} />

      <HunterRosterBlock roster={roster} candidates={candidates}
        saving={saving || refreshing} onSave={saveRoster} />

      {/* Как считалось: без этого блока цифры спорные */}
      <Section title={t('Как считалось')}>
        <ul className="text-xs flex flex-col gap-1.5" style={{ color: 'var(--text2)', paddingLeft: 18, listStyle: 'disc', maxWidth: 860 }}>
          <li>{t('Звонки — сырые записи телефонии из таблицы звонков; записи, проведённые и предоплаты — «Итоги» таблицы собеседований.')}</li>
          <li>{t('Набор — исходящий звонок или принятый входящий, из которых вычтены сброшенные самим. По этому счёту считает лист месяца и начисляется оплата.')}</li>
          <li>{t('Вторая цифра — без сбоев связи: из исходящих убраны сброшенные самим, ошибки связи, коды ответа и запреты.')}</li>
          <li>{t('Нормы спрашиваются только за прошедшие будние дни. Сегодняшний день помечен «идёт», дни до выхода человека на работу не оцениваются.')}</li>
          <li>{t('Дни вне оценки задаются в блоке нормативов листа месяца: при сбое телефонии все исходящие помечаются как сброшенные самим, и день становится бессмысленным.')}</li>
          <li>{t('Неделя записей считается по дате собеседования, с понедельника по субботу, как в «Итогах».')}</li>
          <li>{t('Звонки по WhatsApp телефония не видит: они вносятся руками на отдельный лист и в норму наборов не идут.')}</li>
          {Object.keys(report.exceptDays).length > 0 && (
            <li>
              {t('Вне оценки в этом месяце:')}{' '}
              {Object.entries(report.exceptDays).map(([iso, why]) => why ? `${dateFull(iso)} — ${why}` : dateFull(iso)).join('; ')}
            </li>
          )}
        </ul>
      </Section>
    </div>
  )
}

/**
 * Клетка недели: записи против недельного плана и сколько из них пришли. План в первую
 * очередь смотрится по пришедшим: запись, до которой клиент не дошёл, денег не приносит.
 */
function WeekCell({ w, bookDay }: { w: HunterWeek; bookDay: number }) {
  const border = { borderBottom: '1px solid var(--border)' } as const
  if (w.plan === null) {
    return (
      <td className="px-3 py-2 text-right text-[11px]" style={{ ...border, color: 'var(--text2)' }}
        title={t('В эту неделю ещё не работал(а)')}>
        {t('до выхода')}
      </td>
    )
  }
  const perDay = bookDay > 0
  const fact = perDay ? (w.ndays ? w.fact / w.ndays : 0) : w.fact
  const plan = perDay ? bookDay : w.plan
  const pct = plan ? fact / plan : 0
  const held = w.held ?? 0
  const hp = w.heldPlan ?? null
  const hpct = hp ? held / hp : 0
  const color = (v: number, on: boolean) => (w.done && on ? TONE_COLOR[toneOf(v)] : 'var(--text2)')
  const tip = [
    t('{ndays} рабочих дней в месяце', { ndays: n(w.ndays) }),
    perDay ? t('записано {fact} за неделю', { fact: n(w.fact) }) : '',
    hp ? t('план пришедших {plan}', { plan: n(hp) }) : '',
    w.done ? '' : t('неделя идёт'),
  ].filter(Boolean).join('\n')
  return (
    <td className="px-3 py-2 text-right whitespace-nowrap" style={{ ...border, minWidth: 118 }} title={tip}>
      <div style={{ ...mono, fontSize: 14 }}>
        <b style={{ color: w.done ? TONE_COLOR[toneOf(pct)] : 'var(--text)', fontWeight: 600 }}>{n(fact)}</b>
        <span className="text-[11px]" style={{ color: 'var(--text2)' }}> / {n(plan)}{perDay ? ` ${t('в день')}` : ''}</span>
        {plan > 0 && <span className="text-[11px]" style={{ color: color(pct, true) }}> · {pctText(pct)}</span>}
      </div>
      <div className="text-[11px]" style={{ ...mono, color: 'var(--text2)' }}>
        {t('пришли')}{' '}
        <span style={{ color: hp ? color(hpct, true) : 'var(--text)' }}>{n(held)}</span>
        {hp ? ` / ${n(hp)} · ${pctText(hpct)}` : ''}
      </div>
      {w.fact > 0 && (
        <div className="text-[10.5px]" style={{ ...mono, color: 'var(--text2)' }}>
          {t('доходимость {pct}', { pct: pctText(held / w.fact) })}
        </div>
      )}
      {w.done && <div className="mt-1"><Bar pct={hp ? hpct : pct} /></div>}
    </td>
  )
}

/** Тепловая карта по дням: наборы или время разговора против дневной нормы. */
function Heat({ report, metric }: { report: HunterReport; metric: 'dials' | 'talk' }) {
  const days = report.weekdays
  const title = metric === 'dials' ? t('Наборы по дням') : t('Время разговора по дням')
  const hint = metric === 'dials'
    ? t('Наборы без сброса за день против дневной нормы.')
    : t('Чистое время разговора за день, часы:минуты, против дневной нормы.')
  const fmt = metric === 'dials' ? n : hm

  return (
    <Section title={title} hint={hint}>
      <div className="rounded-2xl overflow-x-auto" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
        <table style={{ borderCollapse: 'collapse', width: '100%' }}>
          <thead>
            <tr>
              <th className="px-3 py-2 text-left text-[10px] uppercase tracking-wider"
                style={{ color: 'var(--text2)', background: 'var(--surface2)', borderBottom: '1px solid var(--border)',
                  position: 'sticky', left: 0, zIndex: 2, minWidth: 132 }}>
                {t('Хантер')}
              </th>
              {days.map(d => (
                <th key={d} className="px-1 py-2 text-center text-[11px] font-medium"
                  style={{ color: d === report.today ? 'var(--text)' : 'var(--text2)', background: 'var(--surface2)',
                    borderBottom: '1px solid var(--border)', minWidth: metric === 'dials' ? 34 : 42 }}
                  title={dateFull(d)}>
                  {dayNum(d)}
                  <span className="block text-[9px] font-normal" style={{ color: 'var(--text2)' }}>{weekdayShort(d)}</span>
                </th>
              ))}
              <th className="px-3 py-2 text-right text-[10px] uppercase tracking-wider"
                style={{ color: 'var(--text2)', background: 'var(--surface2)', borderBottom: '1px solid var(--border)', minWidth: 132 }}>
                {t('Среднее')}
              </th>
            </tr>
          </thead>
          <tbody>
            {report.hunters.map(h => {
              const byDate = new Map(h.days.map(d => [d.date, d]))
              const norm = metric === 'dials' ? h.norm.dials : h.norm.talkMin
              const avg = metric === 'dials' ? h.officialAvg : h.talkAvgMin
              const ok = metric === 'dials' ? h.officialOk : h.talkOk
              const judged = h.evalDays > 0 && norm > 0
              return (
                <tr key={h.name}>
                  <td className="px-3 py-1.5 text-sm whitespace-nowrap"
                    style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface)', position: 'sticky', left: 0, zIndex: 1 }}>
                    {h.short}
                    <span className="block text-[10px]" style={{ ...mono, color: 'var(--text2)' }}>
                      {t('норма {norm}', { norm: fmt(norm) })}
                    </span>
                  </td>
                  {days.map(d => (
                    <HeatCell key={d} day={byDate.get(d)} date={d} norm={norm} metric={metric}
                      today={report.today} firstDay={h.norm.firstDay}
                      except={d in report.exceptDays ? report.exceptDays[d] || t('причина не указана') : undefined} />
                  ))}
                  <td className="px-3 py-1.5 text-right whitespace-nowrap" style={{ borderBottom: '1px solid var(--border)' }}>
                    <div style={{ ...mono, fontSize: 14, fontWeight: 600,
                      color: judged ? TONE_COLOR[toneOf(avg / norm)] : 'var(--text2)' }}>
                      {judged ? fmt(avg) : '—'}
                    </div>
                    {judged && (
                      <div className="text-[10px]" style={{ ...mono, color: 'var(--text2)' }}>
                        {t('норма взята {ok} {days} из {all}', { ok: n(ok), days: plural(ok, 'день', 'дня', 'дней', 'crm'), all: n(h.evalDays) })}
                      </div>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="flex gap-3 flex-wrap text-[11px] mt-1.5" style={{ color: 'var(--text2)' }}>
        <span>{TONE_MARK.ok} <span style={{ color: TONE_COLOR.ok }}>{t('норма взята')}</span></span>
        <span>{TONE_MARK.warn} <span style={{ color: TONE_COLOR.warn }}>{t('от 80 % нормы')}</span></span>
        <span>{TONE_MARK.bad} <span style={{ color: TONE_COLOR.bad }}>{t('меньше 80 %')}</span></span>
        {metric === 'dials' && <span>{t('сверху — зачтено в план и зарплату, снизу — то же без сбоев связи')}</span>}
        <span>{t('штриховка — день вне оценки, пусто — ещё не было')}</span>
      </div>
    </Section>
  )
}

function HeatCell({ day, date, norm, metric, today, except, firstDay }: {
  day: HunterDayStat | undefined
  date: string
  norm: number
  metric: 'dials' | 'talk'
  today: string
  except: string | undefined
  firstDay: string | null
}) {
  const border = { borderBottom: '1px solid var(--border)' } as const
  const future = date > today
  const notYet = !!firstDay && date < firstDay

  if (future || notYet) {
    return <td className="px-1 py-1.5 text-center" style={{ ...border, color: 'var(--text2)', fontSize: 11 }}
      title={notYet ? t('Ещё не работал') : t('День не наступил')}>·</td>
  }

  const value = day ? (metric === 'dials' ? day.official : day.talkMin) : 0
  const pct = norm > 0 ? value / norm : 0
  const tn = toneOf(pct)
  const striped = !!except
  const dim = date === today

  const tip = [
    dateFull(date),
    except ? `${t('вне оценки')}: ${except}` : '',
    day ? t('зачтено {official}, исходящих {out}, входящих принято {inAns}', { official: n(day.official), out: n(day.out), inAns: n(day.inAns) }) : '',
    day ? t('сам сбросил {self}, сбоев связи {err}', { self: n(day.self), err: n(day.err) }) : '',
    day ? t('разговоров {talks}, разговор {time}', { talks: n(day.talks), time: hm(day.talkMin) }) : '',
    date === today ? t('день идёт') : '',
  ].filter(Boolean).join('\n')

  return (
    <td className="px-1 py-1.5 text-center" title={tip}
      style={{ ...border, ...mono, fontSize: 12,
        color: striped ? 'var(--text2)' : TONE_COLOR[tn],
        opacity: dim ? 0.75 : 1,
        background: striped
          ? 'repeating-linear-gradient(45deg, var(--surface2) 0 4px, transparent 4px 8px)'
          : `color-mix(in srgb, ${TONE_COLOR[tn]} 12%, transparent)` }}>
      {metric === 'dials' ? n(value) : hm(value)}
      {metric === 'dials' && day && day.real !== day.official && (
        <span className="block text-[9px]" style={{ color: 'var(--text2)' }}>{n(day.real)}</span>
      )}
    </td>
  )
}
