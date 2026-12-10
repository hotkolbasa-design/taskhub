'use client'

import { useEffect } from 'react'

// Коммит сборки, в которой открыта вкладка (next.config → env). Локально пусто — проверять нечего
const BUILT = process.env.TASKHUB_BUILD_COMMIT ?? ''
const CHECK_MS = 3 * 60_000
const GUARD = 'taskhub-reload-for'

// Вкладку, которую держат открытой весь день, выкатка сама не догоняет: данные подтягиваются,
// а вёрстка и логика остаются той сборки, с которой страницу открыли, — исправление «не видно».
// Как только на сервере другой коммит, страница перезагружается: в фоне или в момент, когда на
// вкладку вернулись, но не посреди ввода (busy). Перед перезагрузкой коммит запоминается, чтобы
// не уйти в петлю, если сервер почему-то отдаёт старую сборку.
export function useReloadOnDeploy(busy: () => boolean) {
  useEffect(() => {
    if (!BUILT) return
    let alive = true
    let checking = false
    const check = async () => {
      if (checking) return
      checking = true
      try {
        const res = await fetch('/api/version', { cache: 'no-store' })
        if (!res.ok) return
        const { commit } = (await res.json()) as { commit?: string }
        if (!alive || !commit || commit === 'local' || commit === BUILT || busy()) return
        if (sessionStorage.getItem(GUARD) === commit) return
        sessionStorage.setItem(GUARD, commit)
        location.reload()
      } catch {} finally { checking = false }
    }
    // пока вкладка на виду и с ней работают — не трогаем, только при уходе и возврате
    const timer = setInterval(() => { if (document.hidden) check() }, CHECK_MS)
    document.addEventListener('visibilitychange', check)
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', check) }
  }, [busy])
}
