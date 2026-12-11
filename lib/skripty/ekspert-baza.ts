// Скрипт эксперта (консультация после записи хантером): тексты лежат в листах «Эксперт — …» той же
// Google-таблицы, что база подсказчика хантера (lib/podskazchik/baza.ts). Правка в таблице видна на
// странице через пару минут, сразу — с ?fresh=1. Имена и номера записей живут только в таблице:
// репозиторий открытый.
// Казахский ждёт вычитки носителем: в строках с казахским текстом колонка «KZ вычитан» = «да».
// Пока вычитано не всё, страница при переключении на KZ предупреждает (поле kz_open).
import { SHEET_ID, client, rows, lines, type Row } from '@/lib/podskazchik/baza'

export const L_NASTROYKI = 'Эксперт — настройки'
export const L_ETAPY = 'Эксперт — этапы'
export const L_CHEK = 'Эксперт — чек-листы'
export const L_MOTIVY = 'Эксперт — мотивы'
export const L_KARTOCHKI = 'Эксперт — карточки'
export const L_ISHODY = 'Эксперт — итоги'
export const L_SPRAVKA = 'Эксперт — справка'
export const L_ZHURNAL = 'Эксперт — журнал'

const LISTS = [L_NASTROYKI, L_ETAPY, L_CHEK, L_MOTIVY, L_KARTOCHKI, L_ISHODY, L_SPRAVKA] as const

type Obj = Record<string, unknown>

export type EkspertBaza = {
  banner: string
  price_say: string
  price_say_kz: string
  podskazka: string
  slova_kz_intro: string
  gruppy: string[]
  etapy: Obj[]
  motivy: Obj[]
  kartochki: Obj[]
  ishody: Obj[]
  setka: string[][]
  setka_pr: string[]
  zaprety: string[]
  rop: string[]
  slova_kz: string[][]
  kz_open: number
}

const yes = (s?: string) => /^(да|yes|1|true|✓|✔)$/i.test((s ?? '').trim())
// Пустые поля не передаём: движок страницы проверяет их на истинность, а JSON короче
const clean = (o: Obj): Obj => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== '' && x != null))

export function parseEkspert(v: Record<string, unknown[][] | undefined>): EkspertBaza {
  let kzOpen = 0
  const kz = (r: Row, cols: string[]) => { if (cols.some(c => r[c]) && !yes(r['KZ вычитан'])) kzOpen++ }

  const nas: Record<string, string> = {}
  for (const r of rows(v[L_NASTROYKI])) {
    if (!r['Ключ']) continue
    nas[r['Ключ']] = r['Значение']
    if (r['Ключ'].endsWith('_kz')) kz(r, ['Значение'])
  }

  // Строка на блок; название, цель и прочее о шаге — в первой строке шага
  const byStep = new Map<string, Obj & { bloki: Obj[]; chk: string[]; nelzya: string[] }>()
  for (const r of rows(v[L_ETAPY])) {
    const n = r['Шаг']
    if (!n) continue
    let e = byStep.get(n)
    if (!e) {
      e = { nazv: '', vremya: '', k_minute: '', cel: '', ton: '', bloki: [], must: '', chk: [], nelzya: [], zachem: '' }
      byStep.set(n, e)
    }
    const fill = (k: string, col: string) => { if (!e![k] && r[col]) e![k] = r[col] }
    fill('nazv', 'Этап'); fill('vremya', 'Время'); fill('k_minute', 'План'); fill('cel', 'Цель'); fill('ton', 'Тон')
    fill('must', 'Должно случиться'); fill('zachem', 'Почему так — по записям')
    if (yes(r['Анкета клиента'])) e.client = true
    if (yes(r['Выбор мотива'])) e.motivy = true
    if (r['Блок'] || r['Текст RU']) {
      e.bloki.push(clean({ m: r['Блок'], ru: r['Текст RU'], kz: r['Текст KZ'], pr: r['Пометка'], src: r['Источник'] }))
      kz(r, ['Текст KZ'])
    }
  }
  for (const r of rows(v[L_CHEK])) {
    const e = byStep.get(r['Шаг'])
    if (!e || !r['Текст']) continue
    if (r['Тип'] === 'нельзя') e.nelzya.push(r['Текст'])
    else e.chk.push(r['Текст'])
  }

  const motivy = rows(v[L_MOTIVY]).filter(r => r['ID']).map(r => {
    kz(r, ['Текст KZ'])
    return clean({ id: r['ID'], nazv: r['Мотив'], ru: r['Текст RU'], kz: r['Текст KZ'], pr: r['Пометка'], src: r['Источник'] })
  })

  const KZ_KART = ['Коротко KZ', 'Уточнить KZ', 'Полный ответ KZ', 'Вернуть к оплате KZ', 'Если не готов сейчас KZ']
  const kartochki = rows(v[L_KARTOCHKI])
    .filter(r => r['ID'] && r['Показывать'].toLowerCase() !== 'нет')
    .map(r => {
      kz(r, KZ_KART)
      return clean({
        id: r['ID'], gr: r['Группа'], nazv: r['Кнопка'], frazy: lines(r['Фразы родителя']),
        korotko: r['Коротко RU'], korotko_kz: r['Коротко KZ'], ton: r['Тон'], zachem: r['Что за этим стоит'],
        vopros: r['Уточнить RU'], vopros_kz: r['Уточнить KZ'], otvet: r['Полный ответ RU'], otvet_kz: r['Полный ответ KZ'],
        nazad: r['Вернуть к оплате RU'], nazad_kz: r['Вернуть к оплате KZ'], data: r['Если не готов сейчас RU'],
        data_kz: r['Если не готов сейчас KZ'], primer: r['Как было в записи'], nelzya: r['Нельзя'], pr: r['Пометка'], src: r['Источник'],
      })
    })

  const ishody = rows(v[L_ISHODY]).filter(r => r['ID']).map(r => {
    kz(r, ['WhatsApp KZ'])
    return clean({ id: r['ID'], ru: r['Кнопка'], pr: r['Что сделать'], wa: r['WhatsApp RU'], wa_kz: r['WhatsApp KZ'] })
  })

  const sp = rows(v[L_SPRAVKA])
  const spisok = (name: string) => sp.filter(r => r['Список'] === name)

  return {
    banner: nas['баннер'] ?? '',
    price_say: nas['цена_ru'] ?? '',
    price_say_kz: nas['цена_kz'] ?? '',
    podskazka: nas['подсказка'] ?? '',
    slova_kz_intro: nas['слова_kz_пояснение'] ?? '',
    gruppy: (nas['группы'] ?? '').split(';').map(s => s.trim()).filter(Boolean),
    etapy: [...byStep.values()],
    motivy, kartochki, ishody,
    setka: spisok('Сетка цен').map(r => [r['Текст'], r['Колонка 2'], r['Колонка 3']]),
    setka_pr: spisok('Сетка — пояснения').map(r => r['Текст']),
    zaprety: spisok('Запрещено').map(r => r['Текст']),
    rop: spisok('Согласовать с РОПом').map(r => r['Текст']),
    slova_kz: spisok('Слова KZ').map(r => [r['Текст'], r['Колонка 2']]),
    kz_open: kzOpen,
  }
}

// Кэш на экземпляр функции, как у хантеров: Sheets API не дёргается на каждое открытие страницы
let cache: { at: number; baza: EkspertBaza } | null = null
const TTL = 120_000

export async function loadEkspert(fresh = false): Promise<EkspertBaza> {
  if (!fresh && cache && Date.now() - cache.at < TTL) return cache.baza
  const res = await client().spreadsheets.values.batchGet({
    spreadsheetId: SHEET_ID,
    ranges: LISTS.map(n => `'${n}'!A1:Z1000`),
  })
  const v: Record<string, unknown[][] | undefined> = {}
  res.data.valueRanges?.forEach((r, i) => { v[LISTS[i]] = r.values as unknown[][] | undefined })
  const baza = parseEkspert(v)
  cache = { at: Date.now(), baza }
  return baza
}

export async function writeEkspertLog(row: (string | number)[]): Promise<void> {
  await client().spreadsheets.values.append({
    spreadsheetId: SHEET_ID,
    range: `'${L_ZHURNAL}'!A1`,
    valueInputOption: 'RAW',
    requestBody: { values: [row] },
  })
}
