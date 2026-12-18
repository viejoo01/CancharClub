'use server'

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { cookies } from 'next/headers'
import { createHmac } from 'crypto'
import type { User, Session, AuthError } from '@supabase/supabase-js'
import { type SaaSPlanId, getPlanByCourtsCount } from '@/config/saas-plans'
import { formatClubEmail } from '@/lib/utils'
import { sendSuperadminAlert } from '@/lib/superadmin-notifications'
import { recordClubNotification } from '@/lib/notifications/club-notifications.server'
import { validatePasswordStrength, clearUserProfileServerCache } from '@/lib/auth-security'
import { checkAuthRateLimit, checkRateLimit, getClientIpFromHeaders } from '@/lib/rate-limiter'

const ALLOWED_CLUB_LOGIN_ROLES = new Set(['TENANT_ADMIN', 'TENANT_STAFF', 'SUPERADMIN'])

const STALE_AUTH_COOKIES = [
  'sa_session',
  'canchar_tenant_id',
  'canchar_tenant_slug',
  'canchar_cached_tenant_id',
  'canchar_user_role',
  'canchar_active_venue_id',
  'canchar_active_venue_name',
  'new_club_pending_activation',
  'demo_user_role',
  'demo_user_name',
  'demo_subscription_status',
  'demo_plan_id',
  'demo_tenant_name',
  'demo_tenant_slug',
  'demo_tenant_id',
  'demo_is_active',
  'demo_has_card',
  'demo_card_last4',
  'demo_card_brand',
  'demo_card_holder',
  'demo_trial_ends_at',
  'demo_trial_forfeited',
  'demo_terms_accepted_at',
]

export async function clearAuthCookies() {
  try {
    try {
      const supabase = await createClient()
      await supabase.auth.signOut({ scope: 'global' })
    } catch {}

    clearUserProfileServerCache()

    const cookieStore = await cookies()
    const allCookies = cookieStore.getAll()
    const allCandidateNames = new Set([
      ...allCookies.map(c => c.name),
      ...STALE_AUTH_COOKIES,
    ])

    for (const name of allCandidateNames) {
      if (
        name.startsWith('sb-') ||
        name.startsWith('canchar_') ||
        name.startsWith('demo_') ||
        STALE_AUTH_COOKIES.includes(name)
      ) {
        try {
          cookieStore.delete(name)
          cookieStore.set(name, '', {
            path: '/',
            maxAge: 0,
            expires: new Date(0),
            sameSite: 'lax',
            secure: process.env.NODE_ENV === 'production',
          })
        } catch {}
      }
    }
    return { success: true }
  } catch (err) {
    console.error('Error clearing auth cookies:', err)
    return { success: false }
  }
}

export async function loginWithEmail(formData: FormData) {
  const rawEmail = (formData.get('email') as string)?.trim()
  const rawPassword = formData.get('password') as string
  const password = rawPassword?.trim()

  if (!rawEmail || !password) {
    return { success: false, error: 'Completá email y contraseña' }
  }

  const cleanEmail = rawEmail.toLowerCase()
  const clientIp = await getClientIpFromHeaders()
  const rateCheck = await checkAuthRateLimit(`${clientIp}:${cleanEmail}`)
  if (!rateCheck.success) {
    return { success: false, error: 'Demasiados intentos de inicio de sesión. Esperá un minuto e intentá nuevamente.' }
  }

  let candidateEmails: string[] = []
  if (cleanEmail.includes('@')) {
    if (cleanEmail.endsWith('@club.com')) {
      candidateEmails = [cleanEmail, `${cleanEmail.replace(/@club\.com$/, '')}@encargado.com`]
    } else {
      candidateEmails = [cleanEmail]
    }
  } else {
    // Si ingresó solo el usuario, probar por defecto como dueño (@club.com) y luego como encargado (@encargado.com)
    candidateEmails = [`${cleanEmail}@club.com`, `${cleanEmail}@encargado.com`]
  }

  const cookieStore = await cookies()
  const supabase = await createClient()

  // 1. ANTES DE NADA: Limpiar cualquier sesión residual previa para evitar contaminación entre clubes
  await supabase.auth.signOut()
  STALE_AUTH_COOKIES.forEach(c => cookieStore.delete(c))

  let authData: { user: User; session: Session | null } | null = null
  let authError: AuthError | null = null

  for (const candidate of candidateEmails) {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: candidate,
      password,
    })

    if (!error && data?.user) {
      authData = data
      authError = null
      break
    } else {
      authError = error
    }
  }

  // Si no se pudo autenticar con ningún candidato, PURGAR Y RETORNAR ERROR INMEDIATO.
  if (authError || !authData?.user) {
    await supabase.auth.signOut()
    STALE_AUTH_COOKIES.forEach(c => cookieStore.delete(c))
    let friendlyError = authError?.message || 'Credenciales incorrectas'
    if (friendlyError.toLowerCase().includes('invalid login credentials')) {
      friendlyError = 'Email o contraseña incorrectos. Verificá que no haya errores de tipeo.'
    }
    sendSuperadminAlert({
      event: 'ACCESS_DENIED',
      title: 'Intento de Inicio de Sesión Rechazado',
      clubName: 'Acceso Externo',
      actorEmail: cleanEmail || null,
      ipAddress: clientIp,
      details: {
        Email: cleanEmail || 'No especificado',
        Motivo: friendlyError,
        IP: clientIp,
      },
      priority: 'HIGH',
    }).catch(() => {})
    return { success: false, error: friendlyError }
  }

  const data = authData

  // Comprobar rol de usuario y tenant
  const serviceClient = await createServiceClient()
  const { data: profile } = await serviceClient
    .from('profiles')
    .select('role, full_name, tenant_id')
    .eq('id', data.user.id)
    .maybeSingle()

  const isSuperadmin = 
    profile?.role === 'SUPERADMIN' ||
    Boolean(process.env.SUPERADMIN_USER_ID && data.user.id === process.env.SUPERADMIN_USER_ID)

  if (isSuperadmin) {
    if (process.env.NODE_ENV !== 'production') {
      cookieStore.set('demo_user_role', 'SUPERADMIN', { path: '/', maxAge: 86400 })
      cookieStore.set('demo_user_name', profile?.full_name || 'Superadmin Plataforma', { path: '/', maxAge: 86400 })
    }
    
    // Generar sa_session firmado para acceso directo al panel /superadmin
    const saSecret = process.env.SUPERADMIN_SESSION_SECRET
    const saUsername = process.env.SUPERADMIN_USERNAME || 'superadmin'
    if (saSecret) {
      const payload = `${saUsername}:${Date.now()}`
      const sig = createHmac('sha256', saSecret).update(payload).digest('hex')
      const token = Buffer.from(`${payload}:${sig}`).toString('base64url')
      cookieStore.set('sa_session', token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/',
      })
    }

    sendSuperadminAlert({
      event: 'CLUB_LOGIN',
      title: 'Ingreso de Superadmin al Panel Central',
      clubName: 'Plataforma Central',
      actorUserId: data.user.id,
      actorEmail: data.user.email || cleanEmail,
      ipAddress: clientIp,
      details: {
        Usuario: profile?.full_name || 'Superadmin',
        Email: data.user.email || cleanEmail,
        Rol: 'SUPERADMIN',
        IP: clientIp,
      },
      priority: 'NORMAL',
    }).catch(() => {})

    redirect('/superadmin')
  }

  // Lista blanca estricta de roles permitidos para el panel de clubes
  if (!profile?.role || !ALLOWED_CLUB_LOGIN_ROLES.has(profile.role)) {
    await supabase.auth.signOut()
    STALE_AUTH_COOKIES.forEach(c => cookieStore.delete(c))
    sendSuperadminAlert({
      event: 'ACCESS_DENIED',
      title: 'Intento de Acceso con Rol No Autorizado',
      clubName: 'Sin club autorizado',
      tenantId: profile?.tenant_id || null,
      actorUserId: data.user.id,
      actorEmail: data.user.email || cleanEmail,
      ipAddress: clientIp,
      details: {
        Email: data.user.email || cleanEmail,
        RolDetectado: profile?.role || 'SIN_ROL',
        Motivo: 'Rol no habilitado para operar clubes',
        IP: clientIp,
      },
      priority: 'HIGH',
    }).catch(() => {})
    return {
      success: false,
      error: 'Tu cuenta no tiene permisos de administrador o encargado de club.',
    }
  }

  // SEGURIDAD CRÍTICA MULTI-TENANT:
  // Si no es superadmin, el usuario DEBE tener un tenant_id legítimo en su perfil
  if (!profile?.tenant_id) {
    await supabase.auth.signOut()
    STALE_AUTH_COOKIES.forEach(c => cookieStore.delete(c))
    sendSuperadminAlert({
      event: 'ACCESS_DENIED',
      title: 'Intento de Acceso sin Club Asignado',
      clubName: 'Sin club asignado',
      actorUserId: data.user.id,
      actorEmail: data.user.email || cleanEmail,
      ipAddress: clientIp,
      details: {
        Email: data.user.email || cleanEmail,
        Motivo: 'Usuario sin tenant_id en profiles',
        IP: clientIp,
      },
      priority: 'HIGH',
    }).catch(() => {})
    return {
      success: false,
      error: 'Esta cuenta no tiene ningún club asignado. Contactá a soporte.',
    }
  }

  // Buscar estrictamente el club asignado en la base de datos
  const { data: t } = await serviceClient
    .from('tenants')
    .select('id, name, slug, subscription_status, is_active, base_slots_plan, payment_methods, description, plan_id, created_at')
    .eq('id', profile.tenant_id)
    .maybeSingle()

  if (!t) {
    await supabase.auth.signOut()
    STALE_AUTH_COOKIES.forEach(c => cookieStore.delete(c))
    sendSuperadminAlert({
      event: 'ACCESS_DENIED',
      title: 'Intento de Acceso a Club Inexistente',
      clubName: profile.tenant_id,
      tenantId: profile.tenant_id,
      actorUserId: data.user.id,
      actorEmail: data.user.email || cleanEmail,
      ipAddress: clientIp,
      details: {
        Email: data.user.email || cleanEmail,
        Motivo: 'El tenant asignado no existe o fue dado de baja',
        IP: clientIp,
      },
      priority: 'HIGH',
    }).catch(() => {})
    return {
      success: false,
      error: 'El club asignado a esta cuenta no existe o fue dado de baja.',
    }
  }

  if (t.is_active === false && t.subscription_status === 'LOCKED') {
    await supabase.auth.signOut()
    STALE_AUTH_COOKIES.forEach(c => cookieStore.delete(c))
    sendSuperadminAlert({
      event: 'ACCESS_DENIED',
      title: 'Intento de Ingreso a Club Bloqueado/Inactivo',
      clubName: t.name,
      clubSlug: t.slug,
      tenantId: t.id,
      actorUserId: data.user.id,
      actorEmail: data.user.email || cleanEmail,
      ipAddress: clientIp,
      details: {
        Email: data.user.email || cleanEmail,
        Estado: t.subscription_status || 'LOCKED',
        Motivo: 'Club bloqueado o inactivo',
        IP: clientIp,
      },
      priority: 'HIGH',
    }).catch(() => {})
    return {
      success: false,
      error: 'El club se encuentra suspendido o desactivado. Regularizá tu suscripción o contactá a soporte.',
    }
  }

  let hasCard = false
  let cardLast4: string | undefined
  let cardBrand: string | undefined

  const { data: sub } = await serviceClient
    .from('saas_subscriptions')
    .select('*')
    .eq('tenant_id', profile.tenant_id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (sub && sub.payment_notes && (sub.payment_notes.toLowerCase().includes('tarjeta') || sub.payment_notes.toLowerCase().includes('card'))) {
    hasCard = true
    const brandMatch = sub.payment_notes.match(/Tarjeta\s+([A-Za-z0-9_/-]+)/i)
    const last4Match = sub.payment_notes.match(/terminada\s+en\s+([0-9]{4})/i)
    cardBrand = brandMatch && !brandMatch[1].toLowerCase().startsWith('de') ? brandMatch[1] : 'Tarjeta'
    cardLast4 = last4Match ? last4Match[1] : undefined
  }

  if (t?.description) {
    try {
      const meta = JSON.parse(t.description)
      if (meta.card_linked) {
        hasCard = true
        if (meta.card_last4) cardLast4 = meta.card_last4
        if (meta.card_brand) cardBrand = meta.card_brand
      }
    } catch {}
  }

  const isProd = process.env.NODE_ENV === 'production'
  // Cookies de sesión de club: HttpOnly y SameSite=Lax para soportar redirecciones seguras desde pasarelas externas como Mercado Pago
  const tenantCookieOpts = { path: '/', maxAge: 86400, secure: isProd, sameSite: 'lax' as const, httpOnly: true }
  // Metadatos de interfaz para renderizado en cliente
  const uiCookieOpts = { path: '/', maxAge: 86400, secure: isProd, sameSite: 'lax' as const, httpOnly: false }

  cookieStore.set('canchar_tenant_id', profile.tenant_id, tenantCookieOpts)

  if (!isProd) {
    cookieStore.set('demo_tenant_id', profile.tenant_id, tenantCookieOpts)
    if (t?.name) cookieStore.set('demo_tenant_name', t.name, uiCookieOpts)
    if (t?.slug) cookieStore.set('demo_tenant_slug', t.slug, uiCookieOpts)
    if (t?.subscription_status) cookieStore.set('demo_subscription_status', t.subscription_status, uiCookieOpts)

    const isActuallyActive = t?.is_active === true
    cookieStore.set('demo_is_active', isActuallyActive ? 'true' : 'false', uiCookieOpts)
    cookieStore.set('demo_user_role', profile.role, uiCookieOpts)
    cookieStore.set('demo_user_name', profile.full_name || 'Admin de Club', uiCookieOpts)

    // Consultar canchas activas para resolver el plan exacto sin degradación
    const { data: userCourts } = await serviceClient
      .from('courts')
      .select('id')
      .eq('tenant_id', profile.tenant_id)
      .eq('is_active', true)
    const courtsLen = userCourts?.length || 0

    let resolvedLoginPlan: SaaSPlanId = 'MEDIANO_2'
    if (t?.plan_id && ['CHICO_1', 'MEDIANO_2', 'CONSOLIDADO_3_4', 'GRANDE_5_PLUS'].includes(t.plan_id)) {
      resolvedLoginPlan = t.plan_id as SaaSPlanId
    } else if (t?.base_slots_plan) {
      resolvedLoginPlan = t.base_slots_plan === 1 ? 'CHICO_1' : t.base_slots_plan === 2 ? 'MEDIANO_2' : t.base_slots_plan <= 4 ? 'CONSOLIDADO_3_4' : 'GRANDE_5_PLUS'
    }
    if (courtsLen > 0) {
      const fromCourts = getPlanByCourtsCount(courtsLen).id
      const PLAN_RANKS: Record<SaaSPlanId, number> = { CHICO_1: 1, MEDIANO_2: 2, CONSOLIDADO_3_4: 3, GRANDE_5_PLUS: 4 }
      if (PLAN_RANKS[fromCourts] > PLAN_RANKS[resolvedLoginPlan]) {
        resolvedLoginPlan = fromCourts
      }
    }
    cookieStore.set('demo_plan_id', resolvedLoginPlan, uiCookieOpts)

    if (hasCard) {
      cookieStore.set('demo_has_card', 'true', uiCookieOpts)
      cookieStore.delete('new_club_pending_activation')
      if (cardLast4) cookieStore.set('demo_card_last4', cardLast4, uiCookieOpts)
      if (cardBrand) cookieStore.set('demo_card_brand', cardBrand, uiCookieOpts)
    } else {
      cookieStore.delete('demo_has_card')
      cookieStore.delete('demo_card_last4')
      cookieStore.delete('demo_card_brand')
      cookieStore.delete('demo_card_holder')
      cookieStore.set('new_club_pending_activation', 'true', uiCookieOpts)
    }

    if (profile.role === 'TENANT_STAFF') {
      cookieStore.set('demo_user_role', 'TENANT_STAFF', uiCookieOpts)
      cookieStore.set('demo_user_name', profile.full_name || 'Encargado (Mostrador)', uiCookieOpts)
    } else {
      cookieStore.set('demo_user_role', 'TENANT_ADMIN', uiCookieOpts)
      cookieStore.set('demo_user_name', profile.full_name || 'Dueño del Club', uiCookieOpts)
    }
  }

  // Registrar notificación persistente de inicio de sesión tanto en Superadmin como en el Club
  const actorEmail = data.user.email || cleanEmail
  const actorName = profile.full_name || actorEmail.split('@')[0] || 'Operador'
  sendSuperadminAlert({
    event: 'CLUB_LOGIN',
    title: 'Ingreso al Panel del Club',
    clubName: t.name,
    clubSlug: t.slug,
    tenantId: t.id,
    actorUserId: data.user.id,
    actorEmail,
    ipAddress: clientIp,
    details: {
      Usuario: actorName,
      Email: actorEmail,
      Rol: profile.role,
      IP: clientIp,
    },
    priority: 'NORMAL',
  }).catch(() => {})

  recordClubNotification({
    tenantId: t.id,
    type: 'CLUB_LOGIN',
    category: 'SYSTEM',
    title: 'Nuevo inicio de sesión en el club',
    message: `${actorName} (${profile.role}) ingresó al panel administrativo del club.`,
    metadata: {
      email: actorEmail,
      role: profile.role,
      ip: clientIp,
    },
  }).catch(() => {})

  let isTrialActive = false
  if (t?.description) {
    try {
      const meta = JSON.parse(t.description)
      if (meta.trial_ends_at && new Date(meta.trial_ends_at) > new Date()) {
        isTrialActive = true
      }
    } catch {}
  }
  if (!isTrialActive && t?.created_at) {
    const trialEnd = new Date(new Date(t.created_at).getTime() + 15 * 86400000)
    if (trialEnd > new Date()) {
      isTrialActive = true
    }
  }

  // SI EL CLUB AÚN NO VINCULÓ TARJETA Y YA TERMINÓ SU PRUEBA GRATIS, EXIGIRLA ANTES DE ENTRAR AL PANEL
  // (Durante los 15 días de prueba gratis, se permite el acceso directo al dashboard sin bloqueo)
  if (!hasCard && !isTrialActive && profile.role !== 'SUPERADMIN') {
    redirect('/onboarding/tarjeta')
  }

  redirect('/dashboard')
}

export async function registerClub(formData: FormData) {
  const clientIp = await getClientIpFromHeaders()
  const rl = await checkRateLimit(`register_club:${clientIp}`, 5, 3600)
  if (!rl.success) {
    return {
      success: false,
      error: 'Demasiados intentos de registro desde tu conexión. Aguardá unos minutos antes de reintentar.',
    }
  }

  const clubName = (formData.get('clubName') as string)?.trim()
  const rawEmail = (formData.get('email') as string)?.trim()
  const password = formData.get('password') as string
  const phone = (formData.get('phone') as string)?.trim() || null
  const city = (formData.get('city') as string)?.trim() || 'San Miguel de Tucumán'
  const planId = ((formData.get('planId') as string) || 'MEDIANO_2') as SaaSPlanId

  if (!clubName || !password) {
    return { success: false, error: 'Completá todos los campos requeridos' }
  }

  // Validación de seguridad y robustez de contraseña
  const pwdCheck = validatePasswordStrength(password)
  if (!pwdCheck.valid) {
    return { success: false, error: pwdCheck.error }
  }

  // REGLA: El email del club es siempre por defecto: <nombre_elegido>@club.com
  const email = formatClubEmail(rawEmail, clubName)

  const serviceClient = await createServiceClient()

  // 1. REGLA DE SEGURIDAD CRÍTICA: No pueden dos clubes distintos tener el mismo mail
  const { data: existingTenant } = await serviceClient
    .from('tenants')
    .select('id, name, email')
    .ilike('email', email)
    .maybeSingle()

  if (existingTenant) {
    return {
      success: false,
      error: `El email "${email}" ya está registrado por otro club ("${existingTenant.name}"). Por favor elegí otro nombre para tu club.`,
    }
  }

  // 2. Comprobar en profiles / Supabase Auth si el usuario ya está asociado a otro club
  let userId: string | null = null
  let isNewlyCreatedUser = false

  // Intentar crear el usuario directamente en Supabase Auth
  const { data: userData, error: userError } = await serviceClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      full_name: clubName,
      phone: phone || undefined,
    },
  })

  if (!userError && userData?.user) {
    userId = userData.user.id
    isNewlyCreatedUser = true
  } else if (userError) {
    const isAlreadyExists =
      userError.message?.toLowerCase().includes('already') ||
      userError.message?.toLowerCase().includes('exists') ||
      userError.status === 422

    if (isAlreadyExists) {
      return {
        success: false,
        error: 'El correo ya se encuentra registrado en el sistema. Iniciá sesión o recuperá tu contraseña.',
      }
    } else {
      return { success: false, error: userError.message }
    }
  }

  if (!userId) {
    return { success: false, error: 'No se pudo generar la cuenta de usuario' }
  }

  const baseSlug = clubName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '') || 'club'

  // Generar slug limpio y verificar unicidad en la base de datos de forma eficiente
  let slug = baseSlug
  const { data: existingSlugRow } = await serviceClient
    .from('tenants')
    .select('id')
    .eq('slug', slug)
    .maybeSingle()

  if (existingSlugRow) {
    const randomSuffix = Math.floor(1000 + Math.random() * 9000).toString()
    slug = `${baseSlug}-${randomSuffix}`
  }

  const rawSports = formData.get('sports') as string | null
  let selectedSports: string[] = []
  if (rawSports) {
    try {
      const parsed = JSON.parse(rawSports)
      if (Array.isArray(parsed)) {
        selectedSports = parsed.map(s => String(s).trim()).filter(Boolean)
      }
    } catch {
      selectedSports = rawSports.split(',').map(s => s.trim()).filter(Boolean)
    }
  }
  if (selectedSports.length === 0) {
    selectedSports = ['FUTBOL', 'PADEL']
  }

  const baseSlotsMap: Record<SaaSPlanId, number> = {
    CHICO_1: 1,
    MEDIANO_2: 2,
    CONSOLIDADO_3_4: 4,
    GRANDE_5_PLUS: 5,
  }
  const baseSlots = baseSlotsMap[planId] || 2

  const now = new Date()
  const trialEndsAt = new Date(now.getTime() + 15 * 86400000).toISOString()

  const { data: tenant, error: tenantError } = await serviceClient
    .from('tenants')
    .insert({
      name: clubName,
      slug,
      email,
      phone_whatsapp: phone || null,
      city,
      province: 'Tucumán',
      country: 'Argentina',
      timezone: 'America/Argentina/Tucuman',
      is_active: true, // Club activo inmediatamente con sus 15 días de prueba gratis
      subscription_status: 'ACTIVE', // Activo en base de datos con prueba bonificada en metadata
      plan_id: planId, // Garantiza que no se degrade por el DEFAULT 'CHICO_1'
      base_slots_plan: baseSlots,
      payment_methods: ['CARD', 'MERCADO_PAGO'],
      description: JSON.stringify({
        card_linked: false,
        plan_id: planId,
        pending_card: false,
        selected_sports: selectedSports,
        is_trial: true,
        trial_days: 15,
        trial_activated_at: now.toISOString(),
        trial_ends_at: trialEndsAt,
        billing_cycle_max_price_cents: 3000000, // Tarifa de referencia estándar: $30.000 ARS por turno
        auto_debit_alerts: [],
        auto_debit_attempts: [],
      }),
    })
    .select()
    .single()

  if (tenantError || !tenant) {
    console.error('Error inserting tenant:', tenantError)
    if (isNewlyCreatedUser && userId) {
      await serviceClient.auth.admin.deleteUser(userId).catch(() => {})
    }
    return { success: false, error: tenantError?.message || 'Error al crear el club' }
  }

  // 3. Asignar perfil como TENANT_ADMIN vinculado al tenant
  const { error: profileError } = await serviceClient
    .from('profiles')
    .upsert({
      id: userId,
      tenant_id: tenant.id,
      full_name: clubName,
      role: 'TENANT_ADMIN',
      phone: phone || null,
    })

  if (profileError) {
    console.error('Error assigning profile to tenant:', profileError)
    try {
      await serviceClient.from('tenants').delete().eq('id', tenant.id)
    } catch {}
    if (isNewlyCreatedUser && userId) {
      await serviceClient.auth.admin.deleteUser(userId).catch(() => {})
    }
    return { success: false, error: 'Error al asociar el perfil administrador al club' }
  }

  // Telemetría inmediata al Superadmin
  sendSuperadminAlert({
    event: 'NEW_CLUB_REGISTRATION',
    title: '¡Nuevo Club Registrado!',
    clubName,
    clubSlug: tenant.slug,
    tenantId: tenant.id,
    actorUserId: userId,
    actorEmail: email,
    ipAddress: clientIp,
    details: {
      'Email': email,
      'Teléfono': phone || 'No informado',
      'Ciudad': city,
      'Plan': planId,
      'Canchas base': baseSlots,
      'Prueba': '15 días gratis bonificados',
      'IP': clientIp,
    },
    priority: 'HIGH',
  }).catch(() => {})

  // 4. Sembrar automáticamente las canchas iniciales según el plan y deportes seleccionados
  try {
    const courtsToInsert = []
    for (let i = 0; i < baseSlots; i++) {
      const sportKey = selectedSports[i % selectedSports.length] || 'FUTBOL'
      const isPadel = sportKey.toUpperCase().includes('PADEL')
      const isTenis = sportKey.toUpperCase().includes('TENIS')
      const isBasquet = sportKey.toUpperCase().includes('BASQUET') || sportKey.toUpperCase().includes('BASKET')

      let sportEnum: 'PADEL' | 'FUTBOL5' | 'TENIS' | 'BASQUET' = 'FUTBOL5'
      let surface: 'CESPED_SINTETICO' | 'CRISTAL' | 'POLVO_LADRILLO' | 'CEMENTO' = 'CESPED_SINTETICO'
      let slotDurationMinutes = 60
      let sportLabel = 'Fútbol 5'

      if (isPadel) {
        sportEnum = 'PADEL'
        surface = 'CRISTAL'
        slotDurationMinutes = 90
        sportLabel = 'Pádel'
      } else if (isTenis) {
        sportEnum = 'TENIS'
        surface = 'POLVO_LADRILLO'
        slotDurationMinutes = 90
        sportLabel = 'Tenis'
      } else if (isBasquet) {
        sportEnum = 'BASQUET'
        surface = 'CEMENTO'
        slotDurationMinutes = 60
        sportLabel = 'Básquet'
      }

      courtsToInsert.push({
        tenant_id: tenant.id,
        name: `Cancha ${i + 1} (${sportLabel})`,
        sport: sportEnum,
        surface: surface,
        slot_duration_minutes: slotDurationMinutes,
        has_lights: true,
        is_indoor: false,
        is_active: true,
        display_order: i + 1,
      })
    }

    const { data: insertedCourts } = await serviceClient
      .from('courts')
      .insert(courtsToInsert)
      .select('id')

    // Sembrar reglas de precios base estándar ($30.000 ARS) para cada cancha creada respetando el esquema DDL exacto
    if (insertedCourts && insertedCourts.length > 0) {
      const priceRulesToInsert = []
      for (const court of insertedCourts) {
        priceRulesToInsert.push({
          tenant_id: tenant.id,
          court_id: court.id,
          name: 'Tarifa Estándar Diaria',
          day_of_week: [1, 2, 3, 4, 5, 6, 7],
          time_from: '08:00:00',
          time_to: '23:59:59',
          price_cents: 3000000, // $30.000 ARS por turno estándar
          priority: 0,
          is_active: true,
        })
      }
      const { error: ruleInsertErr } = await serviceClient.from('price_rules').insert(priceRulesToInsert)
      if (ruleInsertErr) {
        console.warn('[registerClub] Error sembrando price_rules iniciales:', ruleInsertErr.message)
      }
    }
  } catch (courtErr) {
    console.warn('[registerClub] Error sembrando canchas iniciales:', courtErr)
  }

  // 5. Iniciar sesión de Supabase para generar sesión y cookies
  const supabase = await createClient()
  await supabase.auth.signInWithPassword({
    email,
    password,
  })

  // 6. Configurar cookies de sesión
  const cookieStore = await cookies()
  const isProd = process.env.NODE_ENV === 'production'
  const secureTenantOpts = { path: '/', maxAge: 86400, secure: isProd, sameSite: 'lax' as const, httpOnly: true }
  const uiCookieOpts = { path: '/', maxAge: 86400, secure: isProd, sameSite: 'lax' as const, httpOnly: false }

  cookieStore.set('canchar_tenant_id', tenant.id, secureTenantOpts)
  if (!isProd) {
    cookieStore.set('demo_tenant_id', tenant.id, secureTenantOpts)
    cookieStore.set('demo_user_role', 'TENANT_ADMIN', uiCookieOpts)
    cookieStore.set('demo_user_name', clubName, uiCookieOpts)
    cookieStore.set('demo_tenant_name', clubName, uiCookieOpts)
    cookieStore.set('demo_tenant_slug', tenant.slug, uiCookieOpts)
    cookieStore.set('demo_subscription_status', 'TRIAL', uiCookieOpts)
    cookieStore.set('demo_is_active', 'true', uiCookieOpts)
    cookieStore.set('demo_plan_id', planId, uiCookieOpts)
    cookieStore.set('demo_trial_ends_at', trialEndsAt, uiCookieOpts)
    cookieStore.delete('new_club_pending_activation')
    cookieStore.delete('demo_terms_accepted_at')
    cookieStore.delete('demo_has_card')
    cookieStore.delete('demo_card_last4')
    cookieStore.delete('demo_card_brand')
    cookieStore.delete('demo_card_holder')
  }

  // Redirigir al paso de vinculación de tarjeta donde se destaca la prueba gratis y se permite ingresar directo al panel
  redirect('/onboarding/tarjeta')
}

export async function logout() {
  try {
    const supabase = await createClient()
    await supabase.auth.signOut({ scope: 'global' })
  } catch (err) {
    console.warn('[logout action] Error en Supabase signOut:', err)
  }

  clearUserProfileServerCache()

  const cookieStore = await cookies()
  const allCookies = cookieStore.getAll()
  const allCandidateNames = new Set([
    ...allCookies.map(c => c.name),
    ...STALE_AUTH_COOKIES,
  ])

  for (const name of allCandidateNames) {
    if (
      name.startsWith('sb-') ||
      name.startsWith('canchar_') ||
      name.startsWith('demo_') ||
      STALE_AUTH_COOKIES.includes(name)
    ) {
      try {
        cookieStore.delete(name)
        cookieStore.set(name, '', {
          path: '/',
          maxAge: 0,
          expires: new Date(0),
          sameSite: 'lax',
          secure: process.env.NODE_ENV === 'production',
        })
      } catch {}
    }
  }

  redirect('/')
}

/**
 * Permite al usuario actual autenticado (dueño o encargado) cambiar su propia contraseña.
 */
export async function changeOwnPassword(payload: {
  currentPassword: string
  newPassword: string
}): Promise<{ success: boolean; error?: string }> {
  try {
    const cleanCurrentPassword = payload.currentPassword?.trim()
    if (!cleanCurrentPassword) {
      return { success: false, error: 'Debés ingresar tu contraseña actual para realizar el cambio.' }
    }

    const cleanNewPassword = payload.newPassword?.trim()
    const pwdCheck = validatePasswordStrength(cleanNewPassword)
    if (!pwdCheck.valid) {
      return { success: false, error: pwdCheck.error }
    }

    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    // Si hay usuario en la sesión Supabase
    const targetUserId = user?.id
    const userEmail = user?.email

    // Si no hay usuario en sesión Supabase, rechazar la operación.
    // No se permite cambiar contraseña sin sesión activa verificada.
    if (!targetUserId || !userEmail) {
      return { success: false, error: 'No se encontró una sesión activa de usuario. Por favor volvé a ingresar.' }
    }

    // Validar obligatoriamente que la contraseña actual sea correcta
    const { error: signInErr } = await supabase.auth.signInWithPassword({
      email: userEmail,
      password: cleanCurrentPassword,
    })
    if (signInErr) {
      return { success: false, error: 'La contraseña actual ingresada es incorrecta.' }
    }

    // Actualizar la contraseña con serviceClient y limpiar claves heredadas de metadata
    const serviceClient = await createServiceClient()
    const { data: userData } = await serviceClient.auth.admin.getUserById(targetUserId)
    const cleanMeta: Record<string, unknown> = { ...(userData?.user?.user_metadata || {}) }
    delete cleanMeta.assigned_password
    delete cleanMeta.initial_password

    const cleanAppMeta: Record<string, unknown> = { ...(userData?.user?.app_metadata || {}) }
    delete cleanAppMeta.assigned_password
    delete cleanAppMeta.initial_password

    const { error: updateErr } = await serviceClient.auth.admin.updateUserById(targetUserId, {
      password: cleanNewPassword,
      email_confirm: true,
      user_metadata: cleanMeta,
      app_metadata: cleanAppMeta,
    })

    if (updateErr) {
      return { success: false, error: updateErr.message }
    }

    // Refrescar la sesión en Supabase con la nueva contraseña si tenemos el email
    if (userEmail) {
      try {
        await supabase.auth.signInWithPassword({
          email: userEmail,
          password: cleanNewPassword,
        })
      } catch {}
    }

    return { success: true }
  } catch (err) {
    console.error('changeOwnPassword exception:', err)
    return { success: false, error: 'Error inesperado al cambiar la contraseña.' }
  }
}

/**
 * Resuelve el contexto de autenticación y tenant del usuario actual desde el servidor.
 * Permite que los componentes cliente consulten el usuario/rol sin hacer llamadas directas a Supabase desde el navegador.
 */
export async function getCurrentUserContextAction(): Promise<{
  userId: string | null
  tenantId: string | null
  role: string | null
  isAuthenticated: boolean
}> {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return { userId: null, tenantId: null, role: null, isAuthenticated: false }
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('tenant_id, role')
      .eq('id', user.id)
      .maybeSingle()

    return {
      userId: user.id,
      tenantId: profile?.tenant_id || null,
      role: profile?.role || null,
      isAuthenticated: true,
    }
  } catch {
    return { userId: null, tenantId: null, role: null, isAuthenticated: false }
  }
}

/**
 * Envía correo de recuperación de contraseña con límite de tasa y sin filtración de existencia de cuenta.
 */
export async function requestPasswordResetAction(
  email: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const clientIp = await getClientIpFromHeaders()
    const rateLimit = await checkAuthRateLimit(`pwd-reset:${clientIp}`)
    if (!rateLimit.success) {
      return {
        success: false,
        error: 'Demasiados intentos en poco tiempo. Esperá unos minutos e intentá nuevamente.',
      }
    }

    const cleanEmail = (email || '').trim().toLowerCase()
    if (!/^\S+@\S+\.\S+$/.test(cleanEmail)) {
      return { success: false, error: 'Ingresá un correo electrónico válido.' }
    }

    const siteUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://www.cancharclub.com.ar').replace(/\/$/, '')
    const supabase = await createClient()
    const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: `${siteUrl}/auth/callback?next=/auth/reset-password`,
    })

    if (error) {
      console.warn('[requestPasswordResetAction] Supabase notice:', error.message)
    }

    return { success: true }
  } catch (err) {
    console.error('[requestPasswordResetAction] Exception:', err)
    return { success: false, error: 'No pudimos procesar la solicitud en este momento.' }
  }
}

/**
 * Completa el restablecimiento de contraseña usando la sesión activa de recuperación.
 */
export async function completePasswordResetAction(
  newPassword: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const cleanPassword = (newPassword || '').trim()
    const pwdCheck = validatePasswordStrength(cleanPassword)
    if (!pwdCheck.valid) {
      return { success: false, error: pwdCheck.error }
    }

    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return {
        success: false,
        error: 'El enlace de recuperación venció o no es válido. Solicitá uno nuevo.',
      }
    }

    const { error } = await supabase.auth.updateUser({ password: cleanPassword })
    if (error) {
      return { success: false, error: error.message }
    }

    try {
      const serviceClient = await createServiceClient()
      const { data: userData } = await serviceClient.auth.admin.getUserById(user.id)
      const cleanMeta: Record<string, unknown> = { ...(userData?.user?.user_metadata || {}) }
      delete cleanMeta.assigned_password
      delete cleanMeta.initial_password

      const cleanAppMeta: Record<string, unknown> = { ...(userData?.user?.app_metadata || {}) }
      delete cleanAppMeta.assigned_password
      delete cleanAppMeta.initial_password

      await serviceClient.auth.admin.updateUserById(user.id, {
        user_metadata: cleanMeta,
        app_metadata: cleanAppMeta,
      })
    } catch {}

    return { success: true }
  } catch (err) {
    console.error('[completePasswordResetAction] Exception:', err)
    return { success: false, error: 'Error inesperado al restablecer la contraseña.' }
  }
}


