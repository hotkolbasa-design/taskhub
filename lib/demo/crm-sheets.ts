// Выдуманные листы CRM для демо-копии (DEMO_MODE=1). Раскладка колонок та же, что у таблиц
// «Интеграция B24 лиды - сделки», звонков и прогресса хантеров, поэтому расчёт в lib/crm
// работает без изменений. Форматы колонок — в комментариях lib/crm/read-sheet.ts, spend.ts,
// settings.ts, hunters.ts.
//
// Данные строятся при первом обращении от текущей даты по Алматы и живут в памяти экземпляра
// функции. Демо-сайт только для чтения (lib/demo/read-only.ts): запись сюда идёт лишь при
// DEMO_WRITABLE=1 на локальной разработке и пропадает при перезапуске.

type Cell = string | number | boolean
type Grid = Cell[][]

const HUNTERS = [
  { name: 'Madina Nurlanova', share: 1 },
  { name: 'Timur Bekov', share: 1 },
  { name: 'Kamila Rakhimova', share: 0.375 },
]
const EXPERTS = ['Yerlan Kassymov', 'Sabina Yergaliyeva', 'Zhanar Ibrayeva']

// источник лида → доля; Instagram особый: заявка идёт стадией «(Instagram)» с тегом instagram
const SOURCES: [string, number][] = [
  ['Facebook — UNT prep', 30], ['Facebook — Primary school', 18], ['Instagram', 17], ['Google Ads', 10],
  ['TikTok', 8], ['Website form', 8], ['Referral', 6], ['Inbound call', 3],
]
// расход ведётся по каналу; два источника Facebook сведены в группу «Facebook». С автозаполнения
// (декабрь 2026) Meta пишет расход на источники группы, до него — строкой группы
const FB_SPLIT: [string, number][] = [['Facebook — UNT prep', 0.62], ['Facebook — Primary school', 0.38]]
// новая посадочная, по которой ещё нет заявок: её расход — в жёлтой полосе «не привязан»
const FB_NO_LEADS = 'Facebook — New landing'
const PAID: [string, number, number][] = [['Facebook', 34, 52], ['Instagram', 14, 24], ['Google Ads', 11, 19], ['TikTok', 7, 13]]
const OLD_SOURCE = 'Legacy lead form'

const NAMES = ['Aizhan', 'Alikhan', 'Amina', 'Ansar', 'Aisulu', 'Batyr', 'Damir', 'Darina', 'Yerzhan', 'Jasmine',
  'Ilyas', 'Leila', 'Miras', 'Nurai', 'Ramazan', 'Safiya', 'Tamerlan', 'Tomiris', 'Emir', 'Yasmina', 'Alina',
  'Artyom', 'Sofia', 'Ayan', 'Medina', 'Nursultan', 'Aisha', 'Sanzhar', 'Eva', 'Adel']

const LINK = 'https://demo.bitrix24.kz/crm'
const DAY = 86400000
const MIN = 60000

let store: Map<string, Grid> | null = null
let storeDay = ''

// «Сейчас» по Алматы в виде даты, у которой UTC-поля — местное время: так же устроены серийные даты листов
function almatyNow(): number {
  return Date.now() + 5 * 3600000
}

const serial = (ms: number) => ms / DAY + 25569

function mulberry32(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function generate(): Map<string, Grid> {
  const now = almatyNow()
  const today = new Date(now)
  const rnd = mulberry32(today.getUTCFullYear() * 10000 + (today.getUTCMonth() + 1) * 100 + today.getUTCDate())
  const between = (a: number, b: number) => a + rnd() * (b - a)
  const int = (a: number, b: number) => Math.floor(between(a, b + 1))
  const pick = <T,>(items: [T, number][]): T => {
    let r = rnd() * items.reduce((s, [, w]) => s + w, 0)
    for (const [v, w] of items) { if ((r -= w) <= 0) return v }
    return items[items.length - 1][0]
  }
  const dow = (ms: number) => (new Date(ms).getUTCDay() + 6) % 7 // 0 = понедельник
  const nextWorkday = (ms: number, days: number) => {
    let t = ms
    for (let left = days; left > 0;) { t += DAY; if (dow(t) < 5) left-- }
    return t
  }
  const at = (dayMs: number, hFrom: number, hTo: number) => dayMs + Math.floor(between(hFrom * 60, hTo * 60)) * MIN

  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 5, 1)
  const callsStart = Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 2, 1)
  const todayStart = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())

  const leads: Grid = []
  const deals: Grid = []
  const react: Grid = []
  const fbLeadsByDay = new Map<number, number>()
  let leadSeq = 70001
  let dealSeq = 90001
  const hunterPick: [string, number][] = HUNTERS.map(h => [h.name, h.share])

  const leadRow = (t: number, id: number, title: string, stage: string, prev: string, who: string, source: string, tags: string): Cell[] =>
    [serial(t), `${LINK}/lead/details/${id}/`, title, stage, 'Лиды', prev, '', 0, who, '', '', source, '', tags]
  const dealRow = (t: number, id: number, title: string, stage: string, pipeline: string, prev: string, amount: number, who: string, source: string, tags: string): Cell[] =>
    [serial(t), `${LINK}/deal/details/${id}/`, title, stage, pipeline, prev, '', amount, who, '', '', source, '', tags]

  for (let day = start; day <= todayStart; day += DAY) {
    const wd = dow(day)
    const progress = (day - start) / (todayStart - start || 1)
    const base = wd < 5 ? 50 : wd === 5 ? 34 : 26
    const count = Math.round(base * (0.9 + 0.2 * progress) * between(0.85, 1.15))

    for (let i = 0; i < count; i++) {
      const t0 = at(day, 8, 23)
      if (t0 > now) continue
      const source = pick(SOURCES)
      const insta = source === 'Instagram'
      const tags = insta ? 'instagram' : ''
      const title = `${NAMES[int(0, NAMES.length - 1)]}, grade ${int(1, 11)}`
      const id = leadSeq++
      const hunter = pick(hunterPick)
      const newStage = insta ? 'Новая заявка (Instagram)' : 'Новая заявка (WhatsApp)'
      if (source.startsWith('Facebook')) fbLeadsByDay.set(day, (fbLeadsByDay.get(day) ?? 0) + 1)

      leads.push(leadRow(t0, id, title, 'Новое обращение', '', '', source, tags))
      const tNew = t0 + 30 * MIN
      if (tNew > now) continue
      leads.push(leadRow(tNew, id, title, newStage, 'Новое обращение', hunter, source, tags))

      // реакция хантера: в рабочее время минуты, вечером и в воскресенье — часы
      const hour = new Date(tNew).getUTCHours()
      const window = wd === 6 ? 'Выходные' : hour >= 9 && hour < 19 ? 'Рабочее время' : 'Вне графика'
      const minutes = window === 'Рабочее время' ? int(2, 30) : int(40, 220)
      const reactRow: Cell[] = Array(20).fill('')
      reactRow[0] = serial(tNew); reactRow[3] = hunter; reactRow[5] = minutes; reactRow[13] = window
      react.push(reactRow)

      const r = rnd()
      let tLast = tNew + minutes * MIN
      let prev = newStage
      if (r < 0.03) {
        if (tLast <= now) leads.push(leadRow(tLast, id, title, 'Перенести в зачисление', prev, hunter, source, tags))
        continue
      }
      if (r < 0.13) {
        if (tLast <= now) leads.push(leadRow(tLast, id, title, 'Некачественный лид', prev, hunter, source, tags))
        continue
      }
      if (rnd() < 0.5) {
        if (tLast > now) continue
        leads.push(leadRow(tLast, id, title, 'Недозвон', prev, hunter, source, tags))
        prev = 'Недозвон'
        tLast += int(2, 26) * 60 * MIN
      }
      if (r > 0.41 || tLast > now) continue

      // назначено → сделка в «Собеседовании», дальше «Продажи»
      leads.push(leadRow(tLast, id, title, 'Собеседование назначено', prev, hunter, source, tags))
      const deal = dealSeq++
      deals.push(dealRow(tLast + 2 * MIN, deal, title, 'Собеседование назначено', 'Собеседование (воронка)', '', 0, hunter, source, tags))
      if (rnd() > 0.75) continue
      const expert = EXPERTS[int(0, EXPERTS.length - 1)]
      const held = at(nextWorkday(tLast - (tLast % DAY), int(1, 3)), 10, 18)
      if (held > now) continue
      deals.push(dealRow(held, deal, title, 'Собеседование проведено', 'Собеседование', 'Собеседование назначено', 0, expert, source, tags))
      if (rnd() > 0.6) continue
      const pre = held + int(10, 40) * MIN
      if (pre > now) continue
      deals.push(dealRow(pre, deal, title, 'Предоплата получена', 'Собеседование', 'Собеседование проведено', 3000, expert, source, tags))
      // дубль стадии во второй воронке бывает и в жизни — в счёт он не идёт
      if (rnd() < 0.15) deals.push(dealRow(pre + MIN, deal, title, 'Предоплата получена', 'Продажи', '', 3000, expert, source, tags))
      if (rnd() > 0.92) continue
      const amount = int(22, 32) * 5000
      const sovet = at(nextWorkday(pre - (pre % DAY), int(1, 4)), 11, 17)
      if (sovet > now) continue
      deals.push(dealRow(sovet, deal, title, 'Одобрен педсоветом', 'Продажи', 'Предоплата получена', amount, expert, source, tags))
      // часть семей бронирует место с 3-й четверти предоплатой 20 тыс — карточка «Предоплаты 20 тыс»
      if (deal % 6 === 0) {
        const book = sovet + 3 * 60 * MIN
        if (book > now) continue
        deals.push(dealRow(book, deal, title, '3чтв 20К++++', 'Продажи', 'Одобрен педсоветом', 20000, expert, source, tags))
        // часть броней потом доплачивают полностью — строка «из них полная оплата есть»
        if (rnd() > 0.4) continue
        const full = at(nextWorkday(book - (book % DAY), int(1, 5)), 10, 19)
        if (full <= now) deals.push(dealRow(full, deal, title, 'Полная оплата есть', 'Продажи', '3чтв 20К++++', amount, expert, source, tags))
        continue
      }
      if (rnd() > 0.85) continue
      const paid = at(nextWorkday(sovet - (sovet % DAY), int(2, 7)), 10, 19)
      if (paid > now) continue
      deals.push(dealRow(paid, deal, title, 'Полная оплата есть', 'Продажи', 'Одобрен педсоветом', amount, expert, source, tags))
    }

    // повторные обращения, тестовые заявки и «шумный» источник — то, что расчёт обязан отсеять
    if (rnd() < 0.3) {
      const t = at(day, 10, 20)
      if (t <= now) leads.push(leadRow(t, leadSeq++, 'Test lead', 'Новая заявка (WhatsApp)', 'Новое обращение', HUNTERS[0].name, 'Facebook — UNT prep', ''))
    }
    if (wd === 2) {
      const t = at(day, 10, 20)
      if (t <= now) leads.push(leadRow(t, leadSeq++, `${NAMES[int(0, NAMES.length - 1)]}, grade ${int(1, 11)}`, 'Новая заявка (WhatsApp)', 'Новое обращение', pick(hunterPick), OLD_SOURCE, ''))
    }
  }
  // повторная заявка того же лида через несколько дней
  const firstNew = leads.filter(r => String(r[3]).startsWith('Новая заявка') && r[11] !== OLD_SOURCE)
  for (const r of firstNew) {
    if (rnd() > 0.06) continue
    const t = (Number(r[0]) - 25569) * DAY + int(3, 20) * DAY
    if (t <= now) leads.push([serial(t), ...r.slice(1)])
  }
  const byTime = (a: Cell[], b: Cell[]) => Number(a[0]) - Number(b[0])
  leads.sort(byTime)
  deals.sort(byTime)
  react.sort(byTime)

  // Звонки телефонии и балл за скрипт — по рабочим дням последних трёх месяцев.
  // Раскладка листа «Звонки» — боевая: тип, статус, дата, ·, номер, сотрудник, секунды, … , исход (L)
  const calls: Grid = []
  const progressRows: Grid = []
  const phone = () => `+7 70${int(0, 8)} ${int(100, 999)} ${int(1000, 9999)}`
  const callRow = (t: number, type: string, status: string, who: string, sec: number, outcome: string): Cell[] => {
    const row: Cell[] = Array(12).fill('')
    row[0] = type; row[1] = status; row[2] = serial(t); row[4] = phone(); row[5] = who; row[6] = sec; row[11] = outcome
    return row
  }
  for (let day = callsStart; day <= todayStart; day += DAY) {
    const wd = dow(day)
    if (wd === 6) continue
    if (wd === 5 && rnd() > 0.2) continue
    for (const h of HUNTERS) {
      if (rnd() < 0.04) continue // выходной или больничный
      // норма наборов в день — 300: часть дней её перебивает, часть нет
      const n = Math.round(385 * h.share * between(0.78, 1.14) * (wd === 5 ? 0.5 : 1))
      for (let i = 0; i < n; i++) {
        const t = at(day, 9, wd === 5 ? 14 : 19)
        if (t > now) continue
        // исход решает, попадёт ли набор в зачёт: «Сбросил сам» вычитается целиком,
        // «Ошибка связи» — только из счёта без сбоев связи
        const r = rnd()
        const outcome = r < 0.17 ? 'Разговор' : r < 0.26 ? 'Сбросил сам' : r < 0.30 ? 'Ошибка связи' : 'Нет ответа'
        const sec = outcome === 'Разговор' ? Math.round(20 + Math.pow(rnd(), 2) * 420) : 0
        calls.push(callRow(t, 'Исходящий', outcome === 'Разговор' ? 'Отвечен' : 'Не отвечен', h.name, sec, outcome))
      }
      // входящие: принятый входящий идёт в наборы, пропущенный — нет
      for (let i = 0, k = int(1, 6); i < k; i++) {
        const t = at(day, 9, 19)
        if (t > now) continue
        const answered = rnd() < 0.8
        calls.push(callRow(t, 'Входящий', answered ? 'Отвечен' : 'Пропущен', h.name,
          answered ? Math.round(30 + rnd() * 300) : 0, answered ? 'Разговор' : ''))
      }
      if (day < todayStart) {
        const row: Cell[] = Array(14).fill('')
        row[0] = serial(day); row[1] = h.name.split(' ')[0]; row[9] = Math.round(between(3.2, 4.9) * 10) / 10
        progressRows.push(row)
      }
    }
  }
  calls.sort((x, y) => Number(x[2]) - Number(y[2]))

  // ——— листы, из которых считается раздел хантеров ———
  const MONTHS_RU = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
                     'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
  const d2 = (v: number) => String(v).padStart(2, '0')
  const monthRu = (ms: number) => `${MONTHS_RU[new Date(ms).getUTCMonth()]} ${new Date(ms).getUTCFullYear()}`
  const dm = (ms: number) => `${d2(new Date(ms).getUTCDate())}.${d2(new Date(ms).getUTCMonth() + 1)}`
  const dmy = (ms: number) => `${dm(ms)}.${new Date(ms).getUTCFullYear()}`
  const ymd = (ms: number) => `${new Date(ms).getUTCFullYear()}${d2(new Date(ms).getUTCMonth() + 1)}${d2(new Date(ms).getUTCDate())}`
  const monthStart = (back: number) => Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, 1)
  const monthEnd = (back: number) => Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back + 1, 0)
  const short = (full: string) => full.split(' ')[0]
  const EXPERT_SHORT = [...EXPERTS.map(short), short(HUNTERS[2].name)]

  // новенькая выходит в середине прошлого месяца: дни до выхода не оцениваются,
  // а недельный план записей ей урезается
  const firstDays: Record<string, number> = { [HUNTERS[2].name]: monthStart(1) + 11 * DAY }
  // день вне оценки: сбой телефонии, когда все исходящие помечены как сброшенные самим
  const outageDay = monthStart(1) + 22 * DAY

  const monthSheets = new Map<string, Grid>()
  for (let back = 2; back >= 0; back--) {
    const first = monthStart(back)
    const g: Grid = [['Звонки за месяц'], [],
      ['НОРМАТИВЫ НА МЕСЯЦ', 'Звонков в день', 'Наборов в день', 'Разговор в день',
       'Начало дня', 'Конец дня', 'Часов с работой', 'Наборов в час', 'Первый день']]
    for (const h of HUNTERS) {
      const half = h.share < 0.5   // совмещает с консультациями: наборов с него спрашивают меньше
      const fd = firstDays[h.name]
      g.push([h.name, half ? 60 : 350, half ? 50 : 300, half ? '0:20:00' : '1:00:00',
        '9:00:00', '18:00:00', 8, 10, fd && fd >= first && fd <= monthEnd(back) ? dmy(fd) : ''])
    }
    g.push([])
    g.push(['Дни вне оценки', back === 1 ? `${dmy(outageDay)} — telephony outage` : ''])
    monthSheets.set(`${monthRu(first)}: Звонки`, g)
  }

  // Лист «Итоги» таблицы собеседований: колонка месяца, за ней его недели (пн–сб),
  // строки «<Имя> · метрика» в секциях «Всего», «По экспертам», «По хантерам»
  const itogiHead: Cell[] = ['']
  const itogiRows = new Map<string, number[]>()
  const expDay: Record<string, Record<number, number>> = {}
  const cell = (section: string, who: string, metric: string, col: number, v: number) => {
    const key = `${section}|${who}|${metric}`
    const arr = itogiRows.get(key) ?? []
    arr[col] = (arr[col] ?? 0) + v
    itogiRows.set(key, arr)
  }
  for (let back = 2; back >= 0; back--) {
    const first = monthStart(back)
    const mcol = itogiHead.length
    itogiHead.push(monthRu(first))
    let week = 0
    for (let monday = first - dow(first) * DAY; monday <= monthEnd(back); monday += 7 * DAY) {
      const sat = monday + 5 * DAY
      const wcol = itogiHead.length
      itogiHead.push(`нед ${++week}: ${dm(monday)}–${dm(sat)}`)
      // доля недели, которая уже прошла: у текущей недели план спрашивать рано
      const passed = Math.max(0, Math.min(1, (todayStart - monday) / (5 * DAY)))
      if (passed <= 0) continue
      for (const h of HUNTERS) {
        const fd = firstDays[h.name] ?? 0
        if (fd && sat < fd) continue
        const booked = Math.round(25 * h.share * passed * between(0.72, 1.16))
        const held = Math.round(booked * between(0.6, 0.85))
        const pre = Math.round(held * between(0.35, 0.7))
        for (const [metric, v] of [['назначено', booked], ['проведено', held], ['предоплат', pre]] as [string, number][]) {
          cell('По хантерам', short(h.name), metric, wcol, v)
          cell('По хантерам', short(h.name), metric, mcol, v)
          cell('Всего', 'Всего', metric, wcol, v)
          cell('Всего', 'Всего', metric, mcol, v)
        }
      }
      // эксперты — по дням: из них же собран лист месяца собеседований, недели «Итогов» — их суммы
      for (const e of EXPERT_SHORT) {
        let booked = 0, held = 0, pre = 0
        for (let k = 0; k < 6; k++) {
          const day = monday + k * DAY
          if (day < first || day > monthEnd(back) || day >= todayStart || dow(day) > 4) continue
          if (e === short(HUNTERS[2].name) && day < firstDays[HUNTERS[2].name]) continue
          const b = int(1, 3)
          const h = Math.max(0, b - (rnd() < 0.3 ? 1 : 0))
          const p = Math.round(h * between(0.3, 0.7))
          for (const [metric, v] of [['Назначено', b], ['Проведено', h], ['Предоплаты', p]] as [string, number][]) {
            if (v) (expDay[`${e}|${metric}`] ??= {})[day] = v
          }
          booked += b; held += h; pre += p
        }
        for (const [metric, v] of [['назначено', booked], ['проведено', held], ['предоплат', pre]] as [string, number][]) {
          cell('По экспертам', e, metric, wcol, v)
          cell('По экспертам', e, metric, mcol, v)
        }
      }
    }
  }

  // Лист месяца таблицы собеседований (имя — «Ноябрь 2026»): блоки недель, в строке «Неделя N»
  // под ней даты пн–сб через четыре колонки, ниже по эксперту строки метрик со значениями дня
  const sobSheets = new Map<string, Grid>()
  for (let back = 2; back >= 0; back--) {
    const first = monthStart(back)
    const g: Grid = [['Собеседования за месяц']]
    let week = 0
    for (let monday = first - dow(first) * DAY; monday <= monthEnd(back); monday += 7 * DAY) {
      const head: Cell[] = ['', '', `Неделя ${++week}`]
      const dates: Cell[] = ['', '']
      for (let k = 0; k < 6; k++) dates[2 + 4 * k] = dm(monday + k * DAY)
      g.push(head, dates)
      for (const e of EXPERT_SHORT) {
        ;['Назначено', 'Проведено', 'Предоплаты'].forEach((metric, i) => {
          const row: Cell[] = [i === 0 ? `${e} · итоги` : '', metric]
          for (let k = 0; k < 6; k++) {
            const day = monday + k * DAY
            if (day >= first && day <= monthEnd(back)) row[2 + 4 * k] = expDay[`${e}|${metric}`]?.[day] ?? 0
          }
          g.push(row)
        })
      }
    }
    sobSheets.set(monthRu(first), g)
  }

  // «Пользователи» таблицы звонков: ФИО и id сотрудника в Битриксе — по id «⚙ Записи» называют эксперта
  const people = [...HUNTERS.map(h => h.name), ...EXPERTS]
  const userId = (name: string) => String(301 + people.indexOf(name) * 2)
  const users: Grid = [['Сотрудник', 'ID', 'Отдел'], ...people.map(n => [n, userId(n), 'Sales'])]

  // «⚙ Записи»: запись на консультацию — дата (E), отметка (G: ✅ пришёл, 💵 предоплата, 🔄 перенос),
  // id эксперта (I), хантер (K). Будущие записи без отметки
  const zapRows: Grid = [['ID', 'Создана', 'Клиент', 'Телефон', 'Дата', 'Время', 'Итог', '', 'Эксперт', '', 'Хантер']]
  let zapSeq = 7001
  const expertFull = [...EXPERTS, HUNTERS[2].name]
  for (let day = monthStart(2); day <= todayStart + 7 * DAY; day += DAY) {
    if (dow(day) > 4) continue
    for (const h of HUNTERS) {
      if (day < (firstDays[h.name] ?? 0)) continue
      for (let i = 0, k = int(0, h.share < 0.5 ? 1 : 3); i < k; i++) {
        const expert = expertFull.filter(e => e !== h.name)[int(0, expertFull.length - 2)]
        const r = rnd()
        const icon = day >= todayStart ? '' : r < 0.5 ? '✅' : r < 0.72 ? '💵' : r < 0.84 ? '🔄' : '❌'
        zapRows.push([`z${zapSeq++}`, '', '', phone(), dmy(day), `${int(10, 18)}:00`, icon, '', userId(expert), '', short(h.name)])
      }
    }
  }
  const itogi: Grid = [['Итоги собеседований'], itogiHead]
  for (const section of ['Всего', 'По экспертам', 'По хантерам']) {
    itogi.push([section])
    for (const [key, arr] of itogiRows) {
      if (!key.startsWith(`${section}|`)) continue
      const [, who, metric] = key.split('|')
      const row: Cell[] = [`${who} · ${metric}`]
      for (let c = 1; c < itogiHead.length; c++) row[c] = arr[c] ?? 0
      itogi.push(row)
    }
  }

  // Лист «⚙ Оплаты»: предоплаты по дню платежа. Недели по нему не сходятся с конверсией,
  // поэтому в разделе эта цифра живёт только в подсказке клетки
  const payRows: Grid = [['ID', 'День', 'Хантер', 'Эксперт', '', '', '', 'Детей']]
  let paySeq = 5001
  for (let day = monthStart(2); day <= todayStart; day += DAY) {
    if (dow(day) > 4 || rnd() > 0.55) continue
    for (let i = 0, k = int(1, 3); i < k; i++) {
      // G — день консультации: деньги приходят через несколько дней, часть — с консультаций прошлого месяца
      payRows.push([`p${paySeq++}`, ymd(day), short(HUNTERS[int(0, HUNTERS.length - 1)].name),
        EXPERT_SHORT[int(0, EXPERT_SHORT.length - 1)], '', '', ymd(day - int(0, 9) * DAY), 1])
    }
  }

  // Звонки WhatsApp телефония не видит: лист заполняется руками, данные идут с четвёртой строки
  const waRows: Grid = [['Звонки WhatsApp'], ['Заполняется вручную'],
    ['Дата', 'Сотрудник', 'Клиент', 'Тема', 'Длительность', 'Комментарий']]
  for (let day = monthStart(2); day <= todayStart; day += DAY) {
    if (dow(day) > 4) continue
    for (const h of HUNTERS) {
      if (rnd() > 0.25) continue
      waRows.push([serial(at(day, 10, 18)), h.name, phone(), 'consultation', `${int(3, 16)} мин`, ''])
    }
  }

  // расходы, курс и настройки делят один лист, как в настоящей таблице
  const spend: Grid = []
  const rates: Grid = []
  let rate = between(498, 512)
  // Автозаполнение расходов рекламы (с 01.12.2026): Facebook и Google Ads ведутся сами по вчерашний день,
  // прогон — в 09:04 по Алматы; два дня у Facebook с лидами, поправленными вручную
  const AUTO_FROM = Date.UTC(2026, 11, 1)
  const ranToday = new Date(now).getUTCHours() >= 9
  const autoTo = todayStart - (ranToday ? 1 : 2) * DAY
  const manualLeadDays = new Set([autoTo - 2 * DAY, autoTo - 6 * DAY])
  for (let day = start; day <= todayStart; day += DAY) {
    for (const [source, lo, hi] of PAID) {
      const spent = Math.round(between(lo, hi) * 100) / 100
      const impressions = Math.round(spent * between(330, 420))
      const clicks = Math.round(impressions * between(0.009, 0.018))
      const fb = source === 'Facebook' ? Math.round((fbLeadsByDay.get(day) ?? 0) * between(1.0, 1.2)) : 0
      const auto = (source === 'Facebook' || source === 'Google Ads') && day >= AUTO_FROM && day <= autoTo
      if (!auto) {
        spend.push([serial(day), source, spent, impressions, clicks, fb, ''])
        continue
      }
      if (source === 'Google Ads') {
        spend.push([serial(day), source, spent, impressions, clicks, fb, 'авто · Google'])
        continue
      }
      FB_SPLIT.forEach(([src, k], i) => {
        const mark = i === 0 && manualLeadDays.has(day) ? 'авто · Meta; вручную: Лиды' : 'авто · Meta'
        spend.push([serial(day), src, Math.round(spent * k * 100) / 100, Math.round(impressions * k), Math.round(clicks * k), Math.round(fb * k), mark])
      })
      if (day >= autoTo - 3 * DAY) {
        const extra = Math.round(between(4, 7) * 100) / 100
        spend.push([serial(day), FB_NO_LEADS, extra, Math.round(extra * between(330, 420)), Math.round(extra * between(4, 6)), 0, 'авто · Meta'])
      }
    }
    rate = Math.min(520, Math.max(495, rate + between(-1.5, 1.5)))
    rates.push([serial(day), Math.round(rate * 10) / 10])
  }
  const month = (offset: number) => {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1))
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
  }
  const plan = (target: number) => ({
    target, conv: { lead2app: 25, app2held: 75, held2pre: 60, pre2paid: 80 }, check: 132000, cpl: 2.35,
    mode: 'catch', manual: null, weights: {}, capacity: { hunters: 3, cap: 80, slots: 20, callable: 65 },
  })
  const settings: [string, string][] = [
    ['excludedSources', JSON.stringify([OLD_SOURCE])],
    ['mergedGroups', JSON.stringify([{ name: 'Facebook', sources: ['Facebook — UNT prep', 'Facebook — Primary school'] }])],
    ['monthPlans', JSON.stringify({ [month(-1)]: plan(120), [month(0)]: plan(130), [month(1)]: plan(140) })],
    ['', ''],
    ['hunters', JSON.stringify(HUNTERS)],
    ['', ''],
    ['hunterSettings', JSON.stringify(Object.fromEntries(HUNTERS.map(h => {
      const half = h.share < 0.5
      return [h.name, {
        pay: { base: 120000, perNormDay: 2000, perDial: 5, perBooked: 500, perHeld: 1000,
               perPrepay: 4000, adjust: 0, note: '', dialSource: 'official' },
        roles: half
          ? { bookWeek: 10, bookDay: 2, conductDay: 4, salesWeek: 10, heldWeek: 0, expertId: '' }
          : { bookWeek: 25, bookDay: 0, conductDay: 0, salesWeek: 0, heldWeek: 18, expertId: '' },
      }]
    })))],
    ['hunterNotes', JSON.stringify({
      [month(-1)]: 'Dial target was met on most weekdays; bookings fell short in the last week.',
    })],
    ['', ''],
    // раздел «Хантеры» v2: нормы и оплата с позапрошлого месяца, дальше наследуются
    ['hunterConfig', JSON.stringify({
      months: {
        [month(-2)]: {
          grids: [{ id: 'g1', name: 'Main', steps: [
            { from: 10, sum: 3000 }, { from: 15, sum: 7000 }, { from: 20, sum: 10000 }, { from: 30, sum: 15000 }] }],
          people: {
            [HUNTERS[0].name]: { base: 150000, per: 1000, grid: 'g1' },
            [HUNTERS[1].name]: { base: 150000, per: 1000, grid: 'g1', book: 20 },
            [HUNTERS[2].name]: { base: 0, per: 0, grid: '0', dials: 50, talkMin: 20, hours: 2, perHour: 10,
              dayStart: 540, dayEnd: 660, book: 4, bookUnit: 'day', conduct: '3–4', salesWeek: 10, conv: 45 },
            [short(EXPERTS[1])]: { expBook: 10, conduct: '8', salesWeek: 20, conv: 45 },
          },
        },
      },
      dates: { [HUNTERS[2].name]: { start: new Date(firstDays[HUNTERS[2].name]).toISOString().slice(0, 10) } },
      links: {},
      viewers: null,
    })],
    ['adAutofill', JSON.stringify((() => {
      const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
      const to = iso(autoTo)
      const covered = autoTo >= AUTO_FROM ? { from: iso(Math.max(AUTO_FROM, Date.UTC(new Date(autoTo).getUTCFullYear(), new Date(autoTo).getUTCMonth(), 1))), to } : null
      return {
        at: new Date(autoTo + DAY + (9 * 60 + 4 - 5 * 60) * MIN).toISOString(),
        to, google: covered, meta: covered, errors: [], rateFailed: [],
        sources: { google: ['Google Ads'], meta: [...FB_SPLIT.map(([src]) => src), FB_NO_LEADS] },
      }
    })())],
  ]
  const marketing: Grid = [['Дата', 'Источник', 'Потрачено, $', 'Показы', 'Клики', 'Лиды FB', 'Заполнено', 'Дата', 'Курс', '', settings[0][0], settings[0][1]]]
  for (let i = 0; i < Math.max(spend.length, rates.length, settings.length - 1); i++) {
    const row: Cell[] = Array(12).fill('')
    if (spend[i]) spend[i].forEach((v, c) => { row[c] = v })
    if (rates[i]) { row[7] = rates[i][0]; row[8] = rates[i][1] }
    if (settings[i + 1]) { row[10] = settings[i + 1][0]; row[11] = settings[i + 1][1] }
    marketing.push(row)
  }

  const head = ['Дата', 'Ссылка', 'Название', 'Стадия', 'Воронка', 'Прошлая стадия', '', 'Сумма', 'Ответственный', '', '', 'Источник', '', 'Теги']
  return new Map<string, Grid>([
    ['Лиды', [head, ...leads]],
    ['Сделки', [head, ...deals]],
    ['Воронки', [['Название', 'ID'],
      ['Лиды', 'LEADS'], ['Новое обращение', 'NEW'], ['Новая заявка (WhatsApp)', 'UC_WA'], ['Новая заявка (Instagram)', 'UC_IG'],
      ['Недозвон', 'UC_NOANS'], ['Собеседование назначено', 'UC_BOOK'], ['Перенести в зачисление', 'UC_SCHOOL'], ['Некачественный лид', 'JUNK'],
      ['Собеседование (воронка)', '2'], ['Собеседование назначено', 'C2:NEW'], ['Собеседование проведено', 'C2:PREPARATION'],
      ['Предоплата получена', 'C2:EXECUTING'], ['Не пришёл', 'C2:LOSE'],
      ['Продажи (воронка)', '0'], ['Форма заполнена', 'NEW'], ['Предоплата получена', 'PREPARATION'], ['Одобрен педсоветом', 'EXECUTING'],
      ['3чтв 20К++++', 'UC_0HBV26'], ['Полная оплата есть', 'WON'], ['Отказ', 'LOSE']]],
    ['МаркетингРасходы', marketing],
    ['Snapshots', [['Месяц', 'Когда', 'Кто', 'Данные']]],
    ['Звонки', [['Тип', 'Статус', 'Дата', '', 'Номер', 'Сотрудник', 'Секунд', '', '', '', '', 'Исход'], ...calls]],
    ['Звонки WhatsApp', waRows],
    ['Итоги', itogi],
    ['⚙ Оплаты', payRows],
    ['⚙ Записи', zapRows],
    ['Пользователи', users],
    ...monthSheets,
    ...sobSheets,
    ['Реакция на лиды', [['Дата', '', '', 'Ответственный', '', 'Минут до набора', '', '', '', '', '', '', '', 'Окно'], ...react]],
    ['По дням', [['Дата', 'Хантер', '', '', '', '', '', '', '', 'Балл'], ...progressRows]],
  ])
}

function sheets(): Map<string, Grid> {
  // Пересборка и в 09:00: к этому часу «прогон автозаполнения расходов» в демо уже прошёл
  const nowIso = new Date(almatyNow()).toISOString()
  const day = nowIso.slice(0, 10) + (nowIso.slice(11, 13) >= '09' ? '+' : '')
  if (!store || storeDay !== day) {
    store = generate()
    storeDay = day
  }
  return store
}

function grid(name: string): Grid {
  const all = sheets()
  if (!all.has(name)) all.set(name, [])
  return all.get(name)!
}

const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1

// «A2:N», «K3:L3», «B5», «A1:A» → 0-based границы; конец строк null = до конца листа
function parseRange(range: string) {
  const m = range.match(/^([A-Z]+)(\d+)?(?::([A-Z]+)(\d+)?)?$/)
  if (!m) throw new Error(`Демо: неизвестный диапазон ${range}`)
  const c1 = colIndex(m[1])
  const r1 = m[2] ? Number(m[2]) - 1 : 0
  const c2 = m[3] ? colIndex(m[3]) : c1
  const r2 = m[4] ? Number(m[4]) - 1 : m[3] || !m[2] ? null : r1
  return { c1, r1, c2, r2 }
}

const empty = (v: Cell | undefined) => v === undefined || v === ''

/** Как values.get у Google: пустые хвосты строк и пустые строки в конце отрезаются. */
export function demoRead(name: string, range: string): Cell[][] {
  const g = grid(name)
  const { c1, r1, c2, r2 } = parseRange(range)
  const out: Cell[][] = []
  for (let r = r1; r <= (r2 ?? g.length - 1) && r < g.length; r++) {
    // незаполненные клетки — пустые строки, как у Google: «дырка» в массиве роняет разбор листа
    const row = Array.from((g[r] ?? []).slice(c1, c2 + 1), c => c ?? '')
    while (row.length && empty(row[row.length - 1])) row.pop()
    out.push(row)
  }
  while (out.length && !out[out.length - 1].length) out.pop()
  return out
}

export function demoWrite(name: string, range: string, values: (string | number | null)[][]): void {
  const g = grid(name)
  const { c1, r1 } = parseRange(range)
  values.forEach((vals, i) => {
    const row = (g[r1 + i] ??= [])
    vals.forEach((v, j) => {
      while (row.length < c1 + j) row.push('')
      row[c1 + j] = v ?? ''
    })
  })
}

/** Как values.append с диапазоном A1: строка встаёт после последней заполненной в этих колонках. */
export function demoAppend(name: string, values: (string | number | null)[]): void {
  const g = grid(name)
  let last = g.length - 1
  while (last >= 0 && (g[last] ?? []).slice(0, values.length).every(empty)) last--
  demoWrite(name, `A${last + 2}`, [values])
}

export function demoDeleteRow(name: string, rowIndex: number): void {
  grid(name).splice(rowIndex - 1, 1)
}
