// src/proxy.ts (Next.js 16 Proxy / Middleware)
// ==============================================================================
// MIDDLEWARE DE CONTROL DE ACCESO, MULTI-TENANT & DUNNING SYSTEM
// ==============================================================================
import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

const PUBLIC_PATHS = [
  '/app',               // Enrutador inteligente PWA (selector de perfil Jugador vs Club)
  '/api/manifest',      // Manifiesto PWA dinámico según perfil
  '/sumar-club',        // Landing para dueños de clubes
  '/mis-reservas',      // Consulta de reservas de jugadores
  '/club',              // Portal público por slug
  '/reserva',           // Confirmación y estado público de reservas
  '/partido',           // Split payment público para dividir costo del partido entre amigos
  '/torneo',            // Consulta pública e inscripción a torneos
  '/totem',             // Pantalla de autoservicio y check-in en recepción del club
  '/auth',              // Login/Register/Callback
  '/api/webhooks',      // Webhooks externos (MP)
  '/api/availability',  // Disponibilidad pública
  '/api/health',        // Health check & keep-alive monitor (Supabase wake-up)
  '/api/cron',          // Tareas programadas de mantenimiento y keep-alive
  '/billing',           // Pantallas de suspensión y cobranzas
]

const ALLOWED_DASHBOARD_ROLES = new Set(['TENANT_ADMIN', 'TENANT_STAFF', 'SUPERADMIN'])

// Sliding window en memoria local para protección perimetral en Edge/Node isolates.
const rateLimitMap = new Map<string, { count: number; resetTime: number }>()

/**
 * Valida criptográficamente la sesión Superadmin (cookie sa_session) mediante HMAC SHA-256 y expiración.
 */
async function isValidSuperadminSession(token: string | undefined): Promise<boolean> {
  const secret = process.env.SUPERADMIN_SESSION_SECRET
  if (!token || !secret) return false

  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf-8')
    const parts = decoded.split(':')
    if (parts.length < 3) return false
    const sig = parts.pop()!

    // Verificar expiración (máximo 8 horas)
    const timestamp = parseInt(parts[parts.length - 1], 10)
    if (isNaN(timestamp) || Date.now() - timestamp > 8 * 60 * 60 * 1000) {
      return false
    }

    const payload = parts.join(':')
    const enc = new TextEncoder()
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    )
    const sigBytes = Buffer.from(sig, 'hex')
    const payloadBytes = enc.encode(payload)
    return await crypto.subtle.verify('HMAC', keyMaterial, sigBytes, payloadBytes)
  } catch {
    return false
  }
}

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname

  // ─── EXCEPCIÓN TEMPRANA: Webhooks externos (Mercado Pago, etc.) ────────────
  // Mercado Pago no envía cookies ni tokens de sesión; acceso público irrestricto
  if (pathname.startsWith('/api/webhooks')) {
    return NextResponse.next()
  }

  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-pathname', pathname)

  let response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  })

  // Cabeceras HTTP diferenciadas: Rutas privadas blindadas (no-store), Rutas públicas con Edge CDN cache
  const isPrivateOrAuthPath =
    pathname.startsWith('/dashboard') ||
    pathname.startsWith('/superadmin') ||
    pathname.startsWith('/auth') ||
    pathname.startsWith('/onboarding') ||
    pathname.startsWith('/billing') ||
    pathname.startsWith('/mis-reservas') ||
    pathname.startsWith('/reserva') ||
    pathname.startsWith('/partido') ||
    pathname.startsWith('/app') ||
    pathname.startsWith('/totem') ||
    pathname === '/sw.js' ||
    pathname === '/manifest.json' ||
    pathname.includes('/checkout') ||
    (pathname.startsWith('/api') && !pathname.startsWith('/api/availability') && !pathname.startsWith('/api/manifest'))

  let rateLimitHeaders: { limit: string; remaining: string } | null = null

  const applyResponseHeaders = (target: NextResponse) => {
    if (isPrivateOrAuthPath) {
      target.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0')
      target.headers.set('Pragma', 'no-cache')
      target.headers.set('Expires', '0')
      target.headers.set('Surrogate-Control', 'no-store')
    } else if (!pathname.startsWith('/_next')) {
      // Rutas públicas (Landing, Clubes, Torneos, llms.txt): permitir caché en CDN Edge con revalidación suave
      target.headers.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600')
    }

    if (rateLimitHeaders) {
      target.headers.set('X-RateLimit-Limit', rateLimitHeaders.limit)
      target.headers.set('X-RateLimit-Remaining', rateLimitHeaders.remaining)
    }
  }

  applyResponseHeaders(response)

  // ─── RATE LIMITING (Protección contra ataques de fuerza bruta y spam) ───
  const isRateLimitedRoute = pathname.startsWith('/auth') || (pathname.startsWith('/api') && !pathname.startsWith('/api/webhooks'))
  if (isRateLimitedRoute) {
    const ip = request.headers.get('cf-connecting-ip')?.trim() ||
               request.headers.get('x-real-ip')?.trim() ||
               request.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
               '127.0.0.1'
    const limit = pathname.startsWith('/auth') ? 35 : 120
    const now = Date.now()
    const windowMs = 60 * 1000

    if (rateLimitMap.size > 2000) {
      for (const [k, v] of rateLimitMap.entries()) {
        if (now > v.resetTime) rateLimitMap.delete(k)
      }
    }

    const record = rateLimitMap.get(ip) || { count: 0, resetTime: now + windowMs }
    if (now > record.resetTime) {
      record.count = 1
      record.resetTime = now + windowMs
    } else {
      record.count++
    }
    rateLimitMap.set(ip, record)

    if (record.count > limit) {
      return new NextResponse(
        JSON.stringify({
          error: 'Demasiadas solicitudes. Por favor aguardá un minuto antes de reintentar.',
          retryAfter: 60,
        }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': '60',
            'X-RateLimit-Limit': String(limit),
            'X-RateLimit-Remaining': '0',
          },
        }
      )
    }

    rateLimitHeaders = {
      limit: String(limit),
      remaining: String(Math.max(0, limit - record.count)),
    }
    applyResponseHeaders(response)
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  const isProdEnv = process.env.NODE_ENV === 'production'
  const demoStatusOverride = !isProdEnv
    ? (request.nextUrl.searchParams.get('simulate_status') || request.cookies.get('demo_subscription_status')?.value)
    : undefined

  // Permitir la página de inicio ('/') y todas las rutas públicas sin redirección
  const isPublicPath = pathname === '/' || PUBLIC_PATHS.some(p => pathname.startsWith(p))
  if (isPublicPath) {
    return response
  }

  // ─── 1. MODO DEMO LOCAL SIN BASE DE DATOS ACTIVA ───────────────────────────
  if (!supabaseUrl || !supabaseAnonKey || supabaseUrl.includes('tu-proyecto') || supabaseUrl.includes('placeholder')) {
    if (demoStatusOverride === 'LOCKED') {
      if (pathname.startsWith('/dashboard') && !pathname.startsWith('/dashboard/plan')) {
        return NextResponse.redirect(new URL('/billing/suspended', request.url))
      }
    }
    if (demoStatusOverride) {
      response.headers.set('x-tenant-status', demoStatusOverride)
    }
    return response
  }

  // ─── 2. CLIENTE SUPABASE SSR CON SESIÓN REAL ───────────────────────────────
  const supabase = createServerClient(
    supabaseUrl,
    supabaseAnonKey,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          )
          response = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()
  applyResponseHeaders(response)

  let profileData: {
    role?: string
    tenant_id?: string
    tenants?: { subscription_status?: string; is_active?: boolean; description?: string }
  } | null = null

  // ─── 3. PROTECCIÓN DE RUTAS PRIVADAS (DASHBOARD Y ONBOARDING) ────────────
  if (pathname.startsWith('/dashboard') || pathname.startsWith('/onboarding')) {
    const rawSaSession = request.cookies.get('sa_session')?.value
    const isSuperadmin = await isValidSuperadminSession(rawSaSession)

    if (!user && !isSuperadmin) {
      const url = request.nextUrl.clone()
      url.pathname = '/auth/login'
      url.searchParams.set('redirectTo', pathname)
      return NextResponse.redirect(url)
    }

    if (!isSuperadmin && user) {
      const { data: profile } = (await supabase
        .from('profiles')
        .select('role, tenant_id, tenants(subscription_status, is_active, description, created_at)')
        .eq('id', user.id)
        .maybeSingle()) as {
          data: {
            role?: string
            tenant_id?: string
            tenants?:
              | { subscription_status?: string; is_active?: boolean; description?: string; created_at?: string }
              | Array<{ subscription_status?: string; is_active?: boolean; description?: string; created_at?: string }>
          } | null
        }

      const normalizedTenant = Array.isArray(profile?.tenants) ? profile?.tenants[0] : profile?.tenants
      profileData = profile
        ? {
            role: profile.role,
            tenant_id: profile.tenant_id,
            tenants: normalizedTenant,
          }
        : null

      // Lista blanca estricta de roles permitidos para acceder al panel o alta de tarjeta
      if (!profileData?.role || !ALLOWED_DASHBOARD_ROLES.has(profileData.role)) {
        if (profileData?.role === 'CUSTOMER') {
          return NextResponse.redirect(new URL('/mis-reservas', request.url))
        }
        return NextResponse.redirect(new URL('/auth/login?error=unauthorized', request.url))
      }

      if (profileData.role !== 'SUPERADMIN' && (!profileData.tenant_id || !normalizedTenant)) {
        return NextResponse.redirect(new URL('/auth/login?error=no_club', request.url))
      }

      // En /dashboard, bloquear clubes inactivos según su estado real en BD
      if (pathname.startsWith('/dashboard') && profileData.role !== 'SUPERADMIN' && normalizedTenant?.is_active === false) {
        if (normalizedTenant.subscription_status === 'PAYMENT_PENDING') {
          return NextResponse.redirect(new URL('/onboarding/tarjeta', request.url))
        }
        if (!pathname.startsWith('/dashboard/plan') && !pathname.startsWith('/billing/suspended')) {
          return NextResponse.redirect(new URL('/billing/suspended', request.url))
        }
      }

      if (pathname.startsWith('/dashboard')) {
        const isFromMpReturn = request.nextUrl.searchParams.get('subscription_active') === 'true' ||
                               request.nextUrl.searchParams.get('auto_debit_registered') === 'true' ||
                               request.nextUrl.searchParams.get('mp_card_connected') === 'true' ||
                               request.nextUrl.searchParams.has('preapproval_id') ||
                               request.nextUrl.searchParams.has('payment_id') ||
                               request.nextUrl.searchParams.has('collection_id')

        const isPlanOrOnboardingReturn =
          isFromMpReturn &&
          (pathname.startsWith('/dashboard/plan') || pathname.startsWith('/onboarding/tarjeta'))

        const isPendingActivation = !isProdEnv && request.cookies.get('new_club_pending_activation')?.value === 'true'
        const cookieHasCard = !isProdEnv && request.cookies.get('demo_has_card')?.value === 'true'
        const cookieCardLast4 = !isProdEnv ? request.cookies.get('demo_card_last4')?.value : undefined

        const requiresCardCheck = isProdEnv || isPendingActivation || (!cookieHasCard || !cookieCardLast4)

        if (!isPlanOrOnboardingReturn && requiresCardCheck && profileData && (profileData.role === 'TENANT_ADMIN' || profileData.role === 'ADMIN')) {
          const isExemptPath = pathname.startsWith('/dashboard/plan') || pathname.startsWith('/dashboard/soporte')
          if (!isExemptPath) {
            const tenantData = normalizedTenant
            let metaCardLinked = false
            let metaTrialEndsAt: string | null = null
            if (tenantData?.description) {
              try {
                const meta = JSON.parse(tenantData.description)
                metaCardLinked = Boolean(meta.card_linked)
                if (typeof meta.trial_ends_at === 'string') {
                  metaTrialEndsAt = meta.trial_ends_at
                }
              } catch {}
            }

            let isTrialActive = false
            const trialEndsAt = metaTrialEndsAt || (tenantData?.created_at ? new Date(new Date(tenantData.created_at).getTime() + 15 * 86400000).toISOString() : null)
            if (trialEndsAt && new Date(trialEndsAt) > new Date()) {
              isTrialActive = true
            }

            if (!metaCardLinked && !isTrialActive) {
              return NextResponse.redirect(new URL('/onboarding/tarjeta', request.url))
            }
          }
        }
      }
    }
  }

  // ─── 4. PROTECCIÓN DEL PANEL SUPERADMIN ────────────────────────────────────
  if (pathname.startsWith('/superadmin')) {
    if (pathname === '/superadmin/login') {
      return response
    }

    const rawSaSession = request.cookies.get('sa_session')?.value
    const isSuperadmin = await isValidSuperadminSession(rawSaSession)

    if (!isSuperadmin) {
      return NextResponse.redirect(new URL('/superadmin/login', request.url))
    }

    return response
  }

  // ─── 5. EVALUACIÓN DEL ESTADO DE DUNNING DEL CLUB (TENANT) ────────────────
  if (pathname.startsWith('/dashboard') && user) {
    const rawTenants = profileData?.tenants
    const tenantData = Array.isArray(rawTenants) ? rawTenants[0] : rawTenants
    const isProd = process.env.NODE_ENV === 'production'
    const tenantStatus = (isProd ? tenantData?.subscription_status : (demoStatusOverride || tenantData?.subscription_status)) || 'ACTIVE'

    response.headers.set('x-tenant-status', tenantStatus)

    if (tenantStatus === 'LOCKED') {
      if (!pathname.startsWith('/dashboard/plan') && !pathname.startsWith('/billing/suspended')) {
        return NextResponse.redirect(new URL('/billing/suspended', request.url))
      }
    }
  }

  return response
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|api/webhooks|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
