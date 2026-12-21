// Поведение раздела «Хантеры» (v2) поверх разметки renderHunters2: подсказки клеток, живая перекраска
// и пересчёт заработка по нормам, поповеры (аккаунт, сетка, дата, время, «кто видит»), запись правок.
// После успешной записи обёртка перерисовывает страницу целиком и вызывает attach заново, поэтому всё,
// что должно пережить перерисовку (свёрнутые группы, набранное и ещё не записанное), лежит в ctx.ui.
import type { Hunter, HunterReport, HvGrid, HvPersonCfg } from '@/lib/crm/types'
import type { HvPatch } from '@/lib/crm/hunters-v2'
import { barWidth, esc, fmt, gridCardHtml, gridRowHtml, hm, mark, offLabel, renderHunters2, status } from '@/lib/crm/hunters-v2-view'
import { numericDate, plural, t } from '@/lib/i18n'
import { rkName } from '@/lib/utils/work-calendar'

export type Hv2Ctx = {
  report: HunterReport
  save: (patch: HvPatch) => Promise<boolean>
  saveNote: (text: string) => Promise<boolean>
  saveRoster: (list: Hunter[]) => Promise<boolean>
  ui: Record<string, unknown>
}

type Ui = {
  closed?: Record<string, boolean>              // свёрнутые группы норм
  drafts?: Record<string, string>               // изменено, но сервер ещё не подтвердил: переживает перерисовку
  caret?: { fk: string; s: number; e: number }  // обёртка ставит курсор в конец поля, а правили, может, середину
  saved?: Record<string, number>                // когда поле записалось — отметка видна и после перерисовки
  chains?: Record<string, Promise<unknown>>     // записи одного вида идут по очереди, иначе старый ответ придёт последним
  reopen?: string                               // поповер, открытый в момент перерисовки
  reset?: () => void
}

type Job = { patch?: HvPatch; note?: string; roster?: Hunter[]; fks: [string, string][]; busy?: HTMLElement }

const DEBOUNCE = 600
const SAVED_MS = 1500

const MN = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
const MG = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']

const sel = (attr: string, v: string) => `[${attr}="${CSS.escape(v)}"]`
const digits = (s: string) => s.replace(/\D/g, '')
const num = (s: string | null | undefined) => Number(digits(s ?? '')) || 0
const tmv = (s: string | null | undefined) => {
  const m = /^(\d{2}):(\d{2})$/.exec(s ?? '')
  return m ? +m[1] * 60 + +m[2] : null
}
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const isText = (el: Element | null): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type === 'text')
const sdiffTxt = (d: number) => (d === 0 ? t('Совпадает с окладом здесь')
  : d > 0 ? t('Здесь на {sum} ₸ больше', { sum: fmt(Math.abs(d)) }) : t('Здесь на {sum} ₸ меньше', { sum: fmt(Math.abs(d)) }))

export function attachHunters2(root: HTMLElement, ctx: Hv2Ctx): () => void {
  const ui = ctx.ui as Ui
  const drafts = (ui.drafts ??= {})
  const saved = (ui.saved ??= {})
  const closed = (ui.closed ??= {})
  const chains = (ui.chains ??= {})
  const r = ctx.report
  const mgr = !!r.access?.mgr
  const accounts = r.accounts ?? []

  const offs: (() => void)[] = []
  const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement | Document | Window, type: K,
    fn: (ev: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
    el.addEventListener(type, fn as EventListener, opts)
    offs.push(() => el.removeEventListener(type, fn as EventListener, opts))
  }
  const timers = new Set<number>()
  const later = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => { timers.delete(id); fn() }, ms)
    timers.add(id)
    return id
  }
  const pending = new Map<string, { id: number; job: Job }>()

  const q = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s)
  const qa = <T extends HTMLElement = HTMLElement>(s: string) => Array.from(root.querySelectorAll<T>(s))
  const byFk = (fk: string) => (fk.startsWith('#') ? q(fk) : q(sel('data-fk', fk)))
  const tgt = (ev: Event) => (ev.target instanceof Element ? ev.target : null)

  // ── сообщение об ошибке ──────────────────────────────────────────────────────

  let msgTimer = 0
  const say = (text: string) => {
    const m = q('.hv2-msg')
    if (!m) return
    m.textContent = text
    m.hidden = false
    window.clearTimeout(msgTimer)
    msgTimer = later(() => { m.hidden = true }, 6000)
  }

  // ── значения полей: чтение и запись одинаково для поля, даты, времени, выбора ──

  const getVal = (el: HTMLElement): string => {
    if (isText(el)) return el.value
    if (el.classList.contains('pk')) return el.dataset.v ?? ''
    if (el.classList.contains('gsel')) return el.dataset.g ?? ''
    if (el.classList.contains('acc')) return el.dataset.acc ?? ''
    if (el.classList.contains('offd')) return el.dataset.off ?? ''
    return ''
  }

  const setDate = (btn: HTMLElement, v: string) => {
    btn.dataset.v = v
    const tx = btn.querySelector('.pk-t')
    if (tx) {
      const p = v.split('-')
      const yr = btn.dataset.role !== 'offFrom'   // «график действует с» — всегда в показанном месяце, год лишний
      tx.textContent = v ? numericDate(`${p[2]}.${p[1]}${yr ? `.${p[0]}` : ''}`, new Date(`${v}T00:00:00Z`), yr, true) : btn.dataset.ph ?? ''
      tx.classList.toggle('pk-ph', !v)
    }
    const x = btn.parentElement?.querySelector<HTMLElement>('.pk-x')
    if (x) x.hidden = !v
  }
  const setTime = (btn: HTMLElement, v: string) => {
    btn.dataset.v = v
    btn.textContent = v || t('не задана')
    btn.classList.toggle('pk-ph', !v)
  }
  const accName = (k: string) => accounts.find(a => a.id === k)?.name
  const setAcc = (btn: HTMLElement, k: string) => {
    btn.dataset.acc = k
    const n = btn.querySelector('.acc-n')
    if (n) n.textContent = (k && accName(k)) || t('не выбран')
    const s = q(`.acc-s${sel('data-x', btn.dataset.x ?? '')}`)
    if (s) {
      s.innerHTML = k
        ? `<span class="st ok" aria-hidden="true">✓</span><span>${esc(t('выбран вручную'))}</span>`
        : `<span class="st bad" aria-hidden="true">✕</span><span>${esc(t('не выбран'))}</span>`
    }
  }
  const offOf = (v: string | undefined) => (v ?? '').split(',').filter(Boolean).map(Number)
  const setOff = (btn: HTMLElement, v: string) => {
    btn.dataset.off = v
    const n = btn.querySelector('.offd-n')
    if (n) n.textContent = offLabel(offOf(v))
  }
  const setVal = (el: HTMLElement, v: string) => {
    if (isText(el)) el.value = v
    else if (el.dataset.pick === 'date') setDate(el, v)
    else if (el.classList.contains('pk')) setTime(el, v)
    else if (el.classList.contains('gsel')) el.dataset.g = v
    else if (el.classList.contains('acc')) setAcc(el, v)
    else if (el.classList.contains('offd')) setOff(el, v)
  }

  const mark2 = (fk: string, cls: 'saving' | 'saved' | 'err', ms = 0) => {
    const el = byFk(fk)
    if (!el) return
    el.classList.remove('saving', 'saved', 'err')
    el.classList.add(cls)
    if (ms) later(() => el.classList.remove(cls), ms)
  }

  // ── запись: debounce на поле, очередь на вид записи, откат перерисовкой с сервера ──

  function commit(kind: string, job: Job) {
    for (const [fk] of job.fks) mark2(fk, 'saving')
    if (job.busy) { job.busy.classList.add('busy'); (job.busy as HTMLButtonElement).disabled = true }
    const run = () => (job.note != null ? ctx.saveNote(job.note)
      : job.roster ? ctx.saveRoster(job.roster) : ctx.save(job.patch ?? {}))
    const p = (chains[kind] ?? Promise.resolve())
      .then(run)
      .catch(() => false)
      .then(ok => {
        const now = Date.now()
        for (const [fk, raw] of job.fks) {
          if (ok) {
            if (drafts[fk] === raw) delete drafts[fk]
            saved[fk] = now
          } else delete drafts[fk]
        }
        if (job.busy) { job.busy.classList.remove('busy'); (job.busy as HTMLButtonElement).disabled = false }
        if (ok) {
          for (const [fk] of job.fks) if (!(fk in drafts)) mark2(fk, 'saved', SAVED_MS)
          return
        }
        // откат — страница как на сервере; остальные незаписанные правки возвращаются из черновиков
        ui.reset?.()
        for (const [fk] of job.fks) mark2(fk, 'err', 2500)
        say(t('Не сохранилось — изменение отменено. Проверьте связь и право на правку.'))
      })
    chains[kind] = p
  }

  function schedule(key: string, kind: string, job: Job, now = false) {
    const old = pending.get(key)
    if (old) { window.clearTimeout(old.id); timers.delete(old.id); pending.delete(key) }
    for (const [fk] of job.fks) mark2(fk, 'saving')
    if (now) { commit(kind, job); return }
    const id = later(() => { pending.delete(key); commit(kind, job) }, DEBOUNCE)
    pending.set(key, { id, job: { ...job, busy: undefined } })
    // kind хранится рядом с работой: при уходе со страницы всё отложенное уходит сразу
    kinds.set(key, kind)
  }
  const kinds = new Map<string, string>()
  const flush = (key?: string) => {
    for (const [k, { id, job }] of [...pending]) {
      if (key && k !== key) continue
      window.clearTimeout(id)
      timers.delete(id)
      pending.delete(k)
      commit(kinds.get(k) ?? 'cfg', job)
    }
  }
  const cancel = (key: string) => {
    const old = pending.get(key)
    if (old) { window.clearTimeout(old.id); timers.delete(old.id); pending.delete(key) }
  }

  const personPatch = (x: string, fields: HvPersonCfg): HvPatch => ({ people: { [x]: fields } })

  /** Значение поля нормы: пусто — null («задано пустым»), время — минуты от полуночи. */
  const fieldValue = (el: HTMLElement): HvPersonCfg[keyof HvPersonCfg] => {
    const f = el.dataset.field ?? ''
    if (el.classList.contains('pk')) return tmv(el.dataset.v)
    const raw = (el as HTMLInputElement).value.trim()
    if (!raw) return null
    if (f === 'conduct') return raw
    return Number(digits(raw))
  }

  // ── сетки бонуса ─────────────────────────────────────────────────────────────

  const gcards = () => qa('#grids .gridc')
  const gcard = (id: string) => q(`#grids .gridc${sel('data-gid', id)}`)
  const gtitle = (c: HTMLElement) => c.querySelector<HTMLInputElement>('.gname')?.value.trim() || t('Без названия')
  const gname = (g: string) => {
    const c = g && g !== '0' ? gcard(g) : null
    return g === '0' ? t('без бонуса') : c ? gtitle(c) : t('не выбрана')
  }
  const gsteps = (id: string): [number, number][] => {
    const c = gcard(id)
    if (!c) return []
    const out: [number, number][] = []
    c.querySelectorAll('tbody tr').forEach(row => {
      const a = num(row.querySelector<HTMLInputElement>('[data-g="from"]')?.value)
      const s = num(row.querySelector<HTMLInputElement>('[data-g="sum"]')?.value)
      if (a > 0) out.push([a, s])
    })
    return out
  }
  const gridsFromDom = (): HvGrid[] => gcards().map(c => ({
    id: c.dataset.gid ?? '',
    name: c.querySelector<HTMLInputElement>('.gname')?.value ?? '',
    steps: Array.from(c.querySelectorAll('tbody tr')).map(row => {
      const a = digits(row.querySelector<HTMLInputElement>('[data-g="from"]')?.value ?? '')
      const s = digits(row.querySelector<HTMLInputElement>('[data-g="sum"]')?.value ?? '')
      return { from: a ? Number(a) : null, sum: s ? Number(s) : null }
    }),
  }))
  const gridFks = (): [string, string][] => Object.keys(drafts).filter(k => k.startsWith('grid|')).map(k => [k, drafts[k]])
  const gsync = () => {
    const all = gcards()
    for (const c of all) {
      const id = c.dataset.gid ?? ''
      const who = qa(`.gsel${sel('data-g', id)}`).map(b => b.dataset.label ?? '')
      const w = c.querySelector('.g-who')
      if (w) w.textContent = who.length ? t('Выбрана у: {list}', { list: who.join(', ') }) : t('Пока ни у кого не выбрана')
      const d = c.querySelector<HTMLElement>('.g-del')
      if (d) d.hidden = all.length < 2
    }
    for (const b of qa('.gsel')) {
      const g = b.dataset.g ?? ''
      const n = b.querySelector('.gsel-n')
      if (n) n.textContent = gname(g)
      b.classList.toggle('none', !g)
    }
  }
  /** Структура сеток поменялась: черновики по номерам ступеней устарели, сетки уходят целиком из страницы. */
  const saveGridsNow = (extra: HvPatch = {}, busy?: HTMLElement) => {
    cancel('grids')
    for (const k of Object.keys(drafts)) if (k.startsWith('grid|')) delete drafts[k]
    commit('cfg', { patch: { grids: gridsFromDom(), ...extra }, fks: [], busy })
  }

  // ── живая перекраска клеток экспертов и пересчёт заработка ─────────────────────

  const live = (inp: HTMLInputElement) => {
    const id = inp.dataset.live
    if (!id) return
    const cut = id.lastIndexOf(':')
    const x = id.slice(0, cut)
    const k = id.slice(cut + 1)
    const raw = inp.value.trim()
    const v = parseFloat(raw.replace(',', '.'))
    for (const sp of qa(`[data-plan]`)) {
      if (sp.dataset.plan !== id) continue
      sp.textContent = v > 0 ? raw : k === 'conv' ? t('не задана') : t('не задан')
      const u = sp.nextElementSibling
      if (u instanceof HTMLElement && u.classList.contains('pu')) u.hidden = !(v > 0)
    }
    for (const td of qa('td[data-k]')) {
      if (td.dataset.x !== x || td.dataset.k !== k) continue
      const n = Number(td.dataset.n)
      const f = Number(td.dataset.v)
      const goal = v > 0 ? (k === 'conv' ? v / 100 : v * (/^(sales|book)_week$/.test(k) ? n / 5 : n)) : 0
      td.classList.remove('ok', 'warn', 'bad', 'plain')
      td.classList.add(goal ? status(f / goal)[0] : 'plain')
      const of = td.querySelector('.of')
      if (of) of.textContent = goal ? `/ ${fmt(goal)}` : ''
    }
  }

  const step = (n: number, g: [number, number][]) => {
    let s = 0
    for (const [a, b] of g) if (n >= a && b > s) s = b
    return s
  }

  function recompute() {
    // у того, кто нормы только смотрит, полей нет: пересчёт обнулил бы его карточку
    if (!mgr || !q('#normy')) return
    gsync()
    for (const c of qa('.earn .card[data-x]')) {
      const x = c.dataset.x ?? ''
      const by = <T extends HTMLElement = HTMLElement>(s: string) => q<T>(`${s}${sel('data-x', x)}`)
      const base = num(by<HTMLInputElement>('input[data-pay="base"]')?.value)
      const per = num(by<HTMLInputElement>('input[data-pay="per"]')?.value)
      const tn = tmv(by('[data-pay="talk"]')?.dataset.v) ?? 0
      const dn = num(by<HTMLInputElement>('input[data-pay="dials"]')?.value)
      const dials = Number(c.dataset.dials) || 0
      const gid = by('.gsel')?.dataset.g ?? ''
      const g = gid && gid !== '0' ? gsteps(gid) : []
      const days = Number(c.dataset.dall) || 0
      const plan = tn * days
      const talk = Number(c.dataset.talk) || 0
      const share = plan ? Math.min(1, talk / plan) : 0
      const okl = Math.round(base * share)
      let wk: [string, number][] = []
      try { wk = JSON.parse(c.dataset.weeks ?? '[]') } catch { wk = [] }
      let held = 0
      let bon = 0
      const wbs = c.querySelectorAll<HTMLElement>('[data-o="wb"]')
      wk.forEach((w, i) => {
        held += w[1]
        const s = step(w[1], g)
        bon += s
        const td = wbs[i]
        if (td) { td.textContent = s ? fmt(s) : '—'; td.parentElement?.classList.toggle('got', s > 0) }
      })
      const o = (k: string, v: string) => { const el = c.querySelector(`[data-o="${k}"]`); if (el) el.textContent = v }
      const pm = (k: string, fact: number, pl: number, ft: string, pt: string) => {
        const p = pl ? fact / pl : 0
        o(`${k}f`, ft)
        o(`${k}p`, pt)
        const m = c.querySelector(`[data-o="${k}m"]`)
        if (m) m.innerHTML = mark(p)
        const w = c.querySelector<HTMLElement>(`[data-o="${k}w"]`)
        if (w) { w.style.width = `${barWidth(p)}%`; w.className = `fill ${status(p)[0]}` }
      }
      pm('d', dials, dn * days, fmt(dials), fmt(dn * days))
      pm('t', talk, plan, hm(talk), hm(plan))
      c.classList.toggle('own', !base && !per && gid === '0')
      const gn = c.querySelector('[data-o="gname"]')
      if (gn) {
        gn.classList.toggle('nobase', !gid)
        gn.textContent = gid === '0' ? t('Без бонуса')
          : gcard(gid) ? t('По сетке «{name}»', { name: gname(gid) })
          : t('Сетка не выбрана — выберите в «Нормах и условиях оплаты»')
      }
      const nb = c.querySelector<HTMLElement>('[data-o="nobase"]')
      if (nb) nb.hidden = base > 0
      o('total', fmt(okl + held * per + bon))
      o('okl', base ? fmt(okl) : '—')
      o('base', base ? fmt(base) : '—')
      o('share', `${Math.round(share * 100)}%`)
      o('hp', fmt(held * per))
      o('held', fmt(held))
      o('per', fmt(per))
      o('bon', gid ? fmt(bon) : '—')
      o('s1', base ? fmt(okl) : '—')
      o('s2', fmt(held * per))
      o('s3', gid ? fmt(bon) : '—')
      const sc = c.querySelector<HTMLElement>('.pay-cmp[data-sheet]')
      if (sc) o('sdiff', sdiffTxt(okl - Number(sc.dataset.sheet)))
    }
  }

  // ── поповер: внутри root, position: fixed, не уходит за край экрана ────────────

  let popBtn: HTMLElement | null = null
  let popOn: ((ev: Event) => void) | null = null
  let openedAt = 0
  const popEl = () => q('.hv2-pop')

  const place = () => {
    const pop = popEl()
    if (!popBtn || !pop) return
    const b = popBtn.getBoundingClientRect()
    const w = pop.offsetWidth
    const h = pop.offsetHeight
    const x = Math.max(8, Math.min(b.left, innerWidth - w - 8))
    let y = b.bottom + 4
    if (y + h > innerHeight - 8) y = b.top - h - 4
    if (y < 8) y = Math.max(8, innerHeight - h - 8)
    pop.style.left = `${x}px`
    pop.style.top = `${y}px`
  }
  const close = () => {
    const pop = popEl()
    if (pop) { pop.hidden = true; pop.innerHTML = '' }
    popBtn?.setAttribute('aria-expanded', 'false')
    popBtn = null
    popOn = null
    flush('pick')
  }
  const focusFirst = () => {
    const pop = popEl()
    const f = pop?.querySelector<HTMLElement>('[aria-selected="true"],[aria-pressed="true"]:not([disabled])')
      ?? pop?.querySelector<HTMLElement>('.opt, input:not([disabled]), button:not([disabled])')
    if (f) { f.focus({ preventScroll: true }); f.scrollIntoView?.({ block: 'nearest' }) }
  }
  const open = (btn: HTMLElement, html: string, onEv: (ev: Event) => void) => {
    if (popBtn === btn) { close(); return }
    if (popBtn) close()
    const pop = popEl()
    if (!pop) return
    popBtn = btn
    popOn = onEv
    openedAt = Date.now()
    btn.setAttribute('aria-expanded', 'true')
    pop.innerHTML = html
    pop.hidden = false
    pop.scrollTop = 0
    place()
    focusFirst()
  }
  const redraw = (html: string) => {
    const pop = popEl()
    if (!pop) return
    pop.innerHTML = html
    place()
  }

  // аккаунт TaskHub ↔ сотрудник CRM: аккаунт может быть только у одного столбца
  const subOf = (sub: string) => (sub === 'админ' ? t('админ') : sub)
  const accOpts = (cur: string) => `<div role="listbox"><button type="button" class="opt" role="option" data-k="" aria-selected="${!cur}">${esc(t('не выбран'))}</button>`
    + accounts.map(a => `<button type="button" class="opt" role="option" data-k="${esc(a.id)}" aria-selected="${a.id === cur}">${esc(a.name)}<small>${esc(subOf(a.sub))}</small></button>`).join('')
    + '</div>'
  const openAcc = (btn: HTMLElement) => open(btn, accOpts(btn.dataset.acc ?? ''), ev => {
    if (ev.type !== 'click') return
    const o = tgt(ev)?.closest<HTMLElement>('.opt')
    if (!o) return
    const k = o.dataset.k ?? ''
    const x = btn.dataset.x ?? ''
    const links: Record<string, string | null> = { [x]: k }
    const fks: [string, string][] = [[btn.dataset.fk ?? '', k]]
    if (k) {
      for (const b2 of qa('.acc')) {
        if (b2 === btn || b2.dataset.acc !== k) continue
        setAcc(b2, '')
        links[b2.dataset.x ?? ''] = ''
        drafts[b2.dataset.fk ?? ''] = ''
        fks.push([b2.dataset.fk ?? '', ''])
      }
    }
    setAcc(btn, k)
    drafts[btn.dataset.fk ?? ''] = k
    close()
    btn.focus()
    commit('cfg', { patch: { links }, fks })
  })

  // кто видит нормы и заработок всех: себя убрать нельзя
  const selfId = r.access?.self ?? ''
  let viewers: string[] = r.cfg?.viewers ?? accounts.filter(a => a.admin).map(a => a.id)
  const visHtml = () => `<div class="pt">${esc(t('Кто правит «Нормы и условия оплаты» и видит заработок всех'))}</div>`
    + accounts.map(a => {
      const me = a.id === selfId
      return `<label class="opt"><input type="checkbox" value="${esc(a.id)}" data-fk="vis|${esc(a.id)}"${viewers.includes(a.id) || me ? ' checked' : ''}${me ? ' disabled' : ''}>`
        + `${esc(a.name)}<small>${esc(me ? t('это вы') : subOf(a.sub))}</small></label>`
    }).join('')
  const visChips = () => {
    const l = q('#vis-list')
    if (!l) return
    const names = viewers.map(id => accName(id)).filter((n): n is string => !!n)
    l.innerHTML = names.length ? names.map(n => `<span class="chip">${esc(n)}</span>`).join(' ') : `<span class="chip">${esc(t('руководители'))}</span>`
  }
  const openVis = (btn: HTMLElement) => open(btn, visHtml(), ev => {
    const c = tgt(ev)
    if (ev.type !== 'change' || !(c instanceof HTMLInputElement) || c.type !== 'checkbox') return
    viewers = viewers.filter(k => k !== c.value)
    if (c.checked) viewers.push(c.value)
    if (selfId && !viewers.includes(selfId)) viewers.push(selfId)
    visChips()
    commit('cfg', { patch: { viewers: [...viewers] }, fks: [] })
  })

  // сетка у хантера
  const gOpts = (cur: string) => '<div role="listbox">' + gcards().map(c => {
    const id = c.dataset.gid ?? ''
    const n = gsteps(id).length
    return `<button type="button" class="opt" role="option" data-k="${esc(id)}" aria-selected="${id === cur}">${esc(gtitle(c))}`
      + `<small>${n} ${esc(plural(n, 'ступень', 'ступени', 'ступеней', 'crm'))}</small></button>`
  }).join('') + `<button type="button" class="opt" role="option" data-k="0" aria-selected="${cur === '0'}">${esc(t('Без бонуса'))}</button></div>`
  const openGsel = (btn: HTMLElement) => open(btn, gOpts(btn.dataset.g ?? ''), ev => {
    if (ev.type !== 'click') return
    const o = tgt(ev)?.closest<HTMLElement>('.opt')
    if (!o) return
    const k = o.dataset.k ?? ''
    btn.dataset.g = k
    drafts[btn.dataset.fk ?? ''] = k
    close()
    btn.focus()
    recompute()
    commit('cfg', { patch: personPatch(btn.dataset.x ?? '', { grid: k }), fks: [[btn.dataset.fk ?? '', k]] })
  })

  // дата — календарём, время и длительность — выбором часов и минут: руками не печатаются
  const pair = (btn: HTMLElement, role: string) =>
    q(`.pk[data-pick="date"]${sel('data-role', role)}${sel('data-x', btn.dataset.x ?? '')}`)
  const calHtml = (btn: HTMLElement, view: Date) => {
    const v = btn.dataset.v ?? ''
    const st = btn.dataset.role === 'start'
    // дата смены графика — только в пределах месяца (data-min, data-max), пары у неё нет
    const lo = btn.dataset.min ?? ''
    const hi = btn.dataset.max ?? ''
    const ov = lo || hi ? '' : pair(btn, st ? 'end' : 'start')?.dataset.v ?? ''
    const y = view.getFullYear()
    const m = view.getMonth()
    const sd = (new Date(y, m, 1).getDay() + 6) % 7
    const rows = Math.ceil((sd + new Date(y, m + 1, 0).getDate()) / 7)
    const td = r.today
    const bad = (s: string) => (!!lo && s < lo) || (!!hi && s > hi) || (!!ov && (st ? s > ov : s < ov))
    const ym = (k: number) => iso(new Date(y, m + k, 1)).slice(0, 7)
    const navOff = (k: number) => ((k < 0 ? lo && ym(k) < lo.slice(0, 7) : hi && ym(k) > hi.slice(0, 7)) ? ' disabled' : '')
    let h = `<div class="cal" role="dialog" aria-label="${esc(btn.getAttribute('aria-label'))}"><div class="cal-h">`
      + `<button type="button" class="cal-nav" data-nav="-1"${navOff(-1)} aria-label="${esc(t('Предыдущий месяц'))}">‹</button><b>${esc(t(MN[m]))} ${y}</b>`
      + `<button type="button" class="cal-nav" data-nav="1"${navOff(1)} aria-label="${esc(t('Следующий месяц'))}">›</button></div><div class="cal-g">`
    for (const w of WD) h += `<span class="cal-w">${esc(t(w))}</span>`
    for (let i = 0; i < rows * 7; i++) {
      const d = new Date(y, m, 1 - sd + i)
      const s = iso(d)
      h += `<button type="button" class="cal-d${d.getMonth() !== m ? ' out' : ''}${s === td ? ' tod' : ''}" data-d="${s}" aria-pressed="${s === v}"`
        + `${bad(s) ? ' disabled' : ''} aria-label="${d.getDate()} ${esc(t(MG[d.getMonth()]))} ${d.getFullYear()}">${d.getDate()}</button>`
    }
    return `${h}</div><div class="cal-f"><button type="button" data-clear>${esc(t('Очистить'))}</button>`
      + `<button type="button" class="today" data-today${bad(td) ? ' disabled' : ''}>${esc(t('Сегодня'))}</button></div></div>`
  }
  const pickDate = (b: HTMLElement, v0: string) => {
    const role = b.dataset.role
    // график с 1-го числа — то же, что без даты
    const v = role === 'offFrom' && v0.endsWith('-01') ? '' : v0
    setDate(b, v)
    const fk = b.dataset.fk ?? ''
    const x = b.dataset.x ?? ''
    drafts[fk] = v
    commit('cfg', {
      patch: role === 'offFrom' ? personPatch(x, { offFrom: v || null })
        : { dates: { [x]: { [role === 'end' ? 'end' : 'start']: v || null } } },
      fks: [[fk, v]],
    })
  }
  const openDate = (b: HTMLElement) => {
    const other = b.dataset.min ? null : pair(b, b.dataset.role === 'start' ? 'end' : 'start')
    const v = b.dataset.v || other?.dataset.v || (b.dataset.min && !(r.today >= b.dataset.min && r.today <= (b.dataset.max ?? '')) ? b.dataset.min : '')
    let view = v ? new Date(`${v}T00:00:00`) : new Date(`${r.today}T00:00:00`)
    view.setDate(1)
    open(b, calHtml(b, view), ev => {
      if (ev.type !== 'click') return
      const tb = tgt(ev)?.closest<HTMLButtonElement>('button')
      if (!tb || tb.disabled) return
      if (tb.hasAttribute('data-nav')) {
        const dir = Number(tb.dataset.nav)
        view = new Date(view.getFullYear(), view.getMonth() + dir, 1)
        redraw(calHtml(b, view))
        popEl()?.querySelector<HTMLElement>(`[data-nav="${dir}"]`)?.focus()
        return
      }
      const nv = tb.hasAttribute('data-clear') ? '' : tb.hasAttribute('data-today') ? r.today : tb.dataset.d ?? ''
      close()
      b.focus()
      pickDate(b, nv)
    })
  }

  // время рабочего дня — любые часы и минуты; длительность разговора — от 5 минут до 8:55
  const tpLim = (btn: HTMLElement) => {
    const dur = btn.dataset.pick === 'dur'
    return { H: dur ? 9 : 24, ST: dur ? 5 : 15, ok: (n: number) => !dur || n > 0 }
  }
  const tpHtml = (btn: HTMLElement) => {
    const L = tpLim(btn)
    const v = tmv(btn.dataset.v) ?? 0
    const ch = Math.floor(v / 60)
    const cm = v % 60
    let h = `<div class="tp" role="dialog" aria-label="${esc(btn.getAttribute('aria-label'))}"><div class="pt">${esc(t('Часы'))}</div><div class="tp-g">`
    for (let i = 0; i < L.H; i++) {
      let any = false
      for (let k = 0; k < 60; k += L.ST) if (L.ok(i * 60 + k)) any = true
      h += `<button type="button" class="cal-d" data-h="${i}" aria-pressed="${i === ch}"${any ? '' : ' disabled'} aria-label="${esc(t('{n} ч', { n: i }))}">${String(i).padStart(2, '0')}</button>`
    }
    h += `</div><div class="pt">${esc(t('Минуты'))}</div><div class="tp-g">`
    for (let k = 0; k < 60; k += L.ST) {
      h += `<button type="button" class="cal-d" data-m="${k}" aria-pressed="${k === cm}"${L.ok(ch * 60 + k) ? '' : ' disabled'} aria-label="${esc(t('{n} мин', { n: k }))}">${String(k).padStart(2, '0')}</button>`
    }
    return `${h}</div></div>`
  }
  const pickTime = (b: HTMLElement, n: number, now: boolean) => {
    const v = hm(n)
    setTime(b, v)
    const fk = b.dataset.fk ?? ''
    drafts[fk] = v
    const field = b.dataset.field as keyof HvPersonCfg
    recompute()
    // час и минута — один выбор: запись уходит после минуты или при закрытии окна
    schedule('pick', 'cfg', { patch: personPatch(b.dataset.x ?? '', { [field]: n }), fks: [[fk, v]] }, now)
  }
  const openTime = (b: HTMLElement) => open(b, tpHtml(b), ev => {
    if (ev.type !== 'click') return
    const tb = tgt(ev)?.closest<HTMLButtonElement>('button')
    if (!tb || tb.disabled) return
    const L = tpLim(b)
    const v = tmv(b.dataset.v) ?? 0
    if (tb.hasAttribute('data-h')) {
      const hh = Number(tb.dataset.h)
      let n = hh * 60 + (v % 60)
      if (!L.ok(n)) for (let k = 0; k < 60; k += L.ST) if (L.ok(hh * 60 + k)) { n = hh * 60 + k; break }
      pickTime(b, n, false)
      redraw(tpHtml(b))
      popEl()?.querySelector<HTMLElement>('[data-m][aria-pressed="true"]')?.focus()
      return
    }
    pickTime(b, Math.floor(v / 60) * 60 + Number(tb.dataset.m), false)
    close()
    b.focus()
  })

  // праздники месяца: подсказка календаря РК — одной кнопкой, любой другой день — календарём месяца;
  // выходной тоже можно отметить: у кого он рабочий по графику, праздник уберёт его из плана
  const mk = r.monthKey
  const hol = r.cfg?.months[mk]?.holidays ?? {}
  const saveHol = (d: string, name: string | null, busy?: HTMLElement) =>
    commit('cfg', { patch: { holidays: { [d]: name } }, fks: [], busy })
  const holHtml = () => {
    const y = Number(mk.slice(0, 4))
    const m = Number(mk.slice(5, 7)) - 1
    const sd = (new Date(y, m, 1).getDay() + 6) % 7
    const n = new Date(y, m + 1, 0).getDate()
    let h = `<div class="cal hol-cal" role="dialog" aria-label="${esc(t('Отметить праздник'))}">`
      + `<input class="ni hol-name" type="text" maxlength="80" placeholder="${esc(t('Название, если нужно'))}" aria-label="${esc(t('Название праздника'))}">`
      + `<div class="cal-h"><b>${esc(t(MN[m]))} ${y}</b></div><div class="cal-g">`
    for (const w of WD) h += `<span class="cal-w">${esc(t(w))}</span>`
    for (let i = 0; i < sd; i++) h += '<span></span>'
    for (let k = 1; k <= n; k++) {
      const s = `${mk}-${String(k).padStart(2, '0')}`
      const on = s in hol
      h += `<button type="button" class="cal-d" data-hd="${s}" aria-pressed="${on}" `
        + `aria-label="${k} ${esc(t(MG[m]))} ${y}${on ? esc(` — ${t('праздник')}`) : ''}">${k}</button>`
    }
    return `${h}</div><p class="hol-f">${esc(t('Нажмите на день — он станет праздником, ещё раз — снова рабочим.'))}</p></div>`
  }
  const openHol = (b: HTMLElement) => open(b, holHtml(), ev => {
    if (ev.type !== 'click') return
    const tb = tgt(ev)?.closest<HTMLButtonElement>('button[data-hd]')
    if (!tb || tb.disabled) return
    const d = tb.dataset.hd ?? ''
    const typed = popEl()?.querySelector<HTMLInputElement>('.hol-name')?.value.trim() ?? ''
    close()
    b.focus()
    saveHol(d, d in hol ? null : typed || rkName(d) || '', b)
  })

  // выходные дни недели у хантера: свой график, отмеченный день — выходной; хотя бы один день остаётся рабочим
  const offHtml = (b: HTMLElement) => {
    const off = offOf(b.dataset.off)
    const title = t('Выходные дни: {who}', { who: b.dataset.label ?? '' })
    return `<div class="cal off-cal" role="dialog" aria-label="${esc(title)}"><div class="cal-h"><b>${esc(title)}</b></div><div class="cal-g">`
      + WD.map((w, i) => {
        const on = off.includes(i)
        return `<button type="button" class="cal-d" data-wd="${i}" aria-pressed="${on}"${!on && off.length >= 6 ? ' disabled' : ''} `
          + `aria-label="${esc(`${t(w)} — ${on ? t('выходной') : t('рабочий')}`)}">${esc(t(w))}</button>`
      }).join('')
      + `</div><p class="hol-f">${esc(t('Нажмите на день — он станет выходным, ещё раз — рабочим. В выходной плана нет, работа в него — отработка.'))}</p></div>`
  }
  const openOff = (b: HTMLElement) => open(b, offHtml(b), ev => {
    if (ev.type !== 'click') return
    const tb = tgt(ev)?.closest<HTMLButtonElement>('button[data-wd]')
    if (!tb || tb.disabled) return
    const i = Number(tb.dataset.wd)
    const cur = offOf(b.dataset.off)
    const off = (cur.includes(i) ? cur.filter(k => k !== i) : [...cur, i]).sort((x, y) => x - y)
    if (off.length > 6) return
    const v = off.join(',')
    const fk = b.dataset.fk ?? ''
    setOff(b, v)
    drafts[fk] = v
    redraw(offHtml(b))
    popEl()?.querySelector<HTMLElement>(`[data-wd="${i}"]`)?.focus({ preventScroll: true })
    // несколько дней подряд уходят одной записью; закрыли окно — запись сразу
    schedule('pick', 'cfg', { patch: personPatch(b.dataset.x ?? '', { off }), fks: [[fk, v]] })
  })

  const keyOf = (b: HTMLElement) => b.dataset.fk ?? (b.id ? `#${b.id}` : '')
  const openFor = (b: HTMLElement) => {
    if (b.classList.contains('acc')) openAcc(b)
    else if (b.id === 'vis-edit') openVis(b)
    else if (b.id === 'hol-other') openHol(b)
    else if (b.classList.contains('gsel')) openGsel(b)
    else if (b.classList.contains('offd')) openOff(b)
    else if (b.dataset.pick === 'date') openDate(b)
    else if (b.classList.contains('pk')) openTime(b)
  }

  // ── группы норм сворачиваются ────────────────────────────────────────────────

  const setGroup = (b: HTMLElement, open: boolean) => {
    b.setAttribute('aria-expanded', open ? 'true' : 'false')
    const g = b.closest('tr')
    for (let row = g?.nextElementSibling; row && !row.classList.contains('ng'); row = row.nextElementSibling) {
      (row as HTMLElement).hidden = !open
    }
  }

  // ── план записей: в неделю или в рабочий день — число × или ÷ на рабочие дни его недели, клетки берут новый план ──

  const bunit = (b: HTMLElement) => {
    const seg = b.closest<HTMLElement>('.segc')
    const x = seg?.dataset.x ?? ''
    const inp = q<HTMLInputElement>(`input${sel('data-book', x)}`)
    const u = b.dataset.v === 'day' ? 'day' : 'week'
    if (!seg || !inp || inp.dataset.unit === u) return
    seg.querySelectorAll('button').forEach(z => z.setAttribute('aria-pressed', z === b ? 'true' : 'false'))
    inp.dataset.unit = u
    const v = parseFloat(inp.value)
    const pw = Number(seg.dataset.pw) || 5
    if (v > 0) inp.value = u === 'day' ? String(Math.max(1, Math.round(v / pw))) : String(v * pw)
    const was = inp.dataset.live
    if (was) {
      const ok = was.slice(was.lastIndexOf(':') + 1)
      const nk = `book_${u}`
      inp.dataset.live = `${x}:${nk}`
      for (const sp of qa('[data-plan]')) {
        if (sp.dataset.plan !== was) continue
        sp.dataset.plan = `${x}:${nk}`
        const pu = sp.nextElementSibling
        if (pu instanceof HTMLElement && pu.classList.contains('pu')) pu.textContent = ` ${u === 'day' ? t('в день') : t('в неделю')}`
      }
      for (const td of qa('td[data-k]')) if (td.dataset.x === x && td.dataset.k === ok) td.dataset.k = nk
      live(inp)
    }
    recompute()
    const fk = inp.dataset.fk ?? ''
    cancel(fk)
    drafts[fk] = inp.value
    commit('cfg', { patch: personPatch(x, { bookUnit: u, book: inp.value ? Number(inp.value) : null }), fks: [[fk, inp.value]] })
  }

  // ── состав хантеров: по списку считается весь месяц, поэтому после записи он пересчитывается ──

  const roster = r.roster ?? []
  const shareOf = (raw: string) => {
    const v = parseFloat(raw.trim().replace(',', '.'))
    return Number.isFinite(v) && v > 0 && v <= 1 ? v : null
  }

  // ── обработчики ──────────────────────────────────────────────────────────────

  function setup(): () => void {
    const mine: (() => void)[] = []
    const n0 = offs.length

    // признаки сохранения и незаписанное — поверх свежей разметки
    for (const el of qa('.saving, .saved, .err')) el.classList.remove('saving', 'saved', 'err')
    for (const [fk, v] of Object.entries(drafts)) {
      const el = byFk(fk)
      if (!el) continue
      if (getVal(el) !== v) setVal(el, v)
      el.classList.add('saving')
      if (el instanceof HTMLInputElement && el.dataset.live) live(el)
    }
    const now = Date.now()
    for (const [fk, at] of Object.entries(saved)) {
      if (now - at > SAVED_MS) { delete saved[fk]; continue }
      if (fk in drafts) continue
      const el = byFk(fk)
      if (el) { el.classList.add('saved'); later(() => el.classList.remove('saved'), SAVED_MS - (now - at)) }
    }
    for (const b of qa('.norms .ngb')) setGroup(b, !closed[b.dataset.g ?? ''])
    recompute()

    // подсказки клеток: наведение, а на касание — под клеткой
    const tip = q('.hv2-tip')
    const hideTip = () => { if (tip) tip.style.opacity = '0' }
    on(root, 'mouseover', ev => {
      const el = tgt(ev)?.closest('[data-tip]')
      if (!tip) return
      if (!el) { hideTip(); return }
      tip.textContent = el.getAttribute('data-tip')
      tip.style.opacity = '1'
    })
    on(root, 'mousemove', ev => {
      if (!tip || tip.style.opacity !== '1') return
      let x = ev.clientX + 14
      let y = ev.clientY + 14
      const w = tip.offsetWidth
      const h = tip.offsetHeight
      if (x + w > innerWidth - 8) x = ev.clientX - w - 14
      if (y + h > innerHeight - 8) y = ev.clientY - h - 14
      tip.style.left = `${Math.max(8, x)}px`
      tip.style.top = `${Math.max(8, y)}px`
    })
    on(root, 'mouseout', ev => {
      const rel = ev.relatedTarget instanceof Element ? ev.relatedTarget : null
      if (!rel || !rel.closest('[data-tip]')) hideTip()
    })

    // ввод: разряды в суммах и только цифры в нормах — до остальных обработчиков
    on(root, 'input', ev => {
      const inp = tgt(ev)
      if (!(inp instanceof HTMLInputElement)) return
      if (inp.classList.contains('money')) {
        const pos = inp.selectionStart ?? 0
        const before = digits(inp.value.slice(0, pos)).length
        const d = digits(inp.value)
        inp.value = d ? fmt(Number(d)) : ''
        let i = 0
        let k = 0
        while (i < inp.value.length && k < before) { if (/\d/.test(inp.value[i])) k++; i++ }
        inp.setSelectionRange(i, i)
        return
      }
      if (!inp.matches('input.ni')) return
      const f = inp.classList.contains('rs') ? 'share' : inp.dataset.f ?? 'int'
      const clean = (s: string) => {
        if (f === 'share') return s.replace(/[^\d.,]/g, '')
        if (f !== 'range') return s.replace(/\D/g, '')
        const z = s.replace(/-/g, '–').replace(/[^\d–]/g, '').replace(/^–+/, '')
        const i = z.indexOf('–')
        return i < 0 ? z : z.slice(0, i + 1) + z.slice(i + 1).replace(/–/g, '')
      }
      const v = inp.value
      const pos = inp.selectionStart ?? 0
      let nv = clean(v)
      if (f === 'pct' && Number(nv) > 100) nv = '100'
      if (nv !== v) {
        const p = Math.min(clean(v.slice(0, pos)).length, nv.length)
        inp.value = nv
        inp.setSelectionRange(p, p)
      }
    }, { capture: true })

    on(root, 'input', ev => {
      const el = tgt(ev)
      if (!isText(el) || el.closest('.hv2-pop')) return
      const fk = el.dataset.fk
      if (!fk) return
      drafts[fk] = el.value
      if (el instanceof HTMLInputElement && el.dataset.live) live(el)
      if (el.closest('#normy')) recompute()
      if (fk === 'note') {
        schedule('note', 'note', { note: el.value, fks: [['note', el.value]] })
      } else if (fk.startsWith('roster|')) {
        const name = fk.slice(7)
        const v = shareOf(el.value)
        if (v == null) { cancel(fk); return }
        schedule(fk, 'roster', { roster: roster.map(h => (h.name === name ? { ...h, share: v } : h)), fks: [[fk, el.value]] })
      } else if (fk.startsWith('grid|')) {
        schedule('grids', 'cfg', { patch: { grids: gridsFromDom() }, fks: gridFks() })
      } else if (el.dataset.field && el.dataset.x != null) {
        schedule(fk, 'cfg', { patch: personPatch(el.dataset.x, { [el.dataset.field]: fieldValue(el) }), fks: [[fk, el.value]] })
      }
    })

    // курсор — чтобы после перерисовки вернуться в то же место поля
    const keepCaret = (ev: Event) => {
      const el = tgt(ev)
      if (!isText(el) || !el.dataset.fk) return
      ui.caret = { fk: el.dataset.fk, s: el.selectionStart ?? 0, e: el.selectionEnd ?? 0 }
    }
    on(root, 'keyup', keepCaret)
    on(root, 'mouseup', keepCaret)
    on(root, 'input', keepCaret)

    // ушли с поля — записать сразу; неверная доля ставки возвращается к записанной
    on(root, 'focusout', ev => {
      const el = tgt(ev)
      if (!isText(el) || !el.dataset.fk) return
      const fk = el.dataset.fk
      if (fk.startsWith('roster|') && shareOf(el.value) == null) {
        el.value = el.defaultValue
        delete drafts[fk]
        el.classList.remove('saving')
        return
      }
      flush(fk.startsWith('grid|') ? 'grids' : fk)
    })
    on(root, 'keydown', ev => {
      const el = tgt(ev)
      if (ev.key === 'Enter' && el instanceof HTMLInputElement && el.dataset.fk) {
        flush(el.dataset.fk.startsWith('grid|') ? 'grids' : el.dataset.fk)
      }
    })

    on(root, 'change', ev => {
      const el = tgt(ev)
      if (el && popOn && el.closest('.hv2-pop')) popOn(ev)
    })

    on(root, 'click', ev => {
      const el = tgt(ev)
      if (!el) return
      if (el.closest('.hv2-pop')) { popOn?.(ev); return }

      const tipEl = el.closest('[data-tip]')
      if (tipEl && tip) {
        tip.textContent = tipEl.getAttribute('data-tip')
        tip.style.opacity = '1'
        const b = tipEl.getBoundingClientRect()
        const w = tip.offsetWidth
        const h = tip.offsetHeight
        const x = Math.max(8, Math.min(b.left, innerWidth - w - 8))
        let y = b.bottom + 6
        if (y + h > innerHeight - 8) y = b.top - h - 6
        tip.style.left = `${x}px`
        tip.style.top = `${Math.max(8, y)}px`
      } else hideTip()

      const ngb = el.closest<HTMLElement>('.ngb')
      if (ngb) {
        const open = ngb.getAttribute('aria-expanded') !== 'true'
        setGroup(ngb, open)
        closed[ngb.dataset.g ?? ''] = !open
        return
      }
      const pkx = el.closest<HTMLElement>('.pk-x')
      if (pkx) {
        const b0 = pkx.parentElement?.querySelector<HTMLElement>('.pk')
        if (!b0) return
        if (popBtn === b0) close()
        b0.focus()
        pickDate(b0, '')
        return
      }
      const seg = el.closest<HTMLElement>('.segc[data-pay="bunit"] button')
      if (seg) { bunit(seg); return }
      const hb = el.closest<HTMLButtonElement>('[data-hol-add], [data-hol-del]')
      if (hb) {
        const add = hb.dataset.holAdd
        if (!hb.disabled) saveHol(add ?? hb.dataset.holDel ?? '', add ? hb.dataset.holName ?? '' : null, hb)
        return
      }
      const pb = el.closest<HTMLElement>('.acc, #vis-edit, #hol-other, .gsel, .offd, .pk')
      if (pb) { if (!(pb as HTMLButtonElement).disabled) openFor(pb); return }

      if (el.closest('#grid-new')) {
        const btn = el.closest<HTMLElement>('#grid-new')!
        let m = 0
        for (const c of gcards()) m = Math.max(m, Number((c.dataset.gid ?? '').slice(1)) || 0)
        const id = `g${m + 1}`
        const wrap = q('#grids .grids')
        if (!wrap) return
        wrap.insertAdjacentHTML('beforeend', gridCardHtml({ id, name: t('Сетка {n}', { n: gcards().length + 1 }), steps: [] }, [], true))
        recompute()
        const nm = gcard(id)?.querySelector<HTMLInputElement>('.gname')
        nm?.focus()
        nm?.select()
        saveGridsNow({}, btn)
        return
      }
      const card = el.closest<HTMLElement>('#grids .gridc')
      if (card) {
        const gid = card.dataset.gid ?? ''
        if (el.closest('.g-add')) {
          const tb = card.querySelector('tbody')
          if (!tb) return
          tb.insertAdjacentHTML('beforeend', gridRowHtml(gid, gtitle(card), tb.rows.length, null, null))
          tb.rows[tb.rows.length - 1]?.querySelector<HTMLInputElement>('input')?.focus()
          recompute()
          saveGridsNow()
          return
        }
        if (el.closest('.g-del')) {
          const people: Record<string, HvPersonCfg> = {}
          for (const b of qa(`.gsel${sel('data-g', gid)}`)) {
            b.dataset.g = ''
            people[b.dataset.x ?? ''] = { grid: '' }
            delete drafts[b.dataset.fk ?? '']
          }
          card.remove()
          recompute()
          q('#grid-new')?.focus()
          saveGridsNow(Object.keys(people).length ? { people } : {})
          return
        }
        const xb = el.closest('.xbtn')
        if (xb) {
          xb.closest('tr')?.remove()
          recompute()
          saveGridsNow()
          return
        }
        return
      }

      const sure = el.closest<HTMLElement>('.r-drop, .r-no')
      if (sure) {
        const td = sure.closest('td')
        const drop = td?.querySelector<HTMLElement>('.r-drop')
        const box = td?.querySelector<HTMLElement>('.r-sure')
        const ask = sure.classList.contains('r-drop')
        if (drop) drop.hidden = ask
        if (box) box.hidden = !ask
        ;(ask ? box?.querySelector<HTMLElement>('.r-yes') : drop)?.focus()
        return
      }
      const yes = el.closest<HTMLElement>('.r-yes')
      if (yes) {
        const name = yes.closest('tr')?.dataset.name ?? ''
        commit('roster', { roster: roster.filter(h => h.name !== name), fks: [], busy: yes })
        return
      }
      const ex = el.closest<HTMLElement>('.x-add, .x-drop')
      if (ex) {
        const name = ex.dataset.name ?? ''
        if (name) commit('cfg', { patch: { experts: { [name]: ex.classList.contains('x-add') ? r.monthKey : null } }, fks: [], busy: ex })
        return
      }
      const add = el.closest<HTMLElement>('.r-add')
      if (add) {
        const name = add.dataset.name ?? ''
        if (!name || roster.some(h => h.name === name)) return
        commit('roster', { roster: [...roster, { name, share: 1 }], fks: [], busy: add })
      }
    })

    // поповер закрывается кликом мимо, Escape и прокруткой; путь события — на момент клика,
    // потому что календарь перерисовывается по клику и кнопка уже не внутри окна
    on(document, 'click', ev => {
      if (!popBtn) return
      const p = ev.composedPath()
      const pop = popEl()
      if ((pop && p.includes(pop)) || p.includes(popBtn)) return
      close()
    })
    on(document, 'keydown', ev => {
      if (ev.key !== 'Escape' || !popBtn) return
      const b = popBtn
      close()
      b.focus()
    })
    on(document, 'scroll', ev => {
      hideTip()
      if (!popBtn || Date.now() - openedAt < 200) return
      const pop = popEl()
      if (pop && ev.target instanceof Node && pop.contains(ev.target)) return
      close()
    }, { capture: true, passive: true })
    on(window, 'resize', place)

    // поповер, открытый в момент перерисовки, открывается снова на свежей разметке
    if (ui.reopen) {
      const b = byFk(ui.reopen)
      delete ui.reopen
      if (b) openFor(b)
    }

    // обёртка ставит курсор в конец поля — вернуть его туда, где правили
    queueMicrotask(() => {
      const a = document.activeElement
      const c = ui.caret
      if (!c || !isText(a) || !root.contains(a) || a.dataset.fk !== c.fk) return
      const n = a.value.length
      try { a.setSelectionRange(Math.min(c.s, n), Math.min(c.e, n)) } catch { /* поле без выделения */ }
    })

    const added = offs.splice(n0)
    mine.push(...added)
    return () => { for (const f of mine) f() }
  }

  let off = setup()

  // откат: страница как на сервере (та же разметка, что у обёртки), незаписанное — из черновиков
  const reset = () => {
    const a = document.activeElement
    const fk = a instanceof HTMLElement && root.contains(a) ? a.closest<HTMLElement>('[data-fk]')?.dataset.fk : undefined
    if (popBtn) close()
    off()
    root.innerHTML = renderHunters2(r, r.today)
    off = setup()
    const el = fk ? byFk(fk) : null
    if (el) {
      el.focus({ preventScroll: true })
      const c = ui.caret
      if (c && c.fk === fk && isText(el)) {
        const n = el.value.length
        try { el.setSelectionRange(Math.min(c.s, n), Math.min(c.e, n)) } catch { /* поле без выделения */ }
      }
    }
  }
  ui.reset = reset

  return () => {
    if (popBtn) {
      const k = keyOf(popBtn)
      // при откате или уходе со страницы окно не возвращается — только при перерисовке после записи
      if (k && root.isConnected) ui.reopen = k
      popBtn = null
      popOn = null
    }
    off()
    for (const f of offs) f()
    flush()
    for (const id of timers) window.clearTimeout(id)
    timers.clear()
    if (ui.reset === reset) delete ui.reset
  }
}
