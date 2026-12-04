// Excluded sources stored in МаркетингРасходы sheet, cells K1:L1
// K1 = "excludedSources", L1 = JSON array string
// Merged groups stored in K2:L2
// K2 = "mergedGroups", L2 = JSON array string
import { sheetValues, updateRange } from './sheets'
import { DEFAULT_PAY, DEFAULT_ROLES } from './hunter-pay'
import { normalizePlan } from './plan'
import type { MergedGroup, MonthPlan, Hunter, HunterSettings, HunterPay, HunterRoles, HunterNorm, HvConfig } from './types'

const SHEET = 'МаркетингРасходы'

export async function getExcludedSources(): Promise<string[]> {
  try {
    const values = await sheetValues(SHEET, 'K1:L1')
    if (values[0]?.[0] === 'excludedSources' && values[0]?.[1]) {
      return JSON.parse(String(values[0][1]))
    }
  } catch {}
  return []
}

export async function saveExcludedSources(excluded: string[]): Promise<void> {
  await updateRange(SHEET, 'K1:L1', [['excludedSources', JSON.stringify(excluded)]])
}

export async function getMergedGroups(): Promise<MergedGroup[]> {
  try {
    const values = await sheetValues(SHEET, 'K2:L2')
    if (values[0]?.[0] === 'mergedGroups' && values[0]?.[1]) {
      return JSON.parse(String(values[0][1]))
    }
  } catch {}
  return []
}

export async function saveMergedGroups(groups: MergedGroup[]): Promise<void> {
  await updateRange(SHEET, 'K2:L2', [['mergedGroups', JSON.stringify(groups)]])
}

// Планы месяцев: до октября 2026 здесь лежало одно число — цель по заявкам.
// Теперь значение — объект MonthPlan; старые числа нормализуются при чтении.
export async function getMonthPlans(): Promise<Record<string, MonthPlan>> {
  try {
    const values = await sheetValues(SHEET, 'K3:L3')
    if (values[0]?.[0] === 'monthPlans' && values[0]?.[1]) {
      const raw = JSON.parse(String(values[0][1])) as Record<string, unknown>
      const out: Record<string, MonthPlan> = {}
      for (const key of Object.keys(raw)) out[key] = normalizePlan(raw[key])
      return out
    }
  } catch {}
  return {}
}

// Список хантеров и их долей ставки живёт только в таблице (K5:L5): репозиторий открытый,
// имена сотрудников в коде не держим. Доля ставки нужна, потому что у хантера, который ещё
// и проводит собеседования, заявок меньше — план между хантерами делится по этим долям
const DEFAULT_HUNTERS: Hunter[] = []

export async function getHunters(): Promise<Hunter[]> {
  try {
    const values = await sheetValues(SHEET, 'K5:L5')
    if (values[0]?.[0] === 'hunters' && values[0]?.[1]) {
      const raw = JSON.parse(String(values[0][1]))
      if (Array.isArray(raw) && raw.length) {
        return raw
          .filter((h: Hunter) => h && typeof h.name === 'string' && h.name.trim())
          .map((h: Hunter) => ({ name: h.name.trim(), share: Number(h.share) > 0 ? Number(h.share) : 1 }))
      }
    }
  } catch {}
  return DEFAULT_HUNTERS
}

export async function saveHunters(hunters: Hunter[]): Promise<void> {
  await updateRange(SHEET, 'K5:L5', [['hunters', JSON.stringify(hunters)]], 'RAW')
}

// Оплата и роли хантеров (K7:L7). Дневные нормы наборов и разговоров здесь не держим:
// их правит РОП в блоке «НОРМАТИВЫ НА МЕСЯЦ» листа месяца таблицы звонков, а TaskHub
// хранит только их копию (K9:L9) на случай, когда листа месяца нет

export async function getHunterSettings(): Promise<Record<string, HunterSettings>> {
  let stored: Record<string, { pay?: Partial<HunterPay>; roles?: Partial<HunterRoles> }> = {}
  try {
    const values = await sheetValues(SHEET, 'K7:L7')
    if (values[0]?.[0] === 'hunterSettings' && values[0]?.[1]) stored = JSON.parse(String(values[0][1]))
  } catch {}

  const hunters = await getHunters()
  const out: Record<string, HunterSettings> = {}
  for (const h of hunters) {
    const saved = stored[h.name] ?? {}
    out[h.name] = {
      pay: { ...DEFAULT_PAY, ...(saved.pay ?? {}) },
      // план записей по умолчанию — от доли ставки: у хантера на полставки
      // полный недельный план был бы красным круглый месяц
      roles: { ...DEFAULT_ROLES, bookWeek: Math.round(DEFAULT_ROLES.bookWeek * h.share), ...(saved.roles ?? {}) },
    }
  }
  return out
}

export async function saveHunterSettings(settings: Record<string, HunterSettings>): Promise<void> {
  await updateRange(SHEET, 'K7:L7', [['hunterSettings', JSON.stringify(settings)]], 'RAW')
}

// Копия блока «НОРМАТИВЫ НА МЕСЯЦ» по месяцам (K9:L9). Правят нормы по-прежнему в листе месяца,
// копия обновляется сама при каждом пересчёте. Нужна на случай, когда листа месяца нет:
// база отдела — сырые листы звонков, а лист месяца производный, и его могут убрать
export type StoredNorms = { from: string; byName: Record<string, HunterNorm>; except: Record<string, string> }

export async function getHunterNorms(): Promise<Record<string, StoredNorms>> {
  try {
    const values = await sheetValues(SHEET, 'K9:L9')
    if (values[0]?.[0] === 'hunterNorms' && values[0]?.[1]) return JSON.parse(String(values[0][1]))
  } catch {}
  return {}
}

export async function saveHunterNorms(norms: Record<string, StoredNorms>): Promise<void> {
  await updateRange(SHEET, 'K9:L9', [['hunterNorms', JSON.stringify(norms)]], 'RAW')
}

// Блок «Главное» на странице хантеров: по строке на вывод, на каждый месяц свой текст (K8:L8)
export async function getHunterNotes(): Promise<Record<string, string>> {
  try {
    const values = await sheetValues(SHEET, 'K8:L8')
    if (values[0]?.[0] === 'hunterNotes' && values[0]?.[1]) return JSON.parse(String(values[0][1]))
  } catch {}
  return {}
}

export async function saveHunterNote(monthKey: string, text: string): Promise<void> {
  const notes = await getHunterNotes()
  if (text.trim()) notes[monthKey] = text; else delete notes[monthKey]
  await updateRange(SHEET, 'K8:L8', [['hunterNotes', JSON.stringify(notes)]], 'RAW')
}

export async function saveMonthPlan(monthKey: string, plan: MonthPlan): Promise<void> {
  const plans = await getMonthPlans()
  plans[monthKey] = normalizePlan(plan)
  await updateRange(SHEET, 'K3:L3', [['monthPlans', JSON.stringify(plans)]])
}

// Нормы, условия оплаты, сетки бонуса, даты работы, связи с аккаунтами и список «кто видит» —
// раздел «Хантеры» v2 (K10:L10). Имена людей — только здесь, не в коде
export const EMPTY_HV_CONFIG: HvConfig = { months: {}, dates: {}, links: {}, viewers: null, experts: {} }

export async function getHunterConfig(): Promise<HvConfig> {
  try {
    const values = await sheetValues(SHEET, 'K10:L10')
    if (values[0]?.[0] === 'hunterConfig' && values[0]?.[1]) {
      const raw = JSON.parse(String(values[0][1])) as Partial<HvConfig>
      return { months: raw.months ?? {}, dates: raw.dates ?? {}, links: raw.links ?? {}, viewers: raw.viewers ?? null, experts: raw.experts ?? {} }
    }
  } catch {}
  return structuredClone(EMPTY_HV_CONFIG)
}

export async function saveHunterConfig(config: HvConfig): Promise<void> {
  await updateRange(SHEET, 'K10:L10', [['hunterConfig', JSON.stringify(config)]], 'RAW')
}
