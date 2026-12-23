'use client'

// Раздел CRM → «Месяцы» — перенос утверждённого макета сравнения месяцев один к одному.
// Цифры — из тех же расчётов, что «Маркетинг РНП» (lib/crm/months-compare.ts): по умолчанию
// месяц = его столбец «Итог» там, идущий месяц — по сегодняшний день включительно.
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import type { MonthSeries, MonthsCompare } from '@/lib/crm/months-compare'
import { LOCALE, t } from '@/lib/i18n'
import './months-view.css'

type Mode = 'same' | 'full'
type Counter = 'leads' | 'booked' | 'held' | 'prepay' | 'full' | 'prepay20' | 'revenue' | 'kzt'
type Key = Counter | 'cv1' | 'cv2' | 'cv3' | 'cvAll' | 'cpl' | 'cHeld' | 'cPrepay' | 'romi'
type Better = 'up' | 'down' | null
type Vals = Record<Counter, number>
type Metrics = Record<Key, number | null>
type Fmt = (n: number) => string

const NB = ' '   // узкий неразрывный пробел: перед ₸ и %, у стрелок
// Между разрядами — обычный неразрывный пробел, как на других страницах: узкий в этом шрифте почти не виден
const GAP = ' '
const COUNTERS = new Set<Key>(['leads', 'booked', 'held', 'prepay', 'full', 'prepay20', 'revenue', 'kzt'])

const grp: Fmt = n => LOCALE === 'en'
  ? Math.round(n).toLocaleString('en-US')
  : String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, GAP)
const money: Fmt = n => `${grp(n)}${NB}₸`
const pct: Fmt = n => `${Math.round(n * 100)}${NB}%`
const pct1: Fmt = n => `${(n * 100).toFixed(1).replace('.', LOCALE === 'en' ? '.' : ',')}${NB}%`
const div = (a: number, b: number) => (b ? a / b : null)

const NOM = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
const GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const PREP = ['в январе', 'в феврале', 'в марте', 'в апреле', 'в мае', 'в июне', 'в июле', 'в августе', 'в сентябре', 'в октябре', 'в ноябре', 'в декабре']
const mi = (k: string) => Number(k.slice(5, 7)) - 1
const nom = (k: string) => t(NOM[mi(k)])
const nomLow = (k: string) => t(NOM[mi(k)].toLowerCase())
const gen = (k: string) => t(GEN[mi(k)])
const prep = (k: string) => t(PREP[mi(k)])
const short = (k: string) => LOCALE === 'en'
  ? new Date(Date.UTC(Number(k.slice(0, 4)), mi(k), 1)).toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })
  : NOM[mi(k)].slice(0, 3).toLowerCase()
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

type Row = { sec: string } | { key: Key; label: string; fmt: Fmt; better: Better }
const ROWS: Row[] = [
  { sec: 'Воронка' },
  { key: 'leads', label: 'Новые заявки', fmt: grp, better: 'up' },
  { key: 'booked', label: 'Собеседования назначены', fmt: grp, better: 'up' },
  { key: 'held', label: 'Собеседования проведены', fmt: grp, better: 'up' },
  { key: 'prepay', label: 'Предоплаты получены', fmt: grp, better: 'up' },
  { key: 'full', label: 'Полные оплаты', fmt: grp, better: 'up' },
  { key: 'prepay20', label: 'Предоплаты 20 тыс', fmt: grp, better: 'up' },
  { sec: 'Конверсия между этапами' },
  { key: 'cv1', label: 'Заявка → собеседование назначено', fmt: pct, better: 'up' },
  { key: 'cv2', label: 'Назначено → проведено (доходимость)', fmt: pct, better: 'up' },
  { key: 'cv3', label: 'Проведено → предоплата', fmt: pct, better: 'up' },
  { key: 'cvAll', label: 'Заявка → предоплата', fmt: pct1, better: 'up' },
  { sec: 'Деньги' },
  { key: 'revenue', label: 'Сумма продаж', fmt: money, better: 'up' },
  { key: 'kzt', label: 'Расход на рекламу', fmt: money, better: null },
  { key: 'cpl', label: 'Цена заявки', fmt: money, better: 'down' },
  { key: 'cHeld', label: 'Цена проведённого собеседования', fmt: money, better: 'down' },
  { key: 'cPrepay', label: 'Цена предоплаты', fmt: money, better: 'down' },
  { key: 'romi', label: 'ROMI (продажи к расходу)', fmt: pct, better: 'up' },
]

const TILES: { key: Key; label: string; fmt: Fmt; better: Better }[] = [
  { key: 'leads', label: 'Новые заявки', fmt: grp, better: 'up' },
  { key: 'held', label: 'Собеседования проведены', fmt: grp, better: 'up' },
  { key: 'prepay', label: 'Предоплаты получены', fmt: grp, better: 'up' },
  { key: 'revenue', label: 'Сумма продаж', fmt: money, better: 'up' },
  { key: 'cpl', label: 'Цена заявки', fmt: money, better: 'down' },
  { key: 'cPrepay', label: 'Цена предоплаты', fmt: money, better: 'down' },
]

// Группа «Маркетинга РНП» — воронка своего канала: те же этапы, что в общей таблице
const GROUP_ROWS: { key: Key; label: string; fmt: Fmt; better: Better }[] = [
  { key: 'leads', label: 'Новые заявки', fmt: grp, better: 'up' },
  { key: 'booked', label: 'Собеседования назначены', fmt: grp, better: 'up' },
  { key: 'held', label: 'Собеседования проведены', fmt: grp, better: 'up' },
  { key: 'prepay', label: 'Предоплаты получены', fmt: grp, better: 'up' },
  { key: 'full', label: 'Полные оплаты', fmt: grp, better: 'up' },
  { key: 'revenue', label: 'Сумма продаж', fmt: money, better: 'up' },
  { key: 'kzt', label: 'Расход на рекламу', fmt: money, better: null },
  { key: 'cpl', label: 'Цена заявки', fmt: money, better: 'down' },
  { key: 'cPrepay', label: 'Цена предоплаты', fmt: money, better: 'down' },
]
// Меры, которые без расхода не посчитать
const SPEND_KEYS = new Set<Key>(['kzt', 'cpl', 'cPrepay'])

/** Счётчики месяца по дням 1..upto (без upto — весь месяц). */
function vals(s: MonthSeries, upto?: number): Vals {
  const f = (a: number[]) => (upto ? a.slice(0, upto) : a).reduce((x, y) => x + y, 0)
  return {
    leads: f(s.leads), booked: f(s.booked), held: f(s.held), prepay: f(s.prepay), full: f(s.full),
    prepay20: f(s.prepay20 ?? []), revenue: f(s.revenue), kzt: f(s.kzt),
  }
}

function metrics(v: Vals): Metrics {
  return {
    ...v,
    cv1: div(v.booked, v.leads), cv2: div(v.held, v.booked), cv3: div(v.prepay, v.held), cvAll: div(v.prepay, v.leads),
    // Без расхода цены нет — прочерк, а не «0 ₸» (группы без рекламы: свой номер, видео)
    cpl: v.kzt ? div(v.kzt, v.leads) : null, cHeld: v.kzt ? div(v.kzt, v.held) : null, cPrepay: v.kzt ? div(v.kzt, v.prepay) : null,
    romi: div(v.revenue - v.kzt, v.kzt),
  }
}

function Delta({ cur, prev, better }: { cur: number | null; prev: number | null; better: Better }) {
  if (cur == null || prev == null || prev === 0) return <span className="d d-none">&nbsp;</span>
  const ch = (cur - prev) / Math.abs(prev) * 100
  if (Math.abs(ch) < 1) return <span className="d d-flat">≈{NB}0{NB}%</span>
  const arrow = ch > 0 ? '▲' : '▼'
  const good = better ? (ch > 0) === (better === 'up') : null
  const cls = good == null ? 'd-flat' : good ? 'd-good' : 'd-bad'
  const ratio = cur / prev
  if (ratio >= 5) return <span className={`d ${cls}`}>{arrow}{NB}{t('в {n} раз', { n: Math.round(ratio) }).replace(/ /g, NB)}</span>
  return <span className={`d ${cls}`}>{arrow}{NB}{Math.abs(Math.round(ch))}{NB}%</span>
}
const NoDelta = () => <span className="d d-none">&nbsp;</span>

function Spark({ values, dashedLast }: { values: (number | null)[]; dashedLast: boolean }) {
  const pts = values.filter((v): v is number => v != null)
  if (pts.length < 2) return null
  const lo = Math.min(...pts), hi = Math.max(...pts)
  const w = 96, h = 30, pad = 4
  const xy: [number, number][] = []
  values.forEach((v, i) => {
    if (v == null) return
    const x = pad + i * (w - 2 * pad) / (values.length - 1)
    const y = h - pad - (hi > lo ? (v - lo) / (hi - lo) : 0.5) * (h - 2 * pad)
    xy.push([x, y])
  })
  const solid = dashedLast ? xy.slice(0, -1) : xy
  const [lx, ly] = xy[xy.length - 1]
  const [px, py] = xy[xy.length - 2]
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline points={solid.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      {dashedLast && <line x1={px.toFixed(1)} y1={py.toFixed(1)} x2={lx.toFixed(1)} y2={ly.toFixed(1)} stroke="var(--accent)" strokeWidth="2" strokeDasharray="3 3" strokeLinecap="round" />}
      <circle cx={lx.toFixed(1)} cy={ly.toFixed(1)} r="3.5" fill={dashedLast ? 'var(--surface)' : 'var(--accent)'} stroke="var(--accent)" strokeWidth="2" />
    </svg>
  )
}

export function MonthsView() {
  const [data, setData] = useState<MonthsCompare | null>(null)
  const [err, setErr] = useState('')
  const [mode, setMode] = useState<Mode>('full')
  const tipRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    fetch('/api/crm?action=months-compare')
      .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<MonthsCompare> })
      .then(d => { if (alive) setData(d) })
      .catch(() => { if (alive) setErr(t('Не удалось загрузить данные. Обновите страницу.')) })
    return () => { alive = false }
  }, [])

  const calc = useMemo(() => {
    if (!data?.months.length) return null
    const CUR = data.current, N = data.elapsed
    const keys = data.months.map(m => m.key)
    // Идущий месяц целиком = все его дни по сегодня, как «Итог» РНП; срез 1–N только в режиме «на ту же дату»
    const upto = (_k: string, md: Mode) => (md === 'same' ? N : undefined)
    const byMode = (md: Mode) => Object.fromEntries(data.months.map(m => [m.key, metrics(vals(m.overall, upto(m.key, md)))])) as Record<string, Metrics>
    return { CUR, N, keys, upto, M: { same: byMode('same'), full: byMode('full') } }
  }, [data])

  const onMove = (e: MouseEvent) => {
    const tip = tipRef.current
    if (!tip) return
    const el = (e.target as Element).closest?.('[data-tip]')
    if (!el) { tip.style.opacity = '0'; return }
    tip.textContent = el.getAttribute('data-tip') ?? ''
    tip.style.opacity = '1'
    tip.style.left = `${Math.min(e.clientX + 14, window.innerWidth - 330)}px`
    tip.style.top = `${e.clientY + 16}px`
  }
  const hideTip = () => { if (tipRef.current) tipRef.current.style.opacity = '0' }

  if (err) return <div className="mv"><p className="hint">{err}</p></div>
  if (!data) {
    return (
      <div className="flex items-center justify-center py-20 gap-3">
        <span className="w-4 h-4 rounded-full border-2 border-white/20 border-t-white/70 animate-spin" />
        <span className="text-sm" style={{ color: 'var(--text2)' }}>{t('Загрузка данных…')}</span>
      </div>
    )
  }
  if (!calc) return <div className="mv"><p className="hint">{t('Данных пока нет.')}</p></div>

  const { CUR, N, keys, upto, M } = calc
  const PREV = keys.length > 1 ? keys[keys.length - 2] : null
  const span = t('1–{n}{nb}число', { n: N, nb: ' ' })
  const spanHead = t('1–{n}{nb}число', { n: N, nb: NB })
  const limited = (k: string, md: Mode) => md === 'same' || k === CUR
  const period = (k: string, md: Mode) => limited(k, md) ? `${nom(k)} ${span}` : nom(k)

  // ── Таблица «Месяц к месяцу»
  const mainTable = (md: Mode) => {
    const dm = M[md]
    return (
      <div className="card"><div className="wrap"><table className="t">
        <thead><tr>
          <th className="c head lbl" />
          {keys.map(k => (
            <th key={k} className={`c head${k === CUR ? ' col-cur' : ''}`}>
              {nom(k)}
              {k === CUR
                ? md === 'full' ? <span className="sub sub-live">{t('идёт · {span}', { span: spanHead })}</span> : <span className="sub">{spanHead}</span>
                : md === 'same' ? <span className="sub">{spanHead}</span> : null}
            </th>
          ))}
          <th className="c head col-spark">{t('Динамика')}</th>
        </tr></thead>
        <tbody>
          {ROWS.map(row => {
            if ('sec' in row) {
              return <tr key={row.sec}><td className="c lbl sec">{t(row.sec)}</td><td className="c sec-fill" colSpan={keys.length + 1} /></tr>
            }
            const { key, fmt, better } = row
            const label = t(row.label)
            const series = keys.map(k => dm[k][key])
            const inProgress = (k: string) => md === 'full' && k === CUR && COUNTERS.has(key)
            return (
              <tr key={key}>
                <td className="c lbl">{label}</td>
                {keys.map((k, i) => {
                  const v = dm[k][key]
                  const shown = v == null ? '—' : fmt(v)
                  const comparable = i > 0 && !inProgress(k)
                  return (
                    <td key={k} className={`c val${k === CUR ? ' col-cur' : ''}${!v ? ' zero' : ''}${inProgress(k) ? ' partial' : ''}`}
                      data-tip={`${period(k, md)}: ${label.toLocaleLowerCase()} — ${shown}`}>
                      <span className="v">{shown}</span>
                      {comparable ? <Delta cur={v} prev={dm[keys[i - 1]][key]} better={better} /> : <NoDelta />}
                    </td>
                  )
                })}
                <td className="c col-spark"><Spark values={series} dashedLast={md === 'full' && COUNTERS.has(key)} /></td>
              </tr>
            )
          })}
        </tbody>
      </table></div></div>
    )
  }

  // ── Столбики по месяцам: у каждого графика своя шкала
  const bars = (title: string, key: Key, fmt: Fmt, md: Mode, note: string) => {
    const bv = Object.fromEntries(keys.map(k => [k, M[md][k][key] || 0])) as Record<string, number>
    const hi = Math.max(...Object.values(bv)) || 1
    const top = hi * 1.15
    const w = 420, h = 200, pl = 8, pr = 8, pt = 22, pb = 34
    const bw = (w - pl - pr) / keys.length
    const bar = 28
    const nonzero = keys.filter(k => bv[k])
    const best = key !== 'cpl'
      ? keys.reduce((a, b) => (bv[b] > bv[a] ? b : a), keys[0])
      : nonzero.length ? nonzero.reduce((a, b) => (bv[b] < bv[a] ? b : a), nonzero[0]) : null
    const hatch = `mv-hatch-${key}-${md}`
    return (
      <div className="chart" key={key}>
        <div className="ch-title">{title}</div>
        <div className="ch-sub">{note}</div>
        <svg viewBox={`0 0 ${w} ${h}`} width="100%" role="img" aria-label={title}>
          <defs>
            <pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="color-mix(in srgb,var(--accent) 18%,var(--surface))" />
              <line x1="0" y1="0" x2="0" y2="6" stroke="var(--accent)" strokeWidth="2" />
            </pattern>
          </defs>
          <line x1={pl} y1={h - pb} x2={w - pr} y2={h - pb} stroke="var(--border)" strokeWidth="1" />
          {keys.map((k, i) => {
            const v = bv[k]
            const x = pl + i * bw + (bw - bar) / 2
            const bh = (h - pt - pb) * v / top
            const y = h - pb - bh
            const r = Math.min(4, bh)
            const inprog = md === 'full' && k === CUR && key !== 'cpl'
            const d = `M${x.toFixed(1)},${h - pb} V${(y + r).toFixed(1)} Q${x.toFixed(1)},${y.toFixed(1)} ${(x + r).toFixed(1)},${y.toFixed(1)} H${(x + bar - r).toFixed(1)} Q${(x + bar).toFixed(1)},${y.toFixed(1)} ${(x + bar).toFixed(1)},${(y + r).toFixed(1)} V${h - pb} Z`
            return (
              <g key={k}>
                <g className="bar" data-tip={`${period(k, md)}: ${fmt(v)}`}>
                  <rect x={(pl + i * bw).toFixed(1)} y={pt - 6} width={bw.toFixed(1)} height={h - pt - pb + 6} fill="transparent" />
                  <path d={d} fill={inprog ? `url(#${hatch})` : 'var(--accent)'} opacity="1" {...(inprog ? { stroke: 'var(--accent)', strokeWidth: 1.5 } : {})} />
                </g>
                {(k === CUR || k === best) && <text x={(x + bar / 2).toFixed(1)} y={(y - 6).toFixed(1)} textAnchor="middle" className="bl">{fmt(v)}</text>}
                <text x={(x + bar / 2).toFixed(1)} y={h - pb + 18} textAnchor="middle" className={`bx${k === CUR ? ' bx-cur' : ''}`}>{short(k)}</text>
              </g>
            )
          })}
        </svg>
      </div>
    )
  }

  const charts = (md: Mode) => {
    const note = md === 'same'
      ? t('{span} каждого месяца', { span })
      : t('целые месяцы · {m} — штриховкой, идёт {span}', { m: nomLow(CUR), span })
    const cplNote = md === 'same'
      ? t('{span} каждого месяца', { span })
      : t('целые месяцы · у {m} по {span}', { m: gen(CUR), span })
    return (
      <div className="charts">
        {bars(t('Новые заявки'), 'leads', grp, md, note)}
        {bars(t('Предоплаты'), 'prepay', grp, md, note)}
        {bars(t('Цена заявки'), 'cpl', money, md, cplNote)}
      </div>
    )
  }

  // ── Группы «Маркетинга РНП»: у каждой своя воронка
  const lostMonths = keys.flatMap((k, i) => {
    const names = data.groups.filter(g => g.lost[i]).map(g => g.name)
    return names.length ? [`${prep(k)} — ${names.join(', ')}`] : []
  })
  const groupsTable = (md: Mode) => (
    <div className="card"><div className="wrap"><table className="t">
      <thead><tr>
        <th className="c head lbl" />
        {keys.map(k => <th key={k} className={`c head${k === CUR ? ' col-cur' : ''}`}>{nom(k)}</th>)}
      </tr></thead>
      <tbody>
        {data.groups.flatMap(g => {
          const gv = keys.map((k, i) => (g.byMonth[i] ? metrics(vals(g.byMonth[i]!, upto(k, md))) : null))
          return [
            <tr key={`${g.name}-sec`}><td className="c lbl sec">{g.name}</td><td className="c sec-fill" colSpan={keys.length} /></tr>,
            ...GROUP_ROWS.map(({ key, label, fmt, better }) => {
              let prev: number | null = null
              return (
                <tr key={`${g.name}-${key}`}>
                  <td className="c lbl">{t(label)}</td>
                  {keys.map((k, i) => {
                    const v = gv[i]
                    const cls = k === CUR ? ' col-cur' : ''
                    if (!v) {
                      prev = null
                      return <td key={k} className={`c val zero${cls}`}><span className="v">—</span><NoDelta /></td>
                    }
                    // Заявки есть, а расхода нет вовсе: расход месяца записан мимо группы
                    if (SPEND_KEYS.has(key) && g.lost[i]) {
                      prev = null
                      return (
                        <td key={k} className={`c val zero${cls}`}
                          data-tip={t('{inMonth} расход не попал в группу — в листе расходов он записан не на неё. Общий итог месяца верный.', { inMonth: cap(prep(k)) })}>
                          <span className="v">{t('нет')}<sup>*</sup></span><NoDelta />
                        </td>
                      )
                    }
                    const x = v[key]
                    const inProgress = md === 'full' && k === CUR && COUNTERS.has(key)
                    const comparable = i > 0 && !inProgress
                    const shown = x == null ? '—' : fmt(x)
                    const cell = (
                      <td key={k} className={`c val${cls}${!x ? ' zero' : ''}${inProgress ? ' partial' : ''}`} data-tip={`${g.name} · ${nom(k)}: ${t(label).toLocaleLowerCase()} — ${shown}`}>
                        <span className="v">{shown}</span>
                        {comparable ? <Delta cur={x} prev={prev} better={better} /> : <NoDelta />}
                      </td>
                    )
                    prev = x
                    return cell
                  })}
                </tr>
              )
            }),
          ]
        })}
      </tbody>
    </table></div>
      {lostMonths.length > 0 && (
        <div className="foot-note">
          <sup>*</sup> {t('Расход не попал в свою группу: {list}. В листе расходов он был записан не на неё, общий итог месяца при этом верный. С декабря 2026 расход записывается по источникам, а группа считается суммой своих источников.', {
            list: lostMonths.join('; '),
          })}
        </div>
      )}
    </div>
  )

  // Пример «назначено → проведено» выше 100 % — для пояснения под таблицей
  const over100 = keys.find(k => (M.same[k].cv2 ?? 0) > 1)
  const cur = M.same[CUR], prev = PREV ? M.same[PREV] : null

  return (
    <div className="mv" onMouseMove={onMove} onMouseLeave={hideTip}>
      <div className="mv-tip" ref={tipRef} />

      <div className="bar-row">
        <div className="hint">{t('Как сравнивать')}</div>
        <div className="seg">
          <button className={mode === 'full' ? 'on' : ''} onClick={() => setMode('full')}>{t('Итог месяца, как в РНП')}</button>
          <button className={mode === 'same' ? 'on' : ''} onClick={() => setMode('same')}>{t('На ту же дату · 1–{n} число', { n: N })}</button>
        </div>
      </div>

      {PREV && prev && (
        <>
          <div className="section-label">{t('{cur} против {prev} · 1–{n} число', { cur: nom(CUR), prev: gen(PREV), n: N })}</div>
          <div className="tiles-box"><div className="tiles">
            {TILES.map(({ key, label, fmt, better }) => {
              const c = cur[key], p = prev[key]
              return (
                <div className="tile" key={key}>
                  <div className="tile-l">{t(label)}</div>
                  <div className="tile-v">{c == null ? '—' : fmt(c)}</div>
                  <div className="tile-c">
                    <Delta cur={c} prev={p} better={better} />
                    <span className="tile-p">{prep(PREV)}: {p == null ? '—' : fmt(p)}</span>
                  </div>
                </div>
              )
            })}
          </div></div>
        </>
      )}

      <div className="section-label">
        {t('Месяц к месяцу')}
        <span className="hint">{mode === 'same'
          ? t('— каждый месяц за {span}', { span })
          : t('— «Итог» каждого месяца из «Маркетинга РНП»; {m} ещё идёт, его счётчики серые и без сравнения', { m: nomLow(CUR) })}</span>
      </div>
      {mainTable(mode)}
      <div className="legend">
        <span><span className="d d-good">▲ 12 %</span> {t('лучше прошлого месяца')}</span>
        <span><span className="d d-bad">▼ 12 %</span> {t('хуже')}</span>
        <span><span className="d d-flat">▲ 12 %</span> {t('без оценки (расход)')}</span>
        <span><svg width="34" height="10"><line x1="2" y1="5" x2="32" y2="5" stroke="var(--accent)" strokeWidth="2" /></svg> {t('динамика с {m}', { m: gen(keys[0]) })}</span>
        {mode === 'full' && <span><svg width="34" height="10"><line x1="2" y1="5" x2="32" y2="5" stroke="var(--accent)" strokeWidth="2" strokeDasharray="3 3" /></svg> {t('{m} ещё идёт', { m: nomLow(CUR) })}</span>}
      </div>
      <div className="hint" style={{ marginTop: 4 }}>
        {t('Конверсия — отношение событий одного периода: собеседование, назначенное в конце месяца, проводят уже в следующем, поэтому «назначено → проведено» бывает выше 100 %')}
        {over100 ? t(' ({m} на {span})', { m: nomLow(over100), span }) : ''}.
      </div>

      <div className="section-label">{t('По месяцам на графике')}</div>
      {charts(mode)}

      {data.groups.length > 0 && (
        <>
          <div className="section-label">
            {t('Группы «Маркетинга РНП» по месяцам')}
            <span className="hint">{mode === 'same'
              ? t('— те же группы и источники в них, что в «Маркетинге РНП»; {span}', { span })
              : t('— те же группы и источники в них, что в «Маркетинге РНП»; целые месяцы, {m} по {n}-е', { m: nomLow(CUR), n: N })}</span>
          </div>
          {groupsTable(mode)}
        </>
      )}
    </div>
  )
}
