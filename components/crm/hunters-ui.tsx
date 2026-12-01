'use client'

import type { ReactNode } from 'react'
import { INTL_LOCALE, LOCALE, t } from '@/lib/i18n'

const NF = new Intl.NumberFormat(INTL_LOCALE)
const NF1 = new Intl.NumberFormat(INTL_LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 })

export const n = (v: number) => NF.format(Math.round(v))
export const n1 = (v: number) => NF1.format(Math.round(v * 10) / 10)
export const pctText = (v: number) => `${NF.format(Math.round(v * 100))}%`
/** Минуты → «ЧЧ:ММ»: 62 → «01:02», 1313 → «21:53». Время в разделе показывается только так. */
export const hm = (min: number) => {
  const total = Math.max(0, Math.round(min))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}
export const DEC = LOCALE === 'en' ? '.' : ','
export const mono = { fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' } as const

export type Tone = 'ok' | 'warn' | 'bad'

/** Та же шкала, что на странице аналитики: норма взята, почти взята, провалена. */
export function toneOf(pct: number): Tone {
  if (pct >= 1) return 'ok'
  if (pct >= 0.8) return 'warn'
  return 'bad'
}

export const TONE_COLOR: Record<Tone, string> = { ok: 'var(--green)', warn: 'var(--yellow)', bad: 'var(--red)' }
export const TONE_MARK: Record<Tone, string> = { ok: '✓', warn: '!', bad: '✕' }

/**
 * Полоса выполнения. Шкала до 125 %, риска на месте ста процентов:
 * иначе перевыполнение не отличить от ровно взятой нормы.
 */
export function Bar({ pct, tone, muted }: { pct: number; tone?: Tone; muted?: boolean }) {
  const tn = tone ?? toneOf(pct)
  const width = Math.max(0, Math.min(pct / 1.25, 1)) * 100
  return (
    <div style={{ position: 'relative', height: 6, borderRadius: 999, background: 'var(--surface2)', overflow: 'hidden' }}>
      <div style={{ position: 'absolute', inset: 0, width: `${width}%`, background: muted ? 'var(--border)' : TONE_COLOR[tn], borderRadius: 999 }} />
      <div style={{ position: 'absolute', top: 0, bottom: 0, left: '80%', width: 1, background: 'var(--border)' }} />
    </div>
  )
}

/** «Факт / план · %» — так показывается любой факт: без плана он не показывается. */
export function FactPlan({ fact, plan, format = n, idle, size = 12 }: {
  fact: number; plan: number; format?: (v: number) => string; idle?: boolean; size?: number
}) {
  const pct = plan > 0 ? fact / plan : 0
  const tn = toneOf(pct)
  return (
    <span style={{ ...mono, fontSize: size }}>
      <span style={{ color: 'var(--text)' }}>{format(fact)}</span>
      <span style={{ color: 'var(--text2)' }}> / {format(plan)}</span>
      {plan > 0 && <span style={{ color: idle ? 'var(--text2)' : TONE_COLOR[tn] }}> · {pctText(pct)}</span>}
    </span>
  )
}

/** Строка «факт из плана» с полосой: основной способ показать норму. */
export function Metric({ label, fact, plan, format = n, month, idle, note }: {
  label: string; fact: number; plan: number; format?: (v: number) => string
  month?: { fact: number; plan: number; label?: string }   // итог за месяц под полосой
  idle?: boolean; note?: string
}) {
  const pct = plan > 0 ? fact / plan : 0
  // Пока спрашивать не с чего — месяц только начался, неделя ещё идёт — норма не оценивается:
  // красный «✕ 0 %» в первый день месяца читался бы как провал.
  const off = idle || plan <= 0
  const tn = toneOf(pct)
  return (
    <div className="mt-2.5">
      <div className="text-xs" style={{ color: 'var(--text2)' }}>{label}</div>
      <div className="flex items-baseline gap-1.5 mb-1 flex-wrap">
        <b style={{ ...mono, fontSize: 19, color: off ? 'var(--text2)' : 'var(--text)' }}>{format(fact)}</b>
        {plan > 0 && <span className="text-xs" style={{ ...mono, color: 'var(--text2)' }}>/ {format(plan)}</span>}
        <span className="text-xs" style={{ ...mono, color: off ? 'var(--text2)' : TONE_COLOR[tn] }}>
          {off ? '—' : `${TONE_MARK[tn]} ${pctText(pct)}`}
        </span>
      </div>
      <Bar pct={off ? 0 : pct} tone={tn} muted={off} />
      {month && (
        <div className="text-[11px] mt-1" style={{ color: 'var(--text2)' }}>
          {month.label ?? t('за месяц')}{' '}
          <FactPlan fact={month.fact} plan={month.plan} format={format} idle={off} size={11} />
        </div>
      )}
      {note && <div className="text-[11px] mt-0.5" style={{ color: 'var(--text2)' }}>{note}</div>}
    </div>
  )
}

/** Плитка с одним числом: для блока хантера-эксперта. */
export function Tile({ label, value, plan, pct, note }: {
  label: string; value: string; plan?: string; pct?: number | null; note?: string
}) {
  const tn = pct === null || pct === undefined ? null : toneOf(pct)
  return (
    <div className="rounded-xl px-3 py-2.5" style={{ background: 'var(--surface2)', border: '1px solid var(--border)' }}>
      <div className="text-[11px]" style={{ color: 'var(--text2)' }}>{label}</div>
      <b style={{ ...mono, fontSize: 20, color: 'var(--text)' }}>{value}</b>
      {plan && (
        <div className="text-[11px]" style={{ ...mono, color: 'var(--text2)' }}>
          {tn && <span style={{ color: TONE_COLOR[tn] }}>{TONE_MARK[tn]} </span>}
          {plan}
          {tn && pct !== null && pct !== undefined && <span style={{ color: TONE_COLOR[tn] }}> · {pctText(pct)}</span>}
        </div>
      )}
      {note && <div className="text-[11px] mt-0.5" style={{ color: 'var(--text2)' }}>{note}</div>}
    </div>
  )
}

export function Section({ title, hint, right, children }: {
  title: string; hint?: string; right?: ReactNode; children: ReactNode
}) {
  return (
    <section className="mt-9">
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <h3 className="text-lg font-semibold" style={{ color: 'var(--text)' }}>{title}</h3>
        {right}
      </div>
      {hint && <p className="text-sm mt-1 mb-3" style={{ color: 'var(--text2)', maxWidth: 820 }}>{hint}</p>}
      {!hint && <div className="mb-3" />}
      {children}
    </section>
  )
}
