'use client'

// «Чужие чаты» — перенос утверждённого макета один к одному
// (~/Система чатов/Макет чужих чатов: вкладки «Что видит сотрудник» и «Что видите вы»).
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { t, LOCALE } from '@/lib/i18n'
import {
  REASONS, STATUS_ADMIN, STATUS_MY, sortComplaints, normalizePhone, formatPhone,
  type Complaint, type ComplaintStatus,
} from '@/lib/chaty/types'
import { submitComplaints, queueComplaints, closeComplaint } from '@/app/(dashboard)/chaty/actions'
import { useKeepInView } from '@/components/common/use-keep-in-view'

type Colleague = { name: string; position: string | null }
type Patch = Partial<Complaint> & { status: ComplaintStatus }

const RANK: Record<ComplaintStatus, number> = { new: 0, queued: 1, fixed: 2, rejected: 2 }
const errText = (e: unknown) => (e instanceof Error ? e.message : t('Не удалось сохранить'))

// 08.12 11:20 — время Алматы, как в журнале жалоб; в английском месяц словом
function when(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  const time = d.toLocaleTimeString('ru-RU', { timeZone: 'Asia/Almaty', hour: '2-digit', minute: '2-digit', hour12: false })
  const date = LOCALE === 'en'
    ? d.toLocaleDateString('en-US', { timeZone: 'Asia/Almaty', month: 'short', day: 'numeric' })
    : d.toLocaleDateString('ru-RU', { timeZone: 'Asia/Almaty', day: '2-digit', month: '2-digit' })
  return `${date} ${time}`
}

function Chip({ status, map }: { status: ComplaintStatus; map: typeof STATUS_ADMIN }) {
  return (
    <span style={{ padding: '2px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600, color: map[status].color, background: 'var(--surface2)' }}>
      {t(map[status].label)}
    </span>
  )
}

const Spinner = () => (
  <span className="inline-block w-3.5 h-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" style={{ verticalAlign: '-2px', marginRight: 7 }} />
)

export default function ChatyClient({ isAdmin, items: initial, colleagues }: {
  isAdmin: boolean
  items: Complaint[]
  colleagues: Colleague[]
}) {
  const router = useRouter()
  // Оптимистичные правки поверх данных сервера. Правка действует, пока сервер «отстаёт» по статусу:
  // как только из базы пришёл тот же или более поздний статус (в том числе от разбора), она не нужна
  const [patch, setPatch] = useState<Record<number, Patch>>({})
  const [added, setAdded] = useState<Complaint[]>([])

  const items = useMemo(() => {
    const ids = new Set(initial.map(c => c.id))
    return sortComplaints([...added.filter(c => !ids.has(c.id)), ...initial].map(c => {
      const p = patch[c.id]
      return p && RANK[p.status] > RANK[c.status] ? { ...c, ...p } : c
    }))
  }, [initial, added, patch])

  // «Статус меняется сам»: разбор пишет в базу мимо приложения — подтягиваем раз в минуту и при возврате на вкладку
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') router.refresh() }
    const i = setInterval(tick, 60000)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(i); document.removeEventListener('visibilitychange', tick) }
  }, [router])

  const dropPatch = (ids: number[]) => setPatch(p => {
    const n = { ...p }
    for (const id of ids) delete n[id]
    return n
  })

  return (
    <div className="ch-wrap">
      <style>{CSS}</style>
      {isAdmin
        ? <AdminView items={items} setPatch={setPatch} dropPatch={dropPatch} />
        : <EmployeeView items={items} colleagues={colleagues} onAdded={list => setAdded(a => [...list, ...a])} />}
    </div>
  )
}

/* ───────── сотрудник ───────── */

type Pair = { key: number; phone: string; chatName: string; error?: string }

function EmployeeView({ items, colleagues, onAdded }: {
  items: Complaint[]
  colleagues: Colleague[]
  onAdded: (list: Complaint[]) => void
}) {
  const keyRef = useRef(1)
  const [pairs, setPairs] = useState<Pair[]>([{ key: 0, phone: '', chatName: '' }])
  const [reason, setReason] = useState<string>(REASONS[0])
  const [shouldOwn, setShouldOwn] = useState('')
  const [comment, setComment] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [focusKey, setFocusKey] = useState<number | null>(null)

  const setPair = (key: number, f: Partial<Pair>) =>
    setPairs(ps => ps.map(p => (p.key === key ? { ...p, ...f } : p)))

  function addPair() {
    const key = keyRef.current++
    setPairs(ps => [...ps, { key, phone: '', chatName: '' }])
    setFocusKey(key)
  }

  async function submit() {
    setError(null)
    setNotice(null)
    // Проверка до отправки — те же правила, что на сервере
    const checked = pairs.map(p => ({
      ...p,
      error: !p.phone.trim() ? t('Укажите номер из шапки чата')
        : !normalizePhone(p.phone) ? t('Номер не похож на казахстанский — проверьте цифры') : undefined,
    }))
    if (checked.some(p => p.error)) { setPairs(checked); return }

    setSending(true)
    try {
      const res = await submitComplaints({
        chats: pairs.map(p => ({ phone: p.phone, chatName: p.chatName })), reason, shouldOwn, comment,
      })
      const ok = res.flatMap(r => (r.ok ? [r.item] : []))
      const failed = res.flatMap(r => (r.ok ? [] : [{ ...pairs[r.index], error: r.error }]))
      if (ok.length) onAdded(ok)
      if (failed.length) {
        setPairs(failed)
      } else {
        setPairs([{ key: keyRef.current++, phone: '', chatName: '' }])
        setReason(REASONS[0])
        setShouldOwn('')
        setComment('')
      }
      if (ok.length) setNotice(ok.length === 1 ? t('Заявка отправлена') : t('Отправлено заявок: {n}', { n: ok.length }))
    } catch (e) {
      setError(errText(e))
    }
    setSending(false)
  }

  return (
    <>
      <div className="ch-sec">
        <div><h1 className="ch-h1">{t('Чужие чаты')}</h1>
          <p className="ch-sub">{t('Если в WhatsApp-приложении приходит чат клиента, которого вы не ведёте, — напишите здесь. Разберём и уберём.')}</p></div>
      </div>

      <div className="ch-sec">
        <div className="ch-form">
          {pairs.map((p, i) => (
            <div key={p.key} className={i > 0 ? 'ch-pair' : undefined} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label className="ch-f" htmlFor={`ch-phone-${p.key}`}>
                  {t('Номер из чата · обязательно')}
                  {i > 0 && (
                    <button type="button" className="ch-b-remove" onClick={() => setPairs(ps => ps.filter(x => x.key !== p.key))}>
                      {t('Убрать')}
                    </button>
                  )}
                </label>
                <input id={`ch-phone-${p.key}`} className="ch-inp" inputMode="tel" placeholder="+7 707 123 45 67" style={{ maxWidth: 260 }}
                  autoFocus={focusKey === p.key}
                  value={p.phone} onChange={e => setPair(p.key, { phone: e.target.value, error: undefined })} />
                {p.error
                  ? <div className="ch-err" style={{ marginTop: 5 }}>{p.error}</div>
                  : <div className="ch-muted" style={{ marginTop: 5 }}>{t('Откройте чат в приложении — номер написан в шапке над перепиской')}</div>}
              </div>
              <div><label className="ch-f" htmlFor={`ch-name-${p.key}`}>{t('Как подписан чат')}</label>
                <input id={`ch-name-${p.key}`} className="ch-inp" placeholder={t('Иванова Анна | Рег...')} style={{ maxWidth: 360 }}
                  value={p.chatName} onChange={e => setPair(p.key, { chatName: e.target.value })} /></div>
            </div>
          ))}
          <div><label className="ch-f">{t('Что не так')}</label>
            <div className="ch-chips">
              {REASONS.map(r => (
                <button key={r} type="button" className={`ch-chip${reason === r ? ' on' : ''}`} onClick={() => setReason(r)}>{t(r)}</button>
              ))}
            </div>
          </div>
          <div><label className="ch-f" htmlFor="ch-own">{t('Кто должен вести этот чат · если знаете')}</label>
            <ColleagueInput value={shouldOwn} onChange={setShouldOwn} colleagues={colleagues} /></div>
          <div><label className="ch-f" htmlFor="ch-comment">{t('Что написать от себя')}</label>
            <textarea id="ch-comment" className="ch-inp" placeholder={t('Например: клиент спрашивает про табель, это ученик другого ментора')}
              value={comment} onChange={e => setComment(e.target.value)} /></div>
          <button type="button" className="ch-b-add" onClick={addPair}>{t('+ Ещё один чат')}</button>
          {error && <div className="ch-err">{error}</div>}
          {notice && <div className="ch-ok">{notice}</div>}
          <div><button type="button" className="ch-b-main" disabled={sending} onClick={submit}>
            {sending && <Spinner />}{t('Отправить')}
          </button></div>
        </div>
      </div>

      <div className="ch-sec">
        <h1 className="ch-h1" style={{ fontSize: 17 }}>{t('Мои заявки')}</h1>
        <p className="ch-sub" style={{ marginBottom: 4 }}>{t('{n} шт. Статус меняется сам, писать в WhatsApp не нужно.', { n: items.length })}</p>
        {items.map(c => <MyCard key={c.id} c={c} />)}
      </div>
    </>
  )
}

function MyCard({ c }: { c: Complaint }) {
  const closed = c.status === 'fixed' || c.status === 'rejected'
  return (
    <div className="ch-card">
      <div className="ch-line">
        <Chip status={c.status} map={STATUS_MY} />
        <span className="ch-num">№{c.id}</span>
        <span className="ch-meta">{when(c.created_at)}</span>
      </div>
      <div className="ch-chat-row">
        <span className="ch-phone">{formatPhone(c.phone)}</span>
        {c.chat_name && <span className="ch-chat-name">{c.chat_name}</span>}
      </div>
      <div className="ch-what">{t(c.reason)}{c.comment ? ` · ${c.comment}` : ''}</div>
      {closed && c.answer ? (
        <div className="ch-otvet">
          <div className="ch-otvet-h">{t('Ответ')}</div>{c.answer}
          {c.resolved_at && <div className="ch-meta" style={{ marginTop: 6 }}>{when(c.resolved_at)}</div>}
        </div>
      ) : closed ? (
        // у перенесённой истории времени закрытия нет — тогда без даты
        <div className="ch-muted">{c.resolved_at ? t('Закрыта {d}', { d: when(c.resolved_at) }) : t('Заявка закрыта.')}</div>
      ) : c.status === 'queued' ? (
        <div className="ch-muted">{t('Разбираем в Битриксе и Wazzup. Как закончим — здесь появится ответ.')}</div>
      ) : (
        <div className="ch-muted">{t('Заявка принята. Ждёт разбора.')}</div>
      )}
    </div>
  )
}

// Поле «Кто должен вести» с подсказками по сотрудникам; можно вписать и своё
function ColleagueInput({ value, onChange, colleagues }: {
  value: string
  onChange: (v: string) => void
  colleagues: Colleague[]
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const dropRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const [pos, setPos] = useState({ top: 0, left: 0, width: 300 })

  const q = value.trim().toLowerCase()
  const list = useMemo(
    () => (q ? colleagues.filter(c => c.name.toLowerCase().includes(q) && c.name.toLowerCase() !== q) : []).slice(0, 8),
    [q, colleagues],
  )
  const shown = open && list.length > 0
  useKeepInView(shown, dropRef, inputRef)

  useEffect(() => {
    if (!shown) return
    const close = (e: Event) => { if (!dropRef.current?.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close) }
  }, [shown])

  function place() {
    const r = inputRef.current?.getBoundingClientRect()
    if (r) setPos({ top: r.bottom + 4, left: r.left, width: r.width })
  }
  function pick(c: Colleague) { onChange(c.name); setOpen(false) }

  return (
    <>
      <input ref={inputRef} id="ch-own" className="ch-inp" placeholder={t('Начните вводить имя')} style={{ maxWidth: 300 }}
        autoComplete="off" value={value}
        onChange={e => { onChange(e.target.value); setHi(0); place(); setOpen(true) }}
        onFocus={() => { place(); setOpen(true) }}
        onBlur={() => setOpen(false)}
        onKeyDown={e => {
          if (!shown) return
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, list.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)) }
          else if (e.key === 'Enter') { e.preventDefault(); pick(list[Math.min(hi, list.length - 1)]) }
          else if (e.key === 'Escape') setOpen(false)
        }} />
      {shown && createPortal(
        <div ref={dropRef} className="ch-drop" style={{ top: pos.top, left: pos.left, width: Math.max(pos.width, 240) }}>
          {list.map((c, i) => (
            <button key={c.name} type="button" className={`ch-drop-item${i === Math.min(hi, list.length - 1) ? ' on' : ''}`}
              onMouseDown={e => e.preventDefault()} onMouseEnter={() => setHi(i)} onClick={() => pick(c)}>
              {c.name}{c.position && <span className="ch-meta"> · {c.position}</span>}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  )
}

/* ───────── руководитель ───────── */

type Tab = 'all' | ComplaintStatus
const TABS: { key: Tab; label: string }[] = [
  { key: 'all', label: 'Все' },
  { key: 'new', label: 'Новые' },
  { key: 'queued', label: 'На разборе' },
  { key: 'fixed', label: 'Исправлено' },
  { key: 'rejected', label: 'Не наш случай' },
]

function AdminView({ items, setPatch, dropPatch }: {
  items: Complaint[]
  setPatch: React.Dispatch<React.SetStateAction<Record<number, Patch>>>
  dropPatch: (ids: number[]) => void
}) {
  const [tab, setTab] = useState<Tab>('all')
  // Новые отмечены по умолчанию — храним только снятые галочки, чтобы пришедшие позже тоже были отмечены
  const [unchecked, setUnchecked] = useState<Set<number>>(new Set())
  const [queueing, setQueueing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const count = useMemo(() => {
    const c: Record<Tab, number> = { all: items.length, new: 0, queued: 0, fixed: 0, rejected: 0 }
    for (const z of items) c[z.status]++
    return c
  }, [items])
  // Бейдж в меню — сразу по списку страницы (с оптимистичными правками): server actions идут по одному,
  // и пересчёт с сервера приходил через несколько секунд после «Отдать на разбор»
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('chat-complaints-count', { detail: count.new }))
  }, [count.new])
  const selected = items.filter(z => z.status === 'new' && !unchecked.has(z.id)).map(z => z.id)
  const visible = tab === 'all' ? items : items.filter(z => z.status === tab)

  function toggle(id: number) {
    setUnchecked(s => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }

  async function queue() {
    if (!selected.length) return
    const ids = selected
    const now = new Date().toISOString()
    setError(null)
    setQueueing(true)
    setPatch(p => ({ ...p, ...Object.fromEntries(ids.map(id => [id, { status: 'queued' as const, queued_at: now }])) }))
    try {
      const done = await queueComplaints(ids)
      dropPatch(ids.filter(id => !done.includes(id)))
      window.dispatchEvent(new Event('chat-complaints-changed'))
    } catch (e) {
      dropPatch(ids)
      setError(errText(e))
    }
    setQueueing(false)
  }

  async function close(z: Complaint, status: 'fixed' | 'rejected', answer: string) {
    setError(null)
    setPatch(p => ({ ...p, [z.id]: { status, answer: answer.trim() || z.answer, resolved_at: new Date().toISOString() } }))
    try {
      await closeComplaint(z.id, status, answer)
    } catch (e) {
      dropPatch([z.id])
      setError(errText(e))
    }
  }

  return (
    <>
      <div className="ch-sec">
        <div><h1 className="ch-h1">{t('Чужие чаты')}</h1>
          <p className="ch-sub">{t('Заявки сотрудников: чат приходит человеку, который этого клиента не ведёт')}</p></div>
      </div>

      <div className="ch-sec">
        <div className="ch-toolbar">
          <div className="ch-counts">
            <div className="ch-cnt"><b style={{ color: 'var(--yellow)' }}>{count.new}</b><span>{t('новых')}</span></div>
            <div className="ch-cnt"><b style={{ color: 'var(--accent)' }}>{count.queued}</b><span>{t('на разборе')}</span></div>
            <div className="ch-cnt"><b style={{ color: 'var(--green)' }}>{count.fixed}</b><span>{t('исправлено')}</span></div>
            <div className="ch-cnt"><b style={{ color: 'var(--text2)' }}>{count.rejected}</b><span>{t('не наш случай')}</span></div>
          </div>
          <button type="button" className="ch-b-main" disabled={queueing || !selected.length} onClick={queue}>
            {queueing && <Spinner />}{t('Отдать на разбор · {n}', { n: selected.length })}
          </button>
        </div>
        <div className="ch-hint">{t('Кнопка ставит отмеченные заявки в очередь. Дальше разбор идёт сам: карточки Битрикса по номеру, кто ответственный, кто видит чат — и правка. В заявке появляется «что сделано», сотрудник видит ответ у себя.')}</div>
        {error && <div className="ch-err">{error}</div>}
      </div>

      <div className="ch-sec">
        <div className="ch-tabs" style={{ marginBottom: 4 }}>
          {TABS.map(x => (
            <button key={x.key} type="button" className={`ch-tab${tab === x.key ? ' on' : ''}`} onClick={() => setTab(x.key)}>
              {t(x.label)} <span className="ch-num">{count[x.key]}</span>
            </button>
          ))}
        </div>
        {visible.length === 0 && <div className="ch-muted">{t('Здесь пока пусто.')}</div>}
        {visible.map(z => (
          <AdminRow key={z.id} z={z} checked={z.status === 'new' && !unchecked.has(z.id)} onToggle={() => toggle(z.id)} onClose={close} />
        ))}
      </div>
    </>
  )
}

function AdminRow({ z, checked, onToggle, onClose }: {
  z: Complaint
  checked: boolean
  onToggle: () => void
  onClose: (z: Complaint, status: 'fixed' | 'rejected', answer: string) => Promise<void>
}) {
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState<'fixed' | 'rejected' | null>(null)

  async function act(status: 'fixed' | 'rejected') {
    setBusy(status)
    await onClose(z, status, answer)
    setBusy(null)
  }

  const detail = [
    z.sees && <div key="s" className="ch-d-row"><span className="ch-d-k">{t('Чат видят')}</span>{z.sees}</div>,
    z.diagnosis && <div key="g" className="ch-d-row"><span className="ch-d-k">{t('Почему приходит')}</span>{z.diagnosis}</div>,
    z.plan && <div key="p" className="ch-d-row plan"><span className="ch-d-k" style={{ color: 'var(--yellow)' }}>{t('Что сделаю')}</span>{z.plan}</div>,
    z.done && <div key="d" className="ch-d-row done"><span className="ch-d-k" style={{ color: 'var(--green)' }}>{t('Что сделано')}</span>{z.done}</div>,
    z.answer && <div key="a" className="ch-d-row"><span className="ch-d-k">{t('Ответ сотруднику')}</span>{z.answer}</div>,
  ].filter(Boolean)

  return (
    <div className={`ch-arow${checked ? ' sel' : ''}`}>
      <div className="ch-arow-head">
        <label className="ch-cb">
          <input type="checkbox" checked={checked} disabled={z.status !== 'new'} onChange={onToggle}
            aria-label={t('Отдать на разбор')} />
        </label>
        <div className="ch-arow-main">
          <div className="ch-line">
            <Chip status={z.status} map={STATUS_ADMIN} />
            <span className="ch-num">№{z.id}</span>
            <span className="ch-meta">{when(z.created_at)}</span>
            <span className="ch-who">{z.author_name}{z.author_position && <span className="ch-meta"> · {z.author_position}</span>}</span>
          </div>
          <div className="ch-chat-row">
            <span className="ch-phone">{formatPhone(z.phone)}</span>
            {z.chat_name && <span className="ch-chat-name">{z.chat_name}</span>}
            <span className="ch-what-inline">{t(z.reason)}</span>
          </div>
          {(z.comment || z.should_own) && (
            <div className="ch-what">
              {z.comment}
              {z.should_own && <span className="ch-meta">{z.comment ? ' · ' : ''}{t('вести должен: {who}', { who: z.should_own })}</span>}
            </div>
          )}
        </div>
      </div>
      <div className="ch-detail">
        {detail.length ? detail : (
          <div className="ch-d-row ch-muted">
            {z.status === 'new' ? t('Ещё не разбирали — нажмите «Отдать на разбор».')
              : z.status === 'queued' ? t('В очереди: разбор ещё не начался.')
              : t('Закрыта без записи разбора.')}
          </div>
        )}
        {z.status === 'queued' && (
          <div className="ch-btn-row">
            <button type="button" className="ch-b-green" disabled={!!busy} onClick={() => act('fixed')}>
              {busy === 'fixed' && <Spinner />}{t('Исправлено')}
            </button>
            <button type="button" className="ch-b-ghost" disabled={!!busy} onClick={() => act('rejected')}>
              {busy === 'rejected' && <Spinner />}{t('Не наш случай')}
            </button>
            <input className="ch-inp-sm" placeholder={t('Ответ сотруднику (увидит он)')} value={answer} onChange={e => setAnswer(e.target.value)} />
          </div>
        )}
      </div>
    </div>
  )
}

// Стили макета как есть, с приставкой ch- (цвета — переменные TaskHub)
const CSS = `
.ch-wrap{max-width:1100px;margin:0 auto;padding:28px 24px 80px;color:var(--text)}
.ch-wrap button,.ch-wrap label,.ch-wrap input[type=checkbox]{cursor:pointer}
.ch-wrap button:disabled,.ch-wrap input[type=checkbox]:disabled{cursor:default}
.ch-wrap input[type=checkbox]{accent-color:var(--accent);width:15px;height:15px}
.ch-h1{font-size:21px;font-weight:600;margin:0}
.ch-sub{font-size:14px;color:var(--text2);margin:3px 0 0}
.ch-card,.ch-arow,.ch-form{background:var(--surface);border:1px solid var(--border);border-radius:14px}
.ch-card{padding:16px;display:flex;flex-direction:column;gap:9px}
.ch-form{padding:18px;display:flex;flex-direction:column;gap:14px}
.ch-pair{padding-top:14px;border-top:1px dashed var(--border)}
.ch-sec{display:flex;flex-direction:column;gap:12px;margin-bottom:28px}
.ch-line{display:flex;align-items:center;gap:9px;flex-wrap:wrap;font-size:12px;color:var(--text2)}
.ch-num{font-family:var(--font-mono),ui-monospace,SFMono-Regular,monospace}
.ch-meta{font-size:12px;color:var(--text2)}
.ch-who{font-size:12px;color:var(--text)}
.ch-phone{font-family:var(--font-mono),ui-monospace,SFMono-Regular,monospace;font-size:15px;font-weight:500;font-variant-numeric:tabular-nums}
.ch-chat-row{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.ch-chat-name{font-size:14px;color:var(--text2)}
.ch-what{font-size:14px;color:var(--text);white-space:pre-line;overflow-wrap:anywhere}
.ch-what-inline{font-size:13px;color:var(--accent);background:rgba(124,92,246,.1);padding:2px 8px;border-radius:6px}
.ch-muted{font-size:13px;color:var(--text2)}
.ch-err{font-size:13px;color:var(--red)}
.ch-ok{font-size:13px;color:var(--green)}
.ch-otvet{white-space:pre-line;overflow-wrap:anywhere;background:rgba(18,160,122,.07);border:1px solid rgba(18,160,122,.25);border-radius:10px;padding:10px 12px;font-size:14px}
.ch-otvet-h{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--green);margin-bottom:4px;font-weight:600}
label.ch-f{font-size:13px;color:var(--text2);display:flex;align-items:baseline;gap:10px;margin-bottom:6px;cursor:default}
input.ch-inp,textarea.ch-inp{display:block;width:100%;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--surface);font:inherit;font-size:14px;color:var(--text);outline:none}
input.ch-inp:focus,textarea.ch-inp:focus,.ch-inp-sm:focus{border-color:var(--accent)}
textarea.ch-inp{min-height:62px;resize:vertical}
.ch-inp-sm{flex:1;min-width:220px;padding:7px 10px;border:1px solid var(--border);border-radius:8px;background:var(--surface);font:inherit;font-size:13px;color:var(--text);outline:none}
.ch-chips{display:flex;gap:7px;flex-wrap:wrap}
.ch-chip{padding:7px 12px;border-radius:9px;border:1px solid var(--border);background:var(--surface);font:inherit;font-size:13px;color:var(--text2)}
.ch-chip.on{background:rgba(124,92,246,.13);border-color:transparent;color:var(--accent);font-weight:600}
.ch-b-main{padding:11px 18px;border:none;border-radius:10px;background:var(--accent);color:#fff;font:inherit;font-size:14px;font-weight:600}
.ch-b-main:disabled{opacity:.55}
.ch-b-ghost{padding:8px 14px;border:1px solid var(--border);border-radius:9px;background:var(--surface);font:inherit;font-size:13px;color:var(--text2)}
.ch-b-green{padding:8px 14px;border:none;border-radius:9px;background:var(--green);color:#fff;font:inherit;font-size:13px;font-weight:600}
.ch-b-ghost:disabled,.ch-b-green:disabled{opacity:.6}
.ch-b-add{padding:8px 0;border:none;background:none;font:inherit;font-size:13px;color:var(--accent);text-align:left;align-self:flex-start}
.ch-b-remove{padding:0;border:none;background:none;font:inherit;font-size:12px;color:var(--text2);text-decoration:underline}
.ch-btn-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px}
.ch-arow{padding:14px 16px}
.ch-arow.sel{border-color:rgba(124,92,246,.45);box-shadow:0 0 0 1px rgba(124,92,246,.18)}
.ch-arow-head{display:flex;gap:12px;align-items:flex-start}
.ch-arow-main{flex:1;display:flex;flex-direction:column;gap:6px;min-width:0}
.ch-cb{padding-top:2px}
.ch-detail{margin:12px 0 0 28px;display:flex;flex-direction:column;gap:7px;padding-top:11px;border-top:1px dashed var(--border)}
.ch-d-row{font-size:13.5px;line-height:1.45;white-space:pre-line;overflow-wrap:anywhere}
.ch-d-k{display:block;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text2);font-weight:600;margin-bottom:2px}
.ch-d-row.plan{background:rgba(201,138,0,.07);border:1px solid rgba(201,138,0,.25);border-radius:10px;padding:9px 11px}
.ch-d-row.done{background:rgba(18,160,122,.07);border:1px solid rgba(18,160,122,.22);border-radius:10px;padding:9px 11px}
.ch-toolbar{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:13px 16px}
.ch-counts{display:flex;gap:16px;flex-wrap:wrap}
.ch-cnt b{font-size:19px;font-weight:600;font-variant-numeric:tabular-nums}
.ch-cnt span{display:block;font-size:12px;color:var(--text2)}
.ch-hint{font-size:13px;color:var(--text2);background:var(--surface2);border-radius:10px;padding:10px 13px}
.ch-tabs{display:flex;gap:6px;flex-wrap:wrap}
.ch-tab{padding:7px 14px;border-radius:9px;border:1px solid var(--border);background:var(--surface);font:inherit;font-size:14px;color:var(--text2)}
.ch-tab.on{background:rgba(124,92,246,.13);border-color:transparent;color:var(--accent);font-weight:600}
.ch-drop{position:fixed;z-index:60;max-height:280px;overflow-y:auto;background:var(--surface);border:1px solid var(--border);border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.12);padding:4px}
.ch-drop-item{display:block;width:100%;text-align:left;padding:8px 10px;border:none;border-radius:7px;background:none;font:inherit;font-size:14px;color:var(--text);cursor:pointer}
.ch-drop-item.on{background:var(--hover)}
`
