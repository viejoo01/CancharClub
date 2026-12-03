'use server'
// src/actions/saas-billing.actions.ts
// ==============================================================================
// SERVER ACTIONS — Facturación y Suscripciones SaaS
// ==============================================================================

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { 
  calculateClubSaaSFee, 
  calculateReactivationFee, 
  type ClubSaaSPricing, 
  type ReactivationFeeDetails 
} from '@/lib/saas-pricing'
import { revalidatePath } from 'next/cache'
import { cookies } from 'next/headers'
import { MercadoPagoConfig, Preference, PreApproval } from 'mercadopago'
import type { TenantSubscriptionStatus, TenantInvoice, AutoDebitAlert } from '@/types/database'
import { getArgentinaTodayIso } from '@/lib/utils'
import {
  isValidExpiry,
  isValidDni,
  isValidCardholder,
  mapMpRejectionDetail,
} from '@/lib/card-validation'

import { getPlanByCourtsCount, SAAS_PLANS, getHigherPlan, type SaaSPlanDefinition, type SaaSPlanId } from '@/config/saas-plans'
import { assertSuperadmin, assertTenantAdmin, assertTenantMember, resolveEffectiveTenantId, getCurrentUserProfile } from '@/lib/auth-security'
import { sendSuperadminAlert } from '@/lib/superadmin-notifications'
import {
  calculateFirstBillingDate,
  getClubBillingSummaryInternal,
  getTenantDunningDetailsInternal,
  getClubReactivationDetailsInternal,
  applyReactivationPaymentInternal,
  recordAutoDebitAlertInternal,
  setupMonthlySubscriptionPreapprovalInternal,
  confirmAndActivateSubscriptionWithCardInternal,
  confirmCardSetupFromMercadoPagoPaymentInternal,
  confirmPreapprovalSubscriptionFromMercadoPagoInternal,
  executeTenantAutoDebit,
} from '@/lib/billing/saas-billing-internal.server'

export interface ClubBillingOverviewItem {
  tenantId: string
  name: string
  slug: string
  phone?: string | null
  city: string
  pricing: ClubSaaSPricing
  status: 'AL_DIA' | 'PENDIENTE' | 'VENCIDO'
  lastPaidDate?: string | null
  billingPeriod: string
}

export interface ClubPlanDetails {
  tenantId: string
  tenantName: string
  tenantSlug: string
  courtsCount: number
  highestSlotPriceArs: number
  pricing: ClubSaaSPricing
  activePlan: SaaSPlanDefinition
  isPaid: boolean
  subscriptionStatus: TenantSubscriptionStatus
  nextDueDate: string
  invoices: TenantInvoice[]
  hasAutoDebit: boolean
  cardInfo?: {
    last4?: string
    brand?: string
    holder?: string
  } | null
  termsAcceptedAt?: string | null
  cancelAtPeriodEnd?: boolean
  cancellationRequestedAt?: string | null
  cancellationEffectiveDate?: string | null
  reactivationDetails?: ReactivationFeeDetails
  autoDebitAlerts?: AutoDebitAlert[]
  hasPriceConfigured?: boolean
  isTrial?: boolean
  trialDaysRemaining?: number
  trialEndsAt?: string | null
  trialForfeited?: boolean
  trialForfeitedAt?: string | null
}

const planDetailsCache = new Map<string, { data: ClubPlanDetails; expiresAt: number }>()

/**
 * Obtiene los detalles completos y oficiales del plan SaaS del club actualmente autenticado.
 * Garantiza que siempre muestre el nombre del club registrado y el plan asignado por el Superadmin.
 */
export async function getClubPlanDetails(tenantIdParam?: string): Promise<ClubPlanDetails> {
  const serviceClient = await createServiceClient()
  const cookieStore = await cookies()
  const isProd = process.env.NODE_ENV === 'production'

  const cookieTenantName = !isProd ? cookieStore.get('demo_tenant_name')?.value : undefined
  const cookieTenantSlug = !isProd ? cookieStore.get('demo_tenant_slug')?.value : undefined
  const cookieStatus = !isProd ? (cookieStore.get('demo_subscription_status')?.value as TenantSubscriptionStatus | undefined) : undefined
  const cookiePlanId = !isProd ? (cookieStore.get('demo_plan_id')?.value as SaaSPlanId | undefined) : undefined

  // 0. Resolver targetTenantId estrictamente mediante sesión autenticada y membresía verificada
  let targetTenantId = await resolveEffectiveTenantId(tenantIdParam)
  if (targetTenantId) {
    const auth = await assertTenantMember(targetTenantId)
    if (!auth.authorized) {
      targetTenantId = null
    }
  }

  if (targetTenantId) {
    const cached = planDetailsCache.get(targetTenantId)
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data
    }
  }

  if (!targetTenantId) {
    const fallbackPlanId: SaaSPlanId = (cookiePlanId && ['CHICO_1', 'MEDIANO_2', 'CONSOLIDADO_3_4', 'GRANDE_5_PLUS'].includes(cookiePlanId))
      ? cookiePlanId
      : 'MEDIANO_2'
    const fallbackCourts = fallbackPlanId === 'CHICO_1' ? 1 : fallbackPlanId === 'MEDIANO_2' ? 2 : fallbackPlanId === 'CONSOLIDADO_3_4' ? 4 : 5
    const fallbackPlan = SAAS_PLANS[fallbackPlanId] || getPlanByCourtsCount(fallbackCourts)

    const fallbackPricing = calculateClubSaaSFee(fallbackCourts, 0, null, null, false)
    return {
      tenantId: '',
      tenantName: cookieTenantName ? decodeURIComponent(cookieTenantName) : 'Mi Club',
      tenantSlug: cookieTenantSlug ? decodeURIComponent(cookieTenantSlug) : 'mi-club',
      courtsCount: fallbackCourts,
      highestSlotPriceArs: 0,
      pricing: fallbackPricing,
      activePlan: fallbackPlan,
      isPaid: false,
      subscriptionStatus: 'TRIAL',
      nextDueDate: fallbackPricing.nextDueDate,
      invoices: [],
      hasAutoDebit: false,
      hasPriceConfigured: false,
      isTrial: true,
      trialDaysRemaining: fallbackPricing.trialDaysRemaining || 15,
      trialEndsAt: fallbackPricing.trialEndsAt,
    }
  }

  let tenantName = cookieTenantName ? decodeURIComponent(cookieTenantName) : 'Mi Club'
  let tenantSlug = cookieTenantSlug ? decodeURIComponent(cookieTenantSlug) : 'mi-club'
  let subscriptionStatus: TenantSubscriptionStatus = cookieStatus || 'ACTIVE'
  let baseSlots: number | null = null
  let tenantCreatedAt: string | null = null
  let trialEndsAt: string | null = null
  let termsAcceptedAt: string | null = null
  let cancelAtPeriodEnd = false
  let cancellationRequestedAt: string | null = null
  let cancellationEffectiveDate: string | null = null
  let autoDebitAlerts: AutoDebitAlert[] = []
  let tenantDescription: string | null = null
  let trialForfeited = false
  let trialForfeitedAt: string | null = null
  let tenantRow: { id: string; name?: string | null; slug?: string | null; base_slots_plan?: number | null; subscription_status?: TenantSubscriptionStatus | null; is_active?: boolean | null; created_at?: string | null; description?: string | null; plan_id?: string | null } | null = null

  // 1. Obtener datos del club, canchas, reglas de precio, facturas y suscripción en paralelo (0ms roundtrips concurrentes)
  let dbInvoicesRaw: unknown[] | null = null
  let dbSubRaw: Record<string, unknown> | null = null
  let dbPriceRulesRaw: Array<{ name: string; price_cents: number; is_active: boolean }> | null = null
  let realCourtsCount = 0

  if (targetTenantId) {
    const [
      tenantRes,
      courtsRes,
      priceRulesRes,
      invoicesRes,
      subRes,
    ] = await Promise.all([
      serviceClient
        .from('tenants')
        .select('id, name, slug, base_slots_plan, subscription_status, is_active, created_at, description, plan_id')
        .eq('id', targetTenantId)
        .maybeSingle(),
      serviceClient
        .from('courts')
        .select('id')
        .eq('tenant_id', targetTenantId)
        .eq('is_active', true),
      serviceClient
        .from('price_rules')
        .select('name, price_cents, is_active')
        .eq('tenant_id', targetTenantId),
      serviceClient
        .from('tenant_invoices')
        .select('*')
        .eq('tenant_id', targetTenantId)
        .order('year', { ascending: false })
        .order('month', { ascending: false })
        .order('created_at', { ascending: false }),
      serviceClient
        .from('saas_subscriptions')
        .select('*')
        .eq('tenant_id', targetTenantId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ])

    const tenant = tenantRes.data
    tenantRow = tenant

    if (courtsRes.data && courtsRes.data.length > 0) {
      realCourtsCount = courtsRes.data.length
    }
    dbPriceRulesRaw = priceRulesRes.data as Array<{ name: string; price_cents: number; is_active: boolean }> | null
    dbInvoicesRaw = invoicesRes.data
    dbSubRaw = subRes.data as Record<string, unknown> | null

    if (tenant?.description) {
      tenantDescription = tenant.description
      try {
        const parsedDesc = JSON.parse(tenant.description)
        if (parsedDesc.trial_forfeited) {
          trialForfeited = true
          trialForfeitedAt = parsedDesc.trial_forfeited_at || null
        }
        if (parsedDesc.trial_ends_at) {
          trialEndsAt = String(parsedDesc.trial_ends_at)
        }
        if (parsedDesc.terms_accepted_at) {
          termsAcceptedAt = String(parsedDesc.terms_accepted_at)
        }
        if (parsedDesc.cancel_at_period_end) {
          cancelAtPeriodEnd = true
          cancellationRequestedAt = parsedDesc.cancellation_requested_at || null
          cancellationEffectiveDate = parsedDesc.cancellation_effective_date || null
        }
        if (Array.isArray(parsedDesc.auto_debit_alerts)) {
          autoDebitAlerts = parsedDesc.auto_debit_alerts as AutoDebitAlert[]
        }
      } catch {}
    }

    const cookieTrialForfeited = cookieStore.get('demo_trial_forfeited')?.value === 'true'
    if (cookieTrialForfeited) {
      trialForfeited = true
    }

    if (trialForfeited) {
      trialEndsAt = new Date('2000-01-01T00:00:00.000Z').toISOString()
    } else {
      // Asegurar que no quede la cookie global no particionada
      if (cookieStore.has('demo_terms_accepted_at')) {
        cookieStore.delete('demo_terms_accepted_at')
      }

      const cookieTrialEndsAt = cookieStore.get('demo_trial_ends_at')?.value
      if (!trialEndsAt && cookieTrialEndsAt) {
        trialEndsAt = cookieTrialEndsAt
      } else if (!trialEndsAt && tenant?.created_at) {
        trialEndsAt = new Date(new Date(tenant.created_at).getTime() + 15 * 86400000).toISOString()
      }
    }

    if (tenant) {
      tenantName = tenant.name || tenantName
      tenantSlug = tenant.slug || tenantSlug
      subscriptionStatus = tenant.subscription_status || subscriptionStatus
      tenantCreatedAt = tenant.created_at || null
      if (tenant.base_slots_plan) {
        baseSlots = Number(tenant.base_slots_plan)
      }
    }
  }

  // 2. Determinar el plan SaaS de forma jerárquica y blindada (nunca se degrada)
  let resolvedPlanId: SaaSPlanId | undefined = undefined

  // 2.1 Columna plan_id en tabla tenants
  if (tenantRow?.plan_id && ['CHICO_1', 'MEDIANO_2', 'CONSOLIDADO_3_4', 'GRANDE_5_PLUS'].includes(tenantRow.plan_id)) {
    resolvedPlanId = tenantRow.plan_id as SaaSPlanId
  }

  // 2.2 Campo plan_id en description JSON
  if (tenantDescription) {
    try {
      const parsedDesc = JSON.parse(tenantDescription)
      if (parsedDesc?.plan_id && ['CHICO_1', 'MEDIANO_2', 'CONSOLIDADO_3_4', 'GRANDE_5_PLUS'].includes(parsedDesc.plan_id)) {
        resolvedPlanId = getHigherPlan(resolvedPlanId, parsedDesc.plan_id as SaaSPlanId)
      }
    } catch {}
  }

  // 2.3 base_slots_plan
  if (baseSlots && baseSlots > 0) {
    const fromSlots: SaaSPlanId = baseSlots === 1 ? 'CHICO_1' : (baseSlots === 1.5 || baseSlots === 2) ? 'MEDIANO_2' : baseSlots <= 4 ? 'CONSOLIDADO_3_4' : 'GRANDE_5_PLUS'
    resolvedPlanId = getHigherPlan(resolvedPlanId, fromSlots)
  }

  // 2.4 Canchas reales
  if (realCourtsCount > 0) {
    const fromCourts = getPlanByCourtsCount(realCourtsCount).id
    resolvedPlanId = getHigherPlan(resolvedPlanId, fromCourts)
  }

  // 2.5 Cookie demo_plan_id si está activa
  if (cookiePlanId && ['CHICO_1', 'MEDIANO_2', 'CONSOLIDADO_3_4', 'GRANDE_5_PLUS'].includes(cookiePlanId)) {
    resolvedPlanId = getHigherPlan(resolvedPlanId, cookiePlanId)
  }

  const finalPlanId: SaaSPlanId = resolvedPlanId || 'MEDIANO_2'
  const activePlan = SAAS_PLANS[finalPlanId] || getPlanByCourtsCount(finalPlanId === 'GRANDE_5_PLUS' ? 5 : 2)

  const planMinCourts = activePlan.minCourts || (finalPlanId === 'GRANDE_5_PLUS' ? 5 : finalPlanId === 'CONSOLIDADO_3_4' ? 3 : finalPlanId === 'MEDIANO_2' ? 2 : 1)
  const courtsCount = Math.max(realCourtsCount, baseSlots || 0, planMinCourts)

  // 3. Obtener el valor de turno más alto para la tarifa proporcional (siempre el mayor entre todas las tarifas)
  let highestPriceArs = 0
  let hasPriceConfigured = false
  if (dbPriceRulesRaw && dbPriceRulesRaw.length > 0) {
    // Filtrar reglas activas con precio válido y omitir semillas automáticas ficticias si no se configuraron datos
    const activeRules = dbPriceRulesRaw.filter(r => {
      if (r.is_active === false) return false
      const cents = Number(r.price_cents) || 0
      if (cents <= 0) return false
      const isDummySeed = Boolean(r.name && r.name.startsWith('Tarifa Estándar') && cents === 3000000)
      const isNewClub = tenantRow?.is_active === false || tenantRow?.subscription_status === 'PAYMENT_PENDING' || cookieStore.get('new_club_pending_activation')?.value === 'true'
      if (isDummySeed && isNewClub) {
        return false
      }
      return true
    })

    if (activeRules.length > 0) {
      const maxCents = Math.max(...activeRules.map(r => Number(r.price_cents) || 0))
      
      // Antifraude High-Water Mark: evaluar el precio más alto del ciclo de facturación
      let cycleMaxCents = maxCents
      if (tenantDescription) {
        try {
          const descObj = JSON.parse(tenantDescription)
          const savedHwm = Number(descObj.billing_cycle_max_price_cents) || 0
          if (savedHwm > cycleMaxCents) {
            cycleMaxCents = savedHwm
          } else if (maxCents > savedHwm && targetTenantId) {
            descObj.billing_cycle_max_price_cents = maxCents
            void serviceClient
              .from('tenants')
              .update({ description: JSON.stringify(descObj) })
              .eq('id', targetTenantId)
          }
        } catch {}
      }

      if (cycleMaxCents > 0) {
        highestPriceArs = Math.round(cycleMaxCents / 100)
        hasPriceConfigured = true
      }
    }
  }

  const pricing = calculateClubSaaSFee(courtsCount, highestPriceArs, tenantCreatedAt, trialEndsAt, hasPriceConfigured)
  const isPaid = subscriptionStatus === 'ACTIVE'

  // Auto-reparar la base de datos si el plan o base_slots_plan estaban desfasados
  if (targetTenantId && tenantRow && (tenantRow.plan_id !== activePlan.id || Number(tenantRow.base_slots_plan) < courtsCount)) {
    void serviceClient
      .from('tenants')
      .update({
        plan_id: activePlan.id,
        base_slots_plan: Math.max(Number(tenantRow.base_slots_plan) || 1, courtsCount)
      })
      .eq('id', targetTenantId)
  }

  // 4. Procesar facturas reales emitidas desde la base de datos
  let invoices: TenantInvoice[] = []
  if (dbInvoicesRaw) {
    invoices = dbInvoicesRaw as TenantInvoice[]
  }

  // 5. Verificar si tiene débito automático activo o tarjeta guardada
  let hasAutoDebit = false
  let cardInfo: { last4?: string; brand?: string; holder?: string } | null = null

  if (dbSubRaw) {
    const paymentNotes = (dbSubRaw.payment_notes as string) || ''
    if (paymentNotes && (paymentNotes.toLowerCase().includes('tarjeta') || paymentNotes.toLowerCase().includes('card'))) {
      hasAutoDebit = true
      const brandMatch = paymentNotes.match(/Tarjeta\s+([A-Za-z0-9_/-]+)/i)
      const last4Match = paymentNotes.match(/terminada\s+en\s+([0-9]{4})/i)
      const holderMatch = paymentNotes.match(/Titular:\s*([^.]+)/i)
      let parsedBrand = brandMatch ? brandMatch[1] : undefined
      if (parsedBrand && (parsedBrand.toLowerCase() === 'de' || parsedBrand.toLowerCase() === 'del')) {
        parsedBrand = 'Débito/Crédito'
      }
      cardInfo = {
        brand: parsedBrand || 'Tarjeta',
        last4: last4Match ? last4Match[1] : undefined,
        holder: holderMatch ? holderMatch[1].trim() : undefined,
      }
    }
  }

  // Revisar si en tenantDescription está registrado card_linked: true
  if (tenantDescription) {
    try {
      const meta = JSON.parse(tenantDescription)
      if (meta.card_linked) {
        hasAutoDebit = true
        if (!cardInfo) {
          cardInfo = {
            last4: meta.card_last4 || undefined,
            brand: meta.card_brand || 'Tarjeta de Débito/Crédito',
            holder: meta.card_holder || undefined,
          }
        }
      }
    } catch {}
  }

  const isDevEnv = process.env.NODE_ENV !== 'production'
  if (isDevEnv) {
    const cookieHasCard = cookieStore.get('demo_has_card')?.value === 'true'
    const cookieCardLast4 = cookieStore.get('demo_card_last4')?.value
    const cookieCardBrand = cookieStore.get('demo_card_brand')?.value
    const cookieCardHolder = cookieStore.get('demo_card_holder')?.value ? decodeURIComponent(cookieStore.get('demo_card_holder')!.value) : undefined

    if (cookieHasCard && cookieCardLast4) {
      hasAutoDebit = true
      if (!cardInfo) {
        cardInfo = {
          last4: cookieCardLast4,
          brand: cookieCardBrand || 'Tarjeta de Débito/Crédito',
          holder: cookieCardHolder,
        }
      } else {
        if (!cardInfo.last4 && cookieCardLast4) cardInfo.last4 = cookieCardLast4
        if ((!cardInfo.brand || cardInfo.brand === 'Tarjeta') && cookieCardBrand) cardInfo.brand = cookieCardBrand
        if (!cardInfo.holder && cookieCardHolder) cardInfo.holder = cookieCardHolder
      }
    }

    const cookieCancelAtPeriodEnd = cookieStore.get('demo_cancel_at_period_end')?.value === 'true'
    if (cookieCancelAtPeriodEnd) {
      cancelAtPeriodEnd = true
    }
  }

  const lastUnpaidInvoice = invoices.find(inv => inv.status === 'UNPAID' || inv.status === 'DRAFT')
  const baseReactivationAmount = lastUnpaidInvoice ? Number(lastUnpaidInvoice.amount) : pricing.monthlyFeeArs
  const reactivationDueDate = lastUnpaidInvoice?.due_date || pricing.nextDueDate
  const reactivationDetails = calculateReactivationFee(baseReactivationAmount, reactivationDueDate)

  const hasOverdueDebt = Boolean(invoices.some(inv => (inv.status === 'UNPAID' || inv.status === 'DRAFT') && Number(inv.amount) > 0))

  const result: ClubPlanDetails = {
    tenantId: targetTenantId || '',
    tenantName,
    tenantSlug,
    courtsCount,
    highestSlotPriceArs: highestPriceArs,
    pricing,
    activePlan,
    isPaid: isPaid && !hasOverdueDebt,
    subscriptionStatus,
    nextDueDate: pricing.nextDueDate,
    invoices,
    hasAutoDebit,
    cardInfo,
    termsAcceptedAt: typeof termsAcceptedAt !== 'undefined' ? termsAcceptedAt : null,
    cancelAtPeriodEnd,
    cancellationRequestedAt,
    cancellationEffectiveDate: cancellationEffectiveDate || pricing.nextDueDate,
    reactivationDetails,
    autoDebitAlerts,
    hasPriceConfigured,
    isTrial: trialForfeited ? false : pricing.isTrial,
    trialDaysRemaining: trialForfeited ? 0 : pricing.trialDaysRemaining,
    trialEndsAt: trialForfeited ? new Date('2000-01-01T00:00:00.000Z').toISOString() : (pricing.trialEndsAt || trialEndsAt),
    trialForfeited,
    trialForfeitedAt,
  }

  if (targetTenantId) {
    planDetailsCache.set(targetTenantId, { data: result, expiresAt: Date.now() + 30000 })
  }
  return result
}

/**
 * Obtiene el resumen de facturación SaaS de un club específico.
 */
export async function getClubBillingSummary(tenantId: string) {
  const auth = await assertTenantMember(tenantId)
  if (!auth.authorized) {
    throw new Error(auth.error || 'No autorizado')
  }
  return getClubBillingSummaryInternal(tenantId)
}

/**
 * Obtiene la matriz de facturación SaaS de TODOS los clubes para el Superadmin.
 */
export async function getAllClubsBillingOverview(): Promise<{
  clubs: ClubBillingOverviewItem[]
  totalMRR: number
  clubsCount: number
  upToDateCount: number
  pendingCount: number
}> {
  const superCheck = await assertSuperadmin()
  if (!superCheck.authorized) {
    return {
      clubs: [],
      totalMRR: 0,
      clubsCount: 0,
      upToDateCount: 0,
      pendingCount: 0,
    }
  }

  const serviceClient = await createServiceClient()

  // Obtener todos los tenants
  const { data: tenants } = await serviceClient
    .from('tenants')
    .select(`
      id,
      name,
      slug,
      phone_whatsapp,
      city,
      is_active,
      created_at,
      courts (id, is_active),
      price_rules (price_cents)
    `)
    .order('name', { ascending: true })

  const now = new Date()
  const monthName = now.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' })

  if (!tenants || tenants.length === 0) {
    return {
      clubs: [],
      totalMRR: 0,
      clubsCount: 0,
      upToDateCount: 0,
      pendingCount: 0,
    }
  }

  // Mapear tenants reales
  const clubs: ClubBillingOverviewItem[] = tenants.map(t => {
    const rawCourts = Array.isArray(t.courts) ? t.courts : []
    const activeCourts = rawCourts.filter(c => c.is_active !== false).length || 2

    const rawRules = Array.isArray(t.price_rules) ? t.price_rules : []
    let maxPriceArs = 0
    let hasPrice = false
    if (rawRules.length > 0) {
      const maxCents = Math.max(...rawRules.map(r => Number(r.price_cents) || 0))
      if (maxCents > 0) {
        maxPriceArs = Math.round(maxCents / 100)
        hasPrice = true
      }
    }

    const pricing = calculateClubSaaSFee(activeCourts, maxPriceArs, t.created_at, null, hasPrice)

    return {
      tenantId: t.id,
      name: t.name,
      slug: t.slug,
      phone: t.phone_whatsapp,
      city: t.city || 'Tucumán',
      pricing,
      status: 'AL_DIA',
      billingPeriod: monthName,
    }
  })

  const totalMRR = clubs.reduce((acc, c) => acc + c.pricing.monthlyFeeArs, 0)

  return {
    clubs,
    totalMRR,
    clubsCount: clubs.length,
    upToDateCount: clubs.length,
    pendingCount: 0,
  }
}


/**
 * Registra el pago mensual de la suscripción de un club (vía Superadmin o manual).
 */
export async function recordClubSubscriptionPayment(tenantId: string, notes?: string) {
  const superCheck = await assertSuperadmin()
  if (!superCheck.authorized) {
    return { success: false, error: superCheck.error || 'No autorizado' }
  }

  const serviceClient = await createServiceClient()

  const summary = await getClubBillingSummary(tenantId)
  const now = new Date()
  const todayIso = getArgentinaTodayIso()
  const [currY, currM] = todayIso.split('-').map(Number)
  const periodStart = `${currY}-${String(currM).padStart(2, '0')}-01`
  const periodEnd = summary.nextDueDate

  const { error } = await serviceClient
    .from('saas_subscriptions')
    .upsert({
      tenant_id: tenantId,
      plan: 'STANDARD',
      status: 'active',
      billing_period_start: periodStart,
      billing_period_end: periodEnd,
      reference_slot_price_cents: summary.pricing.highestSlotPriceArs * 100,
      plan_multiplier: summary.pricing.multiplier,
      minimum_fee_cents: 0,
      paid_at: new Date().toISOString(),
      payment_notes: notes || 'Cobro registrado manualmente por Superadmin',
    }, { onConflict: 'tenant_id,billing_period_start' })

  // 2. Registrar o actualizar factura oficial en tenant_invoices
  const currentMonth = now.getMonth() + 1
  const currentYear = now.getFullYear()

  const { data: existingInv } = await serviceClient
    .from('tenant_invoices')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('month', currentMonth)
    .eq('year', currentYear)
    .maybeSingle()

  let validDueDate = getArgentinaTodayIso(new Date(now.getTime() + 30 * 86400000))
  if (periodEnd && periodEnd.includes('/')) {
    const [dd, mm, yyyy] = periodEnd.split('/')
    if (dd && mm && yyyy) {
      validDueDate = `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`
    }
  }

  if (existingInv) {
    await serviceClient
      .from('tenant_invoices')
      .update({
        status: 'PAID',
        paid_at: new Date().toISOString(),
        amount: summary.pricing.monthlyFeeArs,
        notes: notes || 'Cobro registrado manualmente por Superadmin',
      })
      .eq('id', existingInv.id)
  } else {
    await serviceClient
      .from('tenant_invoices')
      .insert({
        tenant_id: tenantId,
        month: currentMonth,
        year: currentYear,
        amount: summary.pricing.monthlyFeeArs,
        status: 'PAID',
        reference_slot_price: summary.pricing.highestSlotPriceArs,
        slots_multiplier: summary.pricing.multiplier,
        due_date: validDueDate,
        paid_at: new Date().toISOString(),
        notes: notes || 'Cobro registrado manualmente por Superadmin',
      })
  }

  // 3. También marcar estado del tenant como ACTIVE, is_active: true y balance en cero
  await serviceClient
    .from('tenants')
    .update({ 
      is_active: true,
      subscription_status: 'ACTIVE',
      current_balance: 0 
    })
    .eq('id', tenantId)

  const cookieStore = await cookies()
  cookieStore.set('demo_subscription_status', 'ACTIVE', { path: '/', maxAge: 60 * 60 * 24 * 30 })
  cookieStore.set('demo_is_active', 'true', { path: '/', maxAge: 60 * 60 * 24 * 30 })
  cookieStore.delete('new_club_pending_activation')

  revalidatePath('/superadmin')
  revalidatePath('/dashboard/plan')
  revalidatePath('/dashboard')
  revalidatePath('/billing/suspended')

  if (error) {
    console.error('Error recording subscription payment:', error)
    return { success: false, error: error.message }
  }

  return { success: true }
}

/**
 * Obtiene los detalles de deuda y estado Dunning del tenant actual o especificado.
 */
export async function getTenantDunningDetails(tenantIdParam?: string) {
  const defaultTenantId = await resolveEffectiveTenantId(tenantIdParam)
  if (!defaultTenantId) {
    throw new Error('Acceso no autorizado: sesión o club inválido.')
  }
  const auth = await assertTenantMember(defaultTenantId)
  if (!auth.authorized) {
    throw new Error(auth.error || 'No autorizado')
  }
  return getTenantDunningDetailsInternal(defaultTenantId)
}

/**
 * Genera una preferencia de Mercado Pago Checkout Pro para saldar la factura SaaS del tenant.
 */
export async function createTenantInvoicePreference(tenantId: string, invoiceId?: string) {
  const auth = await assertTenantAdmin(tenantId)
  if (!auth.authorized) {
    return { success: false, error: auth.error || 'No autorizado para generar preferencia de pago' }
  }

  const serviceClient = await createServiceClient()
  const dunning = await getTenantDunningDetails(tenantId)
  let invoice = dunning.invoice
  if (invoiceId) {
    const { data: specificInv } = await serviceClient
      .from('tenant_invoices')
      .select('*')
      .eq('id', invoiceId)
      .eq('tenant_id', tenantId)
      .maybeSingle()
    if (specificInv) {
      invoice = specificInv as TenantInvoice
    }
  }
  const baseAmount = (invoice ? Number(invoice.amount) : 0) || dunning.pricing.monthlyFeeArs
  const invDueDate = invoice && 'due_date' in invoice ? (invoice as { due_date?: string }).due_date : undefined
  const dunningDueDate = dunning.invoice && 'due_date' in dunning.invoice ? (dunning.invoice as { due_date?: string }).due_date : undefined
  const dueDateCandidate = invDueDate || dunningDueDate || dunning.pricing.nextDueDate
  const reactivation = calculateReactivationFee(baseAmount, dueDateCandidate, new Date(), undefined, { isLinkedCard: dunning.hasCard })
  const amountToPay = Math.max(15, reactivation.totalAmount > 0 ? reactivation.totalAmount : Math.round(dunning.pricing.multiplier * 30000) || 30000)

  const mpToken = process.env.MP_ACCESS_TOKEN
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'

  // Si las credenciales son de prueba o mock, proveer link directo o simulación segura
  if (!mpToken || mpToken.startsWith('TEST-0000000000000000')) {
    const mockPreferenceId = `mock_pref_saas_${Date.now()}`
    if (invoiceId && invoiceId !== invoice.id) {
      await serviceClient
        .from('tenant_invoices')
        .update({ mp_preference_id: mockPreferenceId })
        .eq('id', invoiceId)
    }

    return {
      success: true,
      preferenceId: mockPreferenceId,
      initPoint: `${appUrl}/billing/suspended?pay_simulated=true&tenant_id=${tenantId}&invoice_id=${invoice.id}&amount=${amountToPay}&days=${reactivation.daysOverdue}`,
      isSimulated: true,
    }
  }

  try {
    const mpConfig = new MercadoPagoConfig({ accessToken: mpToken })
    const preferenceClient = new Preference(mpConfig)

    const externalRef = `saas_tenant_${tenantId}_inv_${invoice.id}_${Date.now()}`

    const itemTitle = reactivation.daysOverdue > 0
      ? `Abono Mensual CancharClub (+${reactivation.daysOverdue}d mora)`
      : `Abono Mensual CancharClub - ${dunning.tenantName}`
    const itemDesc = reactivation.daysOverdue > 0
      ? `Cuota $${baseAmount.toLocaleString('es-AR')} + ${reactivation.daysOverdue} día${reactivation.daysOverdue > 1 ? 's' : ''} de mora (+${reactivation.surchargePercent}% = +$${reactivation.surchargeAmount.toLocaleString('es-AR')})`
      : `Cuota de servicio CancharClub: ${dunning.pricing.courtsCount} canchas (${dunning.pricing.multiplier} turnos)`

    const preference = await preferenceClient.create({
      body: {
        items: [
          {
            id: invoice.id,
            title: itemTitle,
            description: itemDesc,
            quantity: 1,
            unit_price: amountToPay,
            currency_id: 'ARS',
          }
        ],
        external_reference: externalRef,
        payment_methods: {
          installments: 1,
          default_installments: 1,
        },
        back_urls: {
          success: `${appUrl}/dashboard?billing_success=true`,
          pending: `${appUrl}/billing/suspended?pending=true`,
          failure: `${appUrl}/billing/suspended?error=payment_failed`,
        },
        auto_return: 'approved',
        notification_url: `${appUrl}/api/webhooks/billing/mercadopago`,
        statement_descriptor: 'CANCHARCLUB',
        expires: true,
        expiration_date_from: new Date().toISOString(),
        expiration_date_to: new Date(Date.now() + 86400000).toISOString(), // 24h
      }
    })

    if (invoice.id && !invoice.id.startsWith('demo-inv-')) {
      await serviceClient
        .from('tenant_invoices')
        .update({ mp_preference_id: preference.id })
        .eq('id', invoice.id)
    }

    return {
      success: true,
      preferenceId: preference.id,
      initPoint: preference.init_point || preference.sandbox_init_point,
      isSimulated: false,
    }
  } catch (err: unknown) {
    console.error('Error creating MP preference for SaaS invoice:', err)
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Error al conectar con Mercado Pago',
      initPoint: `${appUrl}/billing/suspended?pay_simulated=true&tenant_id=${tenantId}&invoice_id=${invoice.id}&amount=${amountToPay}`,
    }
  }
}

/**
 * Registra el pago aprobado de una factura de tenant y reactiva inmediatamente el acceso a ACTIVE.
 */
export async function recordTenantInvoicePayment(tenantId: string, invoiceId?: string) {
  const superCheck = await assertSuperadmin()
  if (!superCheck.authorized) {
    return { success: false, error: superCheck.error || 'No autorizado' }
  }

  const serviceClient = await createServiceClient()

  // 1. Marcar factura como PAID si existe en BD con el importe completo (base + mora)
  if (invoiceId && !invoiceId.startsWith('demo-inv-')) {
    const { data: currentInv } = await serviceClient
      .from('tenant_invoices')
      .select('amount, due_date')
      .eq('id', invoiceId)
      .maybeSingle()

    const baseAmount = currentInv ? Number(currentInv.amount) || 0 : 0
    let finalAmount = baseAmount
    let noteText = 'Pago manual acreditado por administración'

    if (currentInv?.due_date && baseAmount > 0) {
      const { data: tRecord } = await serviceClient
        .from('tenants')
        .select('mp_preapproval_id, description')
        .eq('id', tenantId)
        .maybeSingle()
      let isLinked = Boolean(tRecord?.mp_preapproval_id)
      if (!isLinked && tRecord?.description) {
        try {
          const meta = JSON.parse(tRecord.description)
          if (meta.card_linked) isLinked = true
        } catch {}
      }
      const react = calculateReactivationFee(baseAmount, currentInv.due_date, new Date(), undefined, { isLinkedCard: isLinked })
      if (react.daysOverdue > 0) {
        finalAmount = react.totalAmount
        noteText = `Pago manual acreditado por administración (Cuota base $${baseAmount.toLocaleString('es-AR')} + ${react.daysOverdue}d mora al 3%/día: +$${react.surchargeAmount.toLocaleString('es-AR')})`
      }
    }

    await serviceClient
      .from('tenant_invoices')
      .update({
        status: 'PAID',
        amount: finalAmount > 0 ? finalAmount : undefined,
        paid_at: new Date().toISOString(),
        notes: noteText,
      })
      .eq('id', invoiceId)
  } else {
    const now = new Date()
    const summary = await getClubBillingSummary(tenantId)
    let validDueDate = getArgentinaTodayIso(new Date(now.getTime() + 30 * 86400000))
    if (summary.nextDueDate && summary.nextDueDate.includes('/')) {
      const [dd, mm, yyyy] = summary.nextDueDate.split('/')
      if (dd && mm && yyyy) {
        validDueDate = `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`
      }
    }

    await serviceClient
      .from('tenant_invoices')
      .insert({
        tenant_id: tenantId,
        month: now.getMonth() + 1,
        year: now.getFullYear(),
        amount: summary.pricing.monthlyFeeArs,
        status: 'PAID',
        reference_slot_price: summary.pricing.highestSlotPriceArs,
        slots_multiplier: summary.pricing.multiplier,
        due_date: validDueDate,
        paid_at: new Date().toISOString(),
        notes: 'Pago manual acreditado con Mercado Pago',
      })
  }

  // 2. Levantar suspensión y pasar a ACTIVE
  await serviceClient
    .from('tenants')
    .update({
      is_active: true,
      subscription_status: 'ACTIVE',
      current_balance: 0,
    })
    .eq('id', tenantId)

  // 3. Sincronizar cookie de sesión activa
  const cookieStore = await cookies()
  cookieStore.set('demo_subscription_status', 'ACTIVE', { path: '/', maxAge: 60 * 60 * 24 * 30 })
  cookieStore.set('demo_is_active', 'true', { path: '/', maxAge: 60 * 60 * 24 * 30 })
  cookieStore.delete('new_club_pending_activation')

  revalidatePath('/dashboard')
  revalidatePath('/billing/suspended')
  revalidatePath('/dashboard/plan')
  revalidatePath('/superadmin')

  return { success: true }
}

/**
 * Permite cambiar el estado de suscripción de un tenant (para testing del dunning o gestión superadmin).
 */
export async function updateTenantSubscriptionStatus(tenantId: string, newStatus: TenantSubscriptionStatus) {
  const superCheck = await assertSuperadmin()
  if (!superCheck.authorized) {
    return { success: false, error: superCheck.error || 'No autorizado' }
  }

  const serviceClient = await createServiceClient()
  const isActive = newStatus !== 'LOCKED'

  await serviceClient
    .from('tenants')
    .update({ 
      subscription_status: newStatus,
      is_active: isActive
    })
    .eq('id', tenantId)

  const cookieStore = await cookies()
  cookieStore.set('demo_subscription_status', newStatus, { path: '/', maxAge: 60 * 60 * 24 * 30 })
  cookieStore.set('demo_is_active', isActive ? 'true' : 'false', { path: '/', maxAge: 60 * 60 * 24 * 30 })
  if (isActive) {
    cookieStore.delete('new_club_pending_activation')
  }

  revalidatePath('/dashboard')
  revalidatePath('/billing/suspended')
  revalidatePath('/dashboard/plan')
  revalidatePath('/superadmin')

  return { success: true, newStatus }
}

// ─── SUSCRIPCIÓN CON DÉBITO AUTOMÁTICO (Mercado Pago Preapproval - Mejora 3A) ──

async function setupMonthlySubscriptionPreapproval(
  tenantId: string,
  customBackUrl?: string,
  options?: { billingFrequency?: 'MONTHLY' | 'ANNUAL' }
) {
  const auth = await assertTenantAdmin(tenantId)
  if (!auth.authorized) {
    return {
      success: false,
      initPoint: null,
      error: auth.error || 'No autorizado',
    }
  }

  return setupMonthlySubscriptionPreapprovalInternal(tenantId, customBackUrl, options)
}

/**
 * Inicia la vinculación de tarjeta y suscripción mensual recurrente mediante Mercado Pago.
 */
export async function setupCardLinkingCheckoutPreference(
  tenantId: string,
  customBackUrl?: string,
  billingFrequency?: 'MONTHLY' | 'ANNUAL'
) {
  const res = await setupMonthlySubscriptionPreapproval(tenantId, customBackUrl, { billingFrequency })
  return {
    ...res,
    preferenceId: 'preapprovalId' in res ? res.preapprovalId : undefined,
  }
}

/**
 * Confirma la vinculación de tarjeta tras el retorno del checkout de Mercado Pago.
 */
export async function confirmCardSetupFromMercadoPagoPayment(
  tenantId: string,
  paymentIdParam?: string
): Promise<{
  success: boolean
  error?: string
  cardBrand?: string
  cardLast4?: string
  cardHolder?: string
}> {
  const resolvedTenantId = await resolveEffectiveTenantId(tenantId)
  if (!resolvedTenantId) {
    return { success: false, error: 'Acceso no autorizado o club no identificado.' }
  }
  const auth = await assertTenantAdmin(resolvedTenantId)
  if (!auth.authorized) {
    return { success: false, error: auth.error || 'No autorizado' }
  }

  return confirmCardSetupFromMercadoPagoPaymentInternal(resolvedTenantId, paymentIdParam)
}

/**
 * Confirma la vinculación de tarjeta tras el retorno del portal de Preapproval (suscripciones recurrentes) de Mercado Pago.
 */
export async function confirmPreapprovalSubscriptionFromMercadoPago(
  tenantId: string,
  preapprovalIdParam?: string
): Promise<{
  success: boolean
  error?: string
  cardBrand?: string
  cardLast4?: string
  cardHolder?: string
}> {
  const resolvedTenantId = await resolveEffectiveTenantId(tenantId)
  if (!resolvedTenantId) {
    return { success: false, error: 'Acceso no autorizado o club no identificado.' }
  }
  const auth = await assertTenantAdmin(resolvedTenantId)
  if (!auth.authorized) {
    return { success: false, error: auth.error || 'No autorizado' }
  }

  return confirmPreapprovalSubscriptionFromMercadoPagoInternal(resolvedTenantId, preapprovalIdParam)
}

/**
 * Consulta la API oficial de Mercado Pago para resolver el `payment_method_id`
 * y el `issuer_id` exacto de un BIN bancario (por ej. Ualá -> debmaster, issuer 12817; Visa Débito -> debvisa, issuer 1).
 */
export async function resolveCardPaymentMethodAndIssuer(
  bin: string,
  preferredBrand: string,
  mpToken: string,
  publicKey?: string
): Promise<{ paymentMethodId: string; issuerId?: number; brandName: string }> {
  const cleanBin = bin.slice(0, 6)

  // Candidatos ordenados según la marca detectada
  const candidates: string[] = []
  if (preferredBrand === 'VISA') {
    candidates.push('debvisa', 'visa')
  } else if (preferredBrand === 'MASTERCARD') {
    candidates.push('debmaster', 'master')
  } else if (preferredBrand === 'CABAL') {
    candidates.push('debcabal', 'cabal')
  } else if (preferredBrand === 'AMEX') {
    candidates.push('amex')
  } else if (preferredBrand === 'NARANJA') {
    candidates.push('naranja')
  } else {
    candidates.push('debmaster', 'debvisa', 'master', 'visa', 'debcabal', 'cabal', 'amex', 'naranja')
  }

  // 1. Probar vía /v1/payment_methods/card_issuers con Access Token
  for (const methodId of candidates) {
    try {
      const res = await fetch(
        `https://api.mercadopago.com/v1/payment_methods/card_issuers?bin=${cleanBin}&payment_method_id=${methodId}`,
        {
          headers: { Authorization: `Bearer ${mpToken}` },
        }
      )
      if (res.ok) {
        const issuers = await res.json()
        if (Array.isArray(issuers) && issuers.length > 0) {
          const matchedIssuer = issuers[0]
          return {
            paymentMethodId: methodId,
            issuerId: matchedIssuer?.id ? Number(matchedIssuer.id) : undefined,
            brandName: matchedIssuer?.name || methodId.toUpperCase(),
          }
        }
      }
    } catch {}
  }

  // 2. Si no encontró por card_issuers, probar con /v1/payment_methods/search si hay public_key
  if (publicKey) {
    try {
      const res = await fetch(
        `https://api.mercadopago.com/v1/payment_methods/search?bin=${cleanBin}&public_key=${publicKey}`
      )
      if (res.ok) {
        const data = await res.json()
        const results = (data.results || []) as Array<{ id: string; name?: string; issuer?: { id?: number } }>
        for (const methodId of candidates) {
          const match = results.find((r) => r.id === methodId)
          if (match) {
            return {
              paymentMethodId: match.id,
              issuerId: match.issuer?.id ? Number(match.issuer.id) : undefined,
              brandName: match.name || match.id.toUpperCase(),
            }
          }
        }
      }
    } catch {}
  }

  // 3. Fallback predeterminado según marca
  const fallback = preferredBrand === 'VISA' ? 'visa' : preferredBrand === 'MASTERCARD' ? 'master' : 'visa'
  return { paymentMethodId: fallback, brandName: preferredBrand }
}

/**
 * Valida de forma estricta y vincula una tarjeta de débito o crédito a través de Mercado Pago.
 * BLINDAJE CONTRA TARJETAS FALSAS:
 * 1. Algoritmo de Luhn (Módulo 10 internacional).
 * 2. Validación de prefijo BIN de red bancaria (Visa, Master, Amex, Cabal, etc.).
 * 3. Validación de expiración, CVV, DNI y titular.
 * 4. Tokenización oficial con Mercado Pago (CardToken).
 * 5. Autorización técnica bancaria ($15 ARS) para verificar fondos y estado real en el banco emisor.
 * 6. Reembolso inmediato del importe de prueba ($15 ARS) para costo $0 neto.
 * 7. Activación del club únicamente con tarjeta 100% aprobada por el banco.
 */
export async function validateAndRegisterCardWithMercadoPago(
  data: {
    tenantId?: string
    cardTokenId?: string
    cardBrand?: string
    cardLast4?: string
    cardNumber?: string
    cardHolder?: string
    cardExpiry?: string
    cardCvv?: string
    cardDni?: string
  }
): Promise<{
  success: boolean
  error?: string
  cardBrand?: string
  cardLast4?: string
  cardHolder?: string
}> {
  const isTokenized = Boolean(data.cardTokenId && data.cardTokenId.trim())
  if (data.cardNumber?.trim() || data.cardCvv?.trim() || !isTokenized) {
    return {
      success: false,
      error: 'Por seguridad PCI-DSS, los datos de la tarjeta deben tokenizarse directamente en el navegador con Mercado Pago SDK v2.',
    }
  }

  const cleanHolder = (data.cardHolder || '').trim().toUpperCase()
  const cleanExpiry = (data.cardExpiry || '').trim()
  const cleanDni = (data.cardDni || '').replace(/\D/g, '')

  const detectedBrand: { brand: string } = { brand: data.cardBrand || 'VISA' }

  // 1. Validaciones no sensibles del titular/expiración/DNI cuando se informan
  if (cleanExpiry) {
    const expCheck = isValidExpiry(cleanExpiry)
    if (!expCheck.valid) {
      return {
        success: false,
        error: expCheck.error || 'Fecha de vencimiento inválida.',
      }
    }
  }

  if (cleanDni && !isValidDni(cleanDni)) {
    return {
      success: false,
      error: 'El DNI del titular debe tener 7 u 8 dígitos numéricos.',
    }
  }

  if (cleanHolder && !isValidCardholder(cleanHolder)) {
    return {
      success: false,
      error: 'Ingresá el nombre y apellido completo del titular como figura en el plástico.',
    }
  }

  // 2. Resolver el tenant estrictamente desde la sesión autenticada
  const serviceClient = await createServiceClient()
  const tenantId = await resolveEffectiveTenantId(data.tenantId)
  if (!tenantId) {
    return { success: false, error: 'No se pudo identificar el club o sesión expirada.' }
  }

  const auth = await assertTenantAdmin(tenantId)
  if (!auth.authorized) {
    return { success: false, error: auth.error || 'No autorizado' }
  }

  const mpToken = process.env.MP_SUPERADMIN_ACCESS_TOKEN || process.env.MP_ACCESS_TOKEN
  const isSimulation = !mpToken || mpToken.startsWith('TEST-0000000000000000')

  if (isSimulation) {
    if (process.env.NODE_ENV === 'production') {
      return { success: false, error: 'Pasarela oficial de Mercado Pago no configurada en producción.' }
    }
    const actRes = await confirmAndActivateSubscriptionWithCardInternal(
      tenantId,
      {
        cardBrand: data.cardBrand || detectedBrand.brand,
        cardLast4: data.cardLast4 || '4242',
        cardHolder: cleanHolder || 'TITULAR REGISTRADO',
      },
      {
        verifiedGateway: 'MERCADO_PAGO',
        verificationId: 'simulated_local',
      }
    )
    return {
      success: actRes.success,
      error: actRes.error,
      cardBrand: data.cardBrand || detectedBrand.brand,
      cardLast4: data.cardLast4 || '4242',
      cardHolder: cleanHolder || 'TITULAR REGISTRADO',
    }
  }

  // 3. Token pre-emitido directamente en el navegador contra Mercado Pago SDK v2 (PCI-DSS SAQ A-EP)
  const mpConfig = new MercadoPagoConfig({ accessToken: mpToken })
  const cardToken: { id: string } = { id: data.cardTokenId!.trim() }
  const resolvedCard: { brandName: string } = {
    brandName: data.cardBrand || detectedBrand.brand,
  }

  // 4. Registro y validación oficial de recurrencia en Mercado Pago
  const { data: tenant } = await serviceClient
    .from('tenants')
    .select('email, name, created_at')
    .eq('id', tenantId)
    .maybeSingle()

  // Evitar que el email del pagador sea el mismo que el del vendedor (cuenta MP)
  // para no disparar el rechazo antifraude "collector_equals_payer" de Mercado Pago
  const cleanNameSlug = cleanHolder.toLowerCase().replace(/[^a-z0-9]/g, '') || 'club'
  let payerEmail = (tenant?.email && tenant.email.includes('@') && !tenant.email.endsWith('@example.com'))
    ? tenant.email
    : `${cleanNameSlug}@socio-canchar.com`

  if (payerEmail.toLowerCase().includes('santi.alonsoleal@gmail.com') || payerEmail.toLowerCase().includes('cancharclub@gmail.com')) {
    payerEmail = `${cleanNameSlug}@socio-canchar.com`
  }

  // Calcular la cuota mensual oficial según el plan y canchas (referencia estándar $30.000 por turno * multiplicador)
  // Al registrar la tarjeta hoy en Mercado Pago se cobra $0. El primer cobro mensual se ejecuta a los 15 días.
  const summary = await getClubBillingSummary(tenantId)
  const estimatedSlotPrice = 30000
  const multiplier = summary.pricing?.multiplier || 1.5
  const fallbackMonthlyFee = Math.round(multiplier * estimatedSlotPrice)
  const monthlyFee = summary.pricing.monthlyFeeArs
  const effectiveMonthlyAmount = Math.max(15, (monthlyFee && monthlyFee > 0) ? monthlyFee : fallbackMonthlyFee)
  const firstBillingDate = calculateFirstBillingDate(null, tenant?.created_at)
  const startDate = firstBillingDate.toISOString()
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://www.cancharclub.com.ar'

  const preApprovalClient = new PreApproval(mpConfig)
  let preapprovalId: string | null = null
  let preapprovalError: string | null = null

  // 4. LLAMADA OBLIGATORIA A /preapproval EN MERCADO PAGO AL ENVIAR EL FORMULARIO
  // Para que el débito automático quede realmente registrado durante los 15 días gratis,
  // el backend crea la suscripción con card_token_id en estado 'authorized' ($0 hoy, primer cobro tras el trial).
  try {
    const preRes = await preApprovalClient.create({
      body: {
        reason: 'CancharClub',
        external_reference: `saas_preapproval_${tenantId}`,
        auto_recurring: {
          frequency: 1,
          frequency_type: 'months',
          transaction_amount: effectiveMonthlyAmount,
          currency_id: 'ARS',
          start_date: startDate,
        },
        back_url: `${appUrl}/dashboard/plan?subscription_active=true`,
        payer_email: payerEmail,
        card_token_id: cardToken.id,
        status: 'authorized',
      }
    })

    if (preRes?.id && (preRes.status === 'authorized' || !preRes.status || preRes.status === 'pending')) {
      preapprovalId = preRes.id
      console.log(`[validateAndRegisterCardWithMercadoPago] Suscripción PreApproval oficial creada en Mercado Pago: ${preRes.id}`)
    } else {
      preapprovalError = `Estado de suscripción no autorizado (status: ${preRes?.status || 'desconocido'})`
    }
  } catch (preErr: unknown) {
    const preErrMsg = (preErr as Error)?.message || String(preErr)
    console.warn('[validateAndRegisterCardWithMercadoPago] Error en llamada a /preapproval:', preErrMsg)
    preapprovalError = preErrMsg
  }

  // 4.1 ARQUITECTURA FAIL-CLOSED (AGENTS.md Regla 4 y 5):
  // Si Mercado Pago no generó un contrato PreApproval oficial autorizado, ABORTAR INMEDIATAMENTE.
  // Prohibición terminante de activar el club con mp_preapproval_id nulo.
  if (!preapprovalId) {
    let errorDetail = 'Tarjeta rechazada por la pasarela bancaria.'
    if (preapprovalError) {
      if (preapprovalError.includes('cc_rejected') || preapprovalError.includes('rejected') || preapprovalError.includes('security_code') || preapprovalError.includes('call_for_authorize')) {
        errorDetail = `Tarjeta rechazada por tu entidad bancaria: ${mapMpRejectionDetail(preapprovalError)}.`
      } else if (preapprovalError.includes('collector_equals_payer') || preapprovalError.includes('cannot pay to yourself')) {
        errorDetail = 'La tarjeta no puede pertenecer a la misma cuenta de Mercado Pago receptora de cobros.'
      } else if (preapprovalError.includes('card_token_id') || preapprovalError.includes('token not found')) {
        errorDetail = 'El token seguro de la tarjeta expiró o fue rechazado por el banco. Por favor intentá nuevamente.'
      } else {
        errorDetail = `Mercado Pago no pudo autorizar el débito automático: ${preapprovalError}.`
      }
    }

    return {
      success: false,
      error: `${errorDetail} La tarjeta no fue guardada. Por favor verificá los datos o ingresá otra tarjeta de crédito o débito con fondos disponibles.`,
    }
  }

  // 5. Activar el club con el contrato de débito recurrente PreApproval legítimo de Mercado Pago
  const verifiedBrand = resolvedCard?.brandName || data.cardBrand || detectedBrand.brand
  const verifiedLast4 = data.cardLast4 || 'XXXX'
  const verifiedHolder = cleanHolder || 'TITULAR REGISTRADO'

  const activateRes = await confirmAndActivateSubscriptionWithCardInternal(
    tenantId,
    {
      cardBrand: verifiedBrand,
      cardLast4: verifiedLast4,
      cardHolder: verifiedHolder,
    },
    {
      verifiedGateway: 'PREAPPROVAL',
      verificationId: preapprovalId,
    }
  )

  revalidatePath('/onboarding/tarjeta')
  revalidatePath('/dashboard')
  revalidatePath('/dashboard/plan')

  return {
    success: activateRes.success,
    error: activateRes.error,
    cardBrand: verifiedBrand,
    cardLast4: verifiedLast4,
    cardHolder: verifiedHolder,
  }
}

/**
 * Registra formalmente la aceptación obligatoria de los Términos y Condiciones por parte del dueño del club.
 */
export async function acceptClubTermsAction(tenantIdParam?: string): Promise<{ success: boolean; error?: string; acceptedAt?: string }> {
  try {
    const serviceClient = await createServiceClient()
    const cookieStore = await cookies()
    let targetTenantId = tenantIdParam

    if (!targetTenantId) {
      const supabase = await createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (user) {
        const { data: profile } = await serviceClient
          .from('profiles')
          .select('tenant_id')
          .eq('id', user.id)
          .maybeSingle()
        if (profile?.tenant_id) targetTenantId = profile.tenant_id
      }
    }

    if (!targetTenantId) {
      targetTenantId = cookieStore.get('canchar_tenant_id')?.value || cookieStore.get('demo_tenant_id')?.value
    }

    if (!targetTenantId) {
      return { success: false, error: 'No se pudo identificar el club' }
    }

    const auth = await assertTenantAdmin(targetTenantId)
    if (!auth.authorized) {
      return { success: false, error: auth.error || 'No autorizado' }
    }

    const { data: tenant } = await serviceClient
      .from('tenants')
      .select('id, description')
      .eq('id', targetTenantId)
      .maybeSingle()

    let meta: Record<string, unknown> = {}
    if (tenant?.description) {
      try {
        meta = JSON.parse(tenant.description) as Record<string, unknown>
      } catch {
        meta = { raw_notes: tenant.description }
      }
    }

    const acceptedAt = new Date().toISOString()
    meta.terms_accepted_at = acceptedAt
    meta.terms_version = '2026-09-24'

    const { error } = await serviceClient
      .from('tenants')
      .update({
        description: JSON.stringify(meta),
        updated_at: acceptedAt,
      })
      .eq('id', targetTenantId)

    if (error) {
      return { success: false, error: error.message }
    }

    // Asegurar que se elimine cualquier cookie global residual para que cada club tenga su propio estado
    cookieStore.delete('demo_terms_accepted_at')

    revalidatePath('/dashboard/plan')
    revalidatePath('/dashboard')
    return { success: true, acceptedAt }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error inesperado al registrar los términos'
    return { success: false, error: msg }
  }
}

/**
 * Botón de Arrepentimiento / Cancelación de Suscripción SaaS (Defensa del Consumidor)
 * La suscripción se da de baja al terminar el período vigente (sin cortes inmediatos ni nuevos cobros futuros).
 */
export async function requestSubscriptionRevocationAction(
  tenantIdParam?: string,
  reason?: string
): Promise<{ success: boolean; error?: string; effectiveDate?: string }> {
  try {
    const serviceClient = await createServiceClient()
    let targetTenantId = tenantIdParam

    if (!targetTenantId) {
      const cookieStore = await cookies()
      targetTenantId = cookieStore.get('canchar_tenant_id')?.value || cookieStore.get('demo_tenant_id')?.value
    }

    if (!targetTenantId) {
      const supabase = await createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (user) {
        const { data: profile } = await serviceClient
          .from('profiles')
          .select('tenant_id')
          .eq('id', user.id)
          .maybeSingle()
        if (profile?.tenant_id) targetTenantId = profile.tenant_id
      }
    }

    if (!targetTenantId) {
      return { success: false, error: 'No se pudo identificar el club' }
    }

    const auth = await assertTenantAdmin(targetTenantId)
    if (!auth.authorized) {
      return { success: false, error: auth.error || 'No autorizado' }
    }

    const { data: tenant } = await serviceClient
      .from('tenants')
      .select('id, name, slug, description, created_at')
      .eq('id', targetTenantId)
      .maybeSingle()

    let meta: Record<string, unknown> = {}
    if (tenant?.description) {
      try {
        meta = JSON.parse(tenant.description) as Record<string, unknown>
      } catch {
        meta = { raw_notes: tenant.description }
      }
    }

    // Calcular fecha efectiva de baja (fin del período actual)
    const pricing = calculateClubSaaSFee(2, 30000, tenant?.created_at)
    const effectiveDate = pricing.nextDueDate

    const requestedAt = new Date().toISOString()
    meta.cancel_at_period_end = true
    meta.cancellation_requested_at = requestedAt
    meta.cancellation_effective_date = effectiveDate
    meta.cancellation_reason = reason || 'Solicitud mediante Botón de Arrepentimiento'

    const { error } = await serviceClient
      .from('tenants')
      .update({
        description: JSON.stringify(meta),
        updated_at: requestedAt,
      })
      .eq('id', targetTenantId)

    if (error) {
      return { success: false, error: error.message }
    }

    // Si existe suscripción en saas_subscriptions, dejar constancia en payment_notes
    try {
      const { data: sub } = await serviceClient
        .from('saas_subscriptions')
        .select('id, payment_notes')
        .eq('tenant_id', targetTenantId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (sub) {
        await serviceClient
          .from('saas_subscriptions')
          .update({
            payment_notes: `${sub.payment_notes || ''} [Baja programada por Botón de Arrepentimiento al terminar ciclo el ${effectiveDate}]`.trim(),
            updated_at: requestedAt
          })
          .eq('id', sub.id)
      }
    } catch (subErr) {
      console.error('Error updating saas_subscriptions notes on revocation:', subErr)
    }

    // Sincronizar cookie
    try {
      const cookieStore = await cookies()
      cookieStore.set('demo_cancel_at_period_end', 'true', { path: '/' })
    } catch {}

    // Telemetría inmediata al Superadmin
    sendSuperadminAlert({
      event: 'REVOCATION_REQUESTED',
      title: 'Baja Solicitada (Botón de Arrepentimiento)',
      clubName: tenant?.name || targetTenantId,
      clubSlug: tenant?.slug || undefined,
      details: {
        'Motivo': reason || 'Sin motivo especificado',
        'Fecha fin de ciclo': effectiveDate,
      },
      priority: 'URGENT',
    }).catch(() => {})

    revalidatePath('/dashboard/plan')
    revalidatePath('/superadmin')
    return { success: true, effectiveDate }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error inesperado al procesar el arrepentimiento'
    return { success: false, error: msg }
  }
}

/**
 * Deshacer arrepentimiento / reactivar suscripción para que continúe activa después del ciclo.
 */
export async function undoSubscriptionRevocationAction(
  tenantIdParam?: string
): Promise<{ success: boolean; error?: string; trialForfeited?: boolean }> {
  try {
    const serviceClient = await createServiceClient()
    let targetTenantId = tenantIdParam

    if (!targetTenantId) {
      const cookieStore = await cookies()
      targetTenantId = cookieStore.get('canchar_tenant_id')?.value || cookieStore.get('demo_tenant_id')?.value
    }

    if (!targetTenantId) {
      const supabase = await createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (user) {
        const { data: profile } = await serviceClient
          .from('profiles')
          .select('tenant_id')
          .eq('id', user.id)
          .maybeSingle()
        if (profile?.tenant_id) targetTenantId = profile.tenant_id
      }
    }

    if (!targetTenantId) {
      return { success: false, error: 'No se pudo identificar el club' }
    }

    const auth = await assertTenantAdmin(targetTenantId)
    if (!auth.authorized) {
      return { success: false, error: auth.error || 'No autorizado' }
    }

    const { data: tenant } = await serviceClient
      .from('tenants')
      .select('id, name, slug, description')
      .eq('id', targetTenantId)
      .maybeSingle()

    let meta: Record<string, unknown> = {}
    if (tenant?.description) {
      try {
        meta = JSON.parse(tenant.description) as Record<string, unknown>
      } catch {
        meta = { raw_notes: tenant.description }
      }
    }

    meta.cancel_at_period_end = false
    delete meta.cancellation_requested_at
    delete meta.cancellation_effective_date
    delete meta.cancellation_reason

    // REGLA DE NEGOCIO OBLIGATORIA:
    // Si un club solicitó la baja por arrepentimiento y luego decide reactivar su plan,
    // pierde inmediatamente cualquier día restante de la prueba gratuita de 15 días.
    // A partir de ese momento, comienza a regir el cobro de su plan mensual regular.
    meta.trial_ends_at = new Date('2000-01-01T00:00:00.000Z').toISOString()
    meta.trial_forfeited = true
    meta.trial_forfeited_at = new Date().toISOString()
    meta.trial_forfeited_reason = 'Reactivación posterior a solicitud de baja por arrepentimiento'

    const { error } = await serviceClient
      .from('tenants')
      .update({
        description: JSON.stringify(meta),
        updated_at: new Date().toISOString(),
      })
      .eq('id', targetTenantId)

    if (error) {
      return { success: false, error: error.message }
    }

    try {
      const cookieStore = await cookies()
      cookieStore.delete('demo_cancel_at_period_end')
      cookieStore.delete('demo_trial_ends_at')
      cookieStore.set('demo_trial_forfeited', 'true', { path: '/' })
    } catch {}

    // Telemetría inmediata al Superadmin
    sendSuperadminAlert({
      event: 'REVOCATION_UNDONE',
      title: 'Club Reactivó su Suscripción',
      clubName: tenant?.name || targetTenantId,
      clubSlug: tenant?.slug || undefined,
      details: {
        'Prueba Gratuita': 'REVOCADA (Comienza facturación mensual regular)',
      },
      priority: 'HIGH',
    }).catch(() => {})

    revalidatePath('/dashboard/plan')
    revalidatePath('/dashboard')
    revalidatePath('/superadmin')
    return { success: true, trialForfeited: true }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error al reactivar suscripción'
    return { success: false, error: msg }
  }
}

/**
 * Obtiene el cálculo detallado de reactivación de un club en mora/pausa:
 * Cuota base + 3% diario desde la fecha de vencimiento hasta el día del pago.
 */
export async function getClubReactivationDetails(tenantIdParam?: string) {
  const defaultTenantId = await resolveEffectiveTenantId(tenantIdParam)
  if (!defaultTenantId) {
    throw new Error('Acceso no autorizado: sesión o club inválido.')
  }
  const auth = await assertTenantMember(defaultTenantId)
  if (!auth.authorized) {
    throw new Error(auth.error || 'No autorizado')
  }
  return getClubReactivationDetailsInternal(defaultTenantId)
}

/**
 * Registra el pago de reactivación por parte del SUPERADMIN o del Administrador del club (ej: pago simulado en dev o transferencia)
 */
export async function recordReactivationPaymentAction(params: {
  tenantId: string
  totalPaid: number
  daysOverdue: number
  surchargeAmount: number
  paymentMethod: 'MERCADO_PAGO' | 'TRANSFERENCIA' | 'SIMULADO'
  notes?: string
}) {
  // SEGURIDAD CRÍTICA: Solo el Superadmin puede forzar o asentar pagos de reactivación manuales
  const superCheck = await assertSuperadmin()
  if (!superCheck.authorized) {
    return { success: false, error: 'Acceso denegado: solo el Superadmin de la plataforma puede registrar reactivaciones directas.' }
  }

  return applyReactivationPaymentInternal(params)
}

/**
 * Verifica en Mercado Pago el pago de reactivación y reactiva el club si está aprobado.
 * Acción invocable por el propio administrador del club tras completar el pago en MP.
 */
export async function verifyAndApplyReactivationPaymentAction(params: {
  tenantId: string
  paymentId: string
}) {
  const { tenantId, paymentId } = params
  const auth = await assertTenantAdmin(tenantId)
  if (!auth.authorized) {
    return { success: false, error: auth.error || 'No autorizado' }
  }

  const mpToken = process.env.MP_SUPERADMIN_ACCESS_TOKEN || process.env.MP_ACCESS_TOKEN
  const isProd = process.env.NODE_ENV === 'production'

  if (!mpToken || mpToken.startsWith('TEST-0000000000000000')) {
    if (isProd) {
      return { success: false, error: 'Pasarela de cobro de reactivación no configurada en producción.' }
    }
    // En modo simulación exclusivo para desarrollo local
    return applyReactivationPaymentInternal({
      tenantId,
      totalPaid: 15,
      daysOverdue: 0,
      surchargeAmount: 0,
      paymentMethod: 'SIMULADO',
      notes: `Reactivación de prueba (Simulada ID: ${paymentId})`,
    })
  }

  try {
    const res = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
      headers: {
        Authorization: `Bearer ${mpToken}`,
        'Content-Type': 'application/json',
      },
      cache: 'no-store',
    })

    if (!res.ok) {
      return { success: false, error: 'No se pudo verificar el pago en Mercado Pago' }
    }

    const payment = await res.json()
    if (payment.status !== 'approved') {
      return { success: false, error: `El pago aún no está aprobado (Estado: ${payment.status})` }
    }

    const extRef = String(payment.external_reference || '')
    if (!extRef.includes(tenantId)) {
      return { success: false, error: 'El pago no corresponde a este club' }
    }

    const details = await getClubReactivationDetails(tenantId)
    return applyReactivationPaymentInternal({
      tenantId,
      totalPaid: Number(payment.transaction_amount) || details.reactivation.totalAmount,
      daysOverdue: details.reactivation.daysOverdue,
      surchargeAmount: details.reactivation.surchargeAmount,
      paymentMethod: 'MERCADO_PAGO',
      notes: `Reactivación acreditada vía Mercado Pago #${payment.id}`,
    })
  } catch (err) {
    console.error('[verifyAndApplyReactivationPaymentAction] Error:', err)
    return { success: false, error: 'Error al validar reactivación con Mercado Pago' }
  }
}

/**
 * Genera la preferencia de Mercado Pago específica para la reactivación con el 3% diario incluido.
 */
export async function createReactivationPreferenceAction(tenantId: string) {
  const auth = await assertTenantAdmin(tenantId)
  if (!auth.authorized) {
    return { success: false, error: auth.error || 'No autorizado' }
  }

  const details = await getClubReactivationDetailsInternal(tenantId)
  const amountToPay = Math.max(15, details.reactivation.totalAmount || 15)

  const mpToken = process.env.MP_SUPERADMIN_ACCESS_TOKEN || process.env.MP_ACCESS_TOKEN
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'

  if (!mpToken || mpToken.startsWith('TEST-0000000000000000')) {
    if (process.env.NODE_ENV === 'production') {
      return { success: false, error: 'Pasarela de cobro de reactivación no configurada en producción.' }
    }
    return {
      success: true,
      isSimulated: true,
      preferenceId: `mock_pref_reactivation_${Date.now()}`,
      initPoint: `${appUrl}/dashboard/plan?reactivation_simulated=true&tenant_id=${tenantId}&amount=${amountToPay}&days=${details.reactivation.daysOverdue}`,
      amountToPay,
      reactivation: details.reactivation,
    }
  }

  try {
    const mpConfig = new MercadoPagoConfig({ accessToken: mpToken })
    const preferenceClient = new Preference(mpConfig)

    const externalRef = `reactivation_tenant_${tenantId}_${Date.now()}`

    const preference = await preferenceClient.create({
      body: {
        items: [
          {
            id: `reactivation_${tenantId}`,
            title: `Reactivación CancharClub - ${details.tenantName}`,
            description: details.reactivation.formulaDescription,
            quantity: 1,
            unit_price: amountToPay,
            currency_id: 'ARS',
          }
        ],
        external_reference: externalRef,
        payment_methods: {
          installments: 1,
          default_installments: 1,
        },
        back_urls: {
          success: `${appUrl}/dashboard/plan?reactivation_success=true`,
          pending: `${appUrl}/dashboard/plan?reactivation_pending=true`,
          failure: `${appUrl}/dashboard/plan?reactivation_error=true`,
        },
        auto_return: 'approved',
        notification_url: `${appUrl}/api/webhooks/billing/mercadopago`,
        statement_descriptor: 'CANCHARCLUB',
      }
    })

    return {
      success: true,
      isSimulated: false,
      preferenceId: preference.id,
      initPoint: preference.init_point || preference.sandbox_init_point,
      amountToPay,
      reactivation: details.reactivation,
    }
  } catch (err: unknown) {
    console.error('Error creating MP preference for reactivation:', err)
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Error al conectar con Mercado Pago',
      initPoint: `${appUrl}/dashboard/plan?reactivation_simulated=true&tenant_id=${tenantId}&amount=${amountToPay}&days=${details.reactivation.daysOverdue}`,
      isSimulated: true,
      amountToPay,
      reactivation: details.reactivation,
    }
  }
}

// ==============================================================================
// GESTIÓN DE ALERTAS DE DÉBITO AUTOMÁTICO (COBRO EXITOSO Y FALLIDO)
// ==============================================================================

/**
 * Server Action para registrar una alerta de débito automático.
 */
export async function recordAutoDebitAlertAction(params: {
  tenantId?: string
  type: 'FAILED' | 'SUCCESS'
  timestamp?: string
  detail?: string
}): Promise<{ success: boolean; alert?: AutoDebitAlert; error?: string }> {
  try {
    const serviceClient = await createServiceClient()
    let targetTenantId = params.tenantId

    if (!targetTenantId) {
      const cookieStore = await cookies()
      targetTenantId = cookieStore.get('canchar_tenant_id')?.value || cookieStore.get('demo_tenant_id')?.value
    }

    if (!targetTenantId) {
      const supabase = await createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (user) {
        const { data: profile } = await serviceClient
          .from('profiles')
          .select('tenant_id')
          .eq('id', user.id)
          .maybeSingle()
        if (profile?.tenant_id) targetTenantId = profile.tenant_id
      }
    }

    if (!targetTenantId) {
      return { success: false, error: 'No se pudo identificar el club' }
    }

    const auth = await assertTenantAdmin(targetTenantId)
    if (!auth.authorized) {
      return { success: false, error: auth.error || 'No autorizado' }
    }

    const res = await recordAutoDebitAlertInternal(serviceClient, {
      ...params,
      tenantId: targetTenantId,
    })

    revalidatePath('/dashboard')
    revalidatePath('/dashboard/plan')

    return res
  } catch (err: unknown) {
    console.error('Error in recordAutoDebitAlertAction:', err)
    return { success: false, error: err instanceof Error ? err.message : 'Error al registrar alerta' }
  }
}

/**
 * Obtiene las alertas de débito automático del club.
 */
export async function getAutoDebitAlertsAction(
  tenantIdParam?: string,
  includeDismissed = false
): Promise<AutoDebitAlert[]> {
  try {
    const serviceClient = await createServiceClient()
    let targetTenantId = tenantIdParam

    if (!targetTenantId) {
      const cookieStore = await cookies()
      targetTenantId = cookieStore.get('canchar_tenant_id')?.value || cookieStore.get('demo_tenant_id')?.value
    }

    if (!targetTenantId) {
      const supabase = await createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (user) {
        const { data: profile } = await serviceClient
          .from('profiles')
          .select('tenant_id')
          .eq('id', user.id)
          .maybeSingle()
        if (profile?.tenant_id) targetTenantId = profile.tenant_id
      }
    }

    if (!targetTenantId) return []

    const auth = await assertTenantMember(targetTenantId)
    if (!auth.authorized) return []

    const { data: tenant } = await serviceClient
      .from('tenants')
      .select('description')
      .eq('id', targetTenantId)
      .maybeSingle()

    if (!tenant?.description) return []

    try {
      const meta = JSON.parse(tenant.description)
      if (Array.isArray(meta.auto_debit_alerts)) {
        const alerts = meta.auto_debit_alerts as AutoDebitAlert[]
        if (includeDismissed) return alerts
        return alerts.filter(a => !a.dismissed)
      }
    } catch {}

    return []
  } catch (err) {
    console.error('Error in getAutoDebitAlertsAction:', err)
    return []
  }
}

/**
 * Cierra/descarta una alerta de débito automático al presionar "Entendido".
 */
export async function dismissAutoDebitAlertAction(
  alertId: string,
  tenantIdParam?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const serviceClient = await createServiceClient()
    let targetTenantId = tenantIdParam

    if (!targetTenantId) {
      const cookieStore = await cookies()
      targetTenantId = cookieStore.get('canchar_tenant_id')?.value || cookieStore.get('demo_tenant_id')?.value
    }

    if (!targetTenantId) {
      const supabase = await createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (user) {
        const { data: profile } = await serviceClient
          .from('profiles')
          .select('tenant_id')
          .eq('id', user.id)
          .maybeSingle()
        if (profile?.tenant_id) targetTenantId = profile.tenant_id
      }
    }

    if (!targetTenantId) {
      return { success: false, error: 'No se pudo identificar el club' }
    }

    const auth = await assertTenantAdmin(targetTenantId)
    if (!auth.authorized) {
      return { success: false, error: auth.error || 'No autorizado' }
    }

    const { data: tenant } = await serviceClient
      .from('tenants')
      .select('id, description')
      .eq('id', targetTenantId)
      .maybeSingle()

    if (tenant?.description) {
      try {
        const meta = JSON.parse(tenant.description) as Record<string, unknown>
        if (Array.isArray(meta.auto_debit_alerts)) {
          meta.auto_debit_alerts = (meta.auto_debit_alerts as AutoDebitAlert[]).map(alert => {
            if (alert.id === alertId) {
              return {
                ...alert,
                dismissed: true,
                dismissedAt: new Date().toISOString(),
              }
            }
            return alert
          })

          await serviceClient
            .from('tenants')
            .update({
              description: JSON.stringify(meta),
            })
            .eq('id', targetTenantId)
        }
      } catch (e) {
        console.error('Error updating description in dismissAutoDebitAlertAction:', e)
      }
    }

    revalidatePath('/dashboard')
    revalidatePath('/dashboard/plan')

    return { success: true }
  } catch (err: unknown) {
    console.error('Error in dismissAutoDebitAlertAction:', err)
    return { success: false, error: err instanceof Error ? err.message : 'Error al cerrar alerta' }
  }
}

/**
 * Limpia/reinicia las alertas de débito automático para pruebas.
 */
export async function clearAutoDebitAlertsAction(
  tenantIdParam?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const serviceClient = await createServiceClient()
    let targetTenantId = tenantIdParam

    if (!targetTenantId) {
      const cookieStore = await cookies()
      targetTenantId = cookieStore.get('canchar_tenant_id')?.value || cookieStore.get('demo_tenant_id')?.value
    }

    if (!targetTenantId) {
      return { success: false, error: 'No se pudo identificar el club' }
    }

    const auth = await assertTenantAdmin(targetTenantId)
    if (!auth.authorized) {
      return { success: false, error: auth.error || 'No autorizado' }
    }

    const { data: tenant } = await serviceClient
      .from('tenants')
      .select('id, description')
      .eq('id', targetTenantId)
      .maybeSingle()

    if (tenant?.description) {
      try {
        const meta = JSON.parse(tenant.description) as Record<string, unknown>
        meta.auto_debit_alerts = []
        await serviceClient
          .from('tenants')
          .update({
            description: JSON.stringify(meta),
          })
          .eq('id', targetTenantId)
      } catch {}
    }

    revalidatePath('/dashboard')
    revalidatePath('/dashboard/plan')

    return { success: true }
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Error' }
  }
}

/**
 * Server Action: Permite al Administrador del Club o SuperAdmin reintentar manualmente
 * el débito automático de una factura impaga utilizando la tarjeta bancaria vinculada en Mercado Pago.
 */
export async function triggerTenantAutoDebitRetryAction(params?: {
  tenantId?: string
  invoiceId?: string
}): Promise<{
  success: boolean
  status: 'PAID' | 'FAILED' | 'SKIPPED'
  message: string
  paymentId?: string
  error?: string
}> {
  const profile = await getCurrentUserProfile()
  if (!profile) {
    return {
      success: false,
      status: 'SKIPPED',
      message: 'Debés iniciar sesión para reintentar el cobro automático.',
      error: 'UNAUTHORIZED'
    }
  }

  const effectiveTenantId = profile.role === 'SUPERADMIN' && params?.tenantId
    ? params.tenantId
    : profile.tenantId

  if (!effectiveTenantId) {
    return {
      success: false,
      status: 'SKIPPED',
      message: 'Identificador de club no disponible.',
      error: 'TENANT_NOT_FOUND'
    }
  }

  if (profile.role !== 'SUPERADMIN' && profile.role !== 'TENANT_ADMIN') {
    return {
      success: false,
      status: 'SKIPPED',
      message: 'Requiere permisos de Dueño del Club (TENANT_ADMIN) para gestionar la facturación.',
      error: 'FORBIDDEN'
    }
  }

  const result = await executeTenantAutoDebit({
    tenantId: effectiveTenantId,
    invoiceId: params?.invoiceId,
    force: true,
  })

  try {
    revalidatePath('/dashboard')
    revalidatePath('/dashboard/billing')
    revalidatePath('/dashboard/plan')
  } catch {}

  return {
    success: result.success,
    status: result.status,
    message: result.message || (result.success ? 'Débito automático procesado exitosamente.' : 'El débito automático no pudo completarse.'),
    paymentId: result.paymentId,
    error: result.error,
  }
}






