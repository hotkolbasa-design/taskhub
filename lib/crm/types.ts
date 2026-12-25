export type SheetRow = {
  dateKey: string  // "YYYY-MM-DD" in Asia/Almaty timezone
  id: string       // ID лида/сделки из ссылки на Битрикс — один и тот же у всех событий карточки
  ts: number       // время события (serial) — по нему восстанавливается порядок внутри дня
  title: string
  stage: string
  pipeline: string
  amount: number
  responsible: string   // колонка «Ответственный» — по ней считается работа хантеров
  source: string
  tags: string
  prevStage: string     // F «Предыдущий статус» — только лист «Лиды», заполнен ненадёжно
  created: number       // K «Дата создания» карточки (serial), 0 — нет
}

// id лида ("lead-123") → засчитан ли его первый вход в «Новую заявку» месяца (lib/crm/request-check.ts)
export type RequestVerdicts = Map<string, boolean>

export type ValuesSet = {
  dayValues: number[]
  weekValues: number[]
  total: number
}

export type MilestoneStat = {
  name: string
  dayValues: number[]
  weekValues: number[]
  total: number
}

export type SpendRecord = {
  spent: number
  impressions: number
  clicks: number
  fbLeads: number
}

export type SpendMetrics = {
  spent: ValuesSet
  impressions: ValuesSet
  clicks: ValuesSet
  ctr: ValuesSet
  costPerClick: ValuesSet
  fbLeads: ValuesSet
  costPerLeadAnalytics: ValuesSet
  budgetKzt: ValuesSet
  costPerLeadCrm: ValuesSet
  // Расход на одно проведённое собеседование. Необязательное: ответ из кэша,
  // посчитанный до появления метрики, этого поля не содержит
  costPerInterview?: ValuesSet
  costPerClient: ValuesSet
  costPerClientKzt: ValuesSet
  romi: ValuesSet
}

export type SourceData = {
  source: string
  milestones: MilestoneStat[]
  revenue?: ValuesSet
  spend?: SpendMetrics
}

export type PipelineStat = {
  name: string
  stages: MilestoneStat[]
}

export type PlanMetricKey = 'leads' | 'app' | 'held' | 'pre' | 'paid' | 'revenue' | 'budget'
export type PlanMetrics = Record<PlanMetricKey, number>

export type MonthPlan = {
  target: number                       // цель по сделкам, от неё считается вся воронка
  conv: { lead2app: number; app2held: number; held2pre: number; pre2paid: number }  // %
  check: number                        // средний чек, ₸
  cpl: number                          // потолок цены заявки, $
  mode: 'even' | 'catch' | 'manual'    // как план делится по неделям
  manual: Partial<PlanMetrics> | null  // метрики, вписанные руками поверх расчёта
  weights: Record<string, number>      // множитель недели, ключ — ISO её первого дня
  capacity: { hunters: number; cap: number; slots: number; callable: number }
}

export type WeekPlanRow = {
  key: string
  label: string
  days: number
  elapsed: number       // сколько дней недели прошло, включая сегодняшний
  elapsedWork: number   // из них будних: по ним спрашивают продажи
  workdays: number      // будних дней в неделе всего (пн–пт)
  closed: boolean
  current: boolean
  weight: number
  plan: PlanMetrics
  even: PlanMetrics     // ровная разбивка — с ней сравнивается догоняющий план
  fact: PlanMetrics
}

export type MetricStatus = 'ok' | 'near' | 'behind' | null

/** Хантер и его доля ставки: у совмещающего с собеседованиями она меньше единицы. */
export type Hunter = { name: string; share: number }

/** День хантера: наборы и разговоры, посчитанные по сырым звонкам телефонии. */
export type HunterDayStat = {
  date: string
  out: number          // исходящих набрал
  inAns: number        // входящих принял
  self: number         // из исходящих бросил трубку сам до ответа
  err: number          // из исходящих оборвалось связью
  official: number     // наборы без сброса: out + inAns − self; по ним план и оплата
  real: number         // то же без сбоев связи: out − self − err
  talks: number        // состоявшихся разговоров
  talks60: number      // из них дольше минуты
  talkMin: number      // чистых минут разговора
  evaluable: boolean   // будний, уже прошедший, не вне оценки и не раньше первого дня
  // Первичные данные дня для нового вида раздела (макет v2): по ним закрытый месяц считается
  // заново по другим правилам. Выше — только телефония. В снимках до декабря 2026 полей нет
  sec?: number         // секунд разговора: исходящие и принятые входящие, без округления
  hr?: number[]        // наборов по часам 0–23: исходящие без «Сбросил сам» и принятые входящие
  t0?: number | null   // первый звонок дня (исходящий или принятый), секунды от полуночи
  t1?: number | null   // последний
  waN?: number         // звонков WhatsApp
  waMin?: number       // их минут
  waTalks?: number     // из них дозвонился («да»)
  waTalks60?: number   // и разговор от минуты
}

/** Норматив хантера — из блока «НОРМАТИВЫ НА МЕСЯЦ» листа месяца или его копии в настройках раздела. */
export type HunterNorm = {
  calls: number        // всех наборов в день
  dials: number        // наборов без сброса в день
  talkMin: number      // минут разговора в день
  start: number        // начало дня, секунды от полуночи
  end: number          // конец дня
  hours: number        // часов с работой из девяти
  perHour: number      // наборов в час — порог «час отработан»
  firstDay: string | null   // первый рабочий день, если вышел в этом месяце
}

/** Неделя для плана записей на консультацию. */
export type HunterWeek = {
  label: string
  from: string
  to: string
  fact: number
  plan: number | null   // null — на этой неделе человек ещё не работал
  done: boolean         // неделя закончилась, можно спрашивать за план
  ndays: number         // рабочих дней недели, которые он работал
  partial: boolean      // неделя входит в месяц не целиком
  held?: number         // из записей хантера дошли до консультации; в старых снимках поля нет
  heldPlan?: number | null   // план проведённых; null — план не задан или неделя не его
}

/** Чем задаётся оплата хантера. Значения живут в таблице, не в коде. */
export type HunterPay = {
  base: number          // оклад за месяц
  perNormDay: number    // за день с выполненной нормой наборов
  perDial: number       // за набор
  perBooked: number     // за назначенную консультацию
  perHeld: number       // за проведённую
  perPrepay: number     // за предоплату
  adjust: number        // премия или вычет руками
  note: string          // за что правка
  dialSource: 'official' | 'real'   // считать наборы с обрывами связи или без них
}

/** Планы, которых нет в листе месяца, и роль эксперта. */
export type HunterRoles = {
  bookWeek: number      // записей на консультацию в неделю
  bookDay: number       // или дневной план записей (0 — не задан)
  conductDay: number    // проведённых в день, для эксперта
  salesWeek: number     // продаж в неделю, для эксперта
  heldWeek: number      // проведённых консультаций из записей хантера в неделю (0 — не задан)
  expertId: string      // id эксперта в таблице «Собеседования», если он же проводит
}

export type HunterSettings = { pay: HunterPay; roles: HunterRoles }

/** Посчитанная оплата: каждая составляющая отдельно, чтобы было видно, из чего сумма. */
export type HunterPayResult = {
  base: number          // начисленный оклад: оклад × доля нормы разговора, не больше оклада
  baseFull: number      // оклад из условий
  baseShare: number     // доля нормы разговора, 0…1
  talkFact: number      // разговор за месяц, минуты: телефония и WhatsApp
  talkNorm: number      // норма разговора за месяц, минуты
  normDays: number; normDaysSum: number
  dials: number; dialsSum: number
  booked: number; bookedSum: number
  held: number; heldSum: number
  prepay: number; prepaySum: number
  adjust: number
  total: number
}

export type HunterCard = {
  name: string
  short: string
  share: number
  norm: HunterNorm
  days: HunterDayStat[]
  evalDays: number          // дней, за которые спрашиваем
  officialAvg: number; realAvg: number; talkAvgMin: number
  officialOk: number; realOk: number; talkOk: number    // дней с выполненной нормой
  officialTotal: number; realTotal: number; talkTotalMin: number
  talksTotal: number; talks60Total: number
  weekendDays: number       // выходных, в которые звонил
  groups: { talk: number; self: number; err: number; miss: number }   // из чего состоят исходящие
  errNums: number; errTop: number; errGapSec: number | null           // похоже ли на автодозвон
  wa: { count: number; minutes: number }                              // звонки WhatsApp, вносятся руками
  weeks: HunterWeek[]
  bookFact: number; bookPlan: number; bookMonth: number
  held: number; prepay: number
  expertName: string | null   // он же проводит консультации — есть в секции «По экспертам»
  pay: HunterPayResult
}

/** Эксперт, который проводит консультации: для сравнения с хантером-экспертом. */
export type ExpertCard = {
  name: string
  isHunter: boolean
  month: { booked: number; held: number; prepay: number; paid: number }
  weeks: { label: string; from: string; to: string; done: boolean; booked: number; held: number; prepay: number; paid: number }[]
}

/**
 * Человек, который работает в месяце, но в списке хантеров его нет: завели аккаунт
 * в Битриксе — звонки и нормативы появились сами, а в раздел он попадёт только
 * после того, как его добавят в список.
 */
export type HunterCandidate = {
  name: string          // ФИО ровно как в таблице звонков: по нему сходятся все источники
  dials: number         // наборов за месяц
  days: number          // дней со звонками
  booked: number        // записей на консультацию за месяц
  inNorms: boolean      // вписан в блок нормативов листа месяца
  firstDay: string | null
}

export type HunterReport = {
  monthKey: string
  monthLabel: string
  computedAt: string
  today: string
  days: string[]
  weekdays: string[]
  exceptDays: Record<string, string>     // дни вне оценки и почему
  normsFrom: string | null               // лист, из которого взяты нормативы; «(копия)» — листа нет, взята копия TaskHub
  hunters: HunterCard[]
  experts: ExpertCard[]
  settings: Record<string, HunterSettings>
  roster: Hunter[]                       // список из таблицы: имя и доля ставки
  candidates: HunterCandidate[]          // есть в звонках или нормативах, но не в списке
  note: string                           // блок «Главное» — пишется руками в разделе
  frozen?: boolean                       // месяц закрыт снимком: сырые звонки уже в архиве
  // Вид v2: собирается при каждом ответе, в снимок не входит
  v2?: HvExtras
  cfg?: HvConfig                         // у хантера — только его нормы, своя сетка, без связей и списка
  accounts?: HvAccount[]                 // только руководителям
  links?: Record<string, HvLink>         // только руководителям
  access?: HvAccess
}

/**
 * Конверсия в запись от обзвона: новые лиды и база (`lib/crm/hunters-newbase.ts`). Только счётчики, без номеров.
 * Записи — из тех, кому звонили: в неделю первого звонка человеку, когда бы его ни записали.
 */
export type NbGroup = 'new' | 'base'
export type NbGender = 'f' | 'm' | null
export type NbFunnel = {
  called: number
  reached: number
  booked: number           // из обзвонённых записано на консультацию
  bookedReached: number    // из них — те, до кого дозвонились
  weeks: [called: number, reached: number, booked: number, bookedReached: number][]
}
export type NbHunter = {
  name: string            // ФИО из списка хантеров
  short: string
  gender: NbGender
  // новые лиды: записи за период ÷ полученные лиды за тот же период, каждое по своей дате
  recv: number            // получено лидов — «Заявки» раздела «План» → «Хантеры»
  recvWeeks: number[]
  newBooked: number       // записи новых лидов по дню записи, со звонком и перепиской
  newBookedWeeks: number[]
  // база: от обзвона — запись засчитывается человеку и неделе первого звонка
  new: NbFunnel           // обзвон новых лидов — только для доли «кому звонили»
  base: NbFunnel
  nocall: number          // записи из базы без звонка этого хантера человеку — в конверсию базы не входят
  remind: Record<NbGroup, number>  // звонки уже записанным людям — не обзвон
}
export type NbData = {
  monthKey: string
  computedAt: string
  live: boolean
  today: string
  weeks: { a: string; b: string; open: boolean }[]
  hunters: NbHunter[]
  reasons: Record<string, number>
  ages: Record<string, number>     // «корзина|new|base» → людей
  carry: Record<NbGroup, number>
  recvDept: number                 // заявок в «Маркетинге РНП» за месяц
  prevmonth: number                // записи из базы в этом месяце людям, которым впервые звонили в прошлом
  quick: [within3days: number, of: number]  // записи из базы в первые 3 дня после первого звонка
}

export type HunterStat = {
  name: string
  share: number
  leads: ValuesSet        // заявки, закреплённые за ним
  appointed: ValuesSet    // назначенные им собеседования
  // Доходимость: сколько из назначенных им карточек дошло до проведённого
  // собеседования. Считается по листу «Сделки»: там есть обе стадии, и их
  // связывает одна карточка, тогда как в листе «Лиды» проведения нет вовсе
  bookedDeals: number
  heldDeals: number
}


export type CapacityRow = {
  key: string
  label: string
  closed: boolean
  needLeads: number
  leadCap: number
  leadLoad: number
  needSlots: number
  slotCap: number
  slotLoad: number
}

export type DashData = {
  monthKey: string
  days: string[]
  daysIso: string[]
  weeks: string[]
  weekDays: string[][]
  pipelines: PipelineStat[]
  marketing: {
    summary: { totalLeads: number; totalSales: number; totalRevenue: number }
    sources: SourceData[]
    overall: { source?: string; milestones: MilestoneStat[]; revenue?: ValuesSet; spend?: SpendMetrics }
    groups: GroupSourceData[]
    unlinked?: { source: string; spent: number }[]   // расход месяца мимо карточек источников и групп, $
  }
  prepay20?: MilestoneStat   // предоплата 20 тыс (бронь с 3-й четверти); в снимках до декабря 2026 её нет
  prepay20Paid?: MilestoneStat     // из броней 20 тыс уже есть полная оплата — по дню брони; с 25.12.2026
  prepay20Waiting?: MilestoneStat  // из броней 20 тыс полной оплаты ещё нет — по дню брони; с 25.12.2026
  rateMap: Record<string, number>
  plan: MonthPlan
  hunters: HunterStat[]
  spendManual?: SpendManualMap
  adAutofill?: AdAutofillStatus | null
  frozen?: boolean
  computedAt?: string   // когда данные посчитаны: ответ может прийти из кэша
}

export type MilestoneDef = {
  name: string | string[]
  label?: string
  source: 'leads' | 'deals'
  pipeline?: string | string[]   // стадия может жить сразу в нескольких воронках
  noSourceFilter?: boolean
}

export type PipelineDefinitions = {
  leadStages: string[]
  dealPipelines: { name: string; stages: string[] }[]
}

export type MergedGroup = { name: string; sources: string[] }
export type GroupSourceData = SourceData & { sources: string[] }

export type SpendMap = Record<string, SpendRecord>
export type RateMap = Record<string, number>
/** Поля, внесённые руками в TaskHub, по ключу «дата|источник» (колонка G листа расходов). */
export type SpendManualMap = Record<string, (keyof SpendRecord)[]>

/** Последний прогон автозаполнения расходов рекламы (K11) — по нему раздел показывает полосу статуса. */
export type AdAutofillStatus = {
  at: string                                           // когда прошёл прогон, ISO
  to: string                                           // по какой день заполняли (вчера на момент прогона)
  google: { from: string; to: string } | null          // дни, что нашлись в выгрузке
  meta: { from: string; to: string } | null
  errors: string[]
  rateFailed: string[]
  sources: { google: string[]; meta: string[] }        // источники, которые заполняются сами
}

// ── Раздел «Хантеры», вид v2 (макет утверждён 02.12.2026) ──────────────────────────────

/** Число по дням месяца: ISO-дата → значение. */
export type HvDayMap = Record<string, number>

/**
 * Норма и условия оплаты человека на месяц. Хранится по месяцам: поле, заданное в месяце,
 * действует на весь этот месяц и на следующие, пока его не поменяют. null — «не задано».
 */
export type HvPersonCfg = {
  dials?: number | null        // наборов в рабочий день хантера (зачтённых, с WhatsApp)
  talkMin?: number | null      // минут разговора в рабочий день хантера
  hours?: number | null        // часов с работой за день
  perHour?: number | null      // наборов, чтобы час засчитался
  dayStart?: number | null     // начало рабочего дня, минуты от полуночи
  dayEnd?: number | null
  book?: number | null         // план записей на консультацию
  bookUnit?: 'week' | 'day'    // в неделю или в рабочий день хантера
  heldPct?: number | null      // доходимость, %
  expBook?: number | null      // эксперту: назначено к нему в будний день
  conduct?: string | null      // эксперту: проведено в будний день — «3» или «3–4»
  salesWeek?: number | null    // эксперту: продаж в неделю
  conv?: number | null         // эксперту: конверсия в продажу, %
  base?: number | null         // хантеру: оклад за месяц
  per?: number | null          // хантеру: за каждого, кто пришёл на консультацию
  grid?: string                // хантеру: id сетки бонуса; '' — не выбрана, '0' — без бонуса
  off?: number[]               // хантеру: выходные дни недели, 0 — пн … 6 — вс; по умолчанию сб и вс
  offFrom?: string | null      // хантеру: с какой даты месяца действует график off; до неё — график прошлого месяца.
                               // Только в месяце, где задан, дальше не переносится; нет — с 1-го числа
}

export type HvGrid = { id: string; name: string; steps: { from: number | null; sum: number | null }[] }

/** Настройки раздела в ячейке K10 листа «МаркетингРасходы». */
export type HvConfig = {
  months: Record<string, { people?: Record<string, HvPersonCfg>; grids?: HvGrid[]
    holidays?: Record<string, string> }>   // праздники месяца: дата → название; ставят руководители, сами не вычитаются
  dates: Record<string, { start?: string | null; end?: string | null }>   // первый и последний рабочий день
  links: Record<string, string>      // сотрудник CRM → id профиля TaskHub; '' — связь снята руками
  viewers: string[] | null           // кто видит нормы и заработок всех; null — руководители (админы)
  experts: Record<string, string>    // эксперты, добавленные из раздела: имя → месяц, с которого показывать
}

/** Лист месяца таблицы звонков, блок «ПЛАН И ФАКТ»: по нему сейчас платят. Только руководителям. */
export type HvSheetPay = {
  base: number | null; pay: number | null; hasPayRow: boolean
  fact: number; wa: number; days: number; plan: number      // минуты и дни, как в листе
}

export type HvExpert = {
  booked: HvDayMap; held: HvDayMap; prepay: HvDayMap         // лист месяца, «<Имя> · итоги»
  done: HvDayMap; zapBooked: HvDayMap                        // «⚙ Записи»: ✅ и 💵 / всё, кроме 🔄
  sales: HvDayMap                                            // «⚙ Оплаты» по дню оплаты
  salesPrev: number                                          // из них — с консультаций прошлых месяцев
}

/** Данные таблицы «Собеседования» для вида v2: живые, этот лист не архивируется. */
export type HvExtras = {
  weeks: { from: string; to: string }[]                      // недели «Итогов», пн–сб
  hunters: Record<string, {                                  // ключ — ФИО из состава
    fromZap: boolean                                         // строк в «Итогах» нет — взято из листа месяца
    weeks: { fact: number; held: number; prepay: number; ahead?: number }[]   // ahead — время консультации ещё не наступило
    month: { booked: number; held: number; prepay: number }
  }>
  experts: Record<string, HvExpert>                          // ключ — имя эксперта, как в «Итогах»
  more?: Record<string, HvExpert>                            // есть в Битриксе, но не в листе месяца: показываются после добавления
  bookedTo: Record<string, Record<string, number>>           // хантер (имя) → эксперт → записей за месяц
  sheetPay: Record<string, HvSheetPay>
}

/** Аккаунт TaskHub с доступом к CRM — для связи с сотрудником и списка «кто видит». */
export type HvAccount = { id: string; name: string; sub: string; admin: boolean }

/** Связь сотрудника CRM с аккаунтом: full — совпали имя и фамилия, name — только имя, none — не подобран. */
export type HvLink = { account: string | null; status: 'full' | 'name' | 'none' | 'manual'; note: string }

export type HvAccess = {
  mgr: boolean                 // видит нормы, условия оплаты и заработок всех
  me: string | null            // сотрудник CRM, связанный с текущим аккаунтом
  self: string                 // id текущего аккаунта
  exp: boolean                 // видит консультации экспертов: руководитель или сам эксперт
}
