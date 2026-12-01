'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Hunter, HunterDayStat, HunterPay, HunterReport, HunterRoles, HunterSettings } from '@/lib/crm/types'
import { DEFAULT_PAY, DEFAULT_ROLES } from '@/lib/crm/hunter-pay'
import { HunterPayBlock } from './hunters-pay'
import { HunterExpertBlock } from './hunters-expert'
import { HunterRosterBlock, HunterRosterNotice } from './hunters-roster'
import { Bar, Metric, Section, TONE_COLOR, TONE_MARK, mono, n, n1, pctText, toneOf } from './hunters-ui'
import { INTL_LOCALE, t } from '@/lib/i18n'

const dayNum = (iso: string) => String(Number(iso.slice(8, 10)))
const weekdayShort = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(INTL_LOCALE, { weekday: 'short', timeZone: 'UTC' })
const dateFull = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(INTL_LOCALE, { day: 'numeric', month: 'long', timeZone: 'UTC' })

const hours = (min: number) => {
  const h = Math.floor(min / 60)
  const m = Math.round(min % 60)
  return h ? `${n(h)} ${t('ч')} ${n(m)} ${t('мин')}` : `${n(m)} ${t('мин')}`
}

const SEG: { key: 'talk' | 'miss' | 'self' | 'err'; label: string; color: string }[] = [
  { key: 'talk', label: 'Разговор', color: 'var(--green)' },
  { key: 'miss', label: 'Не дозвонились', color: 'var(--surface2)' },
  { key: 'self', label: 'Сбросил сам', color: 'var(--yellow)' },
  { key: 'err', label: 'Сбой связи', color: 'var(--red)' },
]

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
            const bookFact = bookDay ? h.bookMonth / (h.evalDays || 1) : h.bookFact
            const bookPlan = bookDay ? roles.bookDay : h.bookPlan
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

                <Metric label={t('Наборов в будний день')} fact={h.officialAvg} plan={h.norm.dials}
                  idle={h.evalDays === 0} hint={t('за месяц {total}', { total: n(h.officialTotal) })} />
                <Metric label={t('Разговора в будний день, мин')} fact={h.talkAvgMin} plan={h.norm.talkMin}
                  idle={h.evalDays === 0} hint={t('за месяц {total}', { total: hours(h.talkTotalMin) })} />
                <Metric label={bookDay ? t('Записей в будний день') : t('Записей за закрытые недели')}
                  fact={bookFact} plan={bookPlan}
                  hint={t('за месяц {total}', { total: n(h.bookMonth) })} />

                <div className="text-[11px] mt-3 pt-2.5" style={{ borderTop: '1px solid var(--border)', color: 'var(--text2)' }}>
                  {h.evalDays === 0
                    ? t('Спрашивать пока не с чего: прошедших будних дней в месяце нет.')
                    : <>
                        {t('Норма наборов — {a} из {b}, разговора — {c} из {b}.', { a: n(h.officialOk), b: n(h.evalDays), c: n(h.talkOk) })}
                        {' '}
                        {t('Без сбоев связи: {real} в день.', { real: n1(h.realAvg) })}
                      </>}
                  {h.wa.count > 0 && ` ${t('Плюс {calls} по WhatsApp, {min} мин.', { calls: n(h.wa.count), min: n(h.wa.minutes) })}`}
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
        hint={t('Источник — «Итоги» таблицы собеседований, раздел «По хантерам», неделя считается по дате собеседования. Неполная неделя новенького урезает и план.')}>
        <div className="rounded-2xl overflow-x-auto" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 560 }}>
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
                <th className="px-3 py-2.5 text-right text-[11px] font-semibold"
                  style={{ color: 'var(--text)', background: 'var(--surface2)', borderBottom: '1px solid var(--border)' }}>
                  {t('За месяц')}
                </th>
              </tr>
            </thead>
            <tbody>
              {report.hunters.map(h => (
                <tr key={h.name}>
                  <td className="px-3 py-2 text-sm whitespace-nowrap" style={{ borderBottom: '1px solid var(--border)' }}>{h.short}</td>
                  {h.weeks.map(w => {
                    const pct = w.plan ? w.fact / w.plan : 0
                    const tn = toneOf(pct)
                    return (
                      <td key={w.from} className="px-3 py-2 text-right" style={{ borderBottom: '1px solid var(--border)', minWidth: 96 }}
                        title={w.plan === null ? t('В эту неделю он ещё не работал') : t('{ndays} рабочих дней в месяце', { ndays: n(w.ndays) })}>
                        <div style={{ ...mono, fontSize: 14, color: w.plan && w.done ? TONE_COLOR[tn] : 'var(--text)' }}>
                          {n(w.fact)}
                          {w.plan !== null && <span className="text-[11px]" style={{ color: 'var(--text2)' }}> / {n1(w.plan)}</span>}
                        </div>
                        {w.plan !== null && w.done && <Bar pct={pct} tone={tn} />}
                      </td>
                    )
                  })}
                  <td className="px-3 py-2 text-right" style={{ borderBottom: '1px solid var(--border)' }}>
                    <div style={{ ...mono, fontSize: 14 }}>{n(h.bookMonth)}</div>
                    <div className="text-[11px]" style={{ ...mono, color: 'var(--text2)' }}>
                      {t('пришли {held}', { held: n(h.held) })} · {t('предоплат {prepay}', { prepay: n(h.prepay) })}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      {/* Состав наборов: один и тот же набор может быть разговором, недозвоном или обрывом связи */}
      <Section title={t('Из чего состоят наборы')}
        hint={t('Доли считаются от исходящих. «Сбросил сам» вычитается из наборов целиком, как в зарплате, хотя часть таких сбросов — обрыв связи на стороне телефонии.')}>
        <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(268px, 1fr))' }}>
          {report.hunters.map(h => {
            const total = SEG.reduce((s, g) => s + h.groups[g.key], 0) || 1
            return (
              <div key={h.name} className="rounded-2xl p-4" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
                <div className="flex items-baseline justify-between gap-2 mb-2">
                  <b style={{ fontSize: 15, color: 'var(--text)' }}>{h.short}</b>
                  <span className="text-[11px]" style={{ ...mono, color: 'var(--text2)' }}>
                    {t('{total} исходящих', { total: n(total) })}
                  </span>
                </div>
                <div className="flex rounded-lg overflow-hidden" style={{ height: 10 }}>
                  {SEG.map(g => h.groups[g.key] > 0 && (
                    <div key={g.key} title={`${t(g.label)}: ${n(h.groups[g.key])}`}
                      style={{ width: `${(h.groups[g.key] / total) * 100}%`, background: g.color }} />
                  ))}
                </div>
                <div className="flex flex-col gap-1 mt-2.5">
                  {SEG.map(g => (
                    <div key={g.key} className="flex items-center gap-2 text-xs">
                      <span style={{ width: 9, height: 9, borderRadius: 3, background: g.color, flexShrink: 0 }} />
                      <span style={{ color: 'var(--text2)', flex: 1 }}>{t(g.label)}</span>
                      <span style={{ ...mono, color: 'var(--text)' }}>{n(h.groups[g.key])}</span>
                      <span style={{ ...mono, color: 'var(--text2)', width: 42, textAlign: 'right' }}>
                        {pctText(h.groups[g.key] / total)}
                      </span>
                    </div>
                  ))}
                </div>
                {h.groups.err >= 200 && (
                  <div className="text-[11px] mt-2.5 pt-2" style={{ borderTop: '1px solid var(--border)', color: 'var(--text2)' }}>
                    {t('Сбои связи легли на {nums} номеров, до {top} наборов на один номер.', { nums: n(h.errNums), top: n(h.errTop) })}
                    {h.errGapSec !== null && ` ${t('Средняя пауза между ними — {sec} с: похоже на автодозвон.', { sec: n(h.errGapSec) })}`}
                  </div>
                )}
                <div className="text-[11px] mt-2" style={{ color: 'var(--text2)' }}>
                  {t('Разговоров {talks}, из них дольше минуты {long}.', { talks: n(h.talksTotal), long: n(h.talks60Total) })}
                </div>
              </div>
            )
          })}
        </div>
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

/** Тепловая карта по дням: наборы или минуты разговора против дневной нормы. */
function Heat({ report, metric }: { report: HunterReport; metric: 'dials' | 'talk' }) {
  const days = report.weekdays
  const title = metric === 'dials' ? t('Наборы по дням') : t('Время разговора по дням')
  const hint = metric === 'dials'
    ? t('В клетке — наборы без сброса, под ними серым — те же наборы без сбоев связи. Цвет — против дневной нормы.')
    : t('В клетке — чистые минуты разговора за день против дневной нормы.')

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
                    borderBottom: '1px solid var(--border)', minWidth: 34 }}
                  title={dateFull(d)}>
                  {dayNum(d)}
                  <span className="block text-[9px] font-normal" style={{ color: 'var(--text2)' }}>{weekdayShort(d)}</span>
                </th>
              ))}
              <th className="px-3 py-2 text-right text-[10px] uppercase tracking-wider"
                style={{ color: 'var(--text2)', background: 'var(--surface2)', borderBottom: '1px solid var(--border)', minWidth: 92 }}>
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
              return (
                <tr key={h.name}>
                  <td className="px-3 py-1.5 text-sm whitespace-nowrap"
                    style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface)', position: 'sticky', left: 0, zIndex: 1 }}>
                    {h.short}
                    <span className="block text-[10px]" style={{ color: 'var(--text2)' }}>
                      {t('норма {norm}', { norm: n(norm) })}
                    </span>
                  </td>
                  {days.map(d => (
                    <HeatCell key={d} day={byDate.get(d)} date={d} norm={norm} metric={metric}
                      today={report.today} firstDay={h.norm.firstDay}
                      except={d in report.exceptDays ? report.exceptDays[d] || t('причина не указана') : undefined} />
                  ))}
                  <td className="px-3 py-1.5 text-right" style={{ borderBottom: '1px solid var(--border)' }}>
                    <div style={{ ...mono, fontSize: 14 }}>{n1(avg)}</div>
                    <div className="text-[10px]" style={{ ...mono, color: 'var(--text2)' }}>
                      {t('{ok} из {all} дней', { ok: n(ok), all: n(h.evalDays) })}
                    </div>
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
    day ? t('разговоров {talks}, минут {min}', { talks: n(day.talks), min: n1(day.talkMin) }) : '',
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
      {metric === 'dials' ? n(value) : n1(value)}
      {metric === 'dials' && day && day.real !== day.official && (
        <span className="block text-[9px]" style={{ color: 'var(--text2)' }}>{n(day.real)}</span>
      )}
    </td>
  )
}
