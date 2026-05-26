import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

/**
 * Auth gating.
 *
 *   /dashboard, /settings  → require an authenticated user, redirect to /login otherwise
 *   /login, /signup        → if already authenticated, redirect to /dashboard
 *   /api/meals*, etc       → 401 JSON if unauthenticated (the webhook
 *                            and config endpoints are intentionally
 *                            excluded — webhooks are HMAC-signed,
 *                            config has its own auth check)
 *
 * Single-tenant note: signup is locked to the first user via a server
 * check inside the signup page itself, not here. This file only cares
 * about whether you ARE authenticated.
 */
export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          )
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          )
        },
      },
    },
  )

  const {
    data: { user },
  } = await supabase.auth.getUser()

  const path = request.nextUrl.pathname

  // Authed user landing on the auth pages → bounce to dashboard.
  if (user && (path === '/login' || path === '/signup')) {
    const url = request.nextUrl.clone()
    url.pathname = '/dashboard'
    return NextResponse.redirect(url)
  }

  // Protected app pages.
  const protectedPaths = ['/dashboard', '/settings']
  if (!user && protectedPaths.some((p) => path.startsWith(p))) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return NextResponse.redirect(url)
  }

  // Protected API routes (everything except the WhatsApp webhook).
  // The webhook authenticates via HMAC, not cookies.
  if (
    !user &&
    path.startsWith('/api/') &&
    !path.startsWith('/api/whatsapp/webhook')
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
