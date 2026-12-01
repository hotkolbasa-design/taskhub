'use client'

import { useState } from 'react'
import type { Hunter, HunterCandidate } from '@/lib/crm/types'
import { DEC, Section, mono, n } from './hunters-ui'
import { INTL_LOCALE, plural, t } from '@/lib/i18n'

const dateShort = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(INTL_LOCALE, { day: 'numeric', month: 'long', timeZone: 'UTC' })

/** Первое слово ФИО: в разделе люди зовутся по имени, фамилии нужны только таблицам. */
const shortName = (full: string) => full.trim().split(/\s+/)[0]

/**
 * Полоса наверху страницы: человек работает, а в списке его нет — значит, его звонки
 * нигде не учтены и зарплата не считается. Молча пропустить это дороже, чем показать.
 */
export function HunterRosterNotice({ candidates }: { candidates: HunterCandidate[] }) {
  if (!candidates.length) return null
  return (
    <div className="rounded-xl px-3 py-2 text-xs mb-2"
      style={{ background: 'var(--surface2)', border: '1px solid var(--yellow)', color: 'var(--text)' }}>
      {t('Звонят, но в списке их нет: {names}. Пока их не добавить в состав, норм и зарплаты по ним не будет — блок «Состав хантеров» внизу страницы.', {
        names: candidates.map(c => shortName(c.name)).join(', '),
      })}
    </div>
  )
}

/**
 * Состав: список хантеров и предложение добавить тех, кто уже работает. Новый человек
 * приходит сюда сам — завели аккаунт в Битриксе, пошли звонки и нормативы листа месяца, —
 * а считать его начинают только после добавления: доля ставки и ставки оплаты задаются
 * на человека, и месячный план делится по этим долям.
 */
export function HunterRosterBlock({ roster, candidates, saving, onSave }: {
  roster: Hunter[]
  candidates: HunterCandidate[]
  saving: boolean
  onSave: (list: Hunter[]) => void
}) {
  const [confirmDrop, setConfirmDrop] = useState<string | null>(null)

  const add = (name: string) => onSave([...roster, { name, share: 1 }])
  const drop = (name: string) => { setConfirmDrop(null); onSave(roster.filter(h => h.name !== name)) }
  const setShare = (name: string, share: number) =>
    onSave(roster.map(h => h.name === name ? { ...h, share } : h))

  return (
    <Section title={t('Состав хантеров')}
      hint={t('Список задаёт, с кого спрашивают нормы и кому считают зарплату. Доля ставки нужна тем, кто занят не только звонками: по ней делится месячный план записей. Хранится список в таблице маркетинга, в коде имён нет.')}>
      <div className="rounded-2xl overflow-x-auto" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
        <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 520 }}>
          <thead>
            <tr>
              <th className="px-3 py-2.5 text-left text-[10px] uppercase tracking-wider"
                style={{ color: 'var(--text2)', background: 'var(--surface2)', borderBottom: '1px solid var(--border)' }}>
                {t('Хантер')}
              </th>
              <th className="px-3 py-2.5 text-left text-[10px] uppercase tracking-wider"
                style={{ color: 'var(--text2)', background: 'var(--surface2)', borderBottom: '1px solid var(--border)', width: 120 }}>
                {t('Доля ставки')}
              </th>
              <th className="px-3 py-2.5 text-right text-[10px] uppercase tracking-wider"
                style={{ color: 'var(--text2)', background: 'var(--surface2)', borderBottom: '1px solid var(--border)', width: 140 }} />
            </tr>
          </thead>
          <tbody>
            {roster.map(h => (
              <tr key={h.name}>
                <td className="px-3 py-2 text-sm" style={{ borderBottom: '1px solid var(--border)' }}>{h.name}</td>
                <td className="px-3 py-2" style={{ borderBottom: '1px solid var(--border)' }}>
                  <input type="text" inputMode="decimal" aria-label={`${h.name}, ${t('доля ставки')}`}
                    key={String(h.share)} defaultValue={String(h.share).replace('.', DEC)}
                    onBlur={e => {
                      const raw = e.target.value.trim().replace(',', '.')
                      const v = parseFloat(raw)
                      if (Number.isFinite(v) && v > 0 && v <= 1 && v !== h.share) setShare(h.name, v)
                      else e.target.value = String(h.share).replace('.', DEC)
                    }}
                    style={{ font: 'inherit', ...mono, fontSize: 13, padding: '6px 8px', borderRadius: 8, width: 80,
                      border: '1px solid var(--border)', background: 'var(--surface2)', color: 'var(--text)', outline: 'none' }} />
                </td>
                <td className="px-3 py-2 text-right" style={{ borderBottom: '1px solid var(--border)' }}>
                  {confirmDrop === h.name ? (
                    <span className="flex items-center gap-2 justify-end">
                      <button onClick={() => drop(h.name)} disabled={saving} className="text-xs px-2.5 py-1 rounded-lg"
                        style={{ background: 'var(--red)', border: '1px solid var(--red)', color: '#fff', cursor: saving ? 'default' : 'pointer' }}>
                        {t('Точно убрать')}
                      </button>
                      <button onClick={() => setConfirmDrop(null)} className="text-xs px-2 py-1 rounded-lg"
                        style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text2)', cursor: 'pointer' }}>
                        {t('Отмена')}
                      </button>
                    </span>
                  ) : (
                    <button onClick={() => setConfirmDrop(h.name)} disabled={saving} className="text-xs px-2.5 py-1 rounded-lg"
                      style={{ background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text2)', cursor: saving ? 'default' : 'pointer' }}>
                      {t('Убрать')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!roster.length && (
              <tr>
                <td colSpan={3} className="px-3 py-3 text-sm" style={{ color: 'var(--text2)' }}>
                  {t('Список пуст.')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {candidates.length > 0 && (
        <div className="rounded-2xl mt-3 p-4" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
          <div className="text-sm font-semibold mb-1" style={{ color: 'var(--text)' }}>{t('Не в списке')}</div>
          <p className="text-xs mb-3" style={{ color: 'var(--text2)', maxWidth: 820 }}>
            {t('Нашлись по звонкам телефонии, блоку нормативов листа месяца и записям на консультацию. Добавить — и человек считается наравне с остальными: доля ставки ставится полной, ставки оплаты задаются ниже.')}
          </p>
          <div className="flex flex-col gap-2">
            {candidates.map(c => (
              <div key={c.name} className="flex items-center gap-3 flex-wrap">
                <span className="text-sm" style={{ color: 'var(--text)', minWidth: 160 }}>{c.name}</span>
                <span className="text-[11px]" style={{ ...mono, color: 'var(--text2)' }}>
                  {t('{dials} за {days}', {
                    dials: `${n(c.dials)} ${plural(c.dials, 'набор', 'набора', 'наборов', 'crm')}`,
                    days: `${n(c.days)} ${plural(c.days, 'день', 'дня', 'дней', 'crm')}`,
                  })}
                  {c.booked > 0 && ` · ${t('записей {booked}', { booked: n(c.booked) })}`}
                </span>
                {c.inNorms && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded-md" style={{ background: 'var(--surface2)', color: 'var(--text2)' }}>
                    {c.firstDay ? t('в нормативах, с {date}', { date: dateShort(c.firstDay) }) : t('есть в нормативах листа')}
                  </span>
                )}
                <button onClick={() => add(c.name)} disabled={saving} className="text-xs px-3 py-1.5 rounded-lg"
                  style={{ background: 'var(--accent)', border: '1px solid var(--accent)', color: '#fff', cursor: saving ? 'default' : 'pointer' }}>
                  {t('Добавить')}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </Section>
  )
}
