import { DashboardLayoutClient } from '@/components/dashboard/dashboard-layout-client'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { GracePeriodBanner } from '@/components/billing/grace-period-banner'
import { TenantProvider } from '@/hooks/use-tenant-id'
import type { TenantSubscriptionStatus } from '@/types/database'
import { type SaaSPlanId, getPlanByCourtsCount } from '@/config/saas-plans'
import { calculateClubSaaSFee, calculateDaysUntilDueDate } from '@/lib/saas-pricing'
import { verifySuperadminSessionToken } from '@/lib/auth-security'
import { executeTenantAutoDebit, ensureTenantCurrentInvoiceAndAutoDebit } from '@/lib/billing/saas-billing-internal.server'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const autoDebitThrottleMap = new Map<string, number>()

export function invalidateTenantLayoutCache(_key?: string) {
  void _key
  // Caché global de layout deshabilitado por seguridad multi-tenant (los cambios de rol o baja aplican de inmediato)
}

function shouldThrottleAutoDebit(tenantId: string): boolean {
  const last = autoDebitThrottleMap.get(tenantId) || 0
  const now = Date.now()
  if (now - last < 300000) {
    return true
  }
  autoDebitThrottleMap.set(tenantId, now)
  return false
}

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const cookieStore = await cookies()
  const headersList = await headers()
  const currentPath = headersList.get('x-pathname') || ''
  const isExemptRoute = currentPath.startsWith('/dashboard/plan') || currentPath.startsWith('/dashboard/soporte')
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()

  const saSession = cookieStore.get('sa_session')?.value
  const saSecret = process.env.SUPERADMIN_SESSION_SECRET
  const isSuperadminHMAC = Boolean(saSession && saSecret && verifySuperadminSessionToken(saSession, saSecret))
  
  let isSuperadminUser = Boolean(process.env.SUPERADMIN_USER_ID && user?.id === process.env.SUPERADMIN_USER_ID)

  if (!isSuperadminUser && user) {
    const serviceClientCheck = await createServiceClient()
    const { data: userProfile } = await serviceClientCheck
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle()
    if (userProfile?.role === 'SUPERADMIN') {
      isSuperadminUser = true
    }
  }

  // SEGURIDAD CRÍTICA: NUNCA autenticar a Superadmin por una cookie editable por el cliente como demo_user_role
  const isSuperadmin = isSuperadminHMAC || isSuperadminUser

  if (!user && !isSuperadmin) {
    redirect('/auth/login')
  }

  const serviceClient = await createServiceClient()

  let tenantId: string | null = null
  let tenantName = 'Mi Club Deportivo'
  let tenantSlug = 'mi-club'
  let userRole = 'TENANT_ADMIN'
  let userName = 'Dueno del Club'
  let mpConnected = true
  let subscriptionStatus: TenantSubscriptionStatus = 'ACTIVE'
  let planId: SaaSPlanId | undefined = undefined
  let tenantCreatedAt: string | null = null
  let cancellationEffectiveDate: string | null = null
  let isActive = true
  let hasCard = false
  let trialEndsAt: string | null = null
  let trialForfeited = false

  function checkMpConnected(t: { mp_access_token?: string | null }): boolean {
    return Boolean(t.mp_access_token)
  }

  function parseTenantMeta(desc: string | null) {
    if (!desc) return
    try {
      const meta = JSON.parse(desc)
      if (meta.trial_forfeited) {
        trialForfeited = true
      }
      if (meta.cancellation_effective_date) {
        cancellationEffectiveDate = String(meta.cancellation_effective_date)
      }
      if (meta.card_linked) hasCard = true
      if (meta.trial_ends_at) {
        trialEndsAt = String(meta.trial_ends_at)
      }
    } catch {}
  }

  const PLAN_RANK: Record<SaaSPlanId, number> = {
    CHICO_1: 1,
    MEDIANO_2: 2,
    CONSOLIDADO_3_4: 3,
    GRANDE_5_PLUS: 4,
  }

  function getHigherPlan(p1?: SaaSPlanId, p2?: SaaSPlanId): SaaSPlanId | undefined {
    if (!p1) return p2
    if (!p2) return p1
    return (PLAN_RANK[p1] || 0) >= (PLAN_RANK[p2] || 0) ? p1 : p2
  }

  function resolvePlanId(
    planIdField: string | null | undefined, 
    baseSlotsField: number | null | undefined,
    descField: string | null | undefined,
    courtsCount?: number
  ): SaaSPlanId {
    let resolved: SaaSPlanId | undefined = undefined

    // 1. Si tiene plan_id directo en columna tenants
    if (planIdField && ['CHICO_1', 'MEDIANO_2', 'CONSOLIDADO_3_4', 'GRANDE_5_PLUS'].includes(planIdField)) {
      resolved = planIdField as SaaSPlanId
    }

    // 2. Si tiene plan_id en description JSON
    if (!resolved && descField) {
      try {
        const meta = JSON.parse(descField)
        if (meta.plan_id && ['CHICO_1', 'MEDIANO_2', 'CONSOLIDADO_3_4', 'GRANDE_5_PLUS'].includes(meta.plan_id)) {
          resolved = meta.plan_id as SaaSPlanId
        }
      } catch {}
    }

    // 3. Evaluar base_slots_plan
    if (baseSlotsField) {
      const fromSlots: SaaSPlanId = 
        baseSlotsField === 1 ? 'CHICO_1' : 
        baseSlotsField === 2 ? 'MEDIANO_2' : 
        baseSlotsField <= 4 ? 'CONSOLIDADO_3_4' : 
        'GRANDE_5_PLUS'
      resolved = getHigherPlan(resolved, fromSlots)
    }

    // 4. Si el club tiene canchas reales registradas, el plan NUNCA puede ser inferior a las canchas
    if (courtsCount && courtsCount > 0) {
      const fromCourts = getPlanByCourtsCount(courtsCount).id
      resolved = getHigherPlan(resolved, fromCourts)
    }

    return resolved || 'MEDIANO_2'
  }

  function mapSport(s: string): string {
    if (s === 'FUTBOL11' || s === 'FUTBOL_11') return 'Futbol 11'
    if (s === 'FUTBOL7' || s === 'FUTBOL_7') return 'Futbol 7'
    if (s === 'FUTBOL5' || s === 'FUTBOL_5') return 'Futbol 5'
    if (s === 'PADEL') return 'Padel'
    if (s === 'TENIS') return 'Tenis'
    if (s === 'BASQUET' || s === 'BASKET') return 'Basquet'
    return s
  }

  let initialCourtsCount = 0
  let initialSports: string[] = []
  let highestPriceArs = 0
  let hasPriceConfigured = false
  let unpaidInvoiceDueDate: string | null = null
  let unpaidInvoiceId: string | null = null
  let unpaidInvoiceAmount: number | null = null

  const isDevEnv = process.env.NODE_ENV !== 'production'

  if (isSuperadmin) {
    userRole = 'SUPERADMIN'
    userName = (isDevEnv ? cookieStore.get('demo_user_name')?.value : undefined) || 'Superadmin Plataforma'
    const requestedTenantId = cookieStore.get('canchar_tenant_id')?.value || (isDevEnv ? cookieStore.get('demo_tenant_id')?.value : undefined)

    if (requestedTenantId) {
      const [tenantRes, courtsRes, subRes, priceRulesRes, unpaidInvRes] = await Promise.all([
        serviceClient
          .from('tenants')
          .select('id, name, slug, mp_access_token, subscription_status, is_active, base_slots_plan, created_at, description, plan_id')
          .eq('id', requestedTenantId)
          .maybeSingle(),
        serviceClient
          .from('courts')
          .select('id, sport, is_active')
          .eq('tenant_id', requestedTenantId),
        serviceClient
          .from('saas_subscriptions')
          .select('payment_notes, status')
          .eq('tenant_id', requestedTenantId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        serviceClient
          .from('price_rules')
          .select('price_cents, is_active')
          .eq('tenant_id', requestedTenantId),
        serviceClient
          .from('tenant_invoices')
          .select('id, due_date, amount, status')
          .eq('tenant_id', requestedTenantId)
          .in('status', ['UNPAID', 'DRAFT'])
          .order('due_date', { ascending: true })
          .limit(1)
          .maybeSingle(),
      ])

      if (unpaidInvRes?.data) {
        unpaidInvoiceDueDate = unpaidInvRes.data.due_date
        unpaidInvoiceId = unpaidInvRes.data.id
        unpaidInvoiceAmount = Number(unpaidInvRes.data.amount) || null
      }

      const courtsData = courtsRes.data
      if (courtsData && courtsData.length > 0) {
        initialCourtsCount = courtsData.length
        initialSports = Array.from(new Set(courtsData.map(c => c.sport).filter(Boolean))).map(mapSport)
      }

      const st = tenantRes.data
      if (st) {
        tenantId = st.id
        tenantName = st.name || tenantName
        tenantSlug = st.slug || tenantSlug
        mpConnected = checkMpConnected(st)
        if (st.created_at) tenantCreatedAt = st.created_at
        parseTenantMeta(st.description || null)
        if (typeof st.is_active === 'boolean') isActive = st.is_active
        if (st.subscription_status) subscriptionStatus = st.subscription_status
        planId = resolvePlanId(st.plan_id, st.base_slots_plan, st.description, initialCourtsCount)

        // Auto-reparar la base de datos si el plan registrado era inferior
        if (st.id && (st.plan_id !== planId || Number(st.base_slots_plan) < (initialCourtsCount || 1))) {
          void serviceClient
            .from('tenants')
            .update({
              plan_id: planId,
              base_slots_plan: Math.max(Number(st.base_slots_plan) || 1, initialCourtsCount || 1)
            })
            .eq('id', st.id)
        }
      }

      if (priceRulesRes?.data && priceRulesRes.data.length > 0) {
        const activeRules = priceRulesRes.data.filter(r => r.is_active !== false && Number(r.price_cents) > 0)
        if (activeRules.length > 0) {
          const maxCents = Math.max(...activeRules.map(r => Number(r.price_cents) || 0))
          if (maxCents > 0) {
            highestPriceArs = Math.round(maxCents / 100)
            hasPriceConfigured = true
          }
        }
      }

      const subData = subRes.data
      if (subData?.payment_notes && (subData.payment_notes.includes('Tarjeta') || subData.payment_notes.includes('card'))) {
        hasCard = true
      }

            // Cobro automático en segundo plano para que NUNCA bloquee la navegación entre menús
      if (unpaidInvoiceId && hasCard && tenantId && !tenantId.startsWith('demo-') && !shouldThrottleAutoDebit(tenantId)) {
        void executeTenantAutoDebit({
          tenantId,
          invoiceId: unpaidInvoiceId,
        }).catch((autoErr) => {
          console.warn('[Dashboard Layout Background] Error en cobro automático de factura:', autoErr)
        })
      } else if (!unpaidInvoiceId && trialEndsAt && new Date() >= new Date(trialEndsAt) && tenantId && !tenantId.startsWith('demo-') && !shouldThrottleAutoDebit(tenantId)) {
        void ensureTenantCurrentInvoiceAndAutoDebit(tenantId).catch((ensureErr) => {
          console.warn('[Dashboard Layout Background] Error asegurando factura y cobro automático:', ensureErr)
        })
      }
    }
    if (isDevEnv) {
      const simulatedPlan = cookieStore.get('demo_plan_id')?.value as SaaSPlanId | undefined
      if (simulatedPlan && ['CHICO_1', 'MEDIANO_2', 'CONSOLIDADO_3_4', 'GRANDE_5_PLUS'].includes(simulatedPlan)) {
        planId = getHigherPlan(planId, simulatedPlan)
      }
    }
  } else if (user) {
      const { data: profile } = await serviceClient
        .from('profiles')
        .select('role, full_name, tenant_id')
        .eq('id', user.id)
        .maybeSingle()

      const ALLOWED_LAYOUT_ROLES = new Set(['TENANT_ADMIN', 'TENANT_STAFF', 'SUPERADMIN'])
      if (!profile || !profile.role || !ALLOWED_LAYOUT_ROLES.has(profile.role)) {
        if (profile?.role === 'CUSTOMER') {
          redirect('/mis-reservas')
        }
        await supabase.auth.signOut()
        redirect('/auth/login?error=unauthorized')
      }

      if (!profile.tenant_id) {
        console.warn('[SEGURIDAD] Acceso sin club: ' + user.email)
        await supabase.auth.signOut()
        redirect('/auth/login?error=no_club_assigned')
      }

      userRole = profile.role
      userName = profile.full_name || user.email?.split('@')[0] || 'Dueño del Club'

      const [tenantResult, courtsResult, subResult, priceRulesResult, unpaidInvoiceResult] = await Promise.all([
        serviceClient
          .from('tenants')
          .select('id, name, slug, mp_access_token, subscription_status, is_active, base_slots_plan, created_at, description, plan_id')
          .eq('id', profile.tenant_id)
          .maybeSingle(),
        serviceClient
          .from('courts')
          .select('id, sport, is_active')
          .eq('tenant_id', profile.tenant_id),
        serviceClient
          .from('saas_subscriptions')
          .select('payment_notes, status')
          .eq('tenant_id', profile.tenant_id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        serviceClient
          .from('price_rules')
          .select('price_cents, is_active')
          .eq('tenant_id', profile.tenant_id),
        serviceClient
          .from('tenant_invoices')
          .select('id, due_date, amount, status')
          .eq('tenant_id', profile.tenant_id)
          .in('status', ['UNPAID', 'DRAFT'])
          .order('due_date', { ascending: true })
          .limit(1)
          .maybeSingle(),
      ])

      if (unpaidInvoiceResult?.data) {
        unpaidInvoiceDueDate = unpaidInvoiceResult.data.due_date
        unpaidInvoiceId = unpaidInvoiceResult.data.id
        unpaidInvoiceAmount = Number(unpaidInvoiceResult.data.amount) || null
      }

      const courtsData = courtsResult.data
      if (courtsData && courtsData.length > 0) {
        initialCourtsCount = courtsData.length
        initialSports = Array.from(new Set(courtsData.map(c => c.sport).filter(Boolean))).map(mapSport)
      }

      const t = tenantResult.data
      if (!t) {
        console.warn('[SEGURIDAD] Club no encontrado para ' + profile.tenant_id)
        await supabase.auth.signOut()
        redirect('/auth/login?error=club_not_found')
      }

      tenantId = t.id
      tenantName = t.name || tenantName
      tenantSlug = t.slug || tenantSlug
      mpConnected = checkMpConnected(t)
      if (t.created_at) tenantCreatedAt = t.created_at
      parseTenantMeta(t.description || null)
      if (typeof t.is_active === 'boolean') isActive = t.is_active
      if (t.subscription_status) subscriptionStatus = t.subscription_status

      if (t.is_active === false) {
        if (t.subscription_status === 'PAYMENT_PENDING') {
          if (!currentPath.startsWith('/onboarding/tarjeta')) {
            redirect('/onboarding/tarjeta')
          }
        } else if (!isExemptRoute && !currentPath.startsWith('/billing/suspended')) {
          redirect('/billing/suspended')
        }
      }
      planId = resolvePlanId(t.plan_id, t.base_slots_plan, t.description, initialCourtsCount)

      // Auto-reparar la base de datos si el plan registrado era inferior
      const targetSlots = planId === 'GRANDE_5_PLUS'
        ? Math.max(Number(t.base_slots_plan) || 1, initialCourtsCount || 1, 5)
        : Math.max(Number(t.base_slots_plan) || 1, initialCourtsCount || 1)

      if (t.id && (t.plan_id !== planId || Number(t.base_slots_plan) < targetSlots)) {
        void serviceClient
          .from('tenants')
          .update({
            plan_id: planId,
            base_slots_plan: targetSlots
          })
          .eq('id', t.id)
      }

      if (priceRulesResult?.data && priceRulesResult.data.length > 0) {
        const activeRules = priceRulesResult.data.filter(r => r.is_active !== false && Number(r.price_cents) > 0)
        if (activeRules.length > 0) {
          const maxCents = Math.max(...activeRules.map(r => Number(r.price_cents) || 0))
          if (maxCents > 0) {
            highestPriceArs = Math.round(maxCents / 100)
            hasPriceConfigured = true
          }
        }
      }

      const subData = subResult.data
      if (subData?.payment_notes && (subData.payment_notes.includes('Tarjeta') || subData.payment_notes.includes('card'))) {
        hasCard = true
      }
      if (!hasCard && isDevEnv) {
        const cookieHas = cookieStore.get('demo_has_card')?.value === 'true'
        const cookieLast4 = cookieStore.get('demo_card_last4')?.value
        if (cookieHas && cookieLast4) hasCard = true
      }

      // Cobro automático en segundo plano para que NUNCA bloquee la navegación entre menús
      if (unpaidInvoiceId && hasCard && tenantId && !tenantId.startsWith('demo-') && !shouldThrottleAutoDebit(tenantId)) {
        void executeTenantAutoDebit({
          tenantId,
          invoiceId: unpaidInvoiceId,
        }).catch((autoErr) => {
          console.warn('[Dashboard Layout Background] Error en cobro automático de factura:', autoErr)
        })
      } else if (!unpaidInvoiceId && trialEndsAt && new Date() >= new Date(trialEndsAt) && tenantId && !tenantId.startsWith('demo-') && !shouldThrottleAutoDebit(tenantId)) {
        void ensureTenantCurrentInvoiceAndAutoDebit(tenantId).catch((ensureErr) => {
          console.warn('[Dashboard Layout Background] Error asegurando factura y cobro automático:', ensureErr)
        })
      }
  }

  if (!planId) {
    planId = getPlanByCourtsCount(initialCourtsCount || 2).id
  }

  const cookieTrialForfeited = isDevEnv && cookieStore.get('demo_trial_forfeited')?.value === 'true'
  if (cookieTrialForfeited) {
    trialForfeited = true
  }

  if (trialForfeited) {
    trialEndsAt = new Date('2000-01-01T00:00:00.000Z').toISOString()
  } else {
    const cookieTrialEndsAt = isDevEnv ? cookieStore.get('demo_trial_ends_at')?.value : undefined
    if (!trialEndsAt && cookieTrialEndsAt) {
      trialEndsAt = cookieTrialEndsAt
    } else if (!trialEndsAt && tenantCreatedAt) {
      trialEndsAt = new Date(new Date(tenantCreatedAt).getTime() + 15 * 86400000).toISOString()
    }
  }

  const now = new Date()
  const trialEnd = trialEndsAt ? new Date(trialEndsAt) : null
  const isCurrentlyInTrial = trialForfeited ? false : (trialEnd ? (now < trialEnd) : false)
  const trialDaysRemaining = isCurrentlyInTrial && trialEnd ? Math.max(0, Math.ceil((trialEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))) : 0

  // Si no tiene tarjeta pero está dentro de los 15 días de prueba gratis, NO se lo bloquea.
  // Solo se exige tarjeta a administradores del club (TENANT_ADMIN / ADMIN), no a empleados de recepción (TENANT_STAFF).
  // Se exceptúan rutas de gestión de suscripción y soporte (/dashboard/plan, /dashboard/soporte) para permitir regularización o asistencia.
  if (!isSuperadmin && (userRole === 'TENANT_ADMIN' || userRole === 'ADMIN') && tenantId && !hasCard && !isCurrentlyInTrial && !isExemptRoute) {
    redirect('/onboarding/tarjeta')
  }

  if (subscriptionStatus === 'PAUSED' || subscriptionStatus === 'LOCKED') {
    isActive = false
  }

  const effectiveSlotPrice = hasPriceConfigured ? highestPriceArs : 30000
  const pricing = calculateClubSaaSFee(
    Math.max(initialCourtsCount, 1), 
    effectiveSlotPrice, 
    tenantCreatedAt, 
    trialEndsAt, 
    hasPriceConfigured
  )
  const effectiveDueDate = unpaidInvoiceDueDate || cancellationEffectiveDate || pricing.nextDueDate
  const effectiveDueAmount = (unpaidInvoiceAmount && unpaidInvoiceAmount > 0) ? unpaidInvoiceAmount : pricing.monthlyFeeArs
  const daysRemaining = calculateDaysUntilDueDate(effectiveDueDate)
  const isTrial = trialForfeited ? false : Boolean(pricing.isTrial || isCurrentlyInTrial)

  return (
    <DashboardLayoutClient
      tenantId={tenantId}
      tenantName={tenantName}
      tenantSlug={tenantSlug}
      userRole={userRole}
      userName={userName}
      mpConnected={mpConnected}
      planId={planId}
      isActive={isActive}
      hasCard={hasCard}
      courtsCount={initialCourtsCount}
      sports={initialSports}
      dueDate={effectiveDueDate}
      daysRemaining={daysRemaining}
      subscriptionStatus={isTrial ? 'TRIAL' : subscriptionStatus}
      monthlyFeeArs={effectiveDueAmount}
      gracePeriodBanner={
        <GracePeriodBanner
          initialStatus={subscriptionStatus}
          amountArs={effectiveDueAmount}
          dueDate={effectiveDueDate}
          tenantId={tenantId}
          invoiceId={unpaidInvoiceId || undefined}
          hasCard={hasCard}
        />
      }
      isTrial={isTrial}
      trialDaysRemaining={trialForfeited ? 0 : (pricing.trialDaysRemaining ?? trialDaysRemaining)}
      trialDueDate={pricing.nextDueDate}
      trialForfeited={trialForfeited}
    >
      <TenantProvider value={tenantId} role={userRole} planId={planId} slug={tenantSlug}>
        {children}
      </TenantProvider>
    </DashboardLayoutClient>
  )
}
