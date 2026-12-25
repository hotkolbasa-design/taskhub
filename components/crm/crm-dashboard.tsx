'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { OverviewView } from './overview-view'
import { PlanView } from './plan-view'
import { ChannelsView } from './channels-table'
import { HuntersV2 } from './hunters-v2'
import StudentsView from './students-view'
import { MonthsView } from './months-view'

// ─── Types ────────────────────────────────────────────────────────────────────

import type { MonthPlan, HunterStat, AdAutofillStatus, SpendManualMap } from '@/lib/crm/types'
import { useKeepInView } from '@/components/common/use-keep-in-view'
import { t, tc, plural, numericDate, INTL_LOCALE, LOCALE } from '@/lib/i18n'

type MonthOption = { key: string; label: string; future?: boolean }
type ValuesSet = { dayValues: number[]; weekValues: number[]; total: number }
type Milestone = { name: string; dayValues: number[]; weekValues: number[]; total: number }
type Spend = {
  spent: ValuesSet; impressions: ValuesSet; clicks: ValuesSet
  ctr: ValuesSet; costPerClick: ValuesSet; fbLeads: ValuesSet
  costPerLeadAnalytics: ValuesSet; budgetKzt: ValuesSet
  costPerLeadCrm: ValuesSet; costPerInterview?: ValuesSet; costPerClient: ValuesSet
  costPerClientKzt: ValuesSet; romi: ValuesSet
}
type SourceData = { source: string; milestones: Milestone[]; revenue?: ValuesSet; spend?: Spend }
type GroupSourceData = SourceData & { sources: string[] }
type MergedGroup = { name: string; sources: string[] }
type Pipeline = { name: string; stages: Milestone[] }
type DashData = {
  monthKey: string; days: string[]; daysIso: string[]; weeks: string[]; weekDays: string[][]
  frozen: boolean; excludedSources: string[]
  pipelines: Pipeline[]
  marketing: {
    summary: { totalLeads: number; totalSales: number; totalRevenue: number }
    sources: SourceData[]; overall: SourceData
    groups: GroupSourceData[]
    unlinked?: { source: string; spent: number }[]
  }
  prepay20?: Milestone
  prepay20Paid?: Milestone
  prepay20Waiting?: Milestone
  rateMap: Record<string, number>
  plan: MonthPlan
  hunters: HunterStat[]
  computedAt?: string
  spendManual?: SpendManualMap
  adAutofill?: AdAutofillStatus | null
}

// ─── CSS classes injected once on mount ──────────────────────────────────────

const CRM_STYLES = `
.crm-wrap{overflow-x:auto}
.crm-table{border-collapse:collapse;width:max-content}
.crm-lbl{position:sticky;left:0;z-index:1;background:var(--surface)}
.crm-head.crm-lbl{z-index:2}
.crm-cell{padding:9px 8px;font-size:13px;vertical-align:middle;text-align:center;border-bottom:1px solid var(--border);white-space:nowrap;overflow:hidden;font-weight:normal}
.crm-head{background:var(--surface);color:var(--text2);font-weight:500;font-size:12px;border-bottom:1px solid var(--border)}
.crm-col-label{width:240px;text-align:left;white-space:normal;border-right:1px solid var(--border);color:var(--text2);font-weight:500}
.crm-col-day{width:90px}
.crm-col-week{width:110px;border-left:2px solid var(--border)}
.crm-col-total{width:110px;border-left:2px solid var(--border);font-weight:600;background:rgba(255,255,255,0.018)}
.crm-head.crm-col-total{background:var(--surface)}
.crm-cv-row{font-size:11px;color:var(--text2);padding:4px 8px;background:rgba(255,255,255,0.01)}
.crm-lbl.crm-cv-row{background:var(--surface)}
.crm-cv-label{font-weight:600;text-transform:uppercase;letter-spacing:0.04em}
.crm-cv-label::before{content:"↳  "}
.crm-chip{display:inline-block;font-size:10px;padding:2px 7px;border-radius:999px;background:rgba(255,255,255,0.06);color:var(--text2)}
.crm-zero{color:var(--text2);font-weight:400}
.crm-sub-row{font-size:12px;padding-top:6px;padding-bottom:6px}
.crm-sub-row.crm-value,.crm-col-total.crm-sub-row{font-weight:500}
.crm-col-label.crm-sub-row{padding-left:22px;font-weight:400}
.crm-col-label.crm-sub-row::before{content:"↳ "}
.crm-value{color:var(--text);font-weight:600}
.crm-spend-head{padding:10px 6px 6px;font-size:11px;font-weight:600;color:var(--accent);text-transform:uppercase;letter-spacing:0.03em;border-top:2px solid var(--border);text-align:left;vertical-align:middle}
.crm-spend-filler{border-top:2px solid var(--border);border-bottom:none;text-align:left;padding:8px 10px 4px;vertical-align:middle}
.crm-week-sub{display:block;font-size:9px;color:var(--text2);font-weight:400;margin-top:2px;text-transform:uppercase;letter-spacing:0.02em}
.crm-week-ext{text-decoration:underline dotted;text-underline-offset:2px;cursor:help}
.crm-input{width:100%;font-size:12px;padding:4px;border:1px dashed var(--border);border-radius:6px;background:var(--surface2);text-align:center;color:var(--text);outline:none;-moz-appearance:textfield}
.crm-input:focus{border-color:var(--accent);background:var(--surface)}
.crm-input::-webkit-outer-spin-button,.crm-input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.crm-input.is-manual{border:1.5px solid var(--accent);background:color-mix(in srgb,var(--accent) 12%,var(--surface));font-weight:600}
.manual-dot{position:absolute;top:-3px;right:-3px;width:8px;height:8px;border-radius:50%;background:var(--accent);border:2px solid var(--surface)}
.spend-src{display:inline-flex;align-items:center;gap:7px;font-size:12px;color:var(--text2);text-transform:none;letter-spacing:0;font-weight:400}
.card-title-fill{background:var(--surface2);border-bottom:1px solid var(--border);padding:0 14px;text-align:left}
.strip{display:flex;align-items:flex-start;gap:10px;padding:10px 14px;border-radius:10px;border:1px solid var(--border);background:var(--surface);font-size:13px;margin-bottom:12px}
.strip .dot{margin-top:6px}
.strip>div{flex:1}
.strip-warn{border-color:color-mix(in srgb,var(--yellow) 45%,var(--border));background:color-mix(in srgb,var(--yellow) 7%,var(--surface))}
.strip-err{border-color:color-mix(in srgb,var(--red) 45%,var(--border));background:color-mix(in srgb,var(--red) 6%,var(--surface))}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;flex-shrink:0}
.dot-ok{background:var(--green)}.dot-warn{background:var(--yellow)}.dot-err{background:var(--red)}
.legend{display:flex;flex-wrap:wrap;gap:10px 28px;font-size:12px;color:var(--text2);margin:4px 2px 0}
.legend span.sw{display:inline-block;width:30px;height:18px;border-radius:5px;vertical-align:middle;margin-right:7px}
.sw-auto{border:1px dashed var(--border);background:var(--surface2)}
.sw-man{border:1.5px solid var(--accent);background:color-mix(in srgb,var(--accent) 12%,var(--surface));position:relative}
`

// ─── Helpers ─────────────────────────────────────────────────────────────────

function cv(next: number, prev: number): number | null {
  return prev ? Math.round((next / prev) * 1000) / 10 : null
}
function cvChip(c: number | null) {
  if (c === null) return null
  return <span className="crm-chip">{c}%</span>
}
function fmtMoney(v: number, unit: string) {
  if (v === 0) return '0' + unit
  if (unit.includes('₸')) return Math.round(v).toLocaleString(INTL_LOCALE) + unit
  if (Math.abs(v) < 0.01) return '<0.01' + unit
  if (Math.abs(v) < 1) return (Math.round(v * 100) / 100).toLocaleString(INTL_LOCALE) + unit
  return (Math.round(v * 10) / 10).toLocaleString(INTL_LOCALE) + unit
}
function fmtPct(v: number) {
  return (Math.round(v * 10) / 10) + '%'
}

// ─── MonthDropdown ───────────────────────────────────────────────────────────

function MonthDropdown({ months, value, onChange }: {
  months: MonthOption[]; value: string; onChange: (k: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ top: 0, left: 0, width: 0 })
  const btnRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  useKeepInView(open, menuRef, btnRef)
  const cur = months.find(m => m.key === value)

  useEffect(() => {
    if (!open) return
    const out = (e: MouseEvent) => {
      const t = e.target as Node
      if (btnRef.current?.contains(t) || menuRef.current?.contains(t)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', out)
    return () => document.removeEventListener('mousedown', out)
  }, [open])

  function toggle() {
    if (btnRef.current) {
      const r = btnRef.current.getBoundingClientRect()
      setPos({ top: r.bottom + 4, left: r.left, width: r.width })
    }
    setOpen(o => !o)
  }

  return (
    <>
      <button ref={btnRef} onClick={toggle}
        className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm"
        style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', cursor: 'pointer', minWidth: 180 }}
      >
        <span className="flex-1 text-left capitalize">{cur?.label ?? '—'}</span>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
          <path d="M3 4.5l3 3 3-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </button>
      {open && createPortal(
        <div ref={menuRef} className="py-1 rounded-xl overflow-y-auto"
          style={{ position: 'fixed', top: pos.top, left: pos.left, width: pos.width, maxHeight: 320, zIndex: 9999, background: 'var(--surface2)', border: '1px solid var(--border)', boxShadow: '0 8px 24px rgba(0,0,0,0.4)', animation: 'dropdownIn 0.12s ease-out' }}
        >
          {months.map(m => (
            <button key={m.key} onClick={() => { onChange(m.key); setOpen(false) }}
              className="w-full flex items-center justify-between px-3 py-2 text-sm text-left capitalize"
              style={{ background: m.key === value ? 'rgba(124,92,246,0.1)' : 'transparent', color: m.key === value ? 'var(--accent)' : 'var(--text)', cursor: 'pointer' }}
              onMouseEnter={e => { if (m.key !== value) e.currentTarget.style.background = 'rgba(255,255,255,0.05)' }}
              onMouseLeave={e => { if (m.key !== value) e.currentTarget.style.background = 'transparent' }}
            >
              {m.label}
              {m.key === value && (
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                  <path d="M2 6l3 3 5-5" stroke="var(--accent)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              )}
            </button>
          ))}
        </div>,
        document.body
      )}
    </>
  )
}

// ─── SourceModal ─────────────────────────────────────────────────────────────

function SourceModal({ sources, excluded, onChange, onClose }: {
  sources: string[]; excluded: Set<string>
  onChange: (src: string, checked: boolean) => void
  onClose: () => void
}) {
  function setAll(val: boolean) {
    sources.forEach(s => onChange(s, val))
  }
  return createPortal(
    <div className="fixed inset-0 flex items-center justify-center" style={{ zIndex: 9999, background: 'rgba(0,0,0,0.6)' }}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="w-full max-w-lg rounded-2xl flex flex-col" style={{ background: 'var(--surface)', border: '1px solid var(--border)', maxHeight: '80vh', boxShadow: '0 12px 40px rgba(0,0,0,0.5)' }}>
        <div className="flex items-center justify-between px-5 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
          <h3 className="text-base font-semibold" style={{ color: 'var(--text)' }}>{tc('crm', 'Источники')}</h3>
          <button onClick={onClose} style={{ color: 'var(--text2)', cursor: 'pointer' }}
            onMouseEnter={e => (e.currentTarget.style.color = 'var(--text)')}
            onMouseLeave={e => (e.currentTarget.style.color = 'var(--text2)')}
          >
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <path d="M4.5 4.5l9 9M13.5 4.5l-9 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
          </button>
        </div>
        <div className="flex gap-4 px-5 pt-3 pb-1">
          <button onClick={() => setAll(true)} className="text-xs" style={{ color: 'var(--accent)', cursor: 'pointer' }}>{t('Выбрать все')}</button>
          <button onClick={() => setAll(false)} className="text-xs" style={{ color: 'var(--text2)', cursor: 'pointer' }}>{t('Снять все')}</button>
        </div>
        <div className="overflow-y-auto px-5 pb-5 flex flex-col">
          {sources.map(src => (
            <label key={src} className="flex items-center gap-3 py-3 cursor-pointer text-sm" style={{ borderBottom: '1px solid var(--border)', color: 'var(--text)' }}>
              <input type="checkbox" checked={!excluded.has(src)} onChange={e => onChange(src, e.target.checked)}
                style={{ accentColor: 'var(--accent)', width: 15, height: 15, cursor: 'pointer', flexShrink: 0 }} />
              {src}
            </label>
          ))}
        </div>
      </div>
    </div>,
    document.body
  )
}

// ─── Table row helpers (native HTML table elements) ───────────────────────────

const WEEKDAYS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс']

// "2026-12-05" → "сб"
function weekdayShort(iso: string | undefined): string {
  if (!iso) return ''
  const [y, m, d] = iso.split('-').map(Number)
  return t(WEEKDAYS[(new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7])
}

const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']

// Крайняя неделя идёт целиком и захватывает дни соседнего месяца: подпись говорит, сколько их
function weekExtra(week: string[], daysIso: string[]): { note: string; tip: string } | null {
  const own = new Set(daysIso)
  const foreign = week.filter(d => !own.has(d))
  if (!foreign.length) return null
  const n = foreign.length
  const dates = foreign.map(d => `${d.slice(8, 10)}.${d.slice(5, 7)}`).join(', ')
  return {
    note: t('вкл. {n} {days} {month}', { n, days: plural(n, 'день', 'дня', 'дней'), month: t(MONTHS_GEN[Number(foreign[0].slice(5, 7)) - 1]) }),
    tip: t('Неделя целиком, с днями соседнего месяца: {dates}. Итог, план и прогноз месяца считают только его дни', { dates }),
  }
}

function HeadRow({ data }: { data: DashData }) {
  return (
    <tr>
      <th className="crm-cell crm-col-label crm-head crm-lbl" />
      {data.days.map((d, i) => (
        <th key={d} className="crm-cell crm-head crm-col-day">
          <span>{d}</span>
          <span className="crm-week-sub">{weekdayShort(data.daysIso?.[i])}</span>
        </th>
      ))}
      {data.weeks.map((w, i) => {
        const extra = weekExtra(data.weekDays?.[i] ?? [], data.daysIso)
        return (
          <th key={w} className="crm-cell crm-head crm-col-week" title={extra?.tip ?? t('Неделя — с субботы по пятницу: заявки выходных разбирают в понедельник, поэтому они в одной неделе с ним')}>
            <span>{w}</span>
            {extra
              ? <span className="crm-week-sub crm-week-ext">{extra.note}</span>
              : <span className="crm-week-sub">{tc('crm', 'неделя')}</span>}
          </th>
        )
      })}
      <th className="crm-cell crm-head crm-col-total">{tc('crm', 'Итог')}</th>
    </tr>
  )
}

function DataRow({ name, dayValues, weekValues, total, extra }: {
  name: React.ReactNode; dayValues: number[]; weekValues: number[]; total: number; extra?: string
}) {
  const cls = (v: number, add = '') => `crm-cell ${add} ${v === 0 ? 'crm-zero' : 'crm-value'}`
  return (
    <tr>
      <td className={`crm-cell crm-col-label crm-lbl ${extra || ''}`}>{name}</td>
      {dayValues.map((v, i) => <td key={i} className={cls(v, `crm-col-day ${extra || ''}`)}>{v}</td>)}
      {weekValues.map((v, i) => <td key={i} className={cls(v, `crm-col-week ${extra || ''}`)}>{v}</td>)}
      <td className={`crm-cell crm-col-total ${total === 0 ? 'crm-zero' : ''} ${extra || ''}`}>{total}</td>
    </tr>
  )
}

// Строки из журнала лидов считаются не так, как показывает Битрикс, — поясняем прямо в таблице
const LEAD_ROW_HINTS: Record<string, string> = {
  'Новая заявка (WhatsApp)': 'Уникальные лиды, а не события: повторный заход одного лида не удваивает цифру. Заявка — только вход из начала воронки: новая карточка, «Новое обращение», «Новый лид». Не считаются возврат из «Базы» и других статусов, новая карточка от звонка хантера по старой карточке из «Базы» и лиды, которых после заявки увели в «Перенести в зачисление».',
  'Новая заявка (Instagram)': 'Уникальные лиды, а не события: повторный заход одного лида не удваивает цифру. Заявка — только вход из начала воронки: новая карточка, «Новое обращение», «Новый лид». Не считаются возврат из «Базы» и других статусов, новая карточка от звонка хантера по старой карточке из «Базы» и лиды, которых после заявки увели в «Перенести в зачисление».',
  'Собеседование назначено': 'Уникальные лиды, а не события: повторный заход одного лида не удваивает цифру.',
}

function MilestoneLabel({ name }: { name: string }) {
  const hint = LEAD_ROW_HINTS[name]
  if (!hint) return <>{t(name)}</>
  return (
    <span title={t(hint)} style={{ borderBottom: '1px dotted var(--text2)', cursor: 'help' }}>{t(name)}</span>
  )
}

// ─── Предоплаты и оплаты ──────────────────────────────────────────────────────

// Предоплаты 3 тыс, 20 тыс и полные оплаты в одной таблице (замечания 128–129, 23.12.2026). 3 тыс и полные оплаты —
// строки общей ★-таблицы, не пересчёт. Предоплаты 20 тыс в снимках до декабря 2026 нет — тогда и стадии не было, нули
// Под бронью 20 тыс — что с ней стало (замечание 130, 25.12.2026): обе строки по дню брони, в сумме дают её строку
const PAY_ROWS: { label: string; hint: string; pick: (d: DashData) => Milestone | undefined; sub?: boolean }[] = [
  {
    label: 'Предоплата 3 тыс получена',
    hint: 'То же, что строка «Предоплата получена» в общей таблице выше: стадия «Предоплата получена» воронки «Собеседование», сделка один раз за месяц.',
    pick: d => d.marketing.overall.milestones.find(m => m.name === 'Предоплата получена'),
  },
  {
    label: 'Предоплата 20 тыс получена',
    hint: 'Бронь места с 3-й четверти: 3 тыс + 17 тыс. Сделки воронки «Продажи», вошедшие в стадию брони 20 тыс: сейчас «3 чт +20+++++++++», до 25.12.2026 — «3чтв 20К++++», до 21.12 — «3 чтв 20К». Сделка считается один раз за месяц, в день первого входа: перенос из старой стадии брони в новую второй раз не считается. Сделки, оплатившие 20 тыс в стадии «3 чтв» 8–11 декабря, попали сюда 21.12, в день переноса.',
    pick: d => d.prepay20,
  },
  {
    label: 'из них полная оплата есть',
    hint: 'Брони 20 тыс из строки выше, которые уже дошли до «Полная оплата есть» (в любой день после брони). Стоят в день брони, поэтому вместе со строкой «ждём» дают строку 20 тыс. В строке «Полная оплата есть» эти же сделки стоят в день оплаты.',
    pick: d => d.prepay20Paid,
    sub: true,
  },
  {
    label: 'из них ждём полную оплату',
    hint: 'Брони 20 тыс из строки выше, у которых полной оплаты ещё нет. Стоят в день брони.',
    pick: d => d.prepay20Waiting,
    sub: true,
  },
  {
    label: 'Полная оплата есть',
    hint: 'То же, что строка «Полная оплата есть» в общей таблице выше: стадия воронки «Продажи», сделка один раз за месяц.',
    pick: d => d.marketing.overall.milestones.find(m => m.name === 'Полная оплата есть'),
  },
]

function PaymentsCard({ data }: { data: DashData }) {
  const zero = (n: number) => Array.from({ length: n }, () => 0)
  return (
    <Card data={data} header={<span style={{ color: 'var(--text)' }}>{t('Предоплаты и полные оплаты')}</span>}>
      {PAY_ROWS.map(r => {
        const m = r.pick(data)
        return (
          <DataRow key={r.label} extra={r.sub ? 'crm-sub-row' : undefined}
            name={<span title={t(r.hint)} style={{ borderBottom: '1px dotted var(--text2)', cursor: 'help' }}>{t(r.label)}</span>}
            dayValues={m?.dayValues ?? zero(data.days.length)} weekValues={m?.weekValues ?? zero(data.weeks.length)} total={m?.total ?? 0} />
        )
      })}
    </Card>
  )
}

function CvRow({ a, b }: { a: Milestone; b: Milestone }) {
  return (
    <tr>
      <td className="crm-cell crm-col-label crm-cv-row crm-cv-label crm-lbl">CV</td>
      {a.dayValues.map((v, i) => (
        <td key={i} className="crm-cell crm-cv-row crm-col-day">{cvChip(cv(b.dayValues[i], v))}</td>
      ))}
      {a.weekValues.map((v, i) => (
        <td key={i} className="crm-cell crm-cv-row crm-col-week">{cvChip(cv(b.weekValues[i], v))}</td>
      ))}
      <td className="crm-cell crm-cv-row crm-col-total">{cvChip(cv(b.total, a.total))}</td>
    </tr>
  )
}

function MoneyRow({ label, v }: { label: string; v: ValuesSet }) {
  const fmt = (x: number) => x ? `${Math.round(x).toLocaleString(INTL_LOCALE)} ₸` : '0'
  return (
    <tr>
      <td className="crm-cell crm-col-label crm-lbl">{label}</td>
      {v.dayValues.map((x, i) => (
        <td key={i} className={`crm-cell crm-col-day ${x === 0 ? 'crm-zero' : 'crm-value'}`}>{fmt(x)}</td>
      ))}
      {v.weekValues.map((x, i) => (
        <td key={i} className={`crm-cell crm-col-week ${x === 0 ? 'crm-zero' : 'crm-value'}`}>{fmt(x)}</td>
      ))}
      <td className="crm-cell crm-col-total">{Math.round(v.total).toLocaleString(INTL_LOCALE)} ₸</td>
    </tr>
  )
}

function ComputedRow({ label, v, fmt }: { label: string; v?: ValuesSet; fmt: (n: number) => string }) {
  // Данные месяца лежат в кэше несколько минут. Сразу после выкатки новой метрики
  // оттуда приходит ответ без неё — без этой проверки вся вкладка падала на undefined
  if (!v?.dayValues) return null
  return (
    <tr>
      <td className="crm-cell crm-col-label crm-cv-row crm-lbl">{label}</td>
      {v.dayValues.map((x, i) => <td key={i} className="crm-cell crm-cv-row crm-col-day">{fmt(x)}</td>)}
      {v.weekValues.map((x, i) => <td key={i} className="crm-cell crm-cv-row crm-col-week">{fmt(x)}</td>)}
      <td className="crm-cell crm-cv-row crm-col-total">{fmt(v.total)}</td>
    </tr>
  )
}

// ─── SpendInput ───────────────────────────────────────────────────────────────

/*
 * manual — поле внесено вручную (пометка «вручную» в листе): автозаполнение его не трогает.
 * allowEmpty — у каналов автозаполнения стёртое ручное поле уходит как null и снова ведётся само;
 * без него (курс, прочие каналы) пустое поле — это 0, как раньше.
 */
function SpendInput({ initialValue, onSave, suffix, manual = false, title, allowEmpty }: {
  initialValue: number; onSave: (v: number | null) => void; suffix?: string
  manual?: boolean; title?: string; allowEmpty?: boolean
}) {
  const shown = (v: number, m: boolean) => (v > 0 || m ? String(v) : '')
  const [val, setVal] = useState(shown(initialValue, manual))
  // Пометка сразу после сохранения, до перезагрузки данных; новые данные с сервера её сбрасывают
  const [override, setOverride] = useState<boolean | null>(null)
  const isManual = override ?? manual
  const focusedRef = useRef(false)

  // Sync from server only when not focused — using ref avoids triggering on blur before save completes
  useEffect(() => {
    if (focusedRef.current) return
    setVal(shown(initialValue, manual))
    setOverride(null)
  }, [initialValue, manual])

  return (
    <div style={{ position: 'relative', width: '100%' }}>
      <input type="number" value={val} placeholder="0" title={title}
        onChange={e => setVal(e.target.value)}
        onFocus={() => { focusedRef.current = true }}
        // Только изменённое: сохранение помечает поле «вручную», и автозаполнение рекламы
        // перестаёт его обновлять — простой клик по ячейке не должен её «замораживать»
        onBlur={() => {
          focusedRef.current = false
          if (val.trim() === '') {
            if (allowEmpty) {
              if (isManual) { setOverride(false); onSave(null) }
              else setVal(shown(initialValue, false))
            } else if (initialValue) onSave(0)
            return
          }
          const next = Number(val) || 0
          if (Math.abs(next - (initialValue || 0)) > 1e-9) {
            if (allowEmpty) setOverride(true)
            onSave(next)
          }
        }}
        className={'crm-input' + (isManual ? ' is-manual' : '')}
        style={{ WebkitAppearance: 'none', MozAppearance: 'textfield', paddingRight: suffix ? 20 : undefined } as React.CSSProperties}
      />
      {suffix && (
        <span style={{ position: 'absolute', right: 5, top: '50%', transform: 'translateY(-50%)', fontSize: 10, fontWeight: 700, color: 'var(--text2)', pointerEvents: 'none', lineHeight: 1 }}>
          {suffix}
        </span>
      )}
      {isManual && <span className="manual-dot" />}
    </div>
  )
}

// ─── Автозаполнение расходов рекламы ─────────────────────────────────────────

// Первый день автозаполнения — как AUTOFILL_START в lib/crm/ad-autofill.ts (серверный модуль, сюда не импортируется)
const AUTOFILL_FROM = '2026-12-01'
type AutoPlatform = 'google' | 'meta'
const PLATFORM_NAME: Record<AutoPlatform, string> = { google: 'Google Ads', meta: 'Meta' }

function autofillShown(data: DashData): boolean {
  return !!data.adAutofill && !data.frozen && data.monthKey >= AUTOFILL_FROM.slice(0, 7)
}

function autoPlatform(data: DashData, source: string): AutoPlatform | null {
  if (!autofillShown(data)) return null
  const s = data.adAutofill!.sources
  if (s.google.includes(source)) return 'google'
  if (s.meta.includes(source)) return 'meta'
  return null
}

function almatyNow(): { date: string; time: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Almaty', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map(x => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }
}

function almatyAt(iso: string): { date: string; time: string } {
  const d = new Date(new Date(iso).getTime() + 5 * 3600_000)  // Алматы — UTC+5 круглый год
  return { date: d.toISOString().slice(0, 10), time: d.toISOString().slice(11, 16) }
}

function addDayIso(iso: string, n: number): string {
  const d = new Date(iso + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

// «09.12» — в английском «Dec 9»
function fmtDay(iso: string): string {
  return numericDate(`${iso.slice(8)}.${iso.slice(5, 7)}`, new Date(iso + 'T00:00:00Z'), false, true)
}

// «08–09.12», «30.11–01.12»; в английском «Dec 8–9»
function fmtRange(a: string, b: string): string {
  if (a >= b) return fmtDay(a)
  const sameMonth = a.slice(0, 7) === b.slice(0, 7)
  if (LOCALE === 'en') return sameMonth ? `${fmtDay(a)}–${Number(b.slice(8))}` : `${fmtDay(a)} – ${fmtDay(b)}`
  return sameMonth ? `${a.slice(8)}–${fmtDay(b)}` : `${fmtDay(a)}–${fmtDay(b)}`
}

// Дни подряд сжимаются в диапазон: «08–09.12, 11.12»
function fmtDays(days: string[]): string {
  const sorted = [...new Set(days)].sort()
  const runs: [string, string][] = []
  for (const d of sorted) {
    const last = runs[runs.length - 1]
    if (last && addDayIso(last[1], 1) === d) last[1] = d
    else runs.push([d, d])
  }
  return runs.map(([a, b]) => fmtRange(a, b)).join(', ')
}

const fmtUsd = (n: number) => '$' + n.toLocaleString(INTL_LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 })

type Strip = { kind: 'ok' | 'warn' | 'err'; head: string; body: string; title?: string }

/*
 * Полоса над карточками «Маркетинга»: откуда цифры расходов и когда обновлялись. Зелёная — только когда
 * всё в порядке; красная — выгрузка не прочиталась или отстала, прогон не запускался; жёлтая — деньги
 * кампании мимо каналов, нет курса Нацбанка. Вид и тексты — по утверждённому макету автозаполнения.
 */
function autofillStrips(data: DashData): Strip[] {
  const st = data.adAutofill
  if (!st || !autofillShown(data)) return []
  const now = almatyNow()
  if (data.monthKey !== now.date.slice(0, 7) && data.monthKey !== st.to.slice(0, 7)) return []

  const at = almatyAt(st.at)
  const when = t('{d} в {time}', { d: fmtDay(at.date), time: at.time })
  const kept = t('Уже внесённые цифры не тронуты.')
  const err: Strip[] = []
  const warn: Strip[] = []

  const readErr = (p: AutoPlatform) => st.errors.find(e => p === 'google'
    ? /^(Google Ads:|Выгрузка Google Ads)/.test(e) : /^(Meta:|Выгрузка Meta)/.test(e))
  const bad = (p: AutoPlatform) => !!readErr(p) || !st[p] || st[p]!.to < st.to
  for (const p of ['meta', 'google'] as AutoPlatform[]) {
    if (!bad(p)) continue
    const other = p === 'meta'
      ? (bad('google') ? '' : ' ' + t('Google обновлён.'))
      : (bad('meta') ? '' : ' ' + t('Meta обновлена.'))
    const e = readErr(p)
    const range = st[p]
    if (e) {
      err.push({
        kind: 'err', title: e,
        head: p === 'meta' ? t('Выгрузка Meta не прочиталась') : t('Выгрузка Google Ads не прочиталась'),
        body: ' — ' + (p === 'meta' ? t('каналы Meta сегодня не обновлены.') : t('канал Google сегодня не обновлён.')) + other + ' ' + kept,
      })
    } else if (range) {
      const days = fmtRange(addDayIso(range.to, 1), st.to)
      err.push({
        kind: 'err',
        head: p === 'meta' ? t('Выгрузка Meta не обновилась:') : t('Выгрузка Google Ads не обновилась:'),
        body: ' ' + (p === 'meta'
          ? t('последние данные за {last}, поэтому {days} у каналов Meta не заполнены.', { last: fmtDay(range.to), days })
          : t('последние данные за {last}, поэтому {days} у канала Google не заполнены.', { last: fmtDay(range.to), days }))
          + other + ' ' + kept,
      })
    } else {
      err.push({
        kind: 'err',
        head: p === 'meta' ? t('Выгрузка Meta не обновилась:') : t('Выгрузка Google Ads не обновилась:'),
        body: ' ' + (p === 'meta'
          ? t('данных по {to} в ней нет, поэтому каналы Meta не заполнены.', { to: fmtDay(st.to) })
          : t('данных по {to} в ней нет, поэтому канал Google не заполнен.', { to: fmtDay(st.to) }))
          + other + ' ' + kept,
      })
    }
  }

  if (at.date < now.date && now.time >= '10:05') {
    err.push({
      kind: 'err',
      head: t('Автозаполнение сегодня не запускалось:'),
      body: ' ' + t('последнее обновление — {when}, данные по {to} включительно.', { when, to: fmtDay(st.to) }) + ' ' + kept,
    })
  }

  // Расход на источник, у которого в месяце нет заявок: карточки у него нет, деньги видны только в общей
  const lost = data.marketing.unlinked ?? []
  if (lost.length) {
    const money = fmtUsd(lost.reduce((n, u) => n + u.spent, 0))
    const shown = lost.slice(0, 3).map(u => `${u.source} — ${fmtUsd(u.spent)}`).join('; ')
    const more = lost.length > 3 ? '; ' + t('и ещё {n}', { n: lost.length - 3 }) : ''
    warn.push({
      kind: 'warn',
      title: lost.map(u => `${u.source} — ${fmtUsd(u.spent)}`).join('\n'),
      head: t('Расход {money} не привязан к источникам заявок', { money }),
      body: ' — ' + shown + more + '. ' + t('По этим ссылкам в месяце ещё не было заявок. В общей карточке деньги учтены, карточка источника появится с первой заявкой.'),
    })
  }

  const noRate = st.rateFailed.filter(d => d.startsWith(data.monthKey))
  if (noRate.length) {
    warn.push({
      kind: 'warn',
      head: t('Курс Нацбанка за {days} не получен', { days: fmtDays(noRate) }),
      body: ' — ' + t('в расчётах пока рыночный курс, завтра утром автозаполнение попробует ещё раз.'),
    })
  }

  if (err.length || warn.length) return [...err, ...warn]
  return [{
    kind: 'ok',
    head: t('Расходы рекламы заполняются сами'),
    body: ' ' + t('из Google Ads и Meta каждый день в 09:00. Последнее обновление — {when}, данные по {to} включительно; сегодняшние появятся завтра утром.', { when, to: fmtDay(st.to) }),
  }]
}

function AutofillStatus({ data }: { data: DashData }) {
  if (!autofillShown(data)) return null
  const strips = autofillStrips(data)
  return (
    <div className="mb-4">
      {strips.map((s, i) => (
        <div key={i} className={`strip strip-${s.kind}`} title={s.title}>
          <span className={`dot dot-${s.kind}`} />
          <div><b>{s.head}</b>{s.body}</div>
        </div>
      ))}
      <div className="legend">
        <span><span className="sw sw-auto" />{t('заполнено само из кабинета — можно поправить, тогда станет ручным')}</span>
        <span><span className="sw sw-man" />{t('внесено вручную — автозаполнение это поле не меняет')}</span>
        <span>{t('серый 0 — расхода в этот день не было или день ещё не закончился')}</span>
      </div>
    </div>
  )
}

// ─── SpendSection ─────────────────────────────────────────────────────────────


function SpendSection({ src, spend, daysIso, data, editable, onSave, note }: {
  src: string; spend: Spend; daysIso: string[]; data: DashData; editable: boolean; note?: string
  onSave: (dateIso: string, source: string, field: string, value: number | null) => void
}) {
  const platform = editable ? autoPlatform(data, src) : null

  function editRow(label: string, field: string, v: ValuesSet, currency?: '$') {
    const fmt = (n: number) => {
      if (n === 0) return '0'
      if (currency === '$') {
        return (Math.round(n * 100) / 100).toLocaleString(INTL_LOCALE, { maximumFractionDigits: 2 }) + ' $'
      }
      return Math.round(n).toLocaleString(INTL_LOCALE)
    }
    const cellCls = (n: number, col: string) => `crm-cell ${col} ${n === 0 ? 'crm-zero' : 'crm-value'}`

    if (!editable) {
      return (
        <tr>
          <td className="crm-cell crm-col-label crm-lbl">{label}</td>
          {v.dayValues.map((x, i) => <td key={i} className={cellCls(x, 'crm-col-day')}>{fmt(x)}</td>)}
          {v.weekValues.map((x, i) => <td key={i} className={cellCls(x, 'crm-col-week')}>{fmt(x)}</td>)}
          <td className={`crm-cell crm-col-total ${v.total === 0 ? 'crm-zero' : ''}`}>{fmt(v.total)}</td>
        </tr>
      )
    }
    return (
      <tr>
        <td className="crm-cell crm-col-label crm-lbl">{label}</td>
        {v.dayValues.map((x, i) => {
          const d = daysIso[i]
          const manual = !!platform && !!data.spendManual?.[`${d}|${src}`]?.some(f => f === field)
          const filled = !!platform && d >= AUTOFILL_FROM && d <= (data.adAutofill?.to ?? '')
          const title = manual
            ? t('Внесено вручную — автозаполнение это поле не меняет. Сотрите число, чтобы поле снова заполнялось само.')
            : filled ? t('Заполнено само из {platform}. Поправите — станет ручным', { platform: PLATFORM_NAME[platform!] }) : undefined
          return (
            <td key={i} className="crm-cell crm-col-day" style={{ padding: '4px 6px' }}>
              <SpendInput initialValue={x} onSave={val => onSave(d, src, field, val)} suffix={currency}
                manual={manual} title={title} allowEmpty={!!platform} />
            </td>
          )
        })}
        {v.weekValues.map((x, i) => <td key={i} className={cellCls(x, 'crm-col-week')}>{fmt(x)}</td>)}
        <td className={`crm-cell crm-col-total ${v.total === 0 ? 'crm-zero' : ''}`}>{fmt(v.total)}</td>
      </tr>
    )
  }

  const fillerColSpan = data.days.length + data.weeks.length + 1
  const manualCount = platform ? daysIso.reduce((n, d) => n + (data.spendManual?.[`${d}|${src}`]?.length ?? 0), 0) : 0
  const platformName = platform ? PLATFORM_NAME[platform] : ''

  return (
    <>
      <tr>
        <td className="crm-cell crm-col-label crm-spend-head crm-lbl">{t('Маркетинговые расходы')}</td>
        <td className="crm-spend-filler" colSpan={fillerColSpan}>
          {platform && (
            <span className="spend-src">
              <span className="dot dot-ok" />
              {manualCount
                ? t('Заполняется само из {platform} · вручную: {n} {fields}', { platform: platformName, n: manualCount, fields: plural(manualCount, 'поле', 'поля', 'полей', 'crm') })
                : t('Заполняется само из {platform} · вручную ничего не внесено', { platform: platformName })}
            </span>
          )}
          {!platform && note && <span className="spend-src">{note}</span>}
        </td>
      </tr>
      {editRow(t('Потрачено, $'), 'spent', spend.spent, '$')}
      {editRow(tc('crm', 'Показы'), 'impressions', spend.impressions)}
      {editRow(tc('crm', 'Клики'), 'clicks', spend.clicks)}
      <ComputedRow label="CTR, %" v={spend.ctr} fmt={fmtPct} />
      <ComputedRow label={t('Стоимость клика, $')} v={spend.costPerClick} fmt={v => fmtMoney(v, '$')} />
      {editRow(t('Лиды (кабинет)'), 'fbLeads', spend.fbLeads)}
      <ComputedRow label={t('Стоимость лида (аналитика), $')} v={spend.costPerLeadAnalytics} fmt={v => fmtMoney(v, '$')} />
      <ComputedRow label={t('Бюджет на продвижение, тнг')} v={spend.budgetKzt} fmt={v => fmtMoney(v, ' ₸')} />
      <ComputedRow label={t('Цена лида, $')} v={spend.costPerLeadCrm} fmt={v => fmtMoney(v, '$')} />
      <ComputedRow label={t('Цена собеседования, $')} v={spend.costPerInterview} fmt={v => fmtMoney(v, '$')} />
      <ComputedRow label={t('Цена клиента, $')} v={spend.costPerClient} fmt={v => fmtMoney(v, '$')} />
      <ComputedRow label={t('Цена клиента, тнг')} v={spend.costPerClientKzt} fmt={v => fmtMoney(v, ' ₸')} />
      <ComputedRow label="ROMI, %" v={spend.romi} fmt={fmtPct} />
    </>
  )
}

// ─── RateSection ─────────────────────────────────────────────────────────────

function RateSection({ data, onSaveRate }: {
  data: DashData
  onSaveRate: (dateIso: string, rate: number) => void
}) {
  const weekAverages = (data.weekDays ?? []).map(wDays => {
    const rates = wDays.map(d => data.rateMap?.[d] ?? 0).filter(r => r > 0)
    return rates.length ? Math.round(rates.reduce((s, r) => s + r, 0) / rates.length) : 0
  })
  const allRates = data.daysIso.map(d => data.rateMap?.[d] ?? 0).filter(r => r > 0)
  const avgTotal = allRates.length ? Math.round(allRates.reduce((s, r) => s + r, 0) / allRates.length) : 0

  return (
    <Card data={data} headerRight={autofillShown(data) && (
      <span className="spend-src"><span className="dot dot-ok" />{t('Курс Нацбанка РК · заполняется сам каждый день')}</span>
    )} header={
      <span className="flex items-center gap-2" style={{ color: 'var(--text2)' }}>
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
          <path d="M2 4h10M2 7h6M2 10h4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
          <path d="M10 8l1.5 1.5L13 8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/>
          <path d="M11.5 9.5V6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
        </svg>
        {t('Курс USD / KZT')}
      </span>
    }>
      <tr>
        <td className="crm-cell crm-col-label crm-lbl" style={{ color: 'var(--text2)', fontWeight: 500 }}>{t('₸ за 1$')}</td>
        {data.daysIso.map((d, i) => (
          <td key={i} className="crm-cell crm-col-day" style={{ padding: '4px 6px' }}>
            <SpendInput initialValue={data.rateMap?.[d] ?? 0} onSave={v => onSaveRate(d, v ?? 0)} suffix="₸" />
          </td>
        ))}
        {weekAverages.map((avg, wi) => (
          <td key={wi} className={`crm-cell crm-col-week ${avg === 0 ? 'crm-zero' : 'crm-value'}`}>
            {avg > 0 ? `~${avg}` : '—'}
          </td>
        ))}
        <td className={`crm-cell crm-col-total ${avgTotal === 0 ? 'crm-zero' : ''}`}>
          {avgTotal > 0 ? `~${avgTotal}` : '—'}
        </td>
      </tr>
    </Card>
  )
}

// ─── Card shell ───────────────────────────────────────────────────────────────

function Card({ header, headerRight, data, children }: {
  header: React.ReactNode; headerRight?: React.ReactNode; data: DashData; children: React.ReactNode
}) {
  /*
   * Sticky works on <td> in <tbody> (proven — all td.crm-lbl row labels stick).
   * It does NOT work on <th> in <thead> in browsers — thead has special layout.
   * Fix: no <thead> at all. Card title = first <td> row in <tbody>.
   * Same mechanism as every other sticky label cell in the table.
   */
  const fillerColSpan = data.days.length + data.weeks.length + 1
  return (
    <div className="rounded-xl mb-5" style={{ border: '1px solid var(--border)', background: 'var(--surface)', minWidth: 'max-content' }}>
      <table className="crm-table">
        <tbody>
          {/* Card title: sticky td stays 240px wide (doesn't expand column).
              Content in absolute div so column widths stay uniform across all cards. */}
          <tr>
            <td
              className="crm-lbl"
              style={{
                height: 44,
                background: 'var(--surface2)',
                borderBottom: '1px solid var(--border)',
                zIndex: 4,
              }}
            >
              <div style={{
                position: 'absolute',
                left: 0,
                top: 0,
                bottom: 0,
                display: 'flex',
                alignItems: 'center',
                padding: '0 20px',
                fontSize: 14,
                fontWeight: 600,
                whiteSpace: 'nowrap',
                background: 'var(--surface2)',
              }}>
                {header}
              </div>
            </td>
            <td colSpan={fillerColSpan} className="card-title-fill">{headerRight}</td>
          </tr>
          {/* Column headers (dates / weeks) — also in tbody, order preserved */}
          <HeadRow data={data} />
          {children}
        </tbody>
      </table>
    </div>
  )
}

// ─── PipelineCard ─────────────────────────────────────────────────────────────

const PIPELINE_COLORS = ['var(--accent)', 'var(--green)', 'var(--yellow)', 'var(--red)']

function PipelineCard({ p, data, idx }: { p: Pipeline; data: DashData; idx: number }) {
  const color = PIPELINE_COLORS[idx % PIPELINE_COLORS.length]
  return (
    <Card data={data} header={
      <span className="flex items-center gap-2">
        <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color }} />
        <span style={{ color: 'var(--text)' }}>{t(p.name)}</span>
      </span>
    }>
      {p.stages.map(s => (
        <DataRow key={s.name} name={t(s.name)} dayValues={s.dayValues} weekValues={s.weekValues} total={s.total} />
      ))}
    </Card>
  )
}

// ─── SourceCard ───────────────────────────────────────────────────────────────

function SourceCard({ src, data, editable, onSave, overall, hideSpend }: {
  src: SourceData; data: DashData; editable: boolean; overall?: boolean; hideSpend?: boolean
  onSave: (dateIso: string, source: string, field: string, value: number | null) => void
}) {
  return (
    <Card data={data} header={
      <span style={{ color: overall ? 'var(--text)' : 'var(--text2)' }}>
        {overall && <span style={{ marginRight: 8, color: 'var(--accent)' }}>★</span>}
        {src.source}
      </span>
    }>
      {src.milestones.map((m, i) => (
        <>
          <DataRow key={m.name} name={<MilestoneLabel name={m.name} />} dayValues={m.dayValues} weekValues={m.weekValues} total={m.total} />
          {i < src.milestones.length - 1 && (
            <CvRow key={`cv-${i}`} a={m} b={src.milestones[i + 1]} />
          )}
        </>
      ))}
      {src.revenue && (
        <MoneyRow label={t('Сумма продаж')} v={src.revenue} />
      )}
      {src.spend && !hideSpend && (
        <SpendSection src={src.source} spend={src.spend} daysIso={data.daysIso} data={data} editable={editable} onSave={onSave} />
      )}
    </Card>
  )
}

// ─── EditGroupModal ───────────────────────────────────────────────────────────

function EditGroupModal({ group, ungroupedSources, onSave, onClose }: {
  group: GroupSourceData
  ungroupedSources: string[]
  onSave: (newSources: string[]) => void
  onClose: () => void
}) {
  const [current, setCurrent] = useState<string[]>([...group.sources])
  const available = ungroupedSources.filter(s => !current.includes(s))

  function remove(src: string) { setCurrent(prev => prev.filter(s => s !== src)) }
  function add(src: string) { setCurrent(prev => [...prev, src]) }

  function handleSave() {
    onSave(current)
    onClose()
  }

  return createPortal(
    <div
      className="fixed inset-0 flex items-center justify-center"
      style={{ zIndex: 9999, background: 'rgba(0,0,0,0.6)' }}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="w-full max-w-md rounded-2xl flex flex-col" style={{ background: 'var(--surface)', border: '1px solid var(--border)', maxHeight: '80vh', boxShadow: '0 12px 40px rgba(0,0,0,0.5)' }}>
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4" style={{ borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          <div>
            <p className="text-base font-semibold" style={{ color: 'var(--text)' }}>{group.source}</p>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text2)' }}>{t('Состав группы')}</p>
          </div>
          <button type="button" onClick={onClose} style={{ color: 'var(--text2)', cursor: 'pointer', background: 'none', border: 'none', padding: 4 }}
            onMouseEnter={e => (e.currentTarget.style.color = 'var(--text)')}
            onMouseLeave={e => (e.currentTarget.style.color = 'var(--text2)')}
          >
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <path d="M4.5 4.5l9 9M13.5 4.5l-9 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
          </button>
        </div>

        <div className="overflow-y-auto flex-1 px-5 py-4 flex flex-col gap-5">
          {/* Current sources */}
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text2)' }}>{t('В группе ({n})', { n: current.length })}</p>
            {current.length === 0 ? (
              <p className="text-sm" style={{ color: 'var(--text2)' }}>{tc('crm', 'Пусто')}</p>
            ) : (
              <div className="flex flex-col gap-1">
                {current.map(src => (
                  <div key={src} className="flex items-center gap-2 px-3 py-2 rounded-lg" style={{ background: 'rgba(124,92,246,0.08)', border: '1px solid rgba(124,92,246,0.2)' }}>
                    <span className="text-sm flex-1 min-w-0 truncate" style={{ color: 'var(--text)' }} title={src}>{src}</span>
                    <button type="button" onClick={() => remove(src)} style={{ color: 'var(--text2)', cursor: 'pointer', background: 'none', border: 'none', padding: 2, display: 'flex', flexShrink: 0, borderRadius: 4 }}
                      onMouseEnter={e => (e.currentTarget.style.color = 'var(--red)')}
                      onMouseLeave={e => (e.currentTarget.style.color = 'var(--text2)')}
                    >
                      <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                        <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
                      </svg>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Available sources */}
          {available.length > 0 && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text2)' }}>{t('Доступные источники ({n})', { n: available.length })}</p>
              <div className="flex flex-col gap-1">
                {available.map(src => (
                  <div key={src} className="flex items-center gap-2 px-3 py-2 rounded-lg" style={{ background: 'var(--surface2)', border: '1px solid var(--border)' }}>
                    <span className="text-sm flex-1 min-w-0 truncate" style={{ color: 'var(--text)' }} title={src}>{src}</span>
                    <button type="button" onClick={() => add(src)} style={{ color: 'var(--accent)', cursor: 'pointer', background: 'rgba(124,92,246,0.1)', border: 'none', padding: '4px 10px', borderRadius: 4, fontSize: 12, fontWeight: 600, flexShrink: 0, whiteSpace: 'nowrap' }}>
                      {t('+ Добавить')}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {available.length === 0 && current.length > 0 && (
            <p className="text-xs" style={{ color: 'var(--text2)' }}>{t('Все доступные источники уже в группе')}</p>
          )}
        </div>

        {/* Footer */}
        <div className="flex gap-2 px-5 py-4" style={{ borderTop: '1px solid var(--border)', flexShrink: 0 }}>
          <button type="button" onClick={handleSave}
            className="flex-1 py-2 rounded-lg text-sm font-medium"
            style={{ background: 'var(--accent)', color: '#fff', cursor: 'pointer', border: 'none' }}
            onMouseEnter={e => (e.currentTarget.style.opacity = '0.85')}
            onMouseLeave={e => (e.currentTarget.style.opacity = '1')}
          >
            {t('Сохранить')}
          </button>
          <button type="button" onClick={onClose}
            className="px-4 py-2 rounded-lg text-sm"
            style={{ background: 'var(--surface2)', color: 'var(--text2)', cursor: 'pointer', border: '1px solid var(--border)' }}
          >
            {t('Отмена')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

// ─── MergedSourceCard ─────────────────────────────────────────────────────────

function MergedSourceCard({ group, data, onSave, onDelete, allSources, ungroupedSources, onUpdateGroup }: {
  group: GroupSourceData
  data: DashData
  onSave: (dateIso: string, source: string, field: string, value: number | null) => void
  onDelete: () => void
  allSources: SourceData[]
  ungroupedSources: string[]
  onUpdateGroup: (groupName: string, newSources: string[]) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [localSources, setLocalSources] = useState(group.sources)
  // Правка группы показывается сразу, но приход новых данных снаружи её сбрасывает.
  // Сверка при отрисовке вместо эффекта: иначе кадр рисуется старым списком
  const [syncedSources, setSyncedSources] = useState(group.sources)
  if (syncedSources !== group.sources) {
    setSyncedSources(group.sources)
    setLocalSources(group.sources)
  }

  function handleSaveEdit(newSources: string[]) {
    setLocalSources(newSources)
    onUpdateGroup(group.source, newSources)
  }

  const individualSources = allSources.filter(s => localSources.includes(s.source))
  // Расход группы — сумма её источников (и её строки, куда писали до 14.12.2026). Когда деньги лежат
  // на источниках, правятся они, а итог группы только читается; иначе правится строка группы, как раньше
  const spendOnSources = individualSources.some(s => !!s.spend &&
    (s.spend.spent.total || s.spend.impressions.total || s.spend.clicks.total || s.spend.fbLeads.total))

  return (
    <div className="mb-5">
      <Card data={data} header={
        <div className="flex items-center gap-3">
          <span className="font-semibold text-sm" style={{ color: 'var(--text)' }}>{group.source}</span>
          <button
            type="button"
            onClick={() => setExpanded(e => !e)}
            style={{ color: 'var(--accent)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 500, background: 'none', border: 'none', padding: 0 }}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ transition: 'transform 0.15s', transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)' }}>
              <path d="M4.5 2.5L8 6l-3.5 3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
            {expanded ? tc('crm', 'Свернуть') : t('Показать {n} источника', { n: localSources.length })}
          </button>
          <span className="text-xs px-2 py-0.5 rounded-full font-medium" style={{ background: 'rgba(124,92,246,0.12)', color: 'var(--accent)', border: '1px solid rgba(124,92,246,0.2)' }}>
            {tc('crm', 'Объединено')}
          </span>
          <button
            type="button"
            onClick={() => setEditOpen(true)}
            title={t('Редактировать состав группы')}
            style={{ color: 'var(--text2)', cursor: 'pointer', background: 'none', border: 'none', padding: 3, borderRadius: 5, display: 'flex', alignItems: 'center' }}
            onMouseEnter={e => (e.currentTarget.style.color = 'var(--accent)')}
            onMouseLeave={e => (e.currentTarget.style.color = 'var(--text2)')}
          >
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
              <path d="M9 2.5l1.5 1.5-6 6-2 .5.5-2 6-6z" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </button>
          <button
            type="button"
            onClick={onDelete}
            title={t('Удалить группу')}
            style={{ color: 'var(--text2)', cursor: 'pointer', background: 'none', border: 'none', padding: 2, display: 'flex', alignItems: 'center' }}
            onMouseEnter={e => (e.currentTarget.style.color = 'var(--red)')}
            onMouseLeave={e => (e.currentTarget.style.color = 'var(--text2)')}
          >
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
              <path d="M2 3.5h9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
              <path d="M4.5 3.5V2.75A.75.75 0 015.25 2h2.5a.75.75 0 01.75.75V3.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
              <rect x="2.5" y="3.5" width="8" height="7" rx=".75" stroke="currentColor" strokeWidth="1.2"/>
            </svg>
          </button>
        </div>
      }>
        {group.milestones.map((m, i) => (
          <>
            <DataRow key={m.name} name={<MilestoneLabel name={m.name} />} dayValues={m.dayValues} weekValues={m.weekValues} total={m.total} />
            {i < group.milestones.length - 1 && (
              <CvRow key={`cv-${i}`} a={m} b={group.milestones[i + 1]} />
            )}
          </>
        ))}
        {group.revenue && <MoneyRow label={t('Сумма продаж')} v={group.revenue} />}
        {group.spend && (
          <SpendSection src={group.source} spend={group.spend} daysIso={data.daysIso} data={data} editable={!spendOnSources} onSave={onSave}
            note={spendOnSources ? t('Сумма источников группы · поправить цифру можно в карточке источника') : undefined} />
        )}
      </Card>

      {expanded && (
        <div style={{ marginLeft: 24, marginTop: 8, borderLeft: '2px solid var(--border)', paddingLeft: 16 }}>
          {individualSources.map(src => (
            <SourceCard key={src.source} src={src} data={data} editable={spendOnSources} onSave={onSave} hideSpend={!spendOnSources} />
          ))}
        </div>
      )}

      {editOpen && (
        <EditGroupModal
          group={{ ...group, sources: localSources }}
          ungroupedSources={ungroupedSources}
          onSave={handleSaveEdit}
          onClose={() => setEditOpen(false)}
        />
      )}
    </div>
  )
}

// ─── GroupModal ───────────────────────────────────────────────────────────────

function GroupModal({ sources, existingGroups, onSave, onClose }: {
  sources: string[]
  existingGroups: MergedGroup[]
  onSave: (groups: MergedGroup[]) => void
  onClose: () => void
}) {
  const [name, setName] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)

  const usedSources = new Set(existingGroups.flatMap(g => g.sources))

  function toggleSource(src: string) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(src)) next.delete(src); else next.add(src)
      return next
    })
  }

  async function handleCreate() {
    const trimmed = name.trim()
    if (!trimmed || selected.size < 2) return
    setSaving(true)
    const next = [...existingGroups, { name: trimmed, sources: Array.from(selected) }]
    onSave(next)
  }

  async function handleDelete(idx: number) {
    const next = existingGroups.filter((_, i) => i !== idx)
    onSave(next)
  }

  const canCreate = name.trim().length > 0 && selected.size >= 2

  return createPortal(
    <div className="fixed inset-0 flex items-center justify-center" style={{ zIndex: 9999, background: 'rgba(0,0,0,0.6)' }}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="w-full max-w-lg rounded-2xl flex flex-col" style={{ background: 'var(--surface)', border: '1px solid var(--border)', maxHeight: '80vh', boxShadow: '0 12px 40px rgba(0,0,0,0.5)' }}>
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
          <h3 className="text-base font-semibold" style={{ color: 'var(--text)' }}>{t('Группы воронок')}</h3>
          <button onClick={onClose} style={{ color: 'var(--text2)', cursor: 'pointer', background: 'none', border: 'none' }}
            onMouseEnter={e => (e.currentTarget.style.color = 'var(--text)')}
            onMouseLeave={e => (e.currentTarget.style.color = 'var(--text2)')}
          >
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <path d="M4.5 4.5l9 9M13.5 4.5l-9 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
          </button>
        </div>

        <div className="overflow-y-auto flex-1">
          {/* Existing groups */}
          {existingGroups.length > 0 && (
            <div className="px-5 pt-4 pb-3 flex flex-col gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text2)' }}>{t('Существующие группы')}</p>
              {existingGroups.map((g, idx) => (
                <div key={idx} className="flex items-center justify-between px-3 py-2.5 rounded-lg" style={{ background: 'var(--surface2)', border: '1px solid var(--border)' }}>
                  <div>
                    <span className="text-sm font-medium" style={{ color: 'var(--text)' }}>{g.name}</span>
                    <span className="text-xs ml-2" style={{ color: 'var(--text2)' }}>{g.sources.join(', ')}</span>
                  </div>
                  <button type="button" onClick={() => handleDelete(idx)}
                    style={{ color: 'var(--text2)', cursor: 'pointer', background: 'none', border: 'none', padding: 4 }}
                    onMouseEnter={e => (e.currentTarget.style.color = 'var(--red)')}
                    onMouseLeave={e => (e.currentTarget.style.color = 'var(--text2)')}
                  >
                    <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
                      <path d="M2 3.5h9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                      <path d="M4.5 3.5V2.75A.75.75 0 015.25 2h2.5a.75.75 0 01.75.75V3.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                      <rect x="2.5" y="3.5" width="8" height="7" rx=".75" stroke="currentColor" strokeWidth="1.2"/>
                    </svg>
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Create new group */}
          <div className="px-5 pt-3 pb-5" style={{ borderTop: existingGroups.length > 0 ? '1px solid var(--border)' : undefined }}>
            <p className="text-xs font-semibold uppercase tracking-wide mb-3" style={{ color: 'var(--text2)' }}>{t('Создать группу')}</p>
            <input
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder={t('Название группы')}
              className="w-full px-3 py-2 rounded-lg text-sm outline-none mb-3"
              style={{ background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)' }}
              onFocus={e => (e.currentTarget.style.borderColor = 'var(--accent)')}
              onBlur={e => (e.currentTarget.style.borderColor = 'var(--border)')}
            />
            <p className="text-xs mb-2" style={{ color: 'var(--text2)' }}>{t('Выберите источники для объединения (минимум 2):')}</p>
            <div className="flex flex-col gap-0.5">
              {sources.map(src => {
                const inOther = usedSources.has(src)
                const checked = selected.has(src)
                return (
                  <label key={src} className="flex items-center gap-3 py-2.5 cursor-pointer text-sm" style={{ borderBottom: '1px solid var(--border)', color: inOther ? 'var(--text2)' : 'var(--text)', opacity: inOther ? 0.4 : 1 }}>
                    <input type="checkbox" checked={checked} disabled={inOther} onChange={() => toggleSource(src)}
                      style={{ accentColor: 'var(--accent)', width: 15, height: 15, cursor: inOther ? 'default' : 'pointer', flexShrink: 0 }} />
                    {src}
                    {inOther && <span className="text-xs ml-auto" style={{ color: 'var(--text2)' }}>{t('уже в группе')}</span>}
                  </label>
                )
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 px-5 py-4" style={{ borderTop: '1px solid var(--border)' }}>
          <button onClick={onClose} className="px-4 py-2 rounded-lg text-sm"
            style={{ background: 'var(--surface2)', color: 'var(--text)', border: 'none', cursor: 'pointer' }}
          >{t('Отмена')}</button>
          <button
            onClick={handleCreate}
            disabled={!canCreate || saving}
            className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-40"
            style={{ background: canCreate ? 'var(--accent)' : 'var(--surface2)', color: canCreate ? '#fff' : 'var(--text2)', border: 'none', cursor: canCreate ? 'pointer' : 'default' }}
          >
            {saving && <span className="w-3 h-3 rounded-full border-2 border-white/30 border-t-white animate-spin" />}
            {t('Создать группу')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

// ─── VoronkiView ─────────────────────────────────────────────────────────────

function VoronkiView({ data }: { data: DashData }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ minWidth: 'max-content' }}>
        {data.pipelines.map((p, i) => (
          <PipelineCard key={p.name} p={p} data={data} idx={i} />
        ))}
      </div>
    </div>
  )
}

// ─── MarketingView ────────────────────────────────────────────────────────────

function MetricCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex flex-col p-4 rounded-xl" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
      <span className="text-xs font-medium uppercase tracking-wide mb-2" style={{ color: 'var(--text2)' }}>{label}</span>
      <span className="text-2xl font-bold" style={{ color: 'var(--text)', letterSpacing: '-0.02em' }}>{value}</span>
    </div>
  )
}

function MarketingView({ data, excluded, onToggleExcluded, onSave, onSaveRate, onReload }: {
  data: DashData
  excluded: Set<string>
  onToggleExcluded: (src: string, checked: boolean) => void
  onSave: (dateIso: string, source: string, field: string, value: number | null) => void
  onSaveRate: (dateIso: string, rate: number) => void
  onReload: () => void
}) {
  const [sourceModalOpen, setSourceModalOpen] = useState(false)
  const [groupModalOpen, setGroupModalOpen] = useState(false)

  if (!data.marketing) return null
  const allSources = data.marketing.sources.map(s => s.source)
  const groups = data.marketing.groups ?? []
  const groupedSourceNames = new Set(groups.flatMap(g => g.sources))

  async function handleSaveGroups(next: MergedGroup[]) {
    await fetch('/api/crm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'saveGroups', groups: next }) })
    setGroupModalOpen(false)
    onReload()
  }

  async function handleDeleteGroup(groupName: string) {
    const next = groups.filter(g => g.source !== groupName).map(g => ({ name: g.source, sources: g.sources }))
    await fetch('/api/crm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'saveGroups', groups: next }) })
    onReload()
  }

  async function handleUpdateGroup(groupName: string, newSources: string[]) {
    const next = groups.map(g => g.source === groupName
      ? { name: g.source, sources: newSources }
      : { name: g.source, sources: g.sources }
    )
    await fetch('/api/crm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'saveGroups', groups: next }) })
    onReload()
  }

  const { summary } = data.marketing
  // Individual sources: hide those that are inside a group
  const visible = data.marketing.sources.filter(s => !excluded.has(s.source) && !groupedSourceNames.has(s.source))
  const archived = data.marketing.sources.filter(s => excluded.has(s.source) && !groupedSourceNames.has(s.source))
  const ungroupedSourceNames = data.marketing.sources.filter(s => !groupedSourceNames.has(s.source)).map(s => s.source)

  return (
    <div>
      {/* Summary metrics — no scroll */}
      <div className="grid grid-cols-4 gap-4 mb-5">
        <MetricCard label={t('Всего лидов')} value={summary.totalLeads} />
        <MetricCard label={tc('crm', 'Продаж')} value={summary.totalSales} />
        <MetricCard label={tc('crm', 'Выручка')} value={summary.totalRevenue.toLocaleString(INTL_LOCALE) + ' ₸'} />
        <MetricCard label={t('Конверсия в продажу')} value={(summary.totalLeads ? Math.round(summary.totalSales / summary.totalLeads * 1000) / 10 : 0) + '%'} />
      </div>

      {/* Toolbar: source filter + group management — no scroll */}
      <div className="flex items-center gap-3 mb-5">
        <button onClick={() => setSourceModalOpen(true)}
          className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm"
          style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text2)', cursor: 'pointer' }}
          onMouseEnter={e => (e.currentTarget.style.color = 'var(--text)')}
          onMouseLeave={e => (e.currentTarget.style.color = 'var(--text2)')}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.3"/>
            <path d="M7 4v3l2 1" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
          </svg>
          {t('Источники ({n} из {total})', { n: allSources.filter(s => !excluded.has(s)).length, total: allSources.length })}
        </button>

        <button onClick={() => setGroupModalOpen(true)}
          className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm"
          style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text2)', cursor: 'pointer' }}
          onMouseEnter={e => (e.currentTarget.style.color = 'var(--text)')}
          onMouseLeave={e => (e.currentTarget.style.color = 'var(--text2)')}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <circle cx="4" cy="7" r="2" stroke="currentColor" strokeWidth="1.3"/>
            <circle cx="10" cy="4" r="2" stroke="currentColor" strokeWidth="1.3"/>
            <circle cx="10" cy="10" r="2" stroke="currentColor" strokeWidth="1.3"/>
            <path d="M6 7h1.5M8.1 4.7L6 6.4M8.1 9.3L6 7.6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
          </svg>
          {tc('crm', 'Объединить')}
          {groups.length > 0 && (
            <span className="text-xs px-1.5 py-0.5 rounded-full font-medium" style={{ background: 'rgba(124,92,246,0.15)', color: 'var(--accent)' }}>{groups.length}</span>
          )}
        </button>
      </div>

      {/* Автозаполнение расходов рекламы: статус прогона и легенда ячеек */}
      <AutofillStatus data={data} />

      {/* Single shared scroll container for all table cards */}
      <div style={{ overflowX: 'auto' }}>
        <div style={{ minWidth: 'max-content' }}>
          {/* Exchange rate section */}
          <RateSection data={data} onSaveRate={onSaveRate} />

          {/* Overall card */}
          <SourceCard src={data.marketing.overall} data={data} editable={false} onSave={onSave} overall />

          {/* Предоплаты 3 тыс, 20 тыс и полные оплаты рядом — по дням, неделям и месяцу */}
          <PaymentsCard data={data} />

          {/* Merged group cards */}
          {groups.map(group => (
            <MergedSourceCard
              key={group.source}
              group={group}
              data={data}
              onSave={onSave}
              onDelete={() => handleDeleteGroup(group.source)}
              allSources={data.marketing.sources}
              ungroupedSources={ungroupedSourceNames}
              onUpdateGroup={handleUpdateGroup}
            />
          ))}

          {/* Visible individual source cards */}
          {visible.length === 0 && groups.length === 0 && (
            <p className="text-sm py-4 px-1" style={{ color: 'var(--text2)' }}>{t('Ни один источник не выбран.')}</p>
          )}
          {visible.map(src => (
            <SourceCard key={src.source} src={src} data={data} editable onSave={onSave} />
          ))}

          {/* Archive */}
          {archived.length > 0 && (
            <>
              <div className="flex items-center gap-3 my-6" style={{ opacity: 0.5 }}>
                <span className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--text2)' }}>{t('Архив ({n})', { n: archived.length })}</span>
                <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
              </div>
              {archived.map(src => (
                <div key={src.source} style={{ opacity: 0.55 }}>
                  <SourceCard src={src} data={data} editable={false} onSave={onSave} />
                </div>
              ))}
            </>
          )}
        </div>
      </div>

      {sourceModalOpen && (
        <SourceModal sources={allSources} excluded={excluded} onChange={onToggleExcluded} onClose={() => setSourceModalOpen(false)} />
      )}
      {groupModalOpen && (
        <GroupModal
          sources={allSources}
          existingGroups={groups.map(g => ({ name: g.source, sources: g.sources }))}
          onSave={handleSaveGroups}
          onClose={() => setGroupModalOpen(false)}
        />
      )}
    </div>
  )
}

// ─── ConfirmModal ─────────────────────────────────────────────────────────────

type ConfirmConfig = {
  title: string
  message: string
  confirmLabel: string
  confirmStyle?: React.CSSProperties
  onConfirm: () => void
}

function ConfirmModal({ config, onClose }: { config: ConfirmConfig; onClose: () => void }) {
  return createPortal(
    <div
      className="fixed inset-0 flex items-center justify-center"
      style={{ zIndex: 10000, background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(2px)' }}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div
        className="w-full flex flex-col rounded-2xl"
        style={{ maxWidth: 400, background: 'var(--surface)', border: '1px solid var(--border)', boxShadow: '0 16px 48px rgba(0,0,0,0.4)' }}
      >
        {/* Header */}
        <div className="px-6 pt-6 pb-4">
          <p className="text-base font-semibold mb-1" style={{ color: 'var(--text)' }}>{config.title}</p>
          <p className="text-sm leading-relaxed" style={{ color: 'var(--text2)' }}>{config.message}</p>
        </div>
        {/* Actions */}
        <div className="flex gap-2 px-6 pb-6 pt-2">
          <button
            onClick={onClose}
            className="flex-1 py-2 rounded-xl text-sm font-medium"
            style={{ background: 'var(--surface2)', color: 'var(--text2)', border: '1px solid var(--border)', cursor: 'pointer' }}
            onMouseEnter={e => (e.currentTarget.style.background = 'var(--surface3, var(--border))')}
            onMouseLeave={e => (e.currentTarget.style.background = 'var(--surface2)')}
          >
            {t('Отмена')}
          </button>
          <button
            onClick={() => { config.onConfirm(); onClose() }}
            className="flex-1 py-2 rounded-xl text-sm font-medium"
            style={{ cursor: 'pointer', ...config.confirmStyle }}
            onMouseEnter={e => (e.currentTarget.style.opacity = '0.88')}
            onMouseLeave={e => (e.currentTarget.style.opacity = '1')}
          >
            {config.confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

// ─── Main CrmDashboard ────────────────────────────────────────────────────────

const CRM_TABS = ['obzor', 'plan', 'hantery', 'kanaly', 'voronki', 'marketing', 'mesyacy', 'ucheniki'] as const
type CrmTab = typeof CRM_TABS[number]

// Вкладка и месяц переживают перезагрузку страницы — и ту, которой раздел «Хантеры» сам переходит
// на новую сборку после выкатки, — но не новую вкладку браузера: та по-прежнему открывается с «Обзора»
const VIEW_KEY = 'crm-view'
function readView(): { tab?: CrmTab; month?: string } {
  try {
    const v = JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? '{}') as { tab?: string; month?: string }
    return { tab: CRM_TABS.find(x => x === v.tab), month: typeof v.month === 'string' ? v.month : undefined }
  } catch { return {} }
}

export default function CrmDashboard() {
  const [months, setMonths] = useState<MonthOption[]>([])
  const [selectedMonth, setSelectedMonth] = useState('')
  const [data, setData] = useState<DashData | null>(null)
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<CrmTab>('obzor')
  const [freezing, setFreezing] = useState(false)
  const [confirmConfig, setConfirmConfig] = useState<ConfirmConfig | null>(null)

  // Inject CSS once
  useEffect(() => {
    const style = document.createElement('style')
    style.textContent = CRM_STYLES
    document.head.appendChild(style)
    return () => style.remove()
  }, [])

  // Load months on mount
  useEffect(() => {
    const saved = readView()
    fetch('/api/crm?action=months')
      .then(r => r.json())
      .then((ms: MonthOption[] | { error: string }) => {
        if ('error' in ms) { setError(ms.error); setLoading(false); return }
        setMonths(ms)
        // Открываем текущий месяц, а не следующий: тот лежит первым только ради плана
        const current = ms.find(m => m.key === saved.month) ?? ms.find(m => !m.future) ?? ms[0]
        if (current) setSelectedMonth(current.key)
        if (saved.tab) setTab(saved.tab)
      })
      .catch(e => { setError(String(e)); setLoading(false) })
  }, [])

  useEffect(() => {
    if (!selectedMonth) return
    try { sessionStorage.setItem(VIEW_KEY, JSON.stringify({ tab, month: selectedMonth })) } catch {}
  }, [tab, selectedMonth])

  // Load data when month changes
  useEffect(() => {
    if (!selectedMonth) return
    let alive = true
    const load = async (month: string) => {
      setLoading(true)
      try {
        const r = await fetch(`/api/crm?action=data&month=${month}`)
        const d: DashData & { error?: string; excludedSources?: string[] } = await r.json()
        if (!alive) return
        if (d.error) { setError(d.error); return }
        setData(d)
        // Sync excluded sources when month changes (fresh load)
        setExcluded(new Set(d.excludedSources ?? []))
      } catch (e) {
        if (alive) setError(String(e))
      } finally {
        if (alive) setLoading(false)
      }
    }
    void load(selectedMonth)
    return () => { alive = false }
  }, [selectedMonth])

  async function safeReload(month: string, fresh = false): Promise<DashData | null> {
    try {
      const url = `/api/crm?action=data&month=${month}${fresh ? '&fresh=1' : ''}`
      const d = await fetch(url).then(r => r.json())
      if (d?.error || !d?.marketing) return null
      return d as DashData
    } catch {
      return null
    }
  }

  const doFreeze = useCallback(async () => {
    setFreezing(true)
    try {
      const res = await fetch('/api/crm', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'freeze', monthKey: selectedMonth }) })
      const result = await res.json()
      if (result?.error) { alert(t('Ошибка при заморозке: {error}', { error: result.error })); return }
      setData(prev => prev ? { ...prev, frozen: true } : prev)
      const d = await safeReload(selectedMonth)
      if (d) setData(d)
    } finally {
      setFreezing(false)
      setLoading(false)
    }
  }, [selectedMonth])

  const doUnfreeze = useCallback(async () => {
    setFreezing(true)
    try {
      const res = await fetch('/api/crm', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'unfreeze', monthKey: selectedMonth }) })
      const result = await res.json()
      if (result?.error) { alert(t('Ошибка при разморозке: {error}', { error: result.error })); return }
      setData(prev => prev ? { ...prev, frozen: false } : prev)
      const d = await safeReload(selectedMonth)
      if (d) setData(d)
    } finally {
      setFreezing(false)
      setLoading(false)
    }
  }, [selectedMonth])

  const handleFreeze = useCallback(() => {
    if (!data || data.frozen) return
    setConfirmConfig({
      title: t('Зафиксировать месяц?'),
      message: t('Текущие цифры будут сохранены. После этого они не будут меняться при поступлении новых данных из таблицы.'),
      confirmLabel: tc('crm', 'Зафиксировать'),
      confirmStyle: { background: 'var(--accent)', color: '#fff', border: '1px solid var(--accent)' },
      onConfirm: doFreeze,
    })
  }, [data, doFreeze])

  const handleUnfreeze = useCallback(() => {
    if (!data || !data.frozen) return
    setConfirmConfig({
      title: t('Разморозить месяц?'),
      message: t('Данные снова начнут пересчитываться живьём при каждом открытии.'),
      confirmLabel: tc('crm', 'Разморозить'),
      confirmStyle: { background: 'var(--surface2)', color: 'var(--text)', border: '1px solid var(--border)' },
      onConfirm: doUnfreeze,
    })
  }, [data, doUnfreeze])

  const handleRefreeze = useCallback(() => {
    if (!data || !data.frozen) return
    setConfirmConfig({
      title: t('Пересчитать снимок?'),
      message: t('Данные будут заново загружены из таблицы и снапшот обновится. Это может занять несколько секунд.'),
      confirmLabel: tc('crm', 'Пересчитать'),
      confirmStyle: { background: 'var(--accent)', color: '#fff', border: '1px solid var(--accent)' },
      onConfirm: doFreeze,
    })
  }, [data, doFreeze])

  const handleToggleExcluded = useCallback((src: string, checked: boolean) => {
    setExcluded(prev => {
      const next = new Set(prev)
      if (checked) next.delete(src); else next.add(src)
      fetch('/api/crm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'saveExcluded', excluded: Array.from(next) }),
      })
      return next
    })
  }, [])

  const handleReload = useCallback(async () => {
    if (!selectedMonth) return
    setLoading(true)
    const d = await safeReload(selectedMonth, true)
    if (d) setData(d)
    setLoading(false)
  }, [selectedMonth])

  const handleSaveSpend = useCallback(async (dateIso: string, source: string, field: string, value: number | null) => {
    await fetch('/api/crm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'saveSpend', dateIso, source, field, value }),
    })
    const d = await safeReload(selectedMonth)
    if (d) setData(d)
  }, [selectedMonth])

  const handleSaveRate = useCallback(async (dateIso: string, rate: number) => {
    await fetch('/api/crm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'saveRate', dateIso, rate }),
    })
    const d = await safeReload(selectedMonth)
    if (d) setData(d)
  }, [selectedMonth])

  const handleSavePlan = useCallback(async (plan: MonthPlan) => {
    setData(prev => prev ? { ...prev, plan } : prev)
    await fetch('/api/crm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'savePlan', monthKey: selectedMonth, plan }),
    })
  }, [selectedMonth])

  // ── Render ──────────────────────────────────────────────────────────────────

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-4">
        <svg width="40" height="40" viewBox="0 0 40 40" fill="none" style={{ color: 'var(--text2)' }}>
          <circle cx="20" cy="20" r="18" stroke="currentColor" strokeWidth="2"/>
          <path d="M20 12v10M20 28h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
        </svg>
        <p className="text-sm" style={{ color: 'var(--text2)' }}>{error}</p>
        <p className="text-xs max-w-sm text-center" style={{ color: 'var(--text2)', opacity: 0.7 }}>
          {t('Убедитесь, что переменные GOOGLE_SERVICE_ACCOUNT_KEY и GOOGLE_SPREADSHEET_ID добавлены в настройки Vercel.')}
        </p>
      </div>
    )
  }

  return (
    <>
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-3 px-6 py-5 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" style={{ color: 'var(--accent)', flexShrink: 0 }}>
          <path d="M2 13l4-5 3 3.5 4-6.5 3 2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
          <rect x="1.5" y="1.5" width="15" height="15" rx="2.5" stroke="currentColor" strokeWidth="1.5"/>
        </svg>
        <h1 className="text-lg font-semibold flex-1" style={{ color: 'var(--text)' }}>{t('CRM Дашборд')}</h1>

        {/* Toolbar */}
        <div className="flex items-center gap-3">
          {/* Цифры могут прийти из кэша — показываем, на какой момент они посчитаны */}
          {tab !== 'mesyacy' && data?.computedAt && !data.frozen && (
            <button
              onClick={handleReload}
              title={t('Пересчитать сейчас')}
              className="text-xs px-2 py-1 rounded-lg"
              style={{ color: 'var(--text2)', background: 'transparent', border: '1px solid var(--border)', cursor: 'pointer' }}
            >
              {t('данные на {time} · обновить', { time: new Date(data.computedAt).toLocaleTimeString(INTL_LOCALE, { hour: '2-digit', minute: '2-digit' }) })}
            </button>
          )}
          {tab !== 'mesyacy' && months.length > 0 && (
            <MonthDropdown months={months} value={selectedMonth} onChange={setSelectedMonth} />
          )}
          {tab !== 'mesyacy' && data && (
            <>
              {data.frozen ? (
                <>
                  {/* Frozen indicator badge */}
                  <span className="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg font-medium"
                    style={{ background: 'rgba(247,192,79,0.12)', color: 'var(--yellow)', border: '1px solid rgba(247,192,79,0.25)' }}>
                    <svg width="12" height="12" viewBox="0 0 13 13" fill="none">
                      <path d="M9 5V4a3 3 0 1 0-6 0v1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
                      <rect x="2" y="5" width="9" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.4"/>
                    </svg>
                    {tc('crm', 'Зафиксировано')}
                  </span>
                  {/* Refreeze button */}
                  <button
                    onClick={handleRefreeze}
                    disabled={freezing}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50"
                    style={{ background: 'var(--surface2)', color: 'var(--text)', border: '1px solid var(--border)', cursor: 'pointer' }}
                  >
                    {freezing
                      ? <span className="w-3 h-3 rounded-full border-2 border-current/30 border-t-current animate-spin" />
                      : <svg width="13" height="13" viewBox="0 0 13 13" fill="none"><path d="M11 6.5A4.5 4.5 0 1 1 9.5 3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/><path d="M9.5 1v2.5H12" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>
                    }
                    {tc('crm', 'Пересчитать')}
                  </button>
                  {/* Unfreeze button */}
                  <button
                    onClick={handleUnfreeze}
                    disabled={freezing}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50"
                    style={{ background: 'transparent', color: 'var(--text2)', border: '1px solid var(--border)', cursor: 'pointer' }}
                  >
                    {tc('crm', 'Разморозить')}
                  </button>
                </>
              ) : (
                <button
                  onClick={handleFreeze}
                  disabled={freezing}
                  className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium disabled:opacity-50"
                  style={{ background: 'var(--accent)', color: '#fff', border: '1px solid var(--accent)', cursor: 'pointer' }}
                >
                  {freezing && <span className="w-3 h-3 rounded-full border-2 border-current/30 border-t-current animate-spin" />}
                  {tc('crm', 'Зафиксировать')}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 px-6 py-3 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
        {CRM_TABS.map(id => (
          <button key={id} onClick={() => setTab(id)}
            className="px-3 py-1.5 rounded-lg text-sm font-medium"
            style={{
              background: tab === id ? 'var(--accent)' : 'transparent',
              color: tab === id ? '#fff' : 'var(--text2)',
              border: tab === id ? '1px solid var(--accent)' : '1px solid var(--border)',
              cursor: 'pointer',
            }}
          >
            {tc('crm', id === 'obzor' ? 'Обзор' : id === 'plan' ? 'План' : id === 'hantery' ? 'Хантеры' : id === 'kanaly' ? 'Каналы' : id === 'voronki' ? 'Воронки CRM' : id === 'marketing' ? 'Маркетинг РНП' : id === 'mesyacy' ? 'Месяцы' : 'Ученики')}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-6 pt-5 pb-4">
        {tab === 'mesyacy' ? <MonthsView /> : loading ? (
          <div className="flex items-center justify-center py-20 gap-3">
            <span className="w-4 h-4 rounded-full border-2 border-white/20 border-t-white/70 animate-spin" />
            <span className="text-sm" style={{ color: 'var(--text2)' }}>{t('Загрузка данных…')}</span>
          </div>
        ) : data ? (
          <>
            {tab === 'obzor' && <OverviewView data={data} onGoMarketing={() => setTab('marketing')} onGoPlan={() => setTab('plan')} />}
            {tab === 'plan' && <PlanView data={data} onSavePlan={handleSavePlan} />}
            {tab === 'kanaly' && <ChannelsView data={data} excluded={excluded} />}
            {tab === 'hantery' && <HuntersV2 key={selectedMonth} monthKey={selectedMonth} />}
            {tab === 'voronki' && <VoronkiView data={data} />}
            {tab === 'ucheniki' && <StudentsView monthKey={selectedMonth} />}
            {tab === 'marketing' && <MarketingView data={data} excluded={excluded} onToggleExcluded={handleToggleExcluded} onSave={handleSaveSpend} onSaveRate={handleSaveRate} onReload={handleReload} />}
          </>
        ) : null}
      </div>

    </div>

    {confirmConfig && (
      <ConfirmModal config={confirmConfig} onClose={() => setConfirmConfig(null)} />
    )}
    </>
  )
}
