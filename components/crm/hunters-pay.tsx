'use client'

import { useState } from 'react'
import type { HunterCard, HunterPay, HunterRoles, HunterSettings } from '@/lib/crm/types'
import { computePay, DEFAULT_PAY, DEFAULT_ROLES } from '@/lib/crm/hunter-pay'
import { t, tc, plural, INTL_LOCALE, LOCALE } from '@/lib/i18n'
import { hm } from './hunters-ui'

const NF = new Intl.NumberFormat(INTL_LOCALE)
const DEC = LOCALE === 'en' ? '.' : ','
const n = (v: number) => NF.format(Math.round(v))
const money = (v: number) => `${NF.format(Math.round(v))} ₸`
const pct = (v: number) => `${NF.format(Math.round(v * 100))}%`

const mono = { fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' } as const

/** Числовое поле: значение уходит на сервер по уходу из поля, а не на каждое нажатие. */
function NumField({ value, label, onChange }: { value: number; label: string; onChange: (v: number) => void }) {
  return (
    <input type="text" inputMode="decimal" aria-label={label}
      defaultValue={value ? String(value).replace('.', DEC) : ''}
      key={String(value)}
      placeholder="0"
      onBlur={e => {
        const raw = e.target.value.trim().replace(/\s/g, '').replace(',', '.')
        const v = raw === '' ? 0 : parseFloat(raw)
        if (Number.isFinite(v) && v !== value) onChange(v)
        else e.target.value = value ? String(value).replace('.', DEC) : ''
      }}
      style={{ font: 'inherit', ...mono, fontSize: 13, padding: '6px 8px', borderRadius: 8, width: '100%',
        border: '1px solid var(--border)', background: 'var(--surface2)', color: 'var(--text)', outline: 'none' }} />
  )
}

const PAY_FIELDS: { key: keyof HunterPay; label: string; hint: string }[] = [
  { key: 'base', label: 'Оклад', hint: 'полный, при выполненной норме разговора за месяц' },
  { key: 'perNormDay', label: 'За день с нормой', hint: 'день, в который норма наборов взята' },
  { key: 'perDial', label: 'За набор', hint: 'за каждый зачтённый набор' },
  { key: 'perBooked', label: 'За запись', hint: 'за назначенную консультацию' },
  { key: 'perHeld', label: 'За проведённую', hint: 'за состоявшуюся консультацию' },
  { key: 'perPrepay', label: 'За предоплату', hint: 'за предоплату с его записи' },
  { key: 'adjust', label: 'Премия или вычет', hint: 'разово, руками' },
]

const ROLE_FIELDS: { key: keyof HunterRoles; label: string; hint: string }[] = [
  { key: 'bookWeek', label: 'Записей в неделю', hint: 'недельный план записей' },
  { key: 'bookDay', label: 'или в день', hint: 'если план дневной — 0, когда не задан' },
  { key: 'heldWeek', label: 'Проведённых в неделю', hint: 'его записи, дошедшие до консультации; 0 — план не задан' },
  { key: 'conductDay', label: 'Проведённых в день', hint: 'если сам проводит консультации' },
  { key: 'salesWeek', label: 'Продаж в неделю', hint: 'если сам проводит консультации' },
]

export function HunterPayBlock({ hunters, settings, saving, onPay, onRoles }: {
  hunters: HunterCard[]
  settings: Record<string, HunterSettings>
  saving: boolean
  onPay: (name: string, patch: Partial<HunterPay>) => void
  onRoles: (name: string, patch: Partial<HunterRoles>) => void
}) {
  const [open, setOpen] = useState(false)

  const payOf = (h: HunterCard) => settings[h.name]?.pay ?? DEFAULT_PAY
  const rolesOf = (h: HunterCard) => settings[h.name]?.roles ?? DEFAULT_ROLES
  const results = hunters.map(h => ({ h, pay: payOf(h), res: computePay(h, payOf(h)) }))
  const anyRate = results.some(r => r.res.total !== 0)
  // Без единой ставки сумма не ноль, а «не считается»: у человека может не быть оклада вовсе
  const hasRates = (p: HunterPay) => [p.base, p.perNormDay, p.perDial, p.perBooked, p.perHeld, p.perPrepay, p.adjust].some(v => v !== 0)

  const rows: { label: string; hint: string; count?: (r: typeof results[0]) => string; sum: (r: typeof results[0]) => number }[] = [
    { label: 'Оклад', hint: 'по разговору за месяц, не больше оклада',
      count: r => r.res.baseFull > 0 ? `${hm(r.res.talkFact)} ${t('из')} ${hm(r.res.talkNorm)} · ${pct(r.res.baseShare)}` : '',
      sum: r => r.res.base },
    { label: 'Дни с нормой наборов', hint: 'ставка за день', count: r => `${n(r.res.normDays)} × ${n(r.pay.perNormDay)}`, sum: r => r.res.normDaysSum },
    { label: 'Наборы', hint: 'ставка за набор', count: r => `${n(r.res.dials)} × ${n(r.pay.perDial)}`, sum: r => r.res.dialsSum },
    { label: 'Записи на консультацию', hint: 'ставка за запись', count: r => `${n(r.res.booked)} × ${n(r.pay.perBooked)}`, sum: r => r.res.bookedSum },
    { label: 'Проведённые консультации', hint: 'ставка за проведённую', count: r => `${n(r.res.held)} × ${n(r.pay.perHeld)}`, sum: r => r.res.heldSum },
    { label: 'Предоплаты', hint: 'ставка за предоплату', count: r => `${n(r.res.prepay)} × ${n(r.pay.perPrepay)}`, sum: r => r.res.prepaySum },
    { label: 'Премия или вычет', hint: 'руками', sum: r => r.res.adjust },
  ]

  return (
    <section className="mt-9">
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <h3 className="text-lg font-semibold" style={{ color: 'var(--text)' }}>{t('Зарплата за месяц')}</h3>
        <span className="text-xs" style={{ color: 'var(--text2)' }}>
          {saving ? t('Сохраняем…') : t('Считается сама из ставок и факта месяца')}
        </span>
      </div>
      <p className="text-sm mt-1 mb-3" style={{ color: 'var(--text2)', maxWidth: 820 }}>
        {t('Оклад — по разговору: оклад × разговор за месяц ÷ норма, но не больше оклада. Разговор — телефония и WhatsApp за весь месяц, выходные тоже; норма — минуты в будний день × все будни месяца, новеньким так же.')}{' '}
        {t('Ставки задаются ниже, в «Условиях оплаты», и хранятся в таблице. Количество берётся из этого же отчёта: дни с нормой — по норме наборов листа месяца, записи и проведённые — из «Итогов» собеседований.')}
      </p>

      <div className="rounded-2xl overflow-x-auto" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
        <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 520 }}>
          <thead>
            <tr>
              <th className="px-3 py-2.5 text-left text-[10px] uppercase tracking-wider"
                style={{ color: 'var(--text2)', background: 'var(--surface2)', borderBottom: '1px solid var(--border)', minWidth: 190 }}>
                {t('Составляющая')}
              </th>
              {results.map(r => (
                <th key={r.h.name} className="px-3 py-2.5 text-right text-xs font-semibold"
                  style={{ color: 'var(--text)', background: 'var(--surface2)', borderBottom: '1px solid var(--border)', minWidth: 118 }}>
                  {r.h.short}
                  <span className="block text-[10px] font-normal" style={{ color: 'var(--text2)' }}>
                    {r.pay.dialSource === 'real' ? t('наборы без сбоев связи') : t('наборы без сброса')}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.label}>
                <td className="px-3 py-2" style={{ borderBottom: '1px solid var(--border)', fontSize: 12.5 }}>
                  {tc('crm', row.label)}
                  <span className="block text-[11px]" style={{ color: 'var(--text2)' }}>{tc('crm', row.hint)}</span>
                </td>
                {results.map(r => (
                  <td key={r.h.name} className="px-3 py-2 text-right" style={{ borderBottom: '1px solid var(--border)' }}>
                    <span style={{ ...mono, fontSize: 13 }}>{row.sum(r) ? money(row.sum(r)) : '—'}</span>
                    {row.count?.(r) && (
                      <span className="block text-[11px]" style={{ ...mono, color: 'var(--text2)' }}>{row.count(r)}</span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
            <tr>
              <td className="px-3 py-3 font-semibold" style={{ fontSize: 13 }}>{t('Итого к выплате')}</td>
              {results.map(r => (
                <td key={r.h.name} className="px-3 py-3 text-right font-semibold" style={{ ...mono, fontSize: 16 }}>
                  {hasRates(r.pay) ? money(r.res.total) : '—'}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      {!anyRate && (
        <p className="text-xs mt-2" style={{ color: 'var(--yellow)' }}>
          {t('Ставки ещё не заданы — суммы нулевые. Откройте «Условия оплаты» и впишите их.')}
        </p>
      )}

      {results.some(r => r.pay.note) && (
        <ul className="text-xs mt-2" style={{ color: 'var(--text2)', paddingLeft: 18 }}>
          {results.filter(r => r.pay.note).map(r => (
            <li key={r.h.name}>{r.h.short}: {r.pay.note}</li>
          ))}
        </ul>
      )}

      <button onClick={() => setOpen(v => !v)} className="mt-3 text-sm"
        style={{ background: 'none', border: 0, padding: 0, color: 'var(--accent)', cursor: 'pointer', font: 'inherit' }}>
        {open ? t('Скрыть условия оплаты') : t('Условия оплаты и планы')}
      </button>

      {open && (
        <div className="rounded-2xl p-4 mt-2" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
          <b className="text-sm" style={{ color: 'var(--text)' }}>{t('Ставки')}</b>{' '}
          <span className="text-xs" style={{ color: 'var(--text2)' }}>{t('в тенге; пустое поле — ноль, составляющая в расчёт не идёт')}</span>

          <div className="overflow-x-auto mt-2.5">
            <table style={{ borderCollapse: 'collapse', minWidth: 560 }}>
              <thead>
                <tr>
                  <th style={{ minWidth: 150 }} />
                  {PAY_FIELDS.map(f => (
                    <th key={f.key} className="px-1.5 pb-1.5 text-left text-[10px] uppercase tracking-wider"
                      style={{ color: 'var(--text2)', minWidth: 104 }} title={tc('crm', f.hint)}>
                      {tc('crm', f.label)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {hunters.map(h => (
                  <tr key={h.name}>
                    <td className="pr-3 py-1 text-sm whitespace-nowrap">{h.short}</td>
                    {PAY_FIELDS.map(f => (
                      <td key={f.key} className="px-1.5 py-1">
                        <NumField value={Number(payOf(h)[f.key] ?? 0)} label={`${h.short}, ${tc('crm', f.label)}`}
                          onChange={v => onPay(h.name, { [f.key]: v } as Partial<HunterPay>)} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-4 pt-3" style={{ borderTop: '1px solid var(--border)' }}>
            <b className="text-sm" style={{ color: 'var(--text)' }}>{t('Какие наборы считать')}</b>{' '}
            <span className="text-xs" style={{ color: 'var(--text2)' }}>
              {t('«без сброса» — исходящие и принятые входящие минус сброшенные самим; «без сбоев связи» — ещё минус обрывы связи')}
            </span>
            <div className="flex flex-col gap-2 mt-2">
              {hunters.map(h => {
                const src = payOf(h).dialSource
                return (
                  <div key={h.name} className="flex items-center gap-3 flex-wrap">
                    <span className="text-sm" style={{ minWidth: 150 }}>{h.short}</span>
                    <div className="flex rounded-lg overflow-hidden" style={{ border: '1px solid var(--border)' }}>
                      {(['official', 'real'] as const).map(key => (
                        <button key={key} onClick={() => onPay(h.name, { dialSource: key })}
                          style={{ font: 'inherit', fontSize: 12, padding: '5px 10px', cursor: 'pointer', border: 0,
                            background: src === key ? 'var(--accent)' : 'transparent',
                            color: src === key ? '#fff' : 'var(--text2)' }}>
                          {key === 'official' ? t('без сброса') : t('без сбоев связи')}
                        </button>
                      ))}
                    </div>
                    <span className="text-xs" style={{ ...mono, color: 'var(--text2)' }}>
                      {n(src === 'real' ? h.realTotal : h.officialTotal)} {plural(src === 'real' ? h.realTotal : h.officialTotal, 'набор', 'набора', 'наборов', 'crm')} · {n(src === 'real' ? h.realOk : h.officialOk)} {plural(src === 'real' ? h.realOk : h.officialOk, 'день с нормой', 'дня с нормой', 'дней с нормой', 'crm')}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="mt-4 pt-3" style={{ borderTop: '1px solid var(--border)' }}>
            <b className="text-sm" style={{ color: 'var(--text)' }}>{t('Планы, которых нет на листе месяца')}</b>{' '}
            <span className="text-xs" style={{ color: 'var(--text2)' }}>
              {t('наборы и минуты разговора берутся из блока нормативов листа месяца — здесь их нет намеренно')}
            </span>
            <div className="overflow-x-auto mt-2.5">
              <table style={{ borderCollapse: 'collapse', minWidth: 520 }}>
                <thead>
                  <tr>
                    <th style={{ minWidth: 150 }} />
                    {ROLE_FIELDS.map(f => (
                      <th key={f.key} className="px-1.5 pb-1.5 text-left text-[10px] uppercase tracking-wider"
                        style={{ color: 'var(--text2)', minWidth: 112 }} title={tc('crm', f.hint)}>
                        {tc('crm', f.label)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {hunters.map(h => (
                    <tr key={h.name}>
                      <td className="pr-3 py-1 text-sm whitespace-nowrap">{h.short}</td>
                      {ROLE_FIELDS.map(f => (
                        <td key={f.key} className="px-1.5 py-1">
                          <NumField value={Number(rolesOf(h)[f.key] ?? 0)} label={`${h.short}, ${tc('crm', f.label)}`}
                            onChange={v => onRoles(h.name, { [f.key]: v } as Partial<HunterRoles>)} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="mt-4 pt-3" style={{ borderTop: '1px solid var(--border)' }}>
            <b className="text-sm" style={{ color: 'var(--text)' }}>{t('За что премия или вычет')}</b>
            <div className="flex flex-col gap-2 mt-2">
              {hunters.map(h => (
                <div key={h.name} className="flex items-center gap-3">
                  <span className="text-sm" style={{ minWidth: 150 }}>{h.short}</span>
                  <input type="text" aria-label={`${h.short}, ${t('примечание к оплате')}`}
                    defaultValue={payOf(h).note}
                    onBlur={e => { if (e.target.value !== payOf(h).note) onPay(h.name, { note: e.target.value }) }}
                    style={{ font: 'inherit', fontSize: 13, padding: '6px 8px', borderRadius: 8, flex: 1,
                      border: '1px solid var(--border)', background: 'var(--surface2)', color: 'var(--text)', outline: 'none' }} />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
