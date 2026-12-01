import type { HunterCard, HunterPay, HunterPayResult, HunterRoles } from './types'

// Ставки по умолчанию — нули: условия оплаты задаются в разделе и живут в таблице,
// в коде их держать нельзя (репозиторий открытый)
export const DEFAULT_PAY: HunterPay = {
  base: 0, perNormDay: 0, perDial: 0, perBooked: 0, perHeld: 0, perPrepay: 0,
  adjust: 0, note: '', dialSource: 'official',
}

export const DEFAULT_ROLES: HunterRoles = { bookWeek: 25, bookDay: 0, conductDay: 0, salesWeek: 0, heldWeek: 0, expertId: '' }

type PayBase = Pick<HunterCard,
  'officialTotal' | 'realTotal' | 'officialOk' | 'realOk' | 'bookMonth' | 'held' | 'prepay'>

/**
 * Зарплата из ставок и факта месяца. Считается и на сервере (в отчёте), и в браузере,
 * чтобы сумма менялась сразу при правке ставки, — поэтому функция чистая и общая.
 */
export function computePay(card: PayBase, pay: HunterPay): HunterPayResult {
  const dials = pay.dialSource === 'real' ? card.realTotal : card.officialTotal
  const normDays = pay.dialSource === 'real' ? card.realOk : card.officialOk
  const r: HunterPayResult = {
    base: pay.base,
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
