import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/middleware'

const publicRoutes = ['/login', '/register', '/forgot-password', '/reset-password', '/auth']

export async function proxy(request: NextRequest) {
  const { supabase, response } = await createClient(request)

  const pathname = request.nextUrl.pathname
  const isPublicRoute = publicRoutes.some(
    (route) => pathname === route || pathname.startsWith(route + '/')
  )

  if (!isPublicRoute) {
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) {
        // Вернуть на скрипт после входа — хантеры и эксперты держат эти ссылки в закладках
        const back = pathname === '/podskazchik' || pathname === '/skripty' || pathname.startsWith('/skripty/')
        const next = back ? '?next=' + pathname : ''
        return NextResponse.redirect(new URL('/login' + next, request.url))
      }
    } catch {
      return NextResponse.redirect(new URL('/login', request.url))
    }
  }

  return response
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|.*\\.png$).*)'],
}
