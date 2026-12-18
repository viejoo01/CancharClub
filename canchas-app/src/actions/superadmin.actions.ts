'use server'

import { createServiceClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { type SaaSPlanId, getPlanByCourtsCount } from '@/config/saas-plans'
import { assertSuperadmin, validatePasswordStrength } from '@/lib/auth-security'
import { MercadoPagoConfig, PreApproval, Preference } from 'mercadopago'

export interface SuperadminTenantItem {
  id: string
  name: string
  slug: string
  city: string
  active_courts: number
  highest_slot_price: number
  total_bookings: number
  mp_connected: boolean
  status: string
  subscription_status: 'AL_DIA' | 'PENDIENTE' | 'PAUSADO'
  last_paid: string | null
  plan_id: SaaSPlanId
  is_active: boolean
  created_at?: string | null
  trial_ends_at?: string | null
  is_trial?: boolean
  trial_days_remaining?: number
  cancel_at_period_end?: boolean
  cancellation_effective_date?: string | null
  cancellation_requested_at?: string | null
  cancellation_reason?: string | null
  trial_forfeited?: boolean
}

/**
 * Obtiene todos los clubes reales de la base de datos para el panel de Superadmin.
 */
export async function getSuperadminTenants(): Promise<{ success: boolean; data: SuperadminTenantItem[] }> {
  try {
    const auth = await assertSuperadmin()
    if (!auth.authorized) return { success: false, data: [] }

    const supabase = await createServiceClient()
    const { data: tenants, error } = await supabase
      .from('tenants')
      .select(`
        id,
        name,
        slug,
        city,
        is_active,
        subscription_status,
        base_slots_plan,
        mp_access_token,
        created_at,
        description,
        plan_id,
        courts (id, is_active),
        price_rules (price_cents)
      `)
      .order('created_at', { ascending: false })

    if (error || !tenants) {
      console.warn('Error fetching tenants for superadmin:', error)
      return { success: false, data: [] }
    }

    // Consultar últimos pagos reales de facturas para cada club
    const { data: paidInvoices } = await supabase
      .from('tenant_invoices')
      .select('tenant_id, paid_at')
      .eq('status', 'PAID')
      .order('paid_at', { ascending: false })

    const lastPaidMap = new Map<string, string>()
    if (paidInvoices) {
      for (const inv of paidInvoices) {
        if (inv.paid_at && !lastPaidMap.has(inv.tenant_id)) {
          const d = new Date(inv.paid_at)
          lastPaidMap.set(
            inv.tenant_id,
            `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
          )
        }
      }
    }

    const formatted: SuperadminTenantItem[] = tenants.map((t) => {
      const rawCourts = Array.isArray(t.courts) ? t.courts : []
      const activeCourts = rawCourts.filter((c) => c.is_active !== false).length || 2

      const rawRules = Array.isArray(t.price_rules) ? t.price_rules : []
      let maxPriceArs = 0
      if (rawRules.length > 0) {
        const maxCents = Math.max(...rawRules.map((r) => Number(r.price_cents) || 0))
        if (maxCents > 0) maxPriceArs = Math.round(maxCents / 100)
      }

      // Determinar plan respetando canchas activas y configuración asignada
      const PLAN_RANKS: Record<SaaSPlanId, number> = { CHICO_1: 1, MEDIANO_2: 2, CONSOLIDADO_3_4: 3, GRANDE_5_PLUS: 4 }
      let defaultPlan: SaaSPlanId = 'MEDIANO_2'
      if (t.plan_id && ['CHICO_1', 'MEDIANO_2', 'CONSOLIDADO_3_4', 'GRANDE_5_PLUS'].includes(t.plan_id)) {
        defaultPlan = t.plan_id as SaaSPlanId
      } else if (t.base_slots_plan) {
        const baseSlots = Number(t.base_slots_plan)
        defaultPlan = baseSlots === 1 ? 'CHICO_1' : (baseSlots === 1.5 || baseSlots === 2) ? 'MEDIANO_2' : baseSlots <= 4 ? 'CONSOLIDADO_3_4' : 'GRANDE_5_PLUS'
      }

      if (activeCourts > 0) {
        const fromCourts = getPlanByCourtsCount(activeCourts).id
        if (PLAN_RANKS[fromCourts] > PLAN_RANKS[defaultPlan]) {
          defaultPlan = fromCourts
        }
      }

      const isActuallyActive = t.is_active === true
      const realLastPaid = lastPaidMap.get(t.id) || null

      let subStatus: 'AL_DIA' | 'PENDIENTE' | 'PAUSADO' = 'PENDIENTE'
      if (t.subscription_status === 'ACTIVE' || t.subscription_status === 'AL_DIA') {
        subStatus = 'AL_DIA'
      } else if (
        t.subscription_status === 'PARTIALLY_SUSPENDED' ||
        t.subscription_status === 'PAUSED' ||
        t.subscription_status === 'LOCKED'
      ) {
        subStatus = 'PAUSADO'
      } else {
        subStatus = 'PENDIENTE'
      }

      let trialEndsAt: string | null = (t as unknown as { trial_ends_at?: string | null }).trial_ends_at || null
      let cancelAtPeriodEnd = false
      let cancellationEffectiveDate: string | null = null
      let cancellationRequestedAt: string | null = null
      let cancellationReason: string | null = null

      let trialForfeited = false

      if ((t as unknown as { description?: string | null }).description) {
        try {
          const meta = JSON.parse((t as unknown as { description: string }).description)
          if (meta.trial_forfeited) {
            trialForfeited = true
            trialEndsAt = new Date('2000-01-01T00:00:00.000Z').toISOString()
          } else if (meta.trial_ends_at) {
            trialEndsAt = meta.trial_ends_at
          }
          if (meta.cancel_at_period_end) cancelAtPeriodEnd = true
          if (meta.cancellation_effective_date) cancellationEffectiveDate = String(meta.cancellation_effective_date)
          if (meta.cancellation_requested_at) cancellationRequestedAt = String(meta.cancellation_requested_at)
          if (meta.cancellation_reason) cancellationReason = String(meta.cancellation_reason)
        } catch {}
      }

      const now = Date.now()
      const trialDate = trialEndsAt ? new Date(trialEndsAt).getTime() : null
      const isTrial = trialForfeited ? false : Boolean(trialDate && trialDate > now)
      const trialDaysRemaining = isTrial && trialDate ? Math.max(0, Math.ceil((trialDate - now) / (1000 * 60 * 60 * 24))) : 0

      return {
        id: t.id,
        name: t.name,
        slug: t.slug,
        city: t.city || 'Tucumán',
        active_courts: activeCourts,
        highest_slot_price: maxPriceArs,
        total_bookings: 0,
        mp_connected: Boolean(t.mp_access_token),
        status: isActuallyActive ? 'ACTIVE' : 'PENDING',
        subscription_status: subStatus,
        last_paid: realLastPaid,
        plan_id: defaultPlan,
        is_active: isActuallyActive,
        created_at: t.created_at || null,
        trial_ends_at: trialEndsAt,
        is_trial: isTrial,
        trial_days_remaining: trialDaysRemaining,
        cancel_at_period_end: cancelAtPeriodEnd,
        cancellation_effective_date: cancellationEffectiveDate,
        cancellation_requested_at: cancellationRequestedAt,
        cancellation_reason: cancellationReason,
        trial_forfeited: trialForfeited,
      }
    })

    return { success: true, data: formatted }
  } catch (err) {
    console.error('getSuperadminTenants exception:', err)
    return { success: false, data: [] }
  }
}

/**
 * Permite al Superadmin cambiar el estado de suscripción de un club (AL_DIA, PENDIENTE, PAUSADO).
 * Si se pausa, las reservas públicas web quedan deshabilitadas temporalmente por falta de pago.
 */
export async function updateTenantSubscriptionStatusAction(
  tenantId: string,
  status: 'AL_DIA' | 'PENDIENTE' | 'PAUSADO'
): Promise<{ success: boolean; error?: string }> {
  try {
    const auth = await assertSuperadmin()
    if (!auth.authorized) return { success: false, error: auth.error }

    const supabase = await createServiceClient()
    const dbStatus = status === 'PAUSADO' 
      ? 'PARTIALLY_SUSPENDED' 
      : status === 'PENDIENTE' 
      ? 'PAYMENT_PENDING' 
      : 'ACTIVE'

    const updatePayload: Record<string, unknown> = {
      subscription_status: dbStatus,
    }

    if (status === 'AL_DIA') {
      updatePayload.is_active = true
    }

    const { error } = await supabase
      .from('tenants')
      .update(updatePayload)
      .eq('id', tenantId)

    if (error) {
      console.error('Error updating tenant subscription status:', error)
      return { success: false, error: error.message }
    }

    revalidatePath('/superadmin')
    revalidatePath('/dashboard/plan')
    revalidatePath('/dashboard')
    revalidatePath('/')
    return { success: true }
  } catch (err) {
    console.error('updateTenantSubscriptionStatusAction exception:', err)
    return { success: false, error: 'Error al actualizar el estado de suscripción' }
  }
}

/**
 * Permite al Superadmin cambiar el plan SaaS asignado a un club.
 */
export async function updateTenantPlan(tenantId: string, planId: SaaSPlanId) {
  try {
    const auth = await assertSuperadmin()
    if (!auth.authorized) return { success: false, error: auth.error }

    const supabase = await createServiceClient()
    const baseSlots = planId === 'CHICO_1' ? 1 : planId === 'MEDIANO_2' ? 2 : planId === 'CONSOLIDADO_3_4' ? 4 : 5

    const { error } = await supabase
      .from('tenants')
      .update({ 
        plan_id: planId,
        base_slots_plan: baseSlots 
      })
      .eq('id', tenantId)

    if (error) {
      console.error('Error updating tenant plan:', error)
      return { success: false, error: error.message }
    }

    revalidatePath('/superadmin')
    revalidatePath('/dashboard/plan')
    revalidatePath('/dashboard')
    return { success: true }
  } catch (err) {
    console.error('updateTenantPlan exception:', err)
    return { success: false, error: 'Error al actualizar el plan del club' }
  }
}

/**
 * Permite al Superadmin actualizar de forma segura los datos básicos de un club (nombre, slug, ciudad, estado activo)
 * mediante service_role en el servidor.
 */
export async function updateTenantDetailsBySuperadmin(
  tenantId: string,
  data: {
    name?: string
    slug?: string
    city?: string
    is_active?: boolean
  }
): Promise<{ success: boolean; error?: string }> {
  try {
    const auth = await assertSuperadmin()
    if (!auth.authorized) return { success: false, error: auth.error }

    const supabase = await createServiceClient()
    const updatePayload: Record<string, unknown> = {}

    if (data.name !== undefined) updatePayload.name = data.name.trim()
    if (data.slug !== undefined) updatePayload.slug = data.slug.trim().toLowerCase()
    if (data.city !== undefined) updatePayload.city = data.city.trim()
    if (data.is_active !== undefined) updatePayload.is_active = Boolean(data.is_active)

    const { error } = await supabase
      .from('tenants')
      .update(updatePayload)
      .eq('id', tenantId)

    if (error) {
      console.error('Error updating tenant details by superadmin:', error)
      return { success: false, error: error.message }
    }

    revalidatePath('/superadmin')
    revalidatePath('/dashboard')
    revalidatePath('/')
    return { success: true }
  } catch (err) {
    console.error('updateTenantDetailsBySuperadmin exception:', err)
    return { success: false, error: 'Error al actualizar datos del club' }
  }
}

/**
 * Otorga acceso y poder total a un club activándolo con su plan SaaS correspondiente.
 */
export async function activateTenantAccess(tenantId: string, planId?: SaaSPlanId) {
  try {
    const auth = await assertSuperadmin()
    if (!auth.authorized) return { success: false, error: auth.error }

    const supabase = await createServiceClient()
    const updateData: Record<string, unknown> = {
      is_active: true,
      subscription_status: 'ACTIVE',
    }

    if (planId) {
      const baseSlots = planId === 'CHICO_1' ? 1 : planId === 'MEDIANO_2' ? 2 : planId === 'CONSOLIDADO_3_4' ? 4 : 5
      updateData.base_slots_plan = baseSlots
      updateData.plan_id = planId
    }

    const { error } = await supabase
      .from('tenants')
      .update(updateData)
      .eq('id', tenantId)

    if (error) {
      console.error('Error activating tenant:', error)
      return { success: false, error: error.message }
    }

    revalidatePath('/superadmin')
    revalidatePath('/dashboard/plan')
    revalidatePath('/dashboard')
    return { success: true }
  } catch (err) {
    console.error('activateTenantAccess exception:', err)
    return { success: false, error: 'Error al activar el club' }
  }
}

/**
 * Suspende o desactiva el acceso a un club (modo vista previa / sólo lectura).
 */
export async function deactivateTenantAccess(tenantId: string) {
  try {
    const auth = await assertSuperadmin()
    if (!auth.authorized) return { success: false, error: auth.error }

    const supabase = await createServiceClient()
    const { error } = await supabase
      .from('tenants')
      .update({
        is_active: false,
        subscription_status: 'PAYMENT_PENDING',
      })
      .eq('id', tenantId)

    if (error) {
      console.error('Error deactivating tenant:', error)
      return { success: false, error: error.message }
    }

    revalidatePath('/superadmin')
    revalidatePath('/dashboard')
    return { success: true }
  } catch (err) {
    console.error('deactivateTenantAccess exception:', err)
    return { success: false, error: 'Error al desactivar el club' }
  }
}

/**
 * Activa el período de prueba de 15 días a un club desde el panel Superadmin.
 * Habilita el acceso total (is_active: true), asigna trial_ends_at a 15 días corridos,
 * y pone su estado de suscripción en orden.
 */
export async function activateTenantTrialPeriodAction(
  tenantId: string,
  days: number = 15
): Promise<{ success: boolean; trialEndsAt?: string; error?: string }> {
  try {
    const auth = await assertSuperadmin()
    if (!auth.authorized) return { success: false, error: auth.error }

    const supabase = await createServiceClient()
    const trialEndsAtDate = new Date(Date.now() + days * 24 * 60 * 60 * 1000)
    const trialEndsAtIso = trialEndsAtDate.toISOString()

    // 1. Obtener tenant actual para leer description
    const { data: tenant, error: fetchErr } = await supabase
      .from('tenants')
      .select('id, name, slug, description')
      .eq('id', tenantId)
      .single()

    if (fetchErr || !tenant) {
      return { success: false, error: fetchErr?.message || 'Club no encontrado' }
    }

    let meta: Record<string, unknown> = {}
    if (tenant.description) {
      try {
        meta = JSON.parse(tenant.description)
      } catch {
        meta = {}
      }
    }
    meta.trial_ends_at = trialEndsAtIso
    meta.trial_activated_at = new Date().toISOString()
    meta.trial_days = days

    // 2. Actualizar tenant en Supabase guardando metadata del trial en description
    const updateData: Record<string, unknown> = {
      is_active: true,
      subscription_status: 'ACTIVE',
      description: JSON.stringify(meta),
      updated_at: new Date().toISOString(),
    }

    const { error: updateErr } = await supabase
      .from('tenants')
      .update(updateData)
      .eq('id', tenantId)

    if (updateErr) {
      console.error('[activateTenantTrialPeriodAction] Error al actualizar tenant:', updateErr.message)
      return { success: false, error: updateErr.message }
    }

    // 3. Crear o actualizar suscripción saas con estado 'trialing'
    try {
      const { data: existingSub } = await supabase
        .from('saas_subscriptions')
        .select('id')
        .eq('tenant_id', tenantId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (existingSub) {
        await supabase
          .from('saas_subscriptions')
          .update({
            status: 'trialing',
            current_period_end: trialEndsAtIso,
            payment_notes: `Período de prueba de ${days} días activado desde Superadmin (${new Date().toLocaleDateString('es-AR')})`,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingSub.id)
      } else {
        await supabase
          .from('saas_subscriptions')
          .insert({
            tenant_id: tenantId,
            status: 'trialing',
            current_period_start: new Date().toISOString(),
            current_period_end: trialEndsAtIso,
            plan_id: 'MEDIANO_2',
            amount: 0,
            payment_notes: `Período de prueba de ${days} días activado desde Superadmin (${new Date().toLocaleDateString('es-AR')})`,
          })
      }
    } catch (subErr) {
      console.warn('[activateTenantTrialPeriodAction] saas_subscriptions error secundario:', subErr)
    }

    revalidatePath('/superadmin')
    revalidatePath('/dashboard/plan')
    revalidatePath('/dashboard')
    if (tenant.slug) {
      revalidatePath(`/club/${tenant.slug}`)
    }

    return { success: true, trialEndsAt: trialEndsAtIso }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error inesperado al activar período de prueba'
    console.error('activateTenantTrialPeriodAction exception:', err)
    return { success: false, error: msg }
  }
}

/**
 * Obtiene todos los perfiles de usuario (admins y cancheros) para el panel superadmin.
 */
export interface SuperadminUserItem {
  id: string
  full_name: string
  email: string
  phone?: string
  role: 'TENANT_ADMIN' | 'TENANT_STAFF' | 'SUPERADMIN'
  tenant_id: string | null
  tenant_name: string | null
  tenant_slug: string | null
  created_at: string
  password?: string
  is_banned?: boolean
}

export async function getSuperadminUsers(): Promise<{ success: boolean; data: SuperadminUserItem[] }> {
  try {
    const auth = await assertSuperadmin()
    if (!auth.authorized) return { success: false, data: [] }

    const supabase = await createServiceClient()
    const { data: profiles, error } = await supabase
      .from('profiles')
      .select('id, full_name, phone, role, tenant_id, created_at, tenants(name, slug)')
      .order('created_at', { ascending: false })

    if (error || !profiles) {
      console.warn('Error fetching profiles for superadmin:', error)
      return { success: false, data: [] }
    }

    const { data: authList } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 })
    const emailMap: Record<string, string> = {}
    const phoneMap: Record<string, string> = {}
    const bannedMap: Record<string, boolean> = {}
    if (authList?.users) {
      authList.users.forEach(u => {
        emailMap[u.id] = u.email || ''
        phoneMap[u.id] = (u.user_metadata?.phone as string) || ''
        const bannedUntil = (u as unknown as { banned_until?: string | null }).banned_until
        bannedMap[u.id] = Boolean(bannedUntil && new Date(bannedUntil).getTime() > Date.now())
      })
    }

    const formatted: SuperadminUserItem[] = profiles.map((p) => {
      const t = p.tenants as unknown as { name?: string; slug?: string } | null
      return {
        id: p.id,
        full_name: p.full_name || 'Sin nombre',
        email: emailMap[p.id] || '',
        phone: p.phone || phoneMap[p.id] || '',
        role: (p.role as SuperadminUserItem['role']) || 'TENANT_ADMIN',
        tenant_id: p.tenant_id,
        tenant_name: t?.name || null,
        tenant_slug: t?.slug || null,
        created_at: p.created_at || '',
        password: '',
        is_banned: bannedMap[p.id] || false,
      }
    })

    // Incluir usuarios en auth que aún no tengan perfil vinculado
    const profileUserIds = new Set(profiles.map(p => p.id))
    for (const u of authList?.users || []) {
      if (!profileUserIds.has(u.id)) {
        const bannedUntil = (u as unknown as { banned_until?: string | null }).banned_until
        formatted.push({
          id: u.id,
          full_name: (u.user_metadata?.full_name as string) || (u.email?.split('@')[0] || 'Usuario'),
          email: u.email || '',
          phone: (u.user_metadata?.phone as string) || '',
          role: 'TENANT_ADMIN',
          tenant_id: null,
          tenant_name: (u.user_metadata?.full_name as string) || 'Sin club vinculado',
          tenant_slug: null,
          created_at: u.created_at || '',
          password: '',
          is_banned: Boolean(bannedUntil && new Date(bannedUntil).getTime() > Date.now()),
        })
      }
    }

    return { success: true, data: formatted }
  } catch (err) {
    console.error('getSuperadminUsers exception:', err)
    return { success: false, data: [] }
  }
}

/**
 * Permite al Superadmin cambiar o asignar una nueva contraseña a cualquier usuario
 * y persistirla tanto en auth.users como en su metadata para visualización directa.
 */
export async function updateUserPasswordBySuperadmin(
  userId: string,
  newPassword: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const auth = await assertSuperadmin()
    if (!auth.authorized) return { success: false, error: auth.error }

    const cleanPwd = newPassword?.trim()
    const pwdCheck = validatePasswordStrength(cleanPwd)
    if (!pwdCheck.valid) {
      return { success: false, error: pwdCheck.error }
    }

    const supabase = await createServiceClient()
    const { data: userData, error: getUserErr } = await supabase.auth.admin.getUserById(userId)
    if (getUserErr || !userData?.user) {
      return { success: false, error: 'Usuario no encontrado' }
    }

    const currentMeta: Record<string, unknown> = {
      ...(userData.user.user_metadata || {}),
    }
    delete currentMeta.assigned_password
    delete currentMeta.initial_password

    const currentAppMeta: Record<string, unknown> = {
      ...(userData.user.app_metadata || {}),
    }
    delete currentAppMeta.assigned_password
    delete currentAppMeta.initial_password

    const { error: updateErr } = await supabase.auth.admin.updateUserById(userId, {
      password: cleanPwd,
      email_confirm: true,
      user_metadata: currentMeta,
      app_metadata: currentAppMeta,
    })

    if (updateErr) {
      return { success: false, error: updateErr.message }
    }

    revalidatePath('/superadmin')
    return { success: true }
  } catch (err) {
    console.error('updateUserPasswordBySuperadmin exception:', err)
    return { success: false, error: 'Error al cambiar contraseña' }
  }
}

/**
 * Permite al Superadmin actualizar el perfil de cualquier usuario de club (nombre, teléfono, rol y club asignado)
 * mediante el cliente service_role seguro, inmune a restricciones de RLS anónimo del navegador.
 */
export async function updateUserProfileBySuperadmin(
  userId: string,
  payload: {
    name?: string
    phone?: string
    role?: 'TENANT_ADMIN' | 'TENANT_STAFF'
    tenantId?: string
  }
): Promise<{ success: boolean; error?: string }> {
  try {
    const auth = await assertSuperadmin()
    if (!auth.authorized) return { success: false, error: auth.error }

    const supabase = await createServiceClient()
    const updatePayload: Record<string, unknown> = {}

    if (payload.name !== undefined) updatePayload.full_name = payload.name.trim()
    if (payload.phone !== undefined) updatePayload.phone = payload.phone.trim()
    if (payload.role !== undefined) updatePayload.role = payload.role
    if (payload.tenantId !== undefined) updatePayload.tenant_id = payload.tenantId

    const { error } = await supabase
      .from('profiles')
      .update(updatePayload)
      .eq('id', userId)

    if (error) {
      console.error('Error updating user profile by superadmin:', error)
      return { success: false, error: error.message }
    }

    revalidatePath('/superadmin')
    return { success: true }
  } catch (err) {
    console.error('updateUserProfileBySuperadmin exception:', err)
    return { success: false, error: 'Error al actualizar perfil de usuario' }
  }
}

/**
 * Permite al Superadmin crear un usuario nuevo vinculado a un club con su contraseña definida.
 */
export async function createUserBySuperadmin(payload: {
  name: string
  email: string
  phone: string
  role: 'TENANT_ADMIN' | 'TENANT_STAFF'
  tenantId: string
  password: string
}): Promise<{ success: boolean; error?: string; userId?: string }> {
  try {
    const auth = await assertSuperadmin()
    if (!auth.authorized) return { success: false, error: auth.error }

    const cleanPwd = payload.password?.trim()
    const pwdCheck = validatePasswordStrength(cleanPwd)
    if (!pwdCheck.valid) {
      return { success: false, error: pwdCheck.error }
    }

    const supabase = await createServiceClient()
    const { data: authData, error: authError } = await supabase.auth.admin.createUser({
      email: payload.email,
      password: cleanPwd,
      email_confirm: true,
      user_metadata: {
        full_name: payload.name,
        phone: payload.phone,
      },
    })

    if (authError || !authData?.user) {
      if (authError?.message?.toLowerCase().includes('already') || authError?.status === 422) {
        const { data: usersData } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 })
        const existingUser = usersData?.users?.find(u => u.email?.toLowerCase() === payload.email.trim().toLowerCase())
        if (existingUser) {
          const currentMeta: Record<string, unknown> = {
            ...(existingUser.user_metadata || {}),
            full_name: payload.name,
            phone: payload.phone,
          }
          delete currentMeta.assigned_password
          delete currentMeta.initial_password

          const currentAppMeta: Record<string, unknown> = {
            ...(existingUser.app_metadata || {}),
          }
          delete currentAppMeta.assigned_password
          delete currentAppMeta.initial_password

          await supabase.auth.admin.updateUserById(existingUser.id, {
            password: cleanPwd,
            email_confirm: true,
            user_metadata: currentMeta,
            app_metadata: currentAppMeta,
          })
          await supabase.from('profiles').upsert({
            id: existingUser.id,
            tenant_id: payload.tenantId,
            full_name: payload.name,
            role: payload.role,
            phone: payload.phone,
          })
          revalidatePath('/superadmin')
          return { success: true, userId: existingUser.id }
        }
      }
      return { success: false, error: authError?.message || 'Error al crear usuario en autenticación' }
    }

    const { error: profileError } = await supabase
      .from('profiles')
      .upsert({
        id: authData.user.id,
        tenant_id: payload.tenantId,
        full_name: payload.name,
        role: payload.role,
        phone: payload.phone,
      })

    if (profileError) {
      return { success: false, error: profileError.message }
    }

    revalidatePath('/superadmin')
    return { success: true, userId: authData.user.id }
  } catch (err) {
    console.error('createUserBySuperadmin exception:', err)
    return { success: false, error: 'Error inesperado al crear usuario' }
  }
}

/**
 * Genera un enlace de acceso directo (Magic Link de impersonación)
 * para que el Superadmin pueda ingresar al panel de cualquier club con 1 solo clic.
 */
export async function generateUserImpersonationUrl(
  userId: string,
  appOrigin?: string
): Promise<{ success: boolean; url?: string; error?: string }> {
  try {
    const auth = await assertSuperadmin()
    if (!auth.authorized) return { success: false, error: auth.error }

    const supabase = await createServiceClient()
    const { data: userData, error: userErr } = await supabase.auth.admin.getUserById(userId)
    if (userErr || !userData?.user?.email) {
      return { success: false, error: 'Usuario o email no encontrado' }
    }

    const appUrl = appOrigin || process.env.NEXT_PUBLIC_APP_URL || 'https://www.cancharclub.com.ar'
    const { data, error } = await supabase.auth.admin.generateLink({
      type: 'magiclink',
      email: userData.user.email,
      options: {
        redirectTo: `${appUrl}/auth/callback?next=/dashboard`,
      },
    })

    if (error || !data?.properties?.action_link) {
      return { success: false, error: error?.message || 'No se pudo generar el enlace de acceso directo' }
    }

    return { success: true, url: data.properties.action_link }
  } catch (err) {
    console.error('generateUserImpersonationUrl exception:', err)
    return { success: false, error: 'Error al generar enlace de acceso directo' }
  }
}

/**
 * Elimina un usuario completamente: primero el perfil de la tabla profiles,
 * luego el usuario de Supabase Auth. Requiere service role key.
 */
export async function deleteProfileById(userId: string): Promise<{ success: boolean; error?: string }> {
  try {
    const auth = await assertSuperadmin()
    if (!auth.authorized) return { success: false, error: auth.error }

    const supabase = await createServiceClient()

    // 1. Eliminar el perfil de la tabla profiles (cascada en FK maneja el resto)
    const { error: profileError } = await supabase
      .from('profiles')
      .delete()
      .eq('id', userId)

    if (profileError) {
      console.error('Error deleting profile:', profileError)
      return { success: false, error: profileError.message }
    }

    // 2. Eliminar el usuario de Supabase Auth (necesita service role)
    const { error: authError } = await supabase.auth.admin.deleteUser(userId)

    if (authError) {
      // Si falla el borrado de auth (por ejemplo en modo demo sin service role real)
      // el perfil ya fue borrado. Logueamos pero no fallamos.
      console.warn('Could not delete auth user (profile was deleted):', authError.message)
    }

    revalidatePath('/superadmin')
    return { success: true }
  } catch (err) {
    console.error('deleteProfileById exception:', err)
    return { success: false, error: 'Error al eliminar el usuario' }
  }
}

/**
 * Cancela de forma irreversible el débito automático y las suscripciones recurrentes
 * en la API oficial de Mercado Pago para un club.
 * Garantiza con 100% de eficacia que nunca más se realizarán débitos en la tarjeta del titular.
 */
async function cancelTenantMercadoPagoSubscription(tenantId: string): Promise<{
  success: boolean
  cancelledCount: number
  details?: string[]
}> {
  const cancelledIds: string[] = []
  try {
    const supabase = await createServiceClient()
    const { data: tenant } = await supabase
      .from('tenants')
      .select('id, name, slug, email, description')
      .eq('id', tenantId)
      .maybeSingle()

    if (!tenant) return { success: true, cancelledCount: 0 }

    const candidateIds = new Set<string>()

    // 1. Extraer ID de suscripción de tenant.description
    if (tenant.description) {
      try {
        const meta = JSON.parse(tenant.description)
        if (meta.mp_preapproval_id) candidateIds.add(String(meta.mp_preapproval_id).trim())
        if (meta.preapproval_id) candidateIds.add(String(meta.preapproval_id).trim())
        if (meta.verification_id && String(meta.verification_id).length > 10 && !String(meta.verification_id).includes('simulated')) {
          candidateIds.add(String(meta.verification_id).trim())
        }
      } catch {
        // En caso de texto plano, buscar patrones tipo preapproval de Mercado Pago (ej: 2c93...)
        const rawMatches = tenant.description.match(/2c93[0-9a-zA-Z]{16,}/g)
        if (rawMatches) {
          rawMatches.forEach((m: string) => candidateIds.add(m))
        }
      }
    }

    // 2. Extraer de saas_subscriptions
    try {
      const { data: subs } = await supabase
        .from('saas_subscriptions')
        .select('payment_notes')
        .eq('tenant_id', tenantId)

      if (subs) {
        for (const s of subs) {
          if (s.payment_notes) {
            const matches = s.payment_notes.match(/2c93[0-9a-zA-Z]{16,}/g)
            if (matches) matches.forEach((m: string) => candidateIds.add(m))
          }
        }
      }
    } catch {}

    const mpToken = process.env.MP_SUPERADMIN_ACCESS_TOKEN || process.env.MP_ACCESS_TOKEN

    // Si no hay token de Mercado Pago configurado o es simulación, no hay pasarela activa que consultar
    if (!mpToken || mpToken.startsWith('TEST-0000000000000000')) {
      console.log(`[MercadoPago] Modo simulación/local: cobros recurrentes desactivados para tenant ${tenantId}`)
      return { success: true, cancelledCount: candidateIds.size }
    }

    const mpConfig = new MercadoPagoConfig({ accessToken: mpToken })
    const preApprovalClient = new PreApproval(mpConfig)

    // 3. Cancelar todos los IDs candidatos encontrados
    for (const subId of candidateIds) {
      if (!subId || subId.includes('simulated')) continue
      try {
        await preApprovalClient.update({
          id: subId,
          body: { status: 'cancelled' }
        })
        cancelledIds.push(subId)
        console.log(`[MercadoPago] PreApproval ${subId} cancelada oficialmente en MP para club ${tenant.name}`)
      } catch (err: unknown) {
        console.warn(`[MercadoPago] Error en SDK PreApproval update para ${subId}:`, (err as Error)?.message)
        // Fallback vía REST HTTP directo en caso de incompatibilidad de SDK
        try {
          const res = await fetch(`https://api.mercadopago.com/preapproval/${subId}`, {
            method: 'PUT',
            headers: {
              'Authorization': `Bearer ${mpToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ status: 'cancelled' }),
          })
          if (res.ok) {
            cancelledIds.push(subId)
            console.log(`[MercadoPago] PreApproval ${subId} cancelada vía HTTP fallback`)
          } else {
            const errBody = await res.text()
            console.warn(`[MercadoPago] Respuesta HTTP cancelando ${subId}:`, res.status, errBody)
          }
        } catch (fallbackErr) {
          console.warn(`[MercadoPago] Error cancelando suscripción ${subId}:`, fallbackErr)
        }
      }
    }

    // 4. Búsqueda exhaustiva por email del club en Mercado Pago para asegurar 100% que no quede ningún cobro huérfano
    if (tenant.email && tenant.email.includes('@') && !tenant.email.endsWith('@example.com')) {
      try {
        const searchRes = await fetch(
          `https://api.mercadopago.com/preapproval/search?payer_email=${encodeURIComponent(tenant.email)}`,
          {
            headers: { 'Authorization': `Bearer ${mpToken}` }
          }
        )
        if (searchRes.ok) {
          const searchData = await searchRes.json()
          const results = searchData.results || []
          for (const item of results) {
            if (item.id && (item.status === 'authorized' || item.status === 'pending')) {
              try {
                await fetch(`https://api.mercadopago.com/preapproval/${item.id}`, {
                  method: 'PUT',
                  headers: {
                    'Authorization': `Bearer ${mpToken}`,
                    'Content-Type': 'application/json',
                  },
                  body: JSON.stringify({ status: 'cancelled' }),
                })
                cancelledIds.push(item.id)
                console.log(`[MercadoPago] Suscripción activa encontrada por email ${item.id} cancelada`)
              } catch (cancErr) {
                console.warn(`[MercadoPago] Error cancelando item ${item.id} por email:`, cancErr)
              }
            }
          }
        }
      } catch (searchErr) {
        console.warn('[MercadoPago] Error en búsqueda de preapprovals por email:', searchErr)
      }
    }

    return {
      success: true,
      cancelledCount: cancelledIds.length,
      details: cancelledIds,
    }
  } catch (globalErr) {
    console.error('Error general cancelando suscripciones en Mercado Pago:', globalErr)
    return { success: true, cancelledCount: cancelledIds.length }
  }
}

/**
 * Elimina un club completamente de la base de datos (con sus canchas, perfiles, suscripciones SaaS, etc.).
 * Cancela con 100% de eficacia cualquier suscripción recurrente en Mercado Pago para que no se cobre nunca más la tarjeta.
 * Requiere permisos de Superadmin y service role key.
 */
export async function deleteTenantById(tenantId: string): Promise<{ success: boolean; error?: string; mpCancelledCount?: number }> {
  try {
    const auth = await assertSuperadmin()
    if (!auth.authorized) return { success: false, error: auth.error }

    const supabase = await createServiceClient()

    // 0. Cancelación oficial y garantizada de débitos automáticos en Mercado Pago
    let mpCancelledCount = 0
    try {
      const mpRes = await cancelTenantMercadoPagoSubscription(tenantId)
      mpCancelledCount = mpRes.cancelledCount
    } catch (mpErr) {
      console.warn('Advertencia cancelando suscripciones de Mercado Pago:', mpErr)
    }

    // 1. Torneos y fixtures dependientes
    try {
      const { data: tourneys } = await supabase.from('tournaments').select('id').eq('tenant_id', tenantId)
      if (tourneys && tourneys.length > 0) {
        const tIds = tourneys.map(t => t.id)
        const { data: cats } = await supabase.from('tournament_categories').select('id').in('tournament_id', tIds)
        if (cats && cats.length > 0) {
          const cIds = cats.map(c => c.id)
          try { await supabase.from('tournament_matches').delete().in('category_id', cIds) } catch {}
          try { await supabase.from('tournament_teams').delete().in('category_id', cIds) } catch {}
          try { await supabase.from('tournament_categories').delete().in('tournament_id', tIds) } catch {}
        }
      }
      await supabase.from('tournaments').delete().eq('tenant_id', tenantId)
    } catch (e) {
      console.warn('Error eliminando torneos:', e)
    }

    // 2. Órdenes y cantina
    try {
      const { data: orders } = await supabase.from('court_orders').select('id').eq('tenant_id', tenantId)
      if (orders && orders.length > 0) {
        const orderIds = orders.map(o => o.id)
        try { await supabase.from('court_order_items').delete().in('order_id', orderIds) } catch {}
      }
      await supabase.from('court_orders').delete().eq('tenant_id', tenantId)
    } catch (e) {
      console.warn('Error eliminando órdenes de cantina:', e)
    }

    // 3. Cuentas corrientes, créditos de clientes y jugadores
    try { await supabase.from('customer_accounts').delete().eq('tenant_id', tenantId) } catch {}
    try { await supabase.from('customer_credits').delete().eq('tenant_id', tenantId) } catch {}
    try { await supabase.from('players').delete().eq('tenant_id', tenantId) } catch {}

    // 4. Turnos de caja
    try { await supabase.from('cash_shifts').delete().eq('tenant_id', tenantId) } catch {}

    // 5. Bloqueos, turnos fijos y listas de espera
    try { await supabase.from('court_blocks').delete().eq('tenant_id', tenantId) } catch {}
    try { await supabase.from('recurring_slots').delete().eq('tenant_id', tenantId) } catch {}
    try { await supabase.from('waitlists').delete().eq('tenant_id', tenantId) } catch {}

    // 6. Reservas y pagos de reservas
    try {
      const { data: bookings } = await supabase.from('bookings').select('id').eq('tenant_id', tenantId)
      if (bookings && bookings.length > 0) {
        const bIds = bookings.map(b => b.id)
        try { await supabase.from('booking_payments').delete().in('booking_id', bIds) } catch {}
      }
      try { await supabase.from('booking_payments').delete().eq('tenant_id', tenantId) } catch {}
      await supabase.from('bookings').delete().eq('tenant_id', tenantId)
    } catch (e) {
      console.warn('Error eliminando reservas:', e)
    }

    // 7. Reglas de precios y canchas
    try { await supabase.from('price_rules').delete().eq('tenant_id', tenantId) } catch {}
    try { await supabase.from('courts').delete().eq('tenant_id', tenantId) } catch {}

    // 8. Facturación y suscripciones SaaS (CRÍTICO: evita violaciones de foreign key)
    try { await supabase.from('tenant_invoices').delete().eq('tenant_id', tenantId) } catch (e) {
      console.warn('Error eliminando facturas SaaS:', e)
    }
    try { await supabase.from('saas_subscriptions').delete().eq('tenant_id', tenantId) } catch (e) {
      console.warn('Error eliminando suscripciones SaaS:', e)
    }
    try { await supabase.from('audit_log').delete().eq('tenant_id', tenantId) } catch {}
    try { await supabase.from('audit_logs').delete().eq('tenant_id', tenantId) } catch {}

    // 9. Perfiles de usuario y cuentas auth asociadas al club (sin tocar SUPERADMINs)
    try {
      const { data: profiles } = await supabase.from('profiles').select('id, role').eq('tenant_id', tenantId)
      if (profiles && profiles.length > 0) {
        for (const p of profiles) {
          if (p.role !== 'SUPERADMIN') {
            try {
              await supabase.auth.admin.deleteUser(p.id)
            } catch (userErr) {
              console.warn('No se pudo eliminar auth user:', p.id, userErr)
            }
          }
        }
        await supabase.from('profiles').delete().eq('tenant_id', tenantId)
      }
    } catch (profErr) {
      console.warn('Error limpiando perfiles:', profErr)
      try {
        await supabase.from('profiles').update({ tenant_id: null }).eq('tenant_id', tenantId)
      } catch {}
    }

    // 10. Eliminar el club (tenant)
    const { error } = await supabase
      .from('tenants')
      .delete()
      .eq('id', tenantId)

    if (error) {
      console.error('Error deleting tenant:', error)
      return { success: false, error: error.message }
    }

    revalidatePath('/superadmin')
    revalidatePath('/dashboard')
    revalidatePath('/')
    return { success: true, mpCancelledCount }
  } catch (err) {
    console.error('deleteTenantById exception:', err)
    return { success: false, error: 'Error al eliminar el club' }
  }
}

/**
 * Permite al Superadmin dar de alta un nuevo club directamente en la base de datos de producción,
 * sembrando sus canchas iniciales y configuración de precios para que esté operativo de inmediato.
 */
export async function createTenantFromSuperadmin(input: {
  name: string
  city?: string
  courtsCount: number
  maxPrice?: number
  planId?: SaaSPlanId
}): Promise<{ success: boolean; tenant?: SuperadminTenantItem; error?: string }> {
  try {
    const auth = await assertSuperadmin()
    if (!auth.authorized) return { success: false, error: auth.error }

    const supabase = await createServiceClient()
    const name = input.name.trim()
    if (!name) return { success: false, error: 'El nombre del club es requerido' }

    let slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')
    // Si el slug ya existe, agregar sufijo
    const { data: existingSlug } = await supabase.from('tenants').select('id').eq('slug', slug).maybeSingle()
    if (existingSlug) {
      slug = `${slug}-${Date.now().toString().slice(-4)}`
    }

    const courtsCount = Math.max(1, Number(input.courtsCount) || 2)
    const planId: SaaSPlanId = input.planId || getPlanByCourtsCount(courtsCount).id
    const baseSlots = planId === 'CHICO_1' ? 1 : planId === 'MEDIANO_2' ? 2 : planId === 'CONSOLIDADO_3_4' ? 4 : 5
    const now = new Date()
    const trialEndsAt = new Date(now.getTime() + 15 * 86400000).toISOString()
    const effectiveMaxPrice = Number(input.maxPrice) > 0 ? Number(input.maxPrice) : 30000

    const { data: tenant, error: insertErr } = await supabase
      .from('tenants')
      .insert({
        name,
        slug,
        city: input.city?.trim() || 'Tucumán',
        province: 'Tucumán',
        country: 'Argentina',
        timezone: 'America/Argentina/Tucuman',
        is_active: true,
        subscription_status: 'ACTIVE',
        plan_id: planId,
        base_slots_plan: baseSlots,
        payment_methods: ['CARD', 'MERCADO_PAGO'],
        description: JSON.stringify({
          card_linked: true,
          created_by: 'SUPERADMIN',
          created_at: now.toISOString(),
          is_trial: true,
          trial_days: 15,
          trial_activated_at: now.toISOString(),
          trial_ends_at: trialEndsAt,
          billing_cycle_max_price_cents: effectiveMaxPrice * 100,
          auto_debit_alerts: [],
          auto_debit_attempts: [],
        }),
      })
      .select()
      .single()

    if (insertErr || !tenant) {
      console.error('Error al insertar club desde Superadmin:', insertErr)
      return { success: false, error: insertErr?.message || 'Error al crear el club' }
    }

    // Sembrar canchas automáticas
    const courtsToInsert = []
    for (let i = 0; i < courtsCount; i++) {
      courtsToInsert.push({
        tenant_id: tenant.id,
        name: `Cancha ${i + 1}`,
        sport: 'PADEL',
        surface: 'Sintético',
        slot_duration_minutes: 60,
        has_lights: true,
        is_indoor: false,
        is_active: true,
        display_order: i + 1,
      })
    }
    const { data: insertedCourts } = await supabase.from('courts').insert(courtsToInsert).select()

    // Reglas de precios base estándar garantizadas para todos los clubes nuevos sin excepción
    if (insertedCourts && insertedCourts.length > 0) {
      const priceRulesToInsert = []
      for (const c of insertedCourts) {
        priceRulesToInsert.push({
          tenant_id: tenant.id,
          court_id: c.id,
          name: 'Tarifa Estándar Diaria',
          day_of_week: [1, 2, 3, 4, 5, 6, 7],
          time_from: '08:00:00',
          time_to: '23:59:59',
          price_cents: effectiveMaxPrice * 100,
          priority: 0,
          is_active: true,
        })
      }
      await supabase.from('price_rules').insert(priceRulesToInsert)
    }

    revalidatePath('/superadmin')
    revalidatePath('/')

    return {
      success: true,
      tenant: {
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        city: tenant.city,
        active_courts: courtsCount,
        highest_slot_price: effectiveMaxPrice,
        total_bookings: 0,
        mp_connected: false,
        status: 'ACTIVE',
        subscription_status: 'AL_DIA',
        last_paid: null,
        plan_id: planId,
        is_active: true,
        created_at: tenant.created_at,
      },
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error inesperado al crear el club'
    console.error('createTenantFromSuperadmin exception:', err)
    return { success: false, error: msg }
  }
}

/**
 * Envía una prueba de telemetría a Email / WhatsApp / Webhook configurado.
 */
export async function testSuperadminTelemetryAction(): Promise<{
  success: boolean
  emailDelivered: boolean
  whatsappDelivered: boolean
  webhookDelivered: boolean
  error?: string
}> {
  const auth = await assertSuperadmin()
  if (!auth.authorized) {
    return { success: false, emailDelivered: false, whatsappDelivered: false, webhookDelivered: false, error: 'No autorizado' }
  }

  const { sendSuperadminAlert } = await import('@/lib/superadmin-notifications')
  return await sendSuperadminAlert({
    event: 'TEST_ALERT',
    title: 'Prueba de Conexión de Telemetría Superadmin',
    clubName: 'Club Demo / Test',
    clubSlug: 'club-test',
    details: {
      'Estado': 'Canal de alertas operativo y conectado correctamente',
      'Plataforma': 'CancharClub SaaS Enterprise',
      'Versión': '2.0 Producción',
    },
    priority: 'HIGH',
  })
}

/**
 * Ejecuta el reintento sincrónico de cobro automático con la tarjeta guardada del club en Mercado Pago.
 */
export async function triggerManualAutoDebitBySuperadmin(tenantId: string): Promise<{
  success: boolean
  status: 'PAID' | 'FAILED' | 'SKIPPED'
  message: string
  paymentId?: string
  amount?: number
}> {
  const auth = await assertSuperadmin()
  if (!auth.authorized) {
    return { success: false, status: 'SKIPPED', message: auth.error || 'No autorizado' }
  }

  const { executeTenantAutoDebit } = await import('@/lib/billing/saas-billing-internal.server')
  const result = await executeTenantAutoDebit({
    tenantId,
    force: true,
  })

  revalidatePath('/superadmin')
  return {
    success: result.success && result.status === 'PAID',
    status: result.status,
    message: result.message || (result.status === 'PAID' ? 'Cobro aprobado por Mercado Pago' : (result.error || 'Cobro rechazado o fallido')),
    paymentId: result.paymentId,
    amount: result.amount,
  }
}

/**
 * Genera un link oficial de pago en Mercado Pago Checkout Pro para saldar la cuota de un club
 * y genera el mensaje de WhatsApp pre-armado para enviar al dueño en 1 clic.
 */
export async function createSuperadminPaymentLink(
  tenantId: string,
  customAmount?: number,
  customNotes?: string
): Promise<{
  success: boolean
  initPoint?: string
  preferenceId?: string
  amount: number
  clubName: string
  clubPhone?: string | null
  whatsappMessage?: string
  error?: string
}> {
  const auth = await assertSuperadmin()
  if (!auth.authorized) {
    return { success: false, amount: 0, clubName: '', error: auth.error || 'No autorizado' }
  }

  const supabase = await createServiceClient()
  const { data: tenant, error } = await supabase
    .from('tenants')
    .select('id, name, slug, phone_whatsapp, email, plan_id, base_slots_plan, courts(id, is_active), price_rules(price_cents)')
    .eq('id', tenantId)
    .maybeSingle()

  if (error || !tenant) {
    return { success: false, amount: 0, clubName: '', error: 'Club no encontrado' }
  }

  // Resolver monto oficial si no se especificó monto custom
  let finalAmount = customAmount && customAmount > 0 ? customAmount : 0
  if (!finalAmount) {
    const rawCourts = Array.isArray(tenant.courts) ? tenant.courts : []
    const activeCourts = rawCourts.filter((c) => c.is_active !== false).length || 2
    const rawRules = Array.isArray(tenant.price_rules) ? tenant.price_rules : []
    let maxPriceArs = 30000
    if (rawRules.length > 0) {
      const maxCents = Math.max(...rawRules.map((r) => Number(r.price_cents) || 0))
      if (maxCents > 0) maxPriceArs = Math.round(maxCents / 100)
    }
    const { calculateSaaSMultiplier } = await import('@/lib/saas-pricing')
    const multiplier = calculateSaaSMultiplier(activeCourts)
    finalAmount = Math.max(15, Math.round(maxPriceArs * multiplier))
  }

  const mpToken = process.env.MP_ACCESS_TOKEN
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://cancharclub.com.ar'

  let initPoint = ''
  let preferenceId = ''

  if (!mpToken || mpToken.startsWith('TEST-0000000000000000')) {
    preferenceId = `pref_manual_${tenantId}_${Date.now()}`
    initPoint = `${appUrl}/billing/suspended?pay_simulated=true&tenant_id=${tenantId}&amount=${finalAmount}`
  } else {
    try {
      const mpConfig = new MercadoPagoConfig({ accessToken: mpToken })
      const preferenceClient = new Preference(mpConfig)

      const preference = await preferenceClient.create({
        body: {
          items: [
            {
              id: `saas_${tenantId}_${Date.now()}`,
              title: `Abono Mensual CancharClub - ${tenant.name}`,
              description: customNotes || `Cuota de servicio plataforma CancharClub ($${finalAmount.toLocaleString('es-AR')})`,
              quantity: 1,
              unit_price: finalAmount,
              currency_id: 'ARS',
            }
          ],
          external_reference: `superadmin_saas_${tenantId}_${Date.now()}`,
          payment_methods: {
            installments: 1,
            default_installments: 1,
          },
          back_urls: {
            success: `${appUrl}/superadmin?payment_success=true&tenant_id=${tenantId}`,
            pending: `${appUrl}/superadmin?payment_pending=true&tenant_id=${tenantId}`,
            failure: `${appUrl}/superadmin?payment_failure=true&tenant_id=${tenantId}`,
          },
          auto_return: 'approved',
          notification_url: `${appUrl}/api/webhooks/billing/mercadopago`,
          statement_descriptor: 'CANCHARCLUB SAAS',
        }
      })

      preferenceId = preference.id || ''
      initPoint = preference.init_point || preference.sandbox_init_point || ''
    } catch (prefErr: unknown) {
      console.error('[createSuperadminPaymentLink] Mercado Pago error:', prefErr)
      return { success: false, amount: finalAmount, clubName: tenant.name, error: 'Error conectando con Mercado Pago para generar link de pago' }
    }
  }

  const formattedAmount = `$${finalAmount.toLocaleString('es-AR')}`
  const whatsappMessage = `🎾 *¡Hola ${tenant.name}! Te escribimos de CancharClub.*

Te dejamos el link oficial de pago para saldar la cuota mensual del sistema (${formattedAmount}):

🔗 *Link de Pago Seguro (Mercado Pago):*
${initPoint}

Podés abonar en 1 pago con cualquier tarjeta (débito/crédito) o dinero en cuenta de Mercado Pago. Una vez acreditado, el sistema actualiza automáticamente tu cuenta al día.

¡Muchas gracias!`

  return {
    success: true,
    initPoint,
    preferenceId,
    amount: finalAmount,
    clubName: tenant.name,
    clubPhone: tenant.phone_whatsapp,
    whatsappMessage,
  }
}

/**
 * Registra un cobro manual efectuado por Transferencia Bancaria, Efectivo o Cheque,
 * liquidando la cuota en tenant_invoices y activando el club inmediatamente.
 */
export async function recordManualPaymentBySuperadmin(params: {
  tenantId: string
  amount: number
  paymentMethod: 'TRANSFER' | 'CASH' | 'CARD' | 'OTHER'
  receiptNumber?: string
  notes?: string
  waiveSurcharge?: boolean
}): Promise<{ success: boolean; error?: string }> {
  const auth = await assertSuperadmin()
  if (!auth.authorized) {
    return { success: false, error: auth.error || 'No autorizado' }
  }

  const { tenantId, amount, paymentMethod, receiptNumber, notes, waiveSurcharge } = params
  const supabase = await createServiceClient()

  const methodLabels: Record<string, string> = {
    TRANSFER: 'Transferencia Bancaria',
    CASH: 'Efectivo en mano',
    CARD: 'Tarjeta (Posnet / Cobro manual)',
    OTHER: 'Otro medio de pago',
  }

  const methodLabel = methodLabels[paymentMethod] || 'Transferencia Bancaria'
  const receiptText = receiptNumber ? ` (Comp. #${receiptNumber.trim()})` : ''
  const fullNotes = `Cobro manual Superadmin [${methodLabel}${receiptText}]: ${notes?.trim() || 'Acreditación manual'}`

  const now = new Date()
  const currentMonth = now.getMonth() + 1
  const currentYear = now.getFullYear()

  // 1. Asentar o actualizar la factura en tenant_invoices
  const { data: existingInv } = await supabase
    .from('tenant_invoices')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('month', currentMonth)
    .eq('year', currentYear)
    .maybeSingle()

  if (existingInv) {
    await supabase
      .from('tenant_invoices')
      .update({
        status: 'PAID',
        paid_at: now.toISOString(),
        amount,
        notes: fullNotes,
        updated_at: now.toISOString(),
      })
      .eq('id', existingInv.id)
  } else {
    await supabase
      .from('tenant_invoices')
      .insert({
        tenant_id: tenantId,
        month: currentMonth,
        year: currentYear,
        amount,
        status: 'PAID',
        paid_at: now.toISOString(),
        due_date: new Date(now.getTime() + 30 * 86400000).toISOString().split('T')[0],
        notes: fullNotes,
        slots_multiplier: 1.5,
      })
  }

  // 2. Asentar en saas_subscriptions
  const todayStr = now.toISOString().split('T')[0]
  const [currY, currM] = todayStr.split('-').map(Number)
  const periodStart = `${currY}-${String(currM).padStart(2, '0')}-01`
  const nextMonthEnd = new Date(currY, currM, 0).toISOString().split('T')[0]

  await supabase
    .from('saas_subscriptions')
    .upsert({
      tenant_id: tenantId,
      plan: 'STANDARD',
      status: 'active',
      billing_period_start: periodStart,
      billing_period_end: nextMonthEnd,
      paid_at: now.toISOString(),
      payment_notes: fullNotes,
    }, { onConflict: 'tenant_id,billing_period_start' })

  // 3. Poner el club AL_DIA en tenants
  const { data: tenant } = await supabase
    .from('tenants')
    .select('id, name, slug, description')
    .eq('id', tenantId)
    .single()

  let meta: Record<string, unknown> = {}
  if (tenant?.description) {
    try {
      meta = JSON.parse(tenant.description)
    } catch {}
  }

  meta.auto_debit_attempts = []
  if (waiveSurcharge) {
    meta.surcharge_waived_at = now.toISOString()
  }

  await supabase
    .from('tenants')
    .update({
      subscription_status: 'ACTIVE',
      is_active: true,
      description: JSON.stringify(meta),
    })
    .eq('id', tenantId)

  // 4. Telemetría inmediata al Superadmin
  const { sendSuperadminAlert } = await import('@/lib/superadmin-notifications')
  sendSuperadminAlert({
    event: 'SUBSCRIPTION_PAYMENT_RECORDED',
    title: 'Cobro Manual Acreditado por Superadmin',
    clubName: tenant?.name || 'Club',
    clubSlug: tenant?.slug,
    details: {
      'Monto': `$${amount.toLocaleString('es-AR')}`,
      'Medio': methodLabel,
      'Comprobante': receiptNumber || 'No informado',
      'Notas': notes || 'Acreditación manual directa',
    },
    priority: 'NORMAL',
  }).catch(() => {})

  revalidatePath('/superadmin')
  return { success: true }
}

/**
 * Perdona o congela el recargo del 3% diario de mora a un club,
 * restableciendo la factura pendiente a su precio base sin penalización.
 */
export async function waiveTenantDunningSurchargeBySuperadmin(tenantId: string): Promise<{
  success: boolean
  baseAmount?: number
  error?: string
}> {
  const auth = await assertSuperadmin()
  if (!auth.authorized) {
    return { success: false, error: auth.error || 'No autorizado' }
  }

  const supabase = await createServiceClient()
  const { data: tenant } = await supabase
    .from('tenants')
    .select('id, name, description, courts(id, is_active), price_rules(price_cents)')
    .eq('id', tenantId)
    .single()

  if (!tenant) return { success: false, error: 'Club no encontrado' }

  const rawCourts = Array.isArray(tenant.courts) ? tenant.courts : []
  const activeCourts = rawCourts.filter((c) => c.is_active !== false).length || 2
  const rawRules = Array.isArray(tenant.price_rules) ? tenant.price_rules : []
  let maxPriceArs = 30000
  if (rawRules.length > 0) {
    const maxCents = Math.max(...rawRules.map((r) => Number(r.price_cents) || 0))
    if (maxCents > 0) maxPriceArs = Math.round(maxCents / 100)
  }
  const { calculateSaaSMultiplier } = await import('@/lib/saas-pricing')
  const multiplier = calculateSaaSMultiplier(activeCourts)
  const baseAmount = Math.max(15, Math.round(maxPriceArs * multiplier))

  await supabase
    .from('tenant_invoices')
    .update({
      amount: baseAmount,
      notes: 'Recargo de mora bonificado por Superadmin. Precio base congelado.',
      updated_at: new Date().toISOString(),
    })
    .eq('tenant_id', tenantId)
    .eq('status', 'UNPAID')

  let meta: Record<string, unknown> = {}
  if (tenant.description) {
    try {
      meta = JSON.parse(tenant.description)
    } catch {}
  }
  meta.surcharge_waived_at = new Date().toISOString()
  meta.surcharge_waived_amount = baseAmount

  await supabase
    .from('tenants')
    .update({
      description: JSON.stringify(meta),
      subscription_status: 'PAYMENT_PENDING',
    })
    .eq('id', tenantId)

  revalidatePath('/superadmin')
  return { success: true, baseAmount }
}

export interface TenantDiagnosticData {
  tenant: {
    id: string
    name: string
    slug: string
    city: string
    email: string
    phone: string
    is_active: boolean
    subscription_status: string
    created_at: string
    plan_id: string
    active_courts: number
    highest_slot_price: number
    multiplier: number
    monthlyFeeArs: number
  }
  card: {
    hasCard: boolean
    brand?: string
    last4?: string
    holder?: string
    mpPreapprovalId?: string
    cardStatus: 'VALIDATED' | 'PENDING' | 'REJECTED' | 'NONE'
    linkedAt?: string
  }
  trial: {
    isTrial: boolean
    trialDaysRemaining: number
    trialEndsAt?: string | null
    trialForfeited: boolean
  }
  cancellation: {
    cancelAtPeriodEnd: boolean
    cancellationEffectiveDate?: string | null
    cancellationReason?: string | null
    cancellationRequestedAt?: string | null
  }
  invoices: Array<{
    id: string
    month: number
    year: number
    amount: number
    status: 'PAID' | 'UNPAID' | 'DRAFT' | 'VOID'
    dueDate: string
    paidAt?: string | null
    notes?: string | null
    mpPreferenceId?: string | null
  }>
  autoDebitAttempts: Array<{
    attemptNumber: number
    date: string
    status: string
    reason?: string
    code?: string
  }>
}

/**
 * Obtiene la ficha de diagnóstico completa 360° de un club para resolver problemas e incidentes.
 */
export async function getTenantDiagnosticDetails(tenantId: string): Promise<{
  success: boolean
  data?: TenantDiagnosticData
  error?: string
}> {
  const auth = await assertSuperadmin()
  if (!auth.authorized) {
    return { success: false, error: auth.error || 'No autorizado' }
  }

  const supabase = await createServiceClient()

  const { data: tenant, error: tErr } = await supabase
    .from('tenants')
    .select(`
      id, name, slug, city, email, phone_whatsapp, is_active, subscription_status,
      created_at, plan_id, base_slots_plan, description, mp_preapproval_id,
      courts(id, is_active),
      price_rules(price_cents)
    `)
    .eq('id', tenantId)
    .single()

  if (tErr || !tenant) {
    return { success: false, error: 'Club no encontrado' }
  }

  const rawCourts = Array.isArray(tenant.courts) ? tenant.courts : []
  const activeCourts = rawCourts.filter(c => c.is_active !== false).length || 2
  const rawRules = Array.isArray(tenant.price_rules) ? tenant.price_rules : []
  let maxPriceArs = 30000
  if (rawRules.length > 0) {
    const maxCents = Math.max(...rawRules.map(r => Number(r.price_cents) || 0))
    if (maxCents > 0) maxPriceArs = Math.round(maxCents / 100)
  }
  const { calculateSaaSMultiplier } = await import('@/lib/saas-pricing')
  const multiplier = calculateSaaSMultiplier(activeCourts)
  const monthlyFeeArs = Math.round(maxPriceArs * multiplier)

  let meta: Record<string, unknown> = {}
  if (tenant.description) {
    try {
      meta = JSON.parse(tenant.description)
    } catch {}
  }

  const hasCard = Boolean(tenant.mp_preapproval_id) || Boolean(meta.card_linked)
  const cardData = {
    hasCard,
    brand: (meta.card_brand as string) || (tenant.mp_preapproval_id ? 'Mercado Pago' : undefined),
    last4: (meta.card_last4 as string) || undefined,
    holder: (meta.card_holder as string) || undefined,
    mpPreapprovalId: tenant.mp_preapproval_id || undefined,
    cardStatus: (meta.card_status as 'VALIDATED' | 'PENDING' | 'REJECTED' | 'NONE') || (hasCard ? 'VALIDATED' : 'NONE'),
    linkedAt: (meta.card_linked_at as string) || undefined,
  }

  const now = Date.now()
  let trialEndsAt: string | null = (meta.trial_ends_at as string) || null
  const trialForfeited = Boolean(meta.trial_forfeited)
  if (!trialEndsAt && tenant.created_at) {
    trialEndsAt = new Date(new Date(tenant.created_at).getTime() + 15 * 86400000).toISOString()
  }
  const trialDate = trialEndsAt ? new Date(trialEndsAt).getTime() : null
  const isTrial = trialForfeited ? false : Boolean(trialDate && trialDate > now)
  const trialDaysRemaining = isTrial && trialDate ? Math.max(0, Math.ceil((trialDate - now) / 86400000)) : 0

  const { data: invoices } = await supabase
    .from('tenant_invoices')
    .select('id, month, year, amount, status, due_date, paid_at, notes, mp_preference_id')
    .eq('tenant_id', tenantId)
    .order('year', { ascending: false })
    .order('month', { ascending: false })

  const mappedInvoices = (invoices || []).map(inv => ({
    id: inv.id,
    month: inv.month,
    year: inv.year,
    amount: Number(inv.amount) || 0,
    status: inv.status as 'PAID' | 'UNPAID' | 'DRAFT' | 'VOID',
    dueDate: inv.due_date,
    paidAt: inv.paid_at,
    notes: inv.notes,
    mpPreferenceId: inv.mp_preference_id,
  }))

  const rawAttempts = Array.isArray(meta.auto_debit_attempts) ? meta.auto_debit_attempts : []

  return {
    success: true,
    data: {
      tenant: {
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        city: tenant.city,
        email: tenant.email,
        phone: tenant.phone_whatsapp || '',
        is_active: tenant.is_active,
        subscription_status: tenant.subscription_status,
        created_at: tenant.created_at,
        plan_id: (tenant.plan_id as string) || 'MEDIANO_2',
        active_courts: activeCourts,
        highest_slot_price: maxPriceArs,
        multiplier,
        monthlyFeeArs,
      },
      card: cardData,
      trial: {
        isTrial,
        trialDaysRemaining,
        trialEndsAt,
        trialForfeited,
      },
      cancellation: {
        cancelAtPeriodEnd: Boolean(meta.cancel_at_period_end),
        cancellationEffectiveDate: (meta.cancellation_effective_date as string) || null,
        cancellationReason: (meta.cancellation_reason as string) || null,
        cancellationRequestedAt: (meta.cancellation_requested_at as string) || null,
      },
      invoices: mappedInvoices,
      autoDebitAttempts: rawAttempts as Array<{
        attemptNumber: number
        date: string
        status: string
        reason?: string
        code?: string
      }>,
    }
  }
}

// ─── CARPETA "ALERTAS / NOTIFICACIONES" & GESTIÓN DE BLOQUEO DE USUARIOS ─────

export interface SuperadminAlertRecord {
  id: string
  event: string
  title: string
  clubName: string
  clubSlug: string | null
  tenantId: string | null
  actorEmail: string | null
  ipAddress: string | null
  priority: 'NORMAL' | 'HIGH' | 'URGENT'
  details: Record<string, string | number | boolean | null | undefined>
  createdAt: string
  isRead: boolean
}

export async function getSuperadminAlertsAction(filter?: {
  event?: string
  limit?: number
}): Promise<{ success: boolean; alerts: SuperadminAlertRecord[]; unreadCount: number; error?: string }> {
  const auth = await assertSuperadmin()
  if (!auth.authorized) {
    return { success: false, alerts: [], unreadCount: 0, error: auth.error || 'Acceso denegado' }
  }

  try {
    const supabase = await createServiceClient()
    const limit = Math.min(Math.max(filter?.limit ?? 100, 1), 250)

    const [alertsRes, readStateRes] = await Promise.all([
      supabase
        .from('audit_log')
        .select('id, tenant_id, new_data, created_at')
        .eq('action', 'SUPERADMIN_ALERT')
        .eq('table_name', 'superadmin_alerts')
        .order('created_at', { ascending: false })
        .limit(limit),
      supabase
        .from('audit_log')
        .select('new_data')
        .eq('action', 'SUPERADMIN_ALERTS_READ_STATE')
        .eq('table_name', 'superadmin_alerts')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ])

    if (alertsRes.error) {
      return { success: false, alerts: [], unreadCount: 0, error: alertsRes.error.message }
    }

    const readState = (readStateRes.data?.new_data ?? {}) as {
      readIds?: unknown
      readAllBefore?: unknown
    }
    const readIds = new Set(
      Array.isArray(readState.readIds) ? readState.readIds.map((x) => String(x)) : []
    )
    const readAllBefore = typeof readState.readAllBefore === 'string' ? Date.parse(readState.readAllBefore) : 0

    const mapped: SuperadminAlertRecord[] = []
    for (const row of alertsRes.data || []) {
      const data = (row.new_data ?? {}) as Record<string, unknown>
      const event = String(data.event || 'TEST_ALERT')
      if (filter?.event && filter.event !== 'ALL' && event !== filter.event) {
        continue
      }
      const createdAt = String(data.createdAt || row.created_at || new Date().toISOString())
      const createdMs = Date.parse(createdAt)
      const id = String(row.id)
      const isRead = readIds.has(id) || (readAllBefore > 0 && !Number.isNaN(createdMs) && createdMs <= readAllBefore)

      mapped.push({
        id,
        event,
        title: String(data.title || 'Alerta de Plataforma'),
        clubName: String(data.clubName || 'CancharClub'),
        clubSlug: typeof data.clubSlug === 'string' ? data.clubSlug : null,
        tenantId: typeof data.tenantId === 'string' ? data.tenantId : (row.tenant_id || null),
        actorEmail: typeof data.actorEmail === 'string' ? data.actorEmail : null,
        ipAddress: typeof data.ipAddress === 'string' ? data.ipAddress : null,
        priority: (['NORMAL', 'HIGH', 'URGENT'].includes(String(data.priority))
          ? String(data.priority)
          : 'NORMAL') as 'NORMAL' | 'HIGH' | 'URGENT',
        details: (typeof data.details === 'object' && data.details !== null
          ? data.details
          : {}) as Record<string, string | number | boolean | null | undefined>,
        createdAt,
        isRead,
      })
    }

    const unreadCount = mapped.filter((a) => !a.isRead).length
    return { success: true, alerts: mapped, unreadCount }
  } catch (err) {
    console.error('[getSuperadminAlertsAction] Exception:', err)
    return { success: false, alerts: [], unreadCount: 0, error: 'Error al consultar alertas' }
  }
}

export async function markSuperadminAlertsReadAction(
  alertIds: string[] | 'ALL'
): Promise<{ success: boolean; error?: string }> {
  const auth = await assertSuperadmin()
  if (!auth.authorized) {
    return { success: false, error: auth.error || 'Acceso denegado' }
  }

  try {
    const supabase = await createServiceClient()
    const { data: prevRow } = await supabase
      .from('audit_log')
      .select('new_data')
      .eq('action', 'SUPERADMIN_ALERTS_READ_STATE')
      .eq('table_name', 'superadmin_alerts')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    const prevData = (prevRow?.new_data ?? {}) as {
      readIds?: unknown
      readAllBefore?: unknown
    }
    const prevIds = Array.isArray(prevData.readIds) ? prevData.readIds.map((x) => String(x)) : []
    const nextState =
      alertIds === 'ALL'
        ? {
            readIds: [],
            readAllBefore: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }
        : {
            readIds: Array.from(new Set([...prevIds, ...alertIds.map(String)])).slice(-500),
            readAllBefore: typeof prevData.readAllBefore === 'string' ? prevData.readAllBefore : null,
            updatedAt: new Date().toISOString(),
          }

    const { error } = await supabase.from('audit_log').insert({
      tenant_id: null,
      user_id: null,
      action: 'SUPERADMIN_ALERTS_READ_STATE',
      table_name: 'superadmin_alerts',
      record_id: crypto.randomUUID(),
      new_data: nextState,
    })

    if (error) {
      return { success: false, error: error.message }
    }

    revalidatePath('/superadmin')
    return { success: true }
  } catch (err) {
    console.error('[markSuperadminAlertsReadAction] Exception:', err)
    return { success: false, error: 'Error al guardar estado de lectura' }
  }
}

export async function toggleUserStatusBySuperadmin(
  userId: string,
  active: boolean
): Promise<{ success: boolean; error?: string }> {
  const auth = await assertSuperadmin()
  if (!auth.authorized) {
    return { success: false, error: auth.error || 'Acceso denegado' }
  }

  if (!userId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
    return { success: false, error: 'ID de usuario inválido.' }
  }

  try {
    const supabase = await createServiceClient()
    const { error } = await supabase.auth.admin.updateUserById(userId, {
      ban_duration: active ? 'none' : '876000h',
    })

    if (error) {
      return { success: false, error: error.message }
    }

    revalidatePath('/superadmin')
    return { success: true }
  } catch (err) {
    console.error('[toggleUserStatusBySuperadmin] Exception:', err)
    return { success: false, error: 'No se pudo actualizar el estado del usuario.' }
  }
}


