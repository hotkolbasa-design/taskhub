'use client'

// Раздел CRM → «Хантеры», вид v2 — перенос утверждённого макета один к одному. Страница строится
// HTML-строкой (lib/crm/hunters-v2-view.ts), поведение навешивается отдельно: так вёрстка и
// пересчёт остаются теми же, что в макете, а не пересказом на JSX.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Hunter, HunterReport, NbData } from '@/lib/crm/types'
import type { HvPatch } from '@/lib/crm/hunters-v2'
import { renderHunters2 } from '@/lib/crm/hunters-v2-view'
import { attachHunters2 } from './hunters-v2-behaviour'
import { useReloadOnDeploy } from '@/components/common/use-reload-on-deploy'
import { INTL_LOCALE, t } from '@/lib/i18n'
import './hunters-v2.css'

const post = (body: Record<string, unknown>) =>
  fetch('/api/crm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

async function fetchReport(monthKey: string, fresh: boolean): Promise<HunterReport> {
  const res = await fetch(`/api/crm?action=hunters&month=${monthKey}${fresh ? '&fresh=1' : ''}`)
  if (!res.ok) throw new Error(String(res.status))
  return (await res.json()) as HunterReport
}

// «Новые лиды и база» — отдельный запрос: он читает Битрикс по всем номерам месяца и считается дольше
// остального раздела, поэтому раздел показывается сразу, а этот блок дорисовывается, когда готов
async function fetchNewBase(monthKey: string, fresh: boolean): Promise<NbData | null> {
  const res = await fetch(`/api/crm?action=hunters-nb&month=${monthKey}${fresh ? '&fresh=1' : ''}`)
  if (!res.ok) throw new Error(String(res.status))
  return (await res.json()) as NbData | null
}

type NbState = NbData | 'loading' | 'error' | null

const REFRESH_MS = 5 * 60_000

export function HuntersV2({ monthKey }: { monthKey: string }) {
  const [report, setReport] = useState<HunterReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [freezing, setFreezing] = useState(false)
  const [msg, setMsg] = useState('')
  const [nb, setNb] = useState<NbState>('loading')
  const rootRef = useRef<HTMLDivElement | null>(null)
  // раскрытые группы и прочее состояние вида: страница перерисовывается после каждой правки
  const uiRef = useRef<Record<string, unknown>>({})
  const focusRef = useRef<string | null>(null)
  const scrollRef = useRef<number[] | null>(null)

  // страница перерисовывается целиком — запоминаем фокус и прокрутку таблиц вбок
  const rememberFocus = () => {
    const el = document.activeElement as HTMLElement | null
    focusRef.current = rootRef.current?.contains(el) ? el?.closest('[data-fk]')?.getAttribute('data-fk') ?? null : null
    scrollRef.current = [...(rootRef.current?.querySelectorAll('.scroll') ?? [])].map(x => x.scrollLeft)
  }
  // до первой отрисовки запоминать нечего: иначе раздел не прокрутится к сегодняшнему дню
  const keepView = useCallback(() => { if (rootRef.current?.childElementCount) rememberFocus() }, [])

  // ошибка при обновлении не стирает уже показанные цифры
  const applyNb = useCallback((p: Promise<NbData | null>) => p
    .then(d => { keepView(); setNb(d) })
    .catch(() => setNb(prev => (prev && typeof prev === 'object' ? prev : 'error'))), [keepView])

  const load = useCallback(async (fresh: boolean) => {
    if (fresh) setRefreshing(true)
    if (fresh) applyNb(fetchNewBase(monthKey, true))
    try {
      setReport(await fetchReport(monthKey, fresh))
    } catch {
      setMsg(t('Не удалось загрузить данные. Обновите страницу.'))
    } finally { setLoading(false); setRefreshing(false) }
  }, [monthKey, applyNb])

  // смена месяца пересоздаёт раздел (key в crm-dashboard), поэтому здесь только первая загрузка
  useEffect(() => {
    let alive = true
    fetchReport(monthKey, false)
      .then(rep => { if (alive) setReport(rep) })
      .catch(() => { if (alive) setMsg(t('Не удалось загрузить данные. Обновите страницу.')) })
      .finally(() => { if (alive) setLoading(false) })
    applyNb(fetchNewBase(monthKey, false).then(d => { if (!alive) throw new Error('gone'); return d }))
    return () => { alive = false }
  }, [monthKey, applyNb])

  // человек печатает или открыт список — ни данные, ни страницу не трогаем, чтобы не сбить ввод
  const busy = useCallback(() => {
    const root = rootRef.current
    const el = document.activeElement
    return !!root?.querySelector('.hv2-pop:not([hidden])')
      || (!!root?.contains(el) && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement))
  }, [])

  // Хантеры держат раздел открытым весь день: идущий месяц подтягивается сам раз в пять минут и при возврате
  // на вкладку, а после выкатки вкладка переходит на новую сборку сама
  useReloadOnDeploy(busy)
  const computedAt = report?.computedAt
  const liveMonth = !!report && report.monthKey >= report.today.slice(0, 7)
  useEffect(() => {
    if (!computedAt || !liveMonth) return
    let running = false
    let alive = true
    const tick = async () => {
      if (running || document.hidden || Date.now() - Date.parse(computedAt) < REFRESH_MS) return
      if (busy()) return
      running = true
      try {
        const next = await fetchReport(monthKey, false)
        if (alive && !busy()) { rememberFocus(); setReport(next) }
        const nbNext = await fetchNewBase(monthKey, false)
        if (alive && !busy()) { rememberFocus(); setNb(nbNext) }
      } catch {} finally { running = false }
    }
    const timer = setInterval(tick, 60_000)
    document.addEventListener('visibilitychange', tick)
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', tick) }
  }, [monthKey, computedAt, liveMonth, busy])

  const save = useCallback(async (patch: HvPatch): Promise<boolean> => {
    try {
      const res = await post({ action: 'saveHunterCfg', month: monthKey, ...patch })
      if (!res.ok) return false
      const out = (await res.json()) as { cfg?: HunterReport['cfg'] }
      rememberFocus()
      setReport(r => (r && out.cfg ? { ...r, cfg: out.cfg } : r))
      // связь с аккаунтом и список «кто видит» меняют права и подписи связей — их считает сервер,
      // праздники — оплату в отчёте; поэтому отчёт перечитывается без спиннера
      if (patch.links || patch.viewers || patch.experts || patch.holidays) {
        fetchReport(monthKey, false).then(fresh => { rememberFocus(); setReport(fresh) }).catch(() => {})
      }
      return true
    } catch { return false }
  }, [monthKey])

  const saveNote = useCallback(async (text: string): Promise<boolean> => {
    try {
      const res = await post({ action: 'saveHunterNote', monthKey, note: text })
      if (!res.ok) return false
      rememberFocus()
      setReport(r => (r ? { ...r, note: text } : r))
      return true
    } catch { return false }
  }, [monthKey])

  // состав меняет сам расчёт (кто в отчёте, доли ставки) — после записи месяц пересчитывается
  const saveRoster = useCallback(async (list: Hunter[]): Promise<boolean> => {
    try {
      const res = await post({ action: 'saveHunters', hunters: list })
      if (!res.ok) return false
      await load(true)
      return true
    } catch { return false }
  }, [load])

  const freeze = useCallback(async () => {
    setFreezing(true); setMsg('')
    try {
      const res = await post({ action: 'freezeHunters', monthKey, force: true })
      const out = (await res.json()) as { status?: string }
      // Сырые звонки прошлых месяцев уезжают в архивную таблицу: пересобрать снимок
      // можно только пока они на месте, и прежний снимок при этом остаётся целым
      setMsg(out.status === 'frozen' ? t('Снимок пересобран.')
        : out.status === 'no-data' ? t('Пересобрать не из чего: звонки этого месяца уже в архиве. Прежний снимок остался как был.')
        : out.status === 'kept' ? t('Звонков этого месяца в таблице уже меньше, чем в снимке, — часть ушла в архив. Прежний снимок остался как был.')
        : t('Снимок не сохранён.'))
      if (out.status === 'frozen') await load(true)
    } finally { setFreezing(false) }
  }, [monthKey, load])

  const html = useMemo(() => (report ? renderHunters2(report, report.today, nb) : ''), [report, nb])

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root || !report) return
    const detach = attachHunters2(root, { report, save, saveNote, saveRoster, ui: uiRef.current })
    const key = focusRef.current
    focusRef.current = null
    const left = scrollRef.current
    scrollRef.current = null
    root.querySelectorAll('.scroll').forEach((x, i) => {
      if (left) { if (left[i]) x.scrollLeft = left[i]; return }
      // первое открытие: сегодняшний день должен быть виден без прокрутки
      const day = x.querySelector('th.today')?.getBoundingClientRect()
      const avg = x.querySelector('th.avgh')?.getBoundingClientRect()
      if (day && avg) x.scrollLeft += Math.max(0, day.right + day.width - Math.min(avg.left, x.getBoundingClientRect().right))
    })
    if (key) {
      const el = root.querySelector<HTMLElement>(`[data-fk="${CSS.escape(key)}"]`)
      if (el) {
        el.focus()
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          const n = el.value.length
          try { el.setSelectionRange(n, n) } catch {}
        }
      }
    }
    return detach
  }, [html, report, save, saveNote, saveRoster])

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-16 justify-center text-sm" style={{ color: 'var(--text2)' }}>
        <span className="w-4 h-4 rounded-full border-2 border-white/20 border-t-white/70 animate-spin" />
        {t('Считаем звонки за месяц…')}
      </div>
    )
  }
  if (!report) {
    return <div className="py-16 text-center text-sm" style={{ color: 'var(--text2)' }}>{msg}</div>
  }

  const monthOver = report.monthKey < report.today.slice(0, 7)
  const btn = (busy: boolean) => ({
    background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)',
    cursor: busy ? 'default' : 'pointer',
  })

  return (
    <div>
      <div className="flex items-center justify-between gap-3 flex-wrap mb-2">
        <div className="text-xs" style={{ color: 'var(--text2)' }}>
          {t('Данные на {time}', { time: new Date(report.computedAt).toLocaleString(INTL_LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) })}
          {report.frozen && ` · ${t('месяц закрыт снимком')}`}
        </div>
        <div className="flex items-center gap-2">
          {monthOver && report.access?.mgr && (
            <button onClick={freeze} disabled={freezing} className="text-xs px-3 py-1.5 rounded-lg flex items-center gap-1.5"
              title={report.frozen ? t('Нужно после изменения состава: снимок пересчитается по сырым звонкам, пока они не уехали в архив.') : undefined}
              style={btn(freezing)}>
              {freezing && <span className="w-3 h-3 rounded-full border-2 border-current/20 border-t-current animate-spin" />}
              {freezing ? t('Фиксируем…') : report.frozen ? t('Пересобрать снимок') : t('Зафиксировать месяц')}
            </button>
          )}
          <button onClick={() => load(true)} disabled={refreshing} className="text-xs px-3 py-1.5 rounded-lg flex items-center gap-1.5"
            style={btn(refreshing)}>
            {refreshing && <span className="w-3 h-3 rounded-full border-2 border-current/20 border-t-current animate-spin" />}
            {refreshing ? t('Пересчитываем…') : t('Пересчитать')}
          </button>
        </div>
      </div>
      {msg && (
        <div className="rounded-xl px-3 py-2 text-xs mb-2" style={{ background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)' }}>
          {msg}
        </div>
      )}
      <div ref={rootRef} className="hv2" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  )
}
