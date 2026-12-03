import 'server-only'

import { createServiceClient } from '@/lib/supabase/server'
import { getArgentinaTodayIso } from '@/lib/utils'

export interface PromoCoupon {
  id: string
  code: string
  discountType: 'PERCENT' | 'FIXED_ARS'
  discountValue: number
  minAmountArs?: number
  maxUses?: number | null
  usedCount: number
  expiresAt?: string | null
  isActive: boolean
  createdAt: string
}

export interface CouponValidationResult {
  valid: boolean
  discountArs: number
  finalAmountArs: number
  couponCode?: string
  couponId?: string
  error?: string
}

export function normalizeCouponCode(raw: string): string {
  return (raw || '').trim().toUpperCase().replace(/\s+/g, '')
}

/**
 * Evalúa un cupón promocional en memoria de forma pura y determinística (zona horaria Argentina UTC-3).
 */
export function evaluatePromoCoupon(
  coupons: PromoCoupon[],
  rawCode: string,
  totalAmountArs: number,
  todayIso: string = getArgentinaTodayIso()
): CouponValidationResult {
  const normalized = normalizeCouponCode(rawCode)
  const safeTotal = Math.max(0, Math.round(Number(totalAmountArs) || 0))

  if (!normalized || normalized.length < 3) {
    return {
      valid: false,
      discountArs: 0,
      finalAmountArs: safeTotal,
      error: 'Ingresá un código de cupón válido.',
    }
  }

  const coupon = coupons.find((c) => normalizeCouponCode(c.code) === normalized)
  if (!coupon) {
    return {
      valid: false,
      discountArs: 0,
      finalAmountArs: safeTotal,
      error: 'El código de cupón no existe para este club.',
    }
  }

  if (!coupon.isActive) {
    return {
      valid: false,
      discountArs: 0,
      finalAmountArs: safeTotal,
      error: 'Este cupón se encuentra desactivado.',
    }
  }

  if (coupon.expiresAt && coupon.expiresAt.slice(0, 10) < todayIso) {
    return {
      valid: false,
      discountArs: 0,
      finalAmountArs: safeTotal,
      error: 'Este cupón ya venció.',
    }
  }

  if (
    typeof coupon.maxUses === 'number' &&
    coupon.maxUses > 0 &&
    (coupon.usedCount || 0) >= coupon.maxUses
  ) {
    return {
      valid: false,
      discountArs: 0,
      finalAmountArs: safeTotal,
      error: 'Este cupón alcanzó su límite máximo de usos.',
    }
  }

  const minAmount = Math.max(0, Number(coupon.minAmountArs) || 0)
  if (minAmount > 0 && safeTotal < minAmount) {
    return {
      valid: false,
      discountArs: 0,
      finalAmountArs: safeTotal,
      error: `Este cupón requiere una reserva mínima de $${minAmount.toLocaleString('es-AR')}.`,
    }
  }

  let discountArs = 0
  if (coupon.discountType === 'PERCENT') {
    const pct = Math.min(90, Math.max(1, Number(coupon.discountValue) || 0))
    discountArs = Math.round((safeTotal * pct) / 100)
  } else {
    discountArs = Math.round(Math.max(0, Number(coupon.discountValue) || 0))
  }

  discountArs = Math.min(safeTotal, Math.max(0, discountArs))
  const finalAmountArs = Math.max(0, safeTotal - discountArs)

  return {
    valid: true,
    discountArs,
    finalAmountArs,
    couponCode: normalizeCouponCode(coupon.code),
    couponId: coupon.id,
  }
}

export async function readTenantPromoCouponsInternal(
  tenantId: string
): Promise<{ coupons: PromoCoupon[]; meta: Record<string, unknown> }> {
  const supabase = await createServiceClient()
  const { data: tenant } = await supabase
    .from('tenants')
    .select('description')
    .eq('id', tenantId)
    .maybeSingle()

  let meta: Record<string, unknown> = {}
  if (tenant?.description) {
    try {
      const parsed = JSON.parse(tenant.description) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        meta = parsed as Record<string, unknown>
      } else {
        meta = { raw_notes: tenant.description }
      }
    } catch {
      meta = { raw_notes: tenant.description }
    }
  }

  const rawList = Array.isArray(meta.promo_coupons) ? (meta.promo_coupons as PromoCoupon[]) : []
  return { coupons: rawList, meta }
}

export async function writeTenantPromoCouponsInternal(
  tenantId: string,
  meta: Record<string, unknown>,
  coupons: PromoCoupon[]
): Promise<{ success: boolean; error?: string }> {
  const supabase = await createServiceClient()
  const updatedMeta = { ...meta, promo_coupons: coupons }
  const { error } = await supabase
    .from('tenants')
    .update({
      description: JSON.stringify(updatedMeta),
      updated_at: new Date().toISOString(),
    })
    .eq('id', tenantId)

  if (error) {
    return { success: false, error: error.message }
  }
  return { success: true }
}

export async function evaluatePromoCouponInternal(params: {
  tenantId: string
  code: string
  totalAmountArs: number
}): Promise<CouponValidationResult> {
  const cleanTenantId = (params.tenantId || '').trim()
  if (!cleanTenantId) {
    return {
      valid: false,
      discountArs: 0,
      finalAmountArs: Math.max(0, Math.round(Number(params.totalAmountArs) || 0)),
      error: 'Club inválido para validar cupón.',
    }
  }
  const { coupons } = await readTenantPromoCouponsInternal(cleanTenantId)
  return evaluatePromoCoupon(coupons, params.code, params.totalAmountArs)
}

export async function consumePromoCouponUsageInternal(
  tenantId: string,
  couponId: string
): Promise<void> {
  try {
    const { coupons, meta } = await readTenantPromoCouponsInternal(tenantId)
    const updated = coupons.map((c) =>
      c.id === couponId ? { ...c, usedCount: (c.usedCount || 0) + 1 } : c
    )
    await writeTenantPromoCouponsInternal(tenantId, meta, updated)
  } catch (err) {
    console.warn('[consumePromoCouponUsageInternal] Error actualizando contador:', err)
  }
}
