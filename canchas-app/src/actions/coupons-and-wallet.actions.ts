'use server'

import { createServiceClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { getArgentinaTodayIso } from '@/lib/utils'
import { getPhoneSearchVariants } from '@/lib/wallet.server'
import { assertTenantAdmin, assertTenantMember } from '@/lib/auth-security'
import { checkRateLimit, getClientIpFromHeaders } from '@/lib/rate-limiter'
import {
  type PromoCoupon,
  type CouponValidationResult,
  normalizeCouponCode,
  readTenantPromoCouponsInternal,
  writeTenantPromoCouponsInternal,
  evaluatePromoCouponInternal,
} from '@/lib/coupons.server'

export type { PromoCoupon, CouponValidationResult }

export interface PlayerWallet {
  phone: string
  balanceArs: number
  lastUpdated: string
  history: {
    id: string
    date: string
    concept: string
    amountArs: number
    type: 'CREDIT' | 'DEBIT'
  }[]
}

/**
 * Consulta el saldo a favor de un jugador directamente desde la tabla persistente customer_credits
 */
export async function getPlayerWalletBalance(rawPhone: string, tenantId?: string): Promise<PlayerWallet> {
  const { cleanPhone, orCondition } = getPhoneSearchVariants(rawPhone)
  if (cleanPhone.length < 8 || !tenantId || !tenantId.trim()) {
    return {
      phone: cleanPhone || '',
      balanceArs: 0,
      lastUpdated: getArgentinaTodayIso(),
      history: []
    }
  }

  try {
    const clientIp = await getClientIpFromHeaders()
    const cleanTenantId = tenantId.trim()
    const rl = await checkRateLimit(`wallet:${clientIp}:${cleanTenantId}`, 20, 60)
    if (!rl.success) {
      return {
        phone: cleanPhone,
        balanceArs: 0,
        lastUpdated: getArgentinaTodayIso(),
        history: []
      }
    }

    const memberCheck = await assertTenantMember(cleanTenantId)
    const supabase = await createServiceClient()
    const { data: credits, error } = await supabase
      .from('customer_credits')
      .select('id, amount_ars, status, reason, created_at, used_at, expires_at')
      .eq('tenant_id', cleanTenantId)
      .or(orCondition)

    if (error || !credits) {
      return {
        phone: cleanPhone,
        balanceArs: 0,
        lastUpdated: getArgentinaTodayIso(),
        history: []
      }
    }

    const now = new Date()
    const nowIso = now.toISOString()
    const availableCredits = credits.filter(c => {
      const isAvailable = c.status === 'AVAILABLE'
      const notExpired = !c.expires_at || c.expires_at > nowIso
      return isAvailable && notExpired
    })
    const balanceArs = availableCredits.reduce((sum, c) => sum + (Number(c.amount_ars) || 0), 0)

    const history = memberCheck.authorized
      ? credits.map(c => {
          const isExpired = c.status === 'AVAILABLE' && Boolean(c.expires_at && c.expires_at <= nowIso)
          return {
            id: c.id,
            date: c.created_at ? getArgentinaTodayIso(new Date(c.created_at)) : getArgentinaTodayIso(),
            concept: isExpired ? `${c.reason || 'Saldo a favor'} (Vencido)` : (c.reason || 'Saldo a favor por cancelación'),
            amountArs: Number(c.amount_ars) || 0,
            type: (c.status === 'USED' ? 'DEBIT' : 'CREDIT') as 'CREDIT' | 'DEBIT'
          }
        })
      : []

    return {
      phone: cleanPhone,
      balanceArs,
      lastUpdated: getArgentinaTodayIso(),
      history
    }
  } catch (err) {
    console.error('[getPlayerWalletBalance] Error querying customer_credits:', err)
    return {
      phone: cleanPhone,
      balanceArs: 0,
      lastUpdated: getArgentinaTodayIso(),
      history: []
    }
  }
}

// ─── CUPONES PROMOCIONALES DEL CLUB ──────────────────────────────────────────

/**
 * Lista los cupones promocionales configurados por el club.
 */
export async function getTenantCoupons(tenantId: string): Promise<PromoCoupon[]> {
  try {
    const cleanTenantId = (tenantId || '').trim()
    if (!cleanTenantId) return []

    const auth = await assertTenantMember(cleanTenantId)
    if (!auth.authorized) return []

    const { coupons } = await readTenantPromoCouponsInternal(cleanTenantId)
    return coupons
  } catch (err) {
    console.error('[getTenantCoupons] Error:', err)
    return []
  }
}

/**
 * Crea o actualiza un cupón promocional del club (solo TENANT_ADMIN / SUPERADMIN).
 */
export async function saveTenantCoupon(
  tenantId: string,
  input: {
    id?: string
    code: string
    discountType: 'PERCENT' | 'FIXED_ARS'
    discountValue: number
    minAmountArs?: number
    maxUses?: number | null
    expiresAt?: string | null
    isActive?: boolean
  }
): Promise<{ success: boolean; coupon?: PromoCoupon; error?: string }> {
  try {
    const cleanTenantId = (tenantId || '').trim()
    if (!cleanTenantId) {
      return { success: false, error: 'Club no especificado.' }
    }

    const auth = await assertTenantAdmin(cleanTenantId)
    if (!auth.authorized) {
      return { success: false, error: auth.error || 'No autorizado.' }
    }

    const code = normalizeCouponCode(input.code)
    if (!/^[A-Z0-9_-]{3,24}$/.test(code)) {
      return {
        success: false,
        error: 'El código debe tener entre 3 y 24 caracteres alfanuméricos (A-Z, 0-9, _ o -).',
      }
    }

    const discountValue = Number(input.discountValue) || 0
    if (input.discountType === 'PERCENT' && (discountValue < 1 || discountValue > 90)) {
      return {
        success: false,
        error: 'El descuento porcentual debe estar entre 1% y 90%.',
      }
    }
    if (input.discountType === 'FIXED_ARS' && discountValue <= 0) {
      return {
        success: false,
        error: 'El descuento fijo en ARS debe ser mayor a $0.',
      }
    }

    const { coupons, meta } = await readTenantPromoCouponsInternal(cleanTenantId)
    const existingDuplicate = coupons.find(
      (c) => normalizeCouponCode(c.code) === code && c.id !== input.id
    )
    if (existingDuplicate) {
      return { success: false, error: `Ya existe otro cupón con el código "${code}".` }
    }

    const existing = input.id ? coupons.find((c) => c.id === input.id) : undefined
    const nextCoupon: PromoCoupon = {
      id: existing?.id || crypto.randomUUID(),
      code,
      discountType: input.discountType,
      discountValue: Math.round(discountValue),
      minAmountArs: input.minAmountArs ? Math.max(0, Math.round(input.minAmountArs)) : 0,
      maxUses:
        input.maxUses !== undefined && input.maxUses !== null && Number(input.maxUses) > 0
          ? Math.round(Number(input.maxUses))
          : null,
      usedCount: existing?.usedCount || 0,
      expiresAt: input.expiresAt ? input.expiresAt.slice(0, 10) : null,
      isActive: input.isActive !== undefined ? input.isActive : true,
      createdAt: existing?.createdAt || new Date().toISOString(),
    }

    const nextCoupons = existing
      ? coupons.map((c) => (c.id === existing.id ? nextCoupon : c))
      : [nextCoupon, ...coupons]

    const writeRes = await writeTenantPromoCouponsInternal(cleanTenantId, meta, nextCoupons)
    if (!writeRes.success) {
      return { success: false, error: writeRes.error || 'Error guardando cupón.' }
    }

    revalidatePath('/dashboard/precios')
    revalidatePath('/club/[slug]', 'page')
    return { success: true, coupon: nextCoupon }
  } catch (err) {
    console.error('[saveTenantCoupon] Error:', err)
    return { success: false, error: 'Error al guardar cupón promocional.' }
  }
}

/**
 * Elimina un cupón promocional del club (solo TENANT_ADMIN / SUPERADMIN).
 */
export async function deleteTenantCoupon(
  tenantId: string,
  couponId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const cleanTenantId = (tenantId || '').trim()
    if (!cleanTenantId || !couponId) {
      return { success: false, error: 'Parámetros inválidos.' }
    }

    const auth = await assertTenantAdmin(cleanTenantId)
    if (!auth.authorized) {
      return { success: false, error: auth.error || 'No autorizado.' }
    }

    const { coupons, meta } = await readTenantPromoCouponsInternal(cleanTenantId)
    const nextCoupons = coupons.filter((c) => c.id !== couponId)
    const writeRes = await writeTenantPromoCouponsInternal(cleanTenantId, meta, nextCoupons)
    if (!writeRes.success) {
      return { success: false, error: writeRes.error || 'No se pudo eliminar el cupón.' }
    }

    revalidatePath('/dashboard/precios')
    return { success: true }
  } catch (err) {
    console.error('[deleteTenantCoupon] Error:', err)
    return { success: false, error: 'Error eliminando cupón.' }
  }
}

/**
 * Valida un cupón promocional en el checkout público sin consumir su uso aún.
 */
export async function validatePromoCoupon(params: {
  tenantId: string
  code: string
  totalAmountArs: number
}): Promise<CouponValidationResult> {
  try {
    return await evaluatePromoCouponInternal(params)
  } catch (err) {
    console.error('[validatePromoCoupon] Error:', err)
    return {
      valid: false,
      discountArs: 0,
      finalAmountArs: Math.max(0, Math.round(Number(params.totalAmountArs) || 0)),
      error: 'Error validando el cupón promocional.',
    }
  }
}
