import 'server-only'

import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  calculateClubSaaSFee,
  calculateReactivationFee,
} from '@/lib/saas-pricing'
import { revalidatePath } from 'next/cache'
import { cookies } from 'next/headers'
import { MercadoPagoConfig, PreApproval, PaymentRefund } from 'mercadopago'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { TenantSubscriptionStatus, TenantInvoice, AutoDebitAlert } from '@/types/database'
import { formatAutoDebitAlertDate, getArgentinaTodayIso } from '@/lib/utils'
import { mapMpRejectionDetail } from '@/lib/card-validation'
import { getPlanByCourtsCount, type SaaSPlanId } from '@/config/saas-plans'
import { sendSuperadminAlert } from '@/lib/superadmin-notifications'

export function calculateFirstBillingDate(trialEndsAt?: string | null, createdAt?: string | null): Date {
  const baseDate = trialEndsAt
    ? new Date(trialEndsAt)
    : createdAt
      ? new Date(new Date(createdAt).getTime() + 15 * 24 * 60 * 60 * 1000)
      : new Date(Date.now() + 15 * 24 * 60 * 60 * 1000)

  if (baseDate <= new Date()) {
    return new Date(Date.now() + 24 * 60 * 60 * 1000)
  }

  return baseDate
}

export async function getClubBillingSummaryInternal(tenantId: string) {
  const serviceClient = await createServiceClient()

  const { data: tenant } = await serviceClient
    .from('tenants')
    .select('id, name, slug, base_slots_plan, subscription_status, created_at, description')
    .eq('id', tenantId)
    .maybeSingle()

  const { data: courts } = await serviceClient
    .from('courts')
    .select('id, name, is_active')
    .eq('tenant_id', tenantId)
    .eq('is_active', true)

  const realCourts = courts?.length || 0
  let slotCourts = 0
  if (tenant?.base_slots_plan) {
    const b = Number(tenant.base_slots_plan)
    slotCourts = b === 1 ? 1 : (b === 1.5 || b === 2) ? 2 : b <= 4 ? b : 5
  }
  const activeCourtsCount = Math.max(realCourts, slotCourts) || 2

  const { data: priceRules } = await serviceClient
    .from('price_rules')
    .select('price_cents, is_active')
    .eq('tenant_id', tenantId)

  let highestPriceArs = 0
  let hasPriceConfigured = false
  if (priceRules && priceRules.length > 0) {
    const activeRules = priceRules.filter(r => r.is_active !== false && Number(r.price_cents) > 0)
    if (activeRules.length > 0) {
      const maxCents = Math.max(...activeRules.map(r => Number(r.price_cents) || 0))
      let cycleMaxCents = maxCents
      if (tenant?.description) {
        try {
          const desc = JSON.parse(tenant.description)
          const hwm = Number(desc.billing_cycle_max_price_cents) || 0
          if (hwm > cycleMaxCents) cycleMaxCents = hwm
        } catch {}
      }
      if (cycleMaxCents > 0) {
        highestPriceArs = Math.round(cycleMaxCents / 100)
        hasPriceConfigured = true
      }
    }
  }

  const pricing = calculateClubSaaSFee(activeCourtsCount, highestPriceArs, tenant?.created_at, null, hasPriceConfigured)

  const now = new Date()
  const monthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`

  const { data: subscription } = await serviceClient
    .from('saas_subscriptions')
    .select('*')
    .eq('tenant_id', tenantId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  let status: 'AL_DIA' | 'PENDIENTE' | 'VENCIDO' = 'AL_DIA'
  if (subscription) {
    if (subscription.status === 'past_due') status = 'VENCIDO'
    else if (subscription.status === 'trialing' || !subscription.paid_at) status = 'PENDIENTE'
    else status = 'AL_DIA'
  }

  return {
    tenantId,
    pricing,
    status,
    currentMonth: monthStr,
    nextDueDate: pricing.nextDueDate,
    lastPayment: subscription?.paid_at || null,
  }
}

export async function getTenantDunningDetailsInternal(tenantId: string) {
  const serviceClient = await createServiceClient()
  const isDevEnv = process.env.NODE_ENV !== 'production'
  let demoStatus: TenantSubscriptionStatus | undefined
  if (isDevEnv) {
    try {
      const cookieStore = await cookies()
      demoStatus = cookieStore.get('demo_subscription_status')?.value as TenantSubscriptionStatus | undefined
    } catch {}
  }

  const { data: tenant } = await serviceClient
    .from('tenants')
    .select('id, name, slug, phone_whatsapp, subscription_status, base_slots_plan, minimum_floor_ars, current_balance, mp_preapproval_id, description')
    .eq('id', tenantId)
    .maybeSingle()

  const { data: invoice } = await serviceClient
    .from('tenant_invoices')
    .select('*')
    .eq('tenant_id', tenantId)
    .in('status', ['UNPAID', 'DRAFT'])
    .order('year', { ascending: false })
    .order('month', { ascending: false })
    .limit(1)
    .maybeSingle()

  const summary = await getClubBillingSummaryInternal(tenantId)
  const now = new Date()
  const currentMonth = now.getMonth() + 1
  const currentYear = now.getFullYear()

  let hasCard = Boolean(tenant?.mp_preapproval_id)
  if (!hasCard && tenant?.description) {
    try {
      const meta = JSON.parse(tenant.description)
      if (meta.card_linked) hasCard = true
    } catch {}
  }

  const effectiveStatus: TenantSubscriptionStatus = demoStatus || tenant?.subscription_status || 'LOCKED'
  const debtAmountArs = invoice ? Number(invoice.amount) : summary.pricing.monthlyFeeArs
  const dueDateCandidate = invoice?.due_date || summary.pricing.nextDueDate
  const reactivation = calculateReactivationFee(debtAmountArs, dueDateCandidate, new Date(), undefined, { isLinkedCard: hasCard })

  return {
    tenantId,
    tenantName: tenant?.name || 'Mi Club',
    tenantSlug: tenant?.slug || 'mi-club',
    phone: tenant?.phone_whatsapp || '',
    status: effectiveStatus,
    currentBalance: Number(tenant?.current_balance ?? debtAmountArs),
    hasCard,
    invoice: (invoice as TenantInvoice | null) || {
      id: 'demo-inv-' + currentYear + '-' + currentMonth,
      tenant_id: tenantId,
      month: currentMonth,
      year: currentYear,
      amount: debtAmountArs,
      status: 'UNPAID',
      mp_preference_id: null,
      paid_at: null,
      created_at: new Date().toISOString(),
    },
    pricing: summary.pricing,
    reactivation,
  }
}

export async function getClubReactivationDetailsInternal(tenantId: string, overrideDays?: number) {
  const serviceClient = await createServiceClient()

  const { data: tenant } = await serviceClient
    .from('tenants')
    .select('id, name, slug, phone_whatsapp, subscription_status, current_balance, mp_preapproval_id, description')
    .eq('id', tenantId)
    .maybeSingle()

  const summary = await getClubBillingSummaryInternal(tenantId)

  const { data: invoice } = await serviceClient
    .from('tenant_invoices')
    .select('*')
    .eq('tenant_id', tenantId)
    .in('status', ['UNPAID', 'DRAFT'])
    .order('year', { ascending: false })
    .order('month', { ascending: false })
    .limit(1)
    .maybeSingle()

  const baseAmount = invoice ? Number(invoice.amount) : summary.pricing.monthlyFeeArs
  const dueDate = invoice?.due_date || summary.pricing.nextDueDate

  let isLinked = Boolean(tenant?.mp_preapproval_id)
  if (!isLinked && tenant?.description) {
    try {
      const meta = JSON.parse(tenant.description)
      if (meta.card_linked) isLinked = true
    } catch {}
  }

  const safeOverride = process.env.NODE_ENV !== 'production' ? overrideDays : undefined
  const reactivation = calculateReactivationFee(baseAmount, dueDate, new Date(), safeOverride, { isLinkedCard: isLinked })

  return {
    tenantId,
    tenantName: tenant?.name || 'Mi Club',
    tenantSlug: tenant?.slug || 'mi-club',
    subscriptionStatus: (tenant?.subscription_status || 'PAUSED') as TenantSubscriptionStatus,
    reactivation,
  }
}

export async function recordAutoDebitAlertInternal(
  client: SupabaseClient,
  params: {
    tenantId: string
    type: 'FAILED' | 'SUCCESS'
    timestamp?: string
    detail?: string
  }
): Promise<{ success: boolean; alert?: AutoDebitAlert; error?: string }> {
  try {
    const targetTenantId = params.tenantId
    if (!targetTenantId) {
      return { success: false, error: 'Falta tenantId' }
    }

    const dateToFormat = params.timestamp ? new Date(params.timestamp) : new Date()
    const formattedDate = formatAutoDebitAlertDate(dateToFormat)

    const title = params.type === 'FAILED'
      ? `Intento de pago mensual fallido (${formattedDate})`
      : `Pago mensual realizado (${formattedDate})`

    const newAlert: AutoDebitAlert = {
      id: `alert_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
      type: params.type,
      title,
      formattedDate,
      createdAt: dateToFormat.toISOString(),
      dismissed: false,
      dismissedAt: null,
      detail: params.detail,
    }

    const { data: tenant } = await client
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

    const existingAlerts: AutoDebitAlert[] = Array.isArray(meta.auto_debit_alerts)
      ? (meta.auto_debit_alerts as AutoDebitAlert[])
      : []

    const updatedAlerts = [newAlert, ...existingAlerts].slice(0, 30)
    meta.auto_debit_alerts = updatedAlerts

    await client
      .from('tenants')
      .update({
        description: JSON.stringify(meta),
      })
      .eq('id', targetTenantId)

    return { success: true, alert: newAlert }
  } catch (err: unknown) {
    console.error('Error in recordAutoDebitAlertInternal:', err)
    return { success: false, error: err instanceof Error ? err.message : 'Error desconocido' }
  }
}

export async function applyReactivationPaymentInternal(params: {
  tenantId: string
  totalPaid: number
  daysOverdue: number
  surchargeAmount: number
  paymentMethod: 'MERCADO_PAGO' | 'TRANSFERENCIA' | 'SIMULADO'
  notes?: string
}) {
  const serviceClient = await createServiceClient()
  const { tenantId, totalPaid, daysOverdue, surchargeAmount, paymentMethod, notes } = params

  const now = new Date()
  const currentMonth = now.getMonth() + 1
  const currentYear = now.getFullYear()

  const { data: existingInv } = await serviceClient
    .from('tenant_invoices')
    .select('id')
    .eq('tenant_id', tenantId)
    .in('status', ['UNPAID', 'DRAFT'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const paymentNote = notes || `Reactivación de suscripción - ${paymentMethod} (Cuota base + ${daysOverdue} días de mora al 3%/día: +$${surchargeAmount.toLocaleString('es-AR')})`

  if (existingInv) {
    await serviceClient
      .from('tenant_invoices')
      .update({
        status: 'PAID',
        amount: totalPaid,
        paid_at: now.toISOString(),
        notes: paymentNote,
      })
      .eq('id', existingInv.id)
  } else {
    const summary = await getClubBillingSummaryInternal(tenantId)
    await serviceClient
      .from('tenant_invoices')
      .insert({
        tenant_id: tenantId,
        month: currentMonth,
        year: currentYear,
        amount: totalPaid,
        status: 'PAID',
        reference_slot_price: summary.pricing.highestSlotPriceArs,
        slots_multiplier: summary.pricing.multiplier,
        due_date: getArgentinaTodayIso(),
        paid_at: now.toISOString(),
        notes: paymentNote,
      })
  }

  await serviceClient
    .from('tenants')
    .update({
      is_active: true,
      subscription_status: 'ACTIVE',
      current_balance: 0,
      updated_at: now.toISOString(),
    })
    .eq('id', tenantId)

  if (process.env.NODE_ENV !== 'production') {
    try {
      const cookieStore = await cookies()
      cookieStore.set('demo_subscription_status', 'ACTIVE', { path: '/', maxAge: 60 * 60 * 24 * 30 })
      cookieStore.set('demo_is_active', 'true', { path: '/', maxAge: 60 * 60 * 24 * 30 })
    } catch {}
  }

  try {
    revalidatePath('/dashboard')
    revalidatePath('/dashboard/plan')
    revalidatePath('/superadmin')
    revalidatePath('/billing/suspended')
  } catch {}

  return { success: true, totalPaid }
}

export async function syncPreapprovalAmountIfNeeded(
  tenantId: string,
  targetAmount?: number
): Promise<{ success: boolean; synced: boolean; currentAmount?: number; error?: string }> {
  const serviceClient = await createServiceClient()
  const { data: tenant } = await serviceClient
    .from('tenants')
    .select('id, name, mp_preapproval_id, description')
    .eq('id', tenantId)
    .maybeSingle()

  if (!tenant) {
    return { success: false, synced: false, error: 'Club no encontrado' }
  }

  let preapprovalId = tenant.mp_preapproval_id
  if (!preapprovalId && tenant.description) {
    try {
      const meta = JSON.parse(tenant.description)
      preapprovalId = (meta.mp_preapproval_id as string) || (meta.preapproval_id as string)
    } catch {}
  }

  if (!preapprovalId || preapprovalId.startsWith('simulated_') || preapprovalId.startsWith('token_')) {
    return { success: true, synced: false }
  }

  let effectiveAmount = targetAmount
  if (effectiveAmount === undefined || effectiveAmount <= 0) {
    const summary = await getClubBillingSummaryInternal(tenantId)
    effectiveAmount = summary.pricing.monthlyFeeArs
  }

  effectiveAmount = Math.max(15, Math.round(effectiveAmount))

  const mpToken = process.env.MP_SUPERADMIN_ACCESS_TOKEN || process.env.MP_ACCESS_TOKEN
  if (!mpToken || mpToken.startsWith('TEST-0000000000000000')) {
    return { success: true, synced: false, currentAmount: effectiveAmount }
  }

  try {
    const mpConfig = new MercadoPagoConfig({ accessToken: mpToken })
    const preApprovalClient = new PreApproval(mpConfig)
    const currentSub = await preApprovalClient.get({ id: preapprovalId })

    const currentSubAmount = Number(currentSub?.auto_recurring?.transaction_amount || 0)
    if (Math.round(currentSubAmount) !== effectiveAmount) {
      console.log(`[syncPreapprovalAmountIfNeeded] Sincronizando cuota para ${tenant.name} (${tenantId}) en MP: de $${currentSubAmount} a $${effectiveAmount} ARS`)
      await preApprovalClient.update({
        id: preapprovalId,
        body: {
          auto_recurring: {
            transaction_amount: effectiveAmount,
            currency_id: 'ARS',
          },
        },
      })
      return { success: true, synced: true, currentAmount: effectiveAmount }
    }

    return { success: true, synced: false, currentAmount: currentSubAmount }
  } catch (err: unknown) {
    console.error(`[syncPreapprovalAmountIfNeeded] Error actualizando PreApproval ${preapprovalId}:`, err)
    return { success: false, synced: false, error: (err as Error)?.message }
  }
}

export async function setupMonthlySubscriptionPreapprovalInternal(
  tenantId: string,
  customBackUrl?: string,
  options?: { billingFrequency?: 'MONTHLY' | 'ANNUAL' }
) {
  const serviceClient = await createServiceClient()

  const { data: tenant } = await serviceClient
    .from('tenants')
    .select('name, slug, email, created_at, base_slots_plan, plan_id')
    .eq('id', tenantId)
    .maybeSingle()

  const summary = await getClubBillingSummaryInternal(tenantId)
  const isAnnual = options?.billingFrequency === 'ANNUAL'
  const monthlyAmount = isAnnual ? summary.pricing.annualTotalFeeArs : summary.pricing.monthlyFeeArs
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://www.cancharclub.com.ar'

  const estimatedSlotPrice = 30000
  const multiplier = summary.pricing?.multiplier || 1.5
  const baseMonthly = Math.round(multiplier * estimatedSlotPrice)
  const fallbackFee = isAnnual ? baseMonthly * 10 : baseMonthly
  const effectiveMonthlyAmount = Math.max(15, (monthlyAmount && monthlyAmount > 0) ? monthlyAmount : fallbackFee)
  const frequency = isAnnual ? 12 : 1
  const subReason = isAnnual ? 'CancharClub - Anual' : 'CancharClub'

  const mpToken = process.env.MP_SUPERADMIN_ACCESS_TOKEN || process.env.MP_ACCESS_TOKEN

  if (!mpToken || mpToken.startsWith('TEST-0000000000000000')) {
    if (process.env.NODE_ENV === 'production') {
      return {
        success: false,
        initPoint: null,
        isSimulated: false,
        error: 'Pasarela oficial de Mercado Pago no configurada en producción.',
      }
    }
    await confirmAndActivateSubscriptionWithCardInternal(tenantId, undefined, {
      verifiedGateway: 'PREAPPROVAL',
      verificationId: 'simulated_dev_preapproval',
    })
    return {
      success: true,
      initPoint: null,
      isSimulated: true,
      monthlyAmount: effectiveMonthlyAmount,
      billingFrequency: isAnnual ? 'ANNUAL' : 'MONTHLY',
      tenantName: tenant?.name || 'Club Deportivo',
      message: `Débito automático activado para ${tenant?.name || 'el club'} por ${effectiveMonthlyAmount} ARS (${isAnnual ? 'anual' : 'mensual'}).`,
    }
  }

  try {
    const mpConfig = new MercadoPagoConfig({ accessToken: mpToken })
    const preApprovalClient = new PreApproval(mpConfig)

    const payerEmail = (tenant?.email && tenant.email.includes('@') && !tenant.email.endsWith('@example.com'))
      ? tenant.email
      : 'cancharclub@gmail.com'

    const firstBillingDate = calculateFirstBillingDate(null, tenant?.created_at)
    const startDate = firstBillingDate.toISOString()

    let result
    try {
      result = await preApprovalClient.create({
        body: {
          reason: subReason,
          external_reference: `saas_preapproval_${tenantId}`,
          auto_recurring: {
            frequency: frequency,
            frequency_type: 'months',
            transaction_amount: effectiveMonthlyAmount,
            currency_id: 'ARS',
            start_date: startDate,
          },
          back_url: customBackUrl || `${appUrl}/dashboard/plan?subscription_active=true`,
          payer_email: payerEmail,
          status: 'pending',
        },
      })
    } catch (mpErr: unknown) {
      const errStr = String((mpErr as Error)?.message || '')
      if (errStr.includes('different site') || errStr.includes('payer_email') || errStr.includes('payer')) {
        console.warn('[setupMonthlySubscriptionPreapprovalInternal] Reintentando con email de fallback:', errStr)
        result = await preApprovalClient.create({
          body: {
            reason: subReason,
            external_reference: `saas_preapproval_${tenantId}`,
            auto_recurring: {
              frequency: frequency,
              frequency_type: 'months',
              transaction_amount: effectiveMonthlyAmount,
              currency_id: 'ARS',
              start_date: startDate,
            },
            back_url: customBackUrl || `${appUrl}/dashboard/plan?subscription_active=true`,
            payer_email: 'cancharclub@gmail.com',
            status: 'pending',
          },
        })
      } else {
        throw mpErr
      }
    }

    if (!result?.init_point) {
      throw new Error('Mercado Pago no retornó URL de inicio (init_point)')
    }

    if (result?.id) {
      try {
        const { data: currT } = await serviceClient.from('tenants').select('description').eq('id', tenantId).maybeSingle()
        let currMeta: Record<string, unknown> = {}
        if (currT?.description) {
          try { currMeta = JSON.parse(currT.description) } catch {}
        }
        currMeta.mp_preapproval_id = result.id
        currMeta.preapproval_id = result.id
        await serviceClient.from('tenants').update({
          mp_preapproval_id: result.id,
          description: JSON.stringify(currMeta),
        }).eq('id', tenantId)
      } catch (saveErr) {
        console.warn('No se pudo persistir preapprovalId preliminar:', saveErr)
      }
    }

    return {
      success: true,
      initPoint: result.init_point,
      preapprovalId: result.id,
      isSimulated: false,
      monthlyAmount: effectiveMonthlyAmount,
    }
  } catch (err: unknown) {
    console.error('Error creating MP preapproval:', err)
    const errorMsg = (err as Error)?.message || 'No se pudo conectar con Mercado Pago'
    return {
      success: false,
      initPoint: null,
      isSimulated: false,
      error: errorMsg,
      monthlyAmount: effectiveMonthlyAmount,
      tenantName: tenant?.name || 'Club Deportivo',
    }
  }
}

export async function confirmAndActivateSubscriptionWithCardInternal(
  tenantIdParam?: string,
  cardData?: {
    cardHolder?: string
    cardLast4?: string
    cardBrand?: string
  },
  options?: {
    verifiedGateway?: 'MERCADO_PAGO' | 'PREAPPROVAL'
    verificationId?: string
  }
) {
  const mpToken = process.env.MP_SUPERADMIN_ACCESS_TOKEN || process.env.MP_ACCESS_TOKEN
  const isSimulation = !mpToken || mpToken.startsWith('TEST-0000000000000000')

  if (isSimulation && process.env.NODE_ENV === 'production') {
    return {
      success: false,
      error: 'Pasarela oficial de Mercado Pago no configurada en producción.',
    }
  }

  if (!isSimulation && !options?.verifiedGateway) {
    return {
      success: false,
      error: 'La activación del club requiere que la tarjeta sea validada previamente por Mercado Pago.',
    }
  }

  const serviceClient = await createServiceClient()
  let tenantId = tenantIdParam

  if (!tenantId || tenantId === '00000000-0000-0000-0000-000000000001' || tenantId.startsWith('demo-')) {
    try {
      const supabase = await createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (user) {
        const { data: profile } = await serviceClient
          .from('profiles')
          .select('tenant_id')
          .eq('id', user.id)
          .maybeSingle()
        if (profile?.tenant_id) {
          tenantId = profile.tenant_id
        }
      }
    } catch {}
  }

  if (!tenantId || tenantId === '00000000-0000-0000-0000-000000000001') {
    return { success: false, error: 'No se pudo identificar el club' }
  }

  let savedPlanId: SaaSPlanId | undefined = undefined
  let clubName = 'Club'
  let clubSlug: string | undefined = undefined
  let isTrial = false

  if (!tenantId.startsWith('demo-')) {
    let meta: Record<string, unknown> = {}
    try {
      const { data: currentT } = await serviceClient
        .from('tenants')
        .select('name, slug, description, plan_id')
        .eq('id', tenantId)
        .maybeSingle()
      if (currentT?.name) clubName = currentT.name
      if (currentT?.slug) clubSlug = currentT.slug
      if (currentT?.plan_id && ['CHICO_1', 'MEDIANO_2', 'CONSOLIDADO_3_4', 'GRANDE_5_PLUS'].includes(currentT.plan_id)) {
        savedPlanId = currentT.plan_id as SaaSPlanId
      }
      if (currentT?.description) {
        meta = JSON.parse(currentT.description)
        if (meta.is_trial) isTrial = Boolean(meta.is_trial)
        if (!savedPlanId && meta.plan_id && ['CHICO_1', 'MEDIANO_2', 'CONSOLIDADO_3_4', 'GRANDE_5_PLUS'].includes(meta.plan_id as string)) {
          savedPlanId = meta.plan_id as SaaSPlanId
        }
      }
    } catch {}

    meta.card_linked = true
    meta.card_linked_at = new Date().toISOString()
    if (cardData?.cardLast4) meta.card_last4 = cardData.cardLast4
    if (cardData?.cardBrand) meta.card_brand = cardData.cardBrand
    if (cardData?.cardHolder) meta.card_holder = cardData.cardHolder
    let effectivePreapprovalId: string | null = null
    if (
      options?.verifiedGateway === 'PREAPPROVAL' &&
      options?.verificationId &&
      !options.verificationId.startsWith('token_') &&
      !options.verificationId.startsWith('simulated_')
    ) {
      effectivePreapprovalId = options.verificationId
    } else if (
      meta.mp_preapproval_id &&
      typeof meta.mp_preapproval_id === 'string' &&
      !meta.mp_preapproval_id.startsWith('token_') &&
      !meta.mp_preapproval_id.startsWith('simulated_')
    ) {
      effectivePreapprovalId = meta.mp_preapproval_id
    }

    if (effectivePreapprovalId) {
      meta.mp_preapproval_id = effectivePreapprovalId
      meta.preapproval_id = effectivePreapprovalId
    }
    delete meta.pending_card
    delete meta.pending_card_onboarding

    if (!meta.trial_ends_at) {
      meta.trial_ends_at = new Date(Date.now() + 15 * 86400000).toISOString()
      meta.trial_days = 15
      meta.trial_activated_at = new Date().toISOString()
    }
    const isStillTrial = new Date() < new Date(String(meta.trial_ends_at))
    meta.is_trial = isStillTrial

    let targetStatus: TenantSubscriptionStatus = 'ACTIVE'
    if (!isStillTrial) {
      const { data: unpaidInvs } = await serviceClient
        .from('tenant_invoices')
        .select('id')
        .eq('tenant_id', tenantId)
        .in('status', ['UNPAID', 'DRAFT'])
        .limit(1)
      if (unpaidInvs && unpaidInvs.length > 0) {
        targetStatus = 'PAYMENT_PENDING'
      }
    }

    const { error: tenantErr } = await serviceClient
      .from('tenants')
      .update({
        is_active: true,
        subscription_status: targetStatus,
        payment_methods: ['CARD', 'MERCADO_PAGO'],
        mp_preapproval_id: effectivePreapprovalId,
        description: JSON.stringify(meta),
      })
      .eq('id', tenantId)

    if (tenantErr) {
      console.error('Error updating tenant in confirmAndActivateSubscriptionWithCardInternal:', tenantErr)
    }

    if (!effectivePreapprovalId && !isSimulation) {
      setupMonthlySubscriptionPreapprovalInternal(tenantId).catch(err => {
        console.warn('[confirmAndActivateSubscriptionWithCardInternal] Preapproval diferido aviso:', err)
      })
    }

    try {
      const summary = await getClubBillingSummaryInternal(tenantId)
      const periodStart = getArgentinaTodayIso()
      const periodEnd = summary.nextDueDate || getArgentinaTodayIso(new Date(Date.now() + 15 * 86400000))
      const refPriceCents = Math.round((summary.pricing?.highestSlotPriceArs || 0) * 100)
      const multiplier = summary.pricing?.multiplier || 1.5

      const notes = cardData
        ? `Tarjeta ${cardData.cardBrand || 'Crédito/Débito'} terminada en ${cardData.cardLast4 || 'XXXX'} vinculada. Titular: ${cardData.cardHolder || 'Titular'}. 15 días de prueba bonificados ($0 hoy).`
        : 'Tarjeta de Débito/Crédito vinculada en el alta del club. 15 días de prueba bonificados ($0 hoy).'

      const { error: subErr } = await serviceClient
        .from('saas_subscriptions')
        .upsert({
          tenant_id: tenantId,
          plan: 'STANDARD',
          status: 'active',
          billing_period_start: periodStart,
          billing_period_end: periodEnd,
          reference_slot_price_cents: refPriceCents,
          plan_multiplier: multiplier,
          minimum_fee_cents: 0,
          paid_at: null,
          payment_notes: notes,
        }, { onConflict: 'tenant_id,billing_period_start' })

      if (subErr) {
        console.error('Error upserting saas_subscriptions:', subErr)
      }
    } catch (e) {
      console.error('Notice on saas_subscriptions upsert:', e)
    }
  }

  if (process.env.NODE_ENV !== 'production') {
    try {
      const cookieStore = await cookies()
      if (tenantId) {
        cookieStore.set('canchar_tenant_id', tenantId, { path: '/', maxAge: 60 * 60 * 24 * 30 })
        cookieStore.set('demo_tenant_id', tenantId, { path: '/', maxAge: 60 * 60 * 24 * 30 })
      }
      cookieStore.set('demo_subscription_status', 'ACTIVE', { path: '/', maxAge: 60 * 60 * 24 * 30 })
      cookieStore.set('demo_is_active', 'true', { path: '/', maxAge: 60 * 60 * 24 * 30 })
      cookieStore.set('demo_has_card', 'true', { path: '/', maxAge: 60 * 60 * 24 * 30 })
      if (cardData?.cardLast4) cookieStore.set('demo_card_last4', cardData.cardLast4, { path: '/', maxAge: 60 * 60 * 24 * 30 })
      if (cardData?.cardBrand) cookieStore.set('demo_card_brand', cardData.cardBrand, { path: '/', maxAge: 60 * 60 * 24 * 30 })
      if (cardData?.cardHolder) cookieStore.set('demo_card_holder', encodeURIComponent(cardData.cardHolder), { path: '/', maxAge: 60 * 60 * 24 * 30 })
      cookieStore.delete('new_club_pending_activation')
    } catch {}
  }

  try {
    const { data: activeCourts } = await serviceClient
      .from('courts')
      .select('id')
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
    const count = activeCourts?.length || 0
    let effectivePlan: SaaSPlanId = savedPlanId || 'MEDIANO_2'
    if (count > 0) {
      const fromCourts = getPlanByCourtsCount(count).id
      const PLAN_RANKS: Record<SaaSPlanId, number> = { CHICO_1: 1, MEDIANO_2: 2, CONSOLIDADO_3_4: 3, GRANDE_5_PLUS: 4 }
      if (PLAN_RANKS[fromCourts] > PLAN_RANKS[effectivePlan]) {
        effectivePlan = fromCourts
      }
    }

    sendSuperadminAlert({
      event: 'CARD_MANDATE_LINKED',
      title: 'Tarjeta de Débito Automático Vinculada',
      clubName,
      clubSlug,
      details: {
        'Tarjeta': `${cardData?.cardBrand || 'TARJETA'} ****${cardData?.cardLast4 || '****'}`,
        'Titular': cardData?.cardHolder || 'No especificado',
        'Plan': effectivePlan,
        'Período': isTrial ? 'En período de prueba (15 días bonificados)' : 'Cobro mensual regular',
      },
      priority: 'NORMAL',
    }).catch(() => {})
  } catch {}

  try {
    const { data: unpaidInv } = await serviceClient
      .from('tenant_invoices')
      .select('id')
      .eq('tenant_id', tenantId)
      .in('status', ['UNPAID', 'DRAFT'])
      .order('due_date', { ascending: true })
      .limit(1)
      .maybeSingle()

    if (unpaidInv) {
      await executeTenantAutoDebit({
        tenantId,
        invoiceId: unpaidInv.id,
      })
    }
  } catch (debitErr) {
    console.warn('[confirmAndActivateSubscriptionWithCardInternal] Error en cobro automático inmediato:', debitErr)
  }

  try { revalidatePath('/dashboard') } catch {}
  try { revalidatePath('/dashboard/plan') } catch {}
  try { revalidatePath('/onboarding/tarjeta') } catch {}
  try { revalidatePath('/billing/suspended') } catch {}
  try { revalidatePath('/superadmin') } catch {}

  return { success: true }
}

export async function confirmCardSetupFromMercadoPagoPaymentInternal(
  tenantId: string,
  paymentIdParam?: string
): Promise<{
  success: boolean
  error?: string
  cardBrand?: string
  cardLast4?: string
  cardHolder?: string
}> {
  const serviceClient = await createServiceClient()

  if (!paymentIdParam) {
    return {
      success: false,
      error: 'No se recibió identificador de transacción de Mercado Pago.',
    }
  }

  const mpToken = process.env.MP_SUPERADMIN_ACCESS_TOKEN || process.env.MP_ACCESS_TOKEN
  if (!mpToken || mpToken.startsWith('TEST-0000000000000000')) {
    if (process.env.NODE_ENV === 'production') {
      return { success: false, error: 'Pasarela oficial de Mercado Pago no configurada en producción.' }
    }
    const actRes = await confirmAndActivateSubscriptionWithCardInternal(
      tenantId,
      {
        cardBrand: 'VISA',
        cardLast4: '4242',
        cardHolder: 'Titular Prueba',
      },
      {
        verifiedGateway: 'MERCADO_PAGO',
        verificationId: 'simulated_mp',
      }
    )
    return {
      success: actRes.success,
      error: actRes.error,
      cardBrand: 'VISA',
      cardLast4: '4242',
      cardHolder: 'Titular Prueba',
    }
  }

  let cardBrand = 'MERCADO PAGO'
  let cardLast4 = 'MP'
  let cardHolder = 'Titular Mercado Pago'
  let paymentApproved = false
  let effectiveTenantId = tenantId

  try {
    const response = await fetch(`https://api.mercadopago.com/v1/payments/${paymentIdParam}`, {
      headers: {
        Authorization: `Bearer ${mpToken}`,
        'Content-Type': 'application/json',
      },
      cache: 'no-store',
    })

    if (!response.ok) {
      return {
        success: false,
        error: 'No se pudo verificar el pago en Mercado Pago.',
      }
    }

    const paymentData = await response.json()

    if (!effectiveTenantId || effectiveTenantId === '00000000-0000-0000-0000-000000000001' || effectiveTenantId.startsWith('demo-')) {
      if (paymentData?.external_reference && paymentData.external_reference.startsWith('card_link_')) {
        const extracted = paymentData.external_reference.replace(/^card_link_/, '').split('_')[0]
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(extracted)) {
          effectiveTenantId = extracted
        }
      }
    }

    if (!effectiveTenantId || effectiveTenantId === '00000000-0000-0000-0000-000000000001') {
      return {
        success: false,
        error: 'No se pudo identificar el club correspondiente a este pago.',
      }
    }

    const isApprovedOrRefunded =
      paymentData?.status === 'approved' ||
      paymentData?.status === 'refunded' ||
      paymentData?.status_detail === 'refunded' ||
      paymentData?.status_detail === 'accredited' ||
      (Array.isArray(paymentData?.refunds) && paymentData.refunds.length > 0)

    if (!paymentData || !isApprovedOrRefunded) {
      const detail = mapMpRejectionDetail(paymentData?.status_detail) || paymentData?.status || 'no aprobado'
      return {
        success: false,
        error: `La operación no fue aprobada por tu banco o Mercado Pago (${detail}). Por favor verificá los fondos o probá con otra tarjeta.`,
      }
    }

    if (paymentData.external_reference && !paymentData.external_reference.includes(effectiveTenantId)) {
      return {
        success: false,
        error: 'El identificador de pago no corresponde a este club.',
      }
    }

    paymentApproved = true

    if (paymentData.payment_type_id === 'account_money' || paymentData.payment_method_id === 'account_money') {
      cardBrand = 'MERCADO PAGO'
      cardLast4 = 'MP'
      cardHolder = paymentData.payer?.email || 'Dinero en Cuenta MP'
    } else {
      if (paymentData.payment_method_id) {
        const rawMethod = String(paymentData.payment_method_id).toUpperCase()
        cardBrand = rawMethod.replace('DEB', '').replace('CRED', '').trim() || rawMethod
      }
      if (paymentData.card?.last_four_digits) {
        cardLast4 = String(paymentData.card.last_four_digits)
      }
      if (paymentData.card?.cardholder?.name) {
        cardHolder = String(paymentData.card.cardholder.name).toUpperCase()
      } else if (paymentData.payer?.email) {
        cardHolder = String(paymentData.payer.email)
      }
    }

    const alreadyRefunded =
      paymentData.status === 'refunded' ||
      paymentData.status_detail === 'refunded' ||
      (Array.isArray(paymentData.refunds) && paymentData.refunds.length > 0)

    if (!alreadyRefunded) {
      try {
        const mpConfig = new MercadoPagoConfig({ accessToken: mpToken })
        const refundClient = new PaymentRefund(mpConfig)
        await refundClient.create({ payment_id: paymentIdParam })
      } catch (refErr) {
        console.warn('Could not auto-refund payment, crediting tenant balance instead:', refErr)
        try {
          const { data: currentT } = await serviceClient
            .from('tenants')
            .select('current_balance')
            .eq('id', effectiveTenantId)
            .maybeSingle()
          if (currentT) {
            const currentBal = Number(currentT.current_balance ?? 0)
            await serviceClient
              .from('tenants')
              .update({ current_balance: currentBal - 15 })
              .eq('id', effectiveTenantId)
          }
        } catch {}
      }
    }
  } catch (err) {
    console.error('Error fetching payment details from MP API:', err)
    return {
      success: false,
      error: 'Error al contactar la pasarela de Mercado Pago.',
    }
  }

  if (!paymentApproved) {
    return {
      success: false,
      error: 'La tarjeta no fue aprobada por la entidad bancaria en Mercado Pago.',
    }
  }

  const activateRes = await confirmAndActivateSubscriptionWithCardInternal(
    effectiveTenantId,
    {
      cardBrand,
      cardLast4,
      cardHolder,
    },
    {
      verifiedGateway: 'MERCADO_PAGO',
      verificationId: paymentIdParam,
    }
  )

  try {
    revalidatePath('/onboarding/tarjeta')
    revalidatePath('/dashboard')
    revalidatePath('/dashboard/plan')
  } catch {}

  return {
    success: activateRes.success,
    error: activateRes.error,
    cardBrand,
    cardLast4,
    cardHolder,
  }
}

export async function confirmPreapprovalSubscriptionFromMercadoPagoInternal(
  tenantId: string,
  preapprovalIdParam?: string
): Promise<{
  success: boolean
  error?: string
  cardBrand?: string
  cardLast4?: string
  cardHolder?: string
}> {
  if (!preapprovalIdParam) {
    return {
      success: false,
      error: 'No se recibió identificador de suscripción de Mercado Pago.',
    }
  }

  const mpToken = process.env.MP_SUPERADMIN_ACCESS_TOKEN || process.env.MP_ACCESS_TOKEN
  if (!mpToken || mpToken.startsWith('TEST-0000000000000000')) {
    if (process.env.NODE_ENV === 'production') {
      return { success: false, error: 'Pasarela oficial de Mercado Pago no configurada en producción.' }
    }
    const actRes = await confirmAndActivateSubscriptionWithCardInternal(
      tenantId,
      {
        cardBrand: 'MERCADO PAGO',
        cardLast4: 'MP',
        cardHolder: 'Titular Débito Automático',
      },
      {
        verifiedGateway: 'PREAPPROVAL',
        verificationId: 'simulated_preapproval',
      }
    )
    return {
      success: actRes.success,
      error: actRes.error,
      cardBrand: 'MERCADO PAGO',
      cardLast4: 'MP',
      cardHolder: 'Titular Débito Automático',
    }
  }

  try {
    const mpConfig = new MercadoPagoConfig({ accessToken: mpToken })
    const preApprovalClient = new PreApproval(mpConfig)
    const sub = await preApprovalClient.get({ id: preapprovalIdParam })

    if (!sub || sub.status !== 'authorized') {
      return {
        success: false,
        error: `La suscripción en Mercado Pago no está autorizada (estado: ${sub?.status || 'desconocido'}).`,
      }
    }

    let cardBrand = 'MERCADO PAGO'
    const cardLast4 = 'MP'
    const cardHolder = sub.payer_email || 'Titular Mercado Pago'

    if (sub.payment_method_id) {
      cardBrand = String(sub.payment_method_id).toUpperCase()
    }

    const activateRes = await confirmAndActivateSubscriptionWithCardInternal(
      tenantId,
      {
        cardBrand,
        cardLast4,
        cardHolder,
      },
      {
        verifiedGateway: 'PREAPPROVAL',
        verificationId: preapprovalIdParam,
      }
    )

    try {
      revalidatePath('/onboarding/tarjeta')
      revalidatePath('/dashboard')
      revalidatePath('/dashboard/plan')
    } catch {}

    return {
      success: activateRes.success,
      error: activateRes.error,
      cardBrand,
      cardLast4,
      cardHolder,
    }
  } catch (err: unknown) {
    console.error('Error verifying MP Preapproval:', err)
    return {
      success: false,
      error: (err as Error)?.message || 'No se pudo verificar la suscripción en Mercado Pago.',
    }
  }
}

export async function executeTenantAutoDebit(params: {
  tenantId: string
  invoiceId?: string
  force?: boolean
  simulationOverride?: 'APPROVE' | 'REJECT_INSUFFICIENT_FUNDS'
}): Promise<{
  attempted: boolean
  success: boolean
  status: 'PAID' | 'FAILED' | 'SKIPPED'
  message?: string
  error?: string
  paymentId?: string
  invoiceId?: string
  amount?: number
}> {
  const serviceClient = await createServiceClient()
  const { tenantId, invoiceId, force } = params
  const isProd = process.env.NODE_ENV === 'production'
  const simulationOverride = !isProd ? params.simulationOverride : undefined

  if (!tenantId || tenantId.startsWith('demo-')) {
    return { attempted: false, success: false, status: 'SKIPPED', message: 'Club inválido' }
  }

  const { data: tenant } = await serviceClient
    .from('tenants')
    .select('id, name, slug, email, mp_preapproval_id, description, subscription_status, is_active, created_at')
    .eq('id', tenantId)
    .maybeSingle()

  if (!tenant) {
    return { attempted: false, success: false, status: 'SKIPPED', message: 'Club no encontrado' }
  }

  let meta: Record<string, unknown> = {}
  if (tenant.description) {
    try {
      meta = JSON.parse(tenant.description) as Record<string, unknown>
    } catch {
      meta = {}
    }
  }

  const hasCard = Boolean(tenant.mp_preapproval_id) || Boolean(meta.card_linked)
  if (!hasCard) {
    return { attempted: false, success: false, status: 'SKIPPED', message: 'El club no tiene tarjeta vinculada para débito automático' }
  }

  let targetInvoice: { id: string; amount: number; due_date: string; status: string; notes?: string } | null = null

  if (invoiceId) {
    const { data: inv } = await serviceClient
      .from('tenant_invoices')
      .select('id, amount, due_date, status, notes')
      .eq('id', invoiceId)
      .eq('tenant_id', tenantId)
      .maybeSingle()
    if (inv) targetInvoice = { ...inv, amount: Number(inv.amount) || 0 }
  } else {
    const { data: invs } = await serviceClient
      .from('tenant_invoices')
      .select('id, amount, due_date, status, notes')
      .eq('tenant_id', tenantId)
      .in('status', ['UNPAID', 'DRAFT'])
      .order('due_date', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(1)
    if (invs && invs.length > 0) {
      targetInvoice = { ...invs[0], amount: Number(invs[0].amount) || 0 }
    }
  }

  if (!targetInvoice || targetInvoice.status === 'PAID') {
    return { attempted: false, success: true, status: 'SKIPPED', message: 'No hay facturas pendientes de cobro' }
  }

  const todayIso = getArgentinaTodayIso()
  const now = new Date()
  const attempts: Array<{
    invoice_id?: string
    attempt_number?: number
    date?: string
    status?: 'APPROVED' | 'REJECTED'
    reason?: string
    amount?: number
    payment_id?: string
    timestamp?: string
  }> = Array.isArray(meta.auto_debit_attempts)
    ? (meta.auto_debit_attempts as Array<{
        invoice_id?: string
        attempt_number?: number
        date?: string
        status?: 'APPROVED' | 'REJECTED'
        reason?: string
        amount?: number
        payment_id?: string
        timestamp?: string
      }>)
    : []

  const attemptsForInvoice = attempts.filter(a => a.invoice_id === targetInvoice!.id)

  if (!force) {
    const alreadyAttemptedToday = attemptsForInvoice.some(a => a.date === todayIso)
    if (alreadyAttemptedToday) {
      return { attempted: false, success: false, status: 'SKIPPED', message: 'Ya se ejecutó un intento de débito hoy para esta factura' }
    }
  }

  const cardBrand = (meta.card_brand as string) || 'Bancaria'
  const cardLast4 = (meta.card_last4 as string) || 'XXXX'
  const preapprovalId = tenant.mp_preapproval_id || (meta.mp_preapproval_id as string)
  const attemptNum = attemptsForInvoice.length + 1

  if (!isProd && (simulationOverride === 'REJECT_INSUFFICIENT_FUNDS' || meta.simulate_card_rejected === true || meta.insufficient_funds === true)) {
    const rejectReason = 'Fondos insuficientes en la cuenta o tarjeta vinculada.'
    meta.auto_debit_attempts = [
      ...attempts,
      {
        invoice_id: targetInvoice.id,
        attempt_number: attemptNum,
        date: todayIso,
        status: 'REJECTED',
        reason: rejectReason,
        amount: targetInvoice.amount,
        timestamp: now.toISOString(),
      },
    ]

    await serviceClient.from('tenants').update({ description: JSON.stringify(meta) }).eq('id', tenantId)

    try {
      await serviceClient.from('auto_debit_attempts').insert({
        tenant_id: tenantId,
        invoice_id: targetInvoice.id,
        attempt_number: attemptNum,
        status: 'FAILED',
        failure_reason: rejectReason,
      })
    } catch {}

    try {
      await serviceClient.from('tenant_invoices').update({
        status: 'UNPAID',
        last_failed_attempt_at: now.toISOString(),
        next_retry_at: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
      }).eq('id', targetInvoice.id)
    } catch {}

    if (attemptNum >= 2) {
      await recordAutoDebitAlertInternal(serviceClient, {
        tenantId,
        type: 'FAILED',
        timestamp: now.toISOString(),
        detail: `No se pudo procesar el débito automático de tu cuota mensual ($${targetInvoice.amount.toLocaleString('es-AR')}) tras 2 intentos por fondos insuficientes. Verificá los fondos de tu tarjeta para evitar la suspensión del servicio.`,
      })
    }

    return {
      attempted: true,
      success: false,
      status: 'FAILED',
      invoiceId: targetInvoice.id,
      amount: targetInvoice.amount,
      error: rejectReason,
      message: `Intento de cobro automático #${attemptNum} rechazado: ${rejectReason}`,
    }
  }

  if (!preapprovalId || preapprovalId.startsWith('simulated_') || preapprovalId.startsWith('token_')) {
    return {
      attempted: false,
      success: false,
      status: 'SKIPPED',
      invoiceId: targetInvoice.id,
      amount: targetInvoice.amount,
      message: 'El club no cuenta con un contrato PreApproval oficial activo en Mercado Pago. La factura debe ser abonada manualmente mediante el botón de pago.',
    }
  }

  const mpToken = process.env.MP_SUPERADMIN_ACCESS_TOKEN || process.env.MP_ACCESS_TOKEN
  const isMockTestAllowed = process.env.NODE_ENV === 'test' && simulationOverride === 'APPROVE'

  if ((!mpToken || mpToken.startsWith('TEST-0000000000000000')) && !isMockTestAllowed) {
    return {
      attempted: false,
      success: false,
      status: 'SKIPPED',
      invoiceId: targetInvoice.id,
      amount: targetInvoice.amount,
      message: 'Pasarela oficial de Mercado Pago no configurada para procesar cobros en vivo. Factura permanece pendiente.',
    }
  }

  if (isMockTestAllowed) {
    const mockPaymentId = `mp_test_${Date.now()}`
    try {
      await serviceClient.from('processed_payments').upsert({
        payment_id: mockPaymentId,
        source: 'saas_auto_debit_test',
        tenant_id: tenantId,
        amount_cents: Math.round(targetInvoice.amount * 100),
        processed_at: now.toISOString(),
      }, { onConflict: 'payment_id' })
    } catch {}

    await serviceClient
      .from('tenant_invoices')
      .update({
        status: 'PAID',
        paid_at: now.toISOString(),
        mp_payment_id: mockPaymentId,
        notes: `Cobro automático de cuota mensual acreditado (Test - Tarjeta ${cardBrand} ***${cardLast4})`,
      })
      .eq('id', targetInvoice.id)

    meta.is_trial = false
    meta.auto_debit_attempts = [
      ...attempts,
      {
        invoice_id: targetInvoice.id,
        attempt_number: attemptNum,
        date: todayIso,
        status: 'APPROVED',
        amount: targetInvoice.amount,
        payment_id: mockPaymentId,
        timestamp: now.toISOString(),
      },
    ]

    await serviceClient
      .from('tenants')
      .update({
        subscription_status: 'ACTIVE',
        is_active: true,
        current_balance: 0,
        description: JSON.stringify(meta),
      })
      .eq('id', tenantId)

    return {
      attempted: true,
      success: true,
      status: 'PAID',
      paymentId: mockPaymentId,
      invoiceId: targetInvoice.id,
      amount: targetInvoice.amount,
      message: 'Débito automático procesado exitosamente (Mock Test)',
    }
  }

  try {
    const mpConfig = new MercadoPagoConfig({ accessToken: mpToken! })
    const preApprovalClient = new PreApproval(mpConfig)
    const sub = await preApprovalClient.get({ id: preapprovalId })

    if (sub && (sub.status === 'cancelled' || sub.status === 'paused')) {
      const rejectReason = `La suscripción recurrente en Mercado Pago se encuentra ${sub.status}.`
      meta.auto_debit_attempts = [
        ...attempts,
        {
          invoice_id: targetInvoice.id,
          attempt_number: attemptNum,
          date: todayIso,
          status: 'REJECTED',
          reason: rejectReason,
          amount: targetInvoice.amount,
          timestamp: now.toISOString(),
        },
      ]

      await serviceClient.from('tenants').update({ description: JSON.stringify(meta) }).eq('id', tenantId)

      if (attemptNum >= 2) {
        await recordAutoDebitAlertInternal(serviceClient, {
          tenantId,
          type: 'FAILED',
          timestamp: now.toISOString(),
          detail: `No se pudo procesar el débito automático de tu cuota mensual ($${targetInvoice.amount.toLocaleString('es-AR')}) debido a que la suscripción está ${sub.status}.`,
        })
      }

      return {
        attempted: true,
        success: false,
        status: 'FAILED',
        invoiceId: targetInvoice.id,
        amount: targetInvoice.amount,
        error: rejectReason,
        message: `Intento de cobro automático #${attemptNum} rechazado: ${rejectReason}`,
      }
    }

    let realMpPayment: {
      id: string | number
      status: string
      status_detail: string
      transaction_amount?: number
      date_created?: string
    } | null = null

    try {
      const searchRes = await fetch(
        `https://api.mercadopago.com/authorized_payments/search?preapproval_id=${encodeURIComponent(preapprovalId)}`,
        {
          headers: {
            Authorization: `Bearer ${mpToken}`,
            'Content-Type': 'application/json',
          },
          cache: 'no-store',
        }
      )
      if (searchRes.ok) {
        const searchData = await searchRes.json()
        const payments = Array.isArray(searchData?.results) ? searchData.results : []
        if (payments.length > 0) {
          const latest = payments[0]
          realMpPayment = {
            id: latest.id,
            status: String(latest.status || ''),
            status_detail: String(latest.status_detail || ''),
            transaction_amount: Number(latest.transaction_amount) || undefined,
            date_created: latest.date_created,
          }
        }
      }
    } catch (searchErr) {
      console.warn('[executeTenantAutoDebit] Error consultando authorized_payments en Mercado Pago:', searchErr)
    }

    if (realMpPayment && realMpPayment.status === 'approved' && realMpPayment.status_detail === 'accredited') {
      const realPaymentId = String(realMpPayment.id)

      const { data: alreadyUsed } = await serviceClient
        .from('tenant_invoices')
        .select('id')
        .eq('mp_payment_id', realPaymentId)
        .neq('id', targetInvoice.id)
        .maybeSingle()

      if (!alreadyUsed) {
        try {
          await serviceClient.from('processed_payments').upsert({
            payment_id: realPaymentId,
            source: 'saas_auto_debit_mp',
            tenant_id: tenantId,
            amount_cents: Math.round(targetInvoice.amount * 100),
            processed_at: realMpPayment.date_created || now.toISOString(),
          }, { onConflict: 'payment_id' })
        } catch {}

        await serviceClient
          .from('tenant_invoices')
          .update({
            status: 'PAID',
            paid_at: realMpPayment.date_created || now.toISOString(),
            mp_payment_id: realPaymentId,
            notes: `Cobro automático de cuota mensual acreditado por Mercado Pago (Pago #${realPaymentId} - Tarjeta ${cardBrand} ***${cardLast4})`,
          })
          .eq('id', targetInvoice.id)

        meta.is_trial = false
        meta.auto_debit_attempts = [
          ...attempts,
          {
            invoice_id: targetInvoice.id,
            attempt_number: attemptNum,
            date: todayIso,
            status: 'APPROVED',
            amount: targetInvoice.amount,
            payment_id: realPaymentId,
            timestamp: now.toISOString(),
          },
        ]

        await serviceClient
          .from('tenants')
          .update({
            subscription_status: 'ACTIVE',
            is_active: true,
            current_balance: 0,
            description: JSON.stringify(meta),
          })
          .eq('id', tenantId)

        await recordAutoDebitAlertInternal(serviceClient, {
          tenantId,
          type: 'SUCCESS',
          timestamp: now.toISOString(),
          detail: `Se procesó con éxito el débito automático de tu cuota mensual ($${targetInvoice.amount.toLocaleString('es-AR')}) con tu tarjeta ${cardBrand} terminada en ${cardLast4}. Tu servicio se encuentra al día.`,
        })

        try {
          revalidatePath('/dashboard')
          revalidatePath('/dashboard/plan')
          revalidatePath('/billing/suspended')
        } catch {}

        return {
          attempted: true,
          success: true,
          status: 'PAID',
          paymentId: realPaymentId,
          invoiceId: targetInvoice.id,
          amount: targetInvoice.amount,
          message: `Débito automático acreditado por Mercado Pago (#${realPaymentId})`,
        }
      }
    }

    if (realMpPayment && (realMpPayment.status === 'rejected' || realMpPayment.status === 'cancelled')) {
      const rejectReason = mapMpRejectionDetail(realMpPayment.status_detail)
      meta.auto_debit_attempts = [
        ...attempts,
        {
          invoice_id: targetInvoice.id,
          attempt_number: attemptNum,
          date: todayIso,
          status: 'REJECTED',
          reason: rejectReason,
          amount: targetInvoice.amount,
          timestamp: now.toISOString(),
        },
      ]

      await serviceClient.from('tenants').update({ description: JSON.stringify(meta) }).eq('id', tenantId)

      try {
        await serviceClient.from('auto_debit_attempts').insert({
          tenant_id: tenantId,
          invoice_id: targetInvoice.id,
          attempt_number: attemptNum,
          status: 'FAILED',
          failure_reason: rejectReason,
        })
      } catch {}

      try {
        await serviceClient.from('tenant_invoices').update({
          status: 'UNPAID',
          last_failed_attempt_at: now.toISOString(),
          next_retry_at: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
        }).eq('id', targetInvoice.id)
      } catch {}

      if (attemptNum >= 2) {
        await recordAutoDebitAlertInternal(serviceClient, {
          tenantId,
          type: 'FAILED',
          timestamp: now.toISOString(),
          detail: `No se pudo procesar el débito automático de tu cuota mensual ($${targetInvoice.amount.toLocaleString('es-AR')}) tras 2 intentos por ${rejectReason.toLowerCase()}. Verificá los fondos de tu tarjeta para evitar la suspensión del servicio.`,
        })
      }

      return {
        attempted: true,
        success: false,
        status: 'FAILED',
        invoiceId: targetInvoice.id,
        amount: targetInvoice.amount,
        error: rejectReason,
        message: `Intento de cobro automático #${attemptNum} rechazado: ${rejectReason}`,
      }
    }

    return {
      attempted: false,
      success: false,
      status: 'SKIPPED',
      invoiceId: targetInvoice.id,
      amount: targetInvoice.amount,
      message: 'Suscripción activa en Mercado Pago, pero el débito automático aún no fue debitado/acreditado por la entidad bancaria. Factura permanece pendiente.',
    }
  } catch (mpErr) {
    console.warn(`[executeTenantAutoDebit] Error conectando con la API de Mercado Pago:`, mpErr)
    return {
      attempted: false,
      success: false,
      status: 'SKIPPED',
      invoiceId: targetInvoice.id,
      amount: targetInvoice.amount,
      message: 'Error de comunicación con la pasarela bancaria de Mercado Pago. Factura permanece pendiente.',
    }
  }
}

export async function ensureTenantCurrentInvoiceAndAutoDebit(tenantId: string): Promise<{
  invoiceCreated: boolean
  autoDebited: boolean
  paid: boolean
  invoiceId?: string
  amount?: number
}> {
  if (!tenantId || tenantId.startsWith('demo-')) {
    return { invoiceCreated: false, autoDebited: false, paid: false }
  }

  const serviceClient = await createServiceClient()

  const { data: tenant } = await serviceClient
    .from('tenants')
    .select('id, name, slug, created_at, description, subscription_status, is_active, base_slots_plan, mp_preapproval_id')
    .eq('id', tenantId)
    .maybeSingle()

  if (!tenant) return { invoiceCreated: false, autoDebited: false, paid: false }

  let meta: Record<string, unknown> = {}
  if (tenant.description) {
    try { meta = JSON.parse(tenant.description) } catch {}
  }

  const now = new Date()
  let trialEnd: Date
  if (meta.trial_ends_at && typeof meta.trial_ends_at === 'string') {
    trialEnd = new Date(meta.trial_ends_at)
  } else if (tenant.created_at) {
    trialEnd = new Date(new Date(tenant.created_at).getTime() + 15 * 86400000)
  } else {
    trialEnd = new Date(now.getTime() + 15 * 86400000)
  }

  if (now < trialEnd) {
    return { invoiceCreated: false, autoDebited: false, paid: false }
  }

  const currentMonth = now.getMonth() + 1
  const currentYear = now.getFullYear()

  const { data: currentPeriodInvoices } = await serviceClient
    .from('tenant_invoices')
    .select('id, amount, due_date, status')
    .eq('tenant_id', tenant.id)
    .eq('month', currentMonth)
    .eq('year', currentYear)
    .limit(1)

  let activeInvoice = currentPeriodInvoices && currentPeriodInvoices.length > 0 ? currentPeriodInvoices[0] : null
  let invoiceCreated = false

  if (!activeInvoice) {
    const { data: tenantCourts } = await serviceClient
      .from('courts')
      .select('id, is_active')
      .eq('tenant_id', tenant.id)
      .eq('is_active', true)

    const { data: priceRules } = await serviceClient
      .from('price_rules')
      .select('price_cents, is_active')
      .eq('tenant_id', tenant.id)
      .eq('is_active', true)

    let highestSlotArs = 0
    const realCourts = tenantCourts?.length || 0
    let slotCourts = 0
    if (tenant.base_slots_plan) {
      slotCourts = Number(tenant.base_slots_plan)
    }
    const courtsCount = Math.max(realCourts, slotCourts) || 1

    for (const r of priceRules || []) {
      const priceArs = Math.round(Number(r.price_cents || 0) / 100)
      if (priceArs > highestSlotArs) highestSlotArs = priceArs
    }
    if (highestSlotArs === 0 && meta.billing_cycle_max_price_cents) {
      highestSlotArs = Math.round(Number(meta.billing_cycle_max_price_cents) / 100)
    }
    if (highestSlotArs === 0) {
      highestSlotArs = 30000
    }

    const pricing = calculateClubSaaSFee(courtsCount, highestSlotArs, tenant.created_at, trialEnd, true)
    const dueAmount = pricing.monthlyFeeArs
    const dueDateIso = getArgentinaTodayIso()

    const { data: newInv } = await serviceClient
      .from('tenant_invoices')
      .insert({
        tenant_id: tenant.id,
        month: currentMonth,
        year: currentYear,
        amount: dueAmount,
        status: 'UNPAID',
        reference_slot_price: pricing.highestSlotPriceArs,
        slots_multiplier: pricing.multiplier,
        due_date: dueDateIso,
        notes: `Primer abono mensual SaaS tras 15 días gratis (${pricing.formulaDescription})`,
      })
      .select('id, amount, due_date, status')
      .maybeSingle()

    if (newInv) {
      activeInvoice = newInv
      invoiceCreated = true
    }
  }

  if (!activeInvoice) {
    return { invoiceCreated: false, autoDebited: false, paid: false }
  }

  const hasCard = Boolean(tenant.mp_preapproval_id) || Boolean(meta.card_linked)
  if (activeInvoice.status !== 'PAID' && hasCard) {
    const debitRes = await executeTenantAutoDebit({
      tenantId: tenant.id,
      invoiceId: activeInvoice.id,
    })
    return {
      invoiceCreated,
      autoDebited: debitRes.attempted,
      paid: debitRes.status === 'PAID',
      invoiceId: activeInvoice.id,
      amount: Number(activeInvoice.amount) || 0,
    }
  }

  return {
    invoiceCreated,
    autoDebited: false,
    paid: activeInvoice.status === 'PAID',
    invoiceId: activeInvoice.id,
    amount: Number(activeInvoice.amount) || 0,
  }
}
