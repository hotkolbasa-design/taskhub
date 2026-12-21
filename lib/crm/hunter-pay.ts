import type { HunterCard, HunterPay, HunterPayResult, HunterRoles } from './types'
import { isWorkday, type Holidays, type Sched } from '@/lib/utils/work-calendar'

// Ставки по умолчанию — нули: условия оплаты задаются в разделе и живут в таблице,
// в коде их держать нельзя (репозиторий открытый)
export const DEFAULT_PAY: HunterPay = {
  base: 0, perNormDay: 0, perDial: 0, perBooked: 0, perHeld: 0, perPrepay: 0,
  adjust: 0, note: '', dialSource: 'official',
}

export const DEFAULT_ROLES: HunterRoles = { bookWeek: 25, bookDay: 0, conductDay: 0, salesWeek: 0, heldWeek: 0, expertId: '' }

// Оклад по разговору введён с этого месяца; прошлые месяцы оплачены полным окладом
// и пересчитываться задним числом не должны
const TALK_BASE_FROM = '2026-11'

type PayBase = Pick<HunterCard,
  'officialTotal' | 'realTotal' | 'officialOk' | 'realOk' | 'bookMonth' | 'held' | 'prepay'
  | 'talkTotalMin' | 'wa' | 'norm' | 'days'>

/**
 * Норма разговора за месяц для оклада: минуты в рабочий день × все рабочие дни месяца по графику хантера
 * (график, сменившийся посреди месяца, — по дням: до даты смены прежний)
 * (праздник, отмеченный руководителями в настройках месяца, не рабочий день и норму не увеличивает).
 * Новенькому так же, без поправки на дату выхода, и дни вне оценки не вычитаются.
 */
export function talkNormMonth(card: Pick<HunterCard, 'norm' | 'days'>, hol?: Holidays, off?: Sched): number {
  return card.norm.talkMin * card.days.filter(d => isWorkday(d.date, hol, off)).length
}

/**
 * Зарплата из ставок и факта месяца. Считается и на сервере (в отчёте), и в браузере,
 * чтобы сумма менялась сразу при правке ставки, — поэтому функция чистая и общая.
 *
 * Оклад — пропорционально разговору: MIN(оклад, оклад × факт ÷ норма). Факт — телефония
 * и WhatsApp за весь месяц, выходные тоже; норма — talkNormMonth.
 */
export function computePay(card: PayBase, pay: HunterPay, hol?: Holidays, off?: Sched): HunterPayResult {
  const dials = pay.dialSource === 'real' ? card.realTotal : card.officialTotal
  const normDays = pay.dialSource === 'real' ? card.realOk : card.officialOk
  const talkFact = card.talkTotalMin + (card.wa?.minutes ?? 0)
  const talkNorm = talkNormMonth(card, hol, off)
  const byTalk = (card.days[0]?.date ?? '') >= TALK_BASE_FROM && talkNorm > 0
  const baseShare = byTalk ? Math.min(1, talkFact / talkNorm) : 1
  const r: HunterPayResult = {
    base: pay.base * baseShare,
    baseFull: pay.base, baseShare, talkFact, talkNorm,
    normDays, normDaysSum: normDays * pay.perNormDay,
    dials, dialsSum: dials * pay.perDial,
    booked: card.bookMonth, bookedSum: card.bookMonth * pay.perBooked,
    held: card.held, heldSum: card.held * pay.perHeld,
    prepay: card.prepay, prepaySum: card.prepay * pay.perPrepay,
    adjust: pay.adjust,
    total: 0,
  }
  r.total = r.base + r.normDaysSum + r.dialsSum + r.bookedSum + r.heldSum + r.prepaySum + r.adjust
  return r
}
