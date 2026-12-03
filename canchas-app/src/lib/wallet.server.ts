import 'server-only'

import { createServiceClient } from '@/lib/supabase/server'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function getPhoneSearchVariants(rawPhone: string): { cleanPhone: string; variants: string[]; orCondition: string } {
  const clean = (rawPhone || '').replace(/\D/g, '')
  const variants = new Set<string>()
  if (clean) {
    variants.add(clean)
    variants.add(`+${clean}`)
    let national = clean
    if (clean.startsWith('549') && clean.length >= 11) {
      national = clean.slice(3)
    } else if (clean.startsWith('54') && clean.length >= 10) {
      national = clean.slice(2)
    } else if (clean.startsWith('0') && clean.length >= 10) {
      national = clean.slice(1)
    }

    if (national.length >= 8) {
      variants.add(national)
      variants.add(`549${national}`)
      variants.add(`+549${national}`)
      variants.add(`54${national}`)
      variants.add(`+54${national}`)
      variants.add(`0${national}`)
    }
  }

  const suffix = clean.length >= 10 ? clean.slice(-10) : ''
  const conditions = [
    ...Array.from(variants).map(v => `customer_phone.eq."${v}"`),
    ...(suffix ? [`customer_phone.ilike."%${suffix}"`] : []),
  ]

  return { cleanPhone: clean, variants: Array.from(variants), orCondition: conditions.join(',') }
}

/**
 * Aplica saldo a favor de la billetera persistente del cliente (customer_credits) descontando
 * el monto de los créditos disponibles en base de datos. Uso interno exclusivo de servidor.
 */
export async function applyWalletCreditInternal(
  rawPhone: string,
  amountToUse: number,
  tenantId?: string,
  bookingId?: string
): Promise<{ success: boolean; appliedAmount: number; remainingBalance: number; error?: string }> {
  const { cleanPhone, variants, orCondition } = getPhoneSearchVariants(rawPhone)
  if (cleanPhone.length < 8) {
    return { success: false, appliedAmount: 0, remainingBalance: 0, error: 'Número de teléfono inválido' }
  }

  if (!tenantId || !tenantId.trim()) {
    return { success: false, appliedAmount: 0, remainingBalance: 0, error: 'Identificador del club requerido para aplicar saldo a favor' }
  }

  if (typeof amountToUse !== 'number' || !Number.isFinite(amountToUse) || amountToUse <= 0) {
    return { success: false, appliedAmount: 0, remainingBalance: 0, error: 'Monto a aplicar inválido' }
  }

  try {
    const nowIso = new Date().toISOString()
    const cleanTenantId = tenantId.trim()
    const supabase = await createServiceClient()

    // 1. Intentar consumo atómico mediante PostgreSQL RPC con bloqueo exclusivo FOR UPDATE
    try {
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('consume_customer_credits_atomic', {
        p_tenant_id: cleanTenantId,
        p_phone_variants: variants,
        p_amount_to_use: Math.round(amountToUse),
        p_booking_id: bookingId || null,
        p_reason: bookingId ? `Utilizado en reserva ${bookingId.slice(0, 8)}` : 'Utilizado en reserva',
      })

      if (!rpcErr && rpcRes && typeof rpcRes === 'object') {
        const resObj = rpcRes as { success: boolean; applied_amount?: number; remaining_balance?: number; error?: string }
        if (resObj.success) {
          return {
            success: true,
            appliedAmount: Number(resObj.applied_amount) || 0,
            remainingBalance: Number(resObj.remaining_balance) || 0,
          }
        } else if (resObj.error && !resObj.error.includes('function') && !resObj.error.includes('does not exist')) {
          return {
            success: false,
            appliedAmount: 0,
            remainingBalance: 0,
            error: resObj.error,
          }
        }
      }
    } catch (rpcEx) {
      console.warn('[applyWalletCreditInternal] RPC fallback to optimistic client-side update:', rpcEx)
    }

    // 2. Fallback de concurrencia optimista con chequeo de estado 'AVAILABLE'
    const { data: availableCredits, error } = await supabase
      .from('customer_credits')
      .select('id, amount_ars, status, expires_at, customer_phone, customer_name')
      .eq('tenant_id', cleanTenantId)
      .or(orCondition)
      .eq('status', 'AVAILABLE')
      .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
      .order('created_at', { ascending: true })

    if (error || !availableCredits || availableCredits.length === 0) {
      return { success: false, appliedAmount: 0, remainingBalance: 0, error: 'No disponés de saldo a favor' }
    }

    const totalAvailable = availableCredits.reduce((sum, c) => sum + (Number(c.amount_ars) || 0), 0)
    let needed = Math.min(totalAvailable, Math.round(amountToUse))
    let actuallyDeducted = 0

    for (const credit of availableCredits) {
      if (needed <= 0) break
      if (credit.expires_at && credit.expires_at <= nowIso) continue
      const creditAmt = Number(credit.amount_ars) || 0
      if (creditAmt <= 0) continue

      if (creditAmt <= needed) {
        const updateFields: Record<string, unknown> = {
          status: 'USED',
          used_at: nowIso,
        }
        if (bookingId) {
          updateFields.reason = `Utilizado en reserva ${bookingId.slice(0, 8)}`
          updateFields.source_booking_id = bookingId
        }

        const { data: updated, error: updateErr } = await supabase
          .from('customer_credits')
          .update(updateFields)
          .eq('id', credit.id)
          .eq('status', 'AVAILABLE')
          .select('id')

        if (updateErr || !updated || updated.length === 0) {
          continue
        }

        needed -= creditAmt
        actuallyDeducted += creditAmt
      } else {
        const consumedAmount = needed
        const remaining = creditAmt - consumedAmount

        const { data: updated, error: updateErr } = await supabase
          .from('customer_credits')
          .update({
            amount_ars: remaining,
          })
          .eq('id', credit.id)
          .eq('status', 'AVAILABLE')
          .eq('amount_ars', creditAmt)
          .select('id')

        if (updateErr || !updated || updated.length === 0) {
          continue
        }

        await supabase.from('customer_credits').insert({
          tenant_id: cleanTenantId,
          customer_phone: credit.customer_phone || '',
          customer_name: credit.customer_name || 'Cliente',
          amount_ars: consumedAmount,
          status: 'USED',
          source_booking_id: bookingId || null,
          reason: bookingId ? `Utilizado en reserva ${bookingId.slice(0, 8)}` : 'Utilizado en reserva',
          used_at: nowIso,
          expires_at: credit.expires_at || null,
        })

        actuallyDeducted += consumedAmount
        needed = 0
      }
    }

    if (actuallyDeducted === 0) {
      return {
        success: false,
        appliedAmount: 0,
        remainingBalance: 0,
        error: 'El saldo ya fue utilizado en otra operación o no está disponible'
      }
    }

    const remainingBalance = Math.max(0, totalAvailable - actuallyDeducted)

    return {
      success: true,
      appliedAmount: actuallyDeducted,
      remainingBalance
    }
  } catch (err) {
    console.error('[applyWalletCreditInternal] Error:', err)
    return { success: false, appliedAmount: 0, remainingBalance: 0, error: 'Error al aplicar saldo a favor' }
  }
}

/**
 * Reembolsa saldo a favor en caso de que una reserva falle posteriormente. Uso interno exclusivo.
 */
export async function refundWalletCreditInternal(
  rawPhone: string,
  amountToRefund: number,
  tenantId: string,
  reason = 'Reversión por checkout fallido'
): Promise<{ success: boolean; error?: string }> {
  const cleanPhone = (rawPhone || '').replace(/\D/g, '')
  if (cleanPhone.length < 8 || !tenantId || amountToRefund <= 0) {
    return { success: false, error: 'Parámetros inválidos para reembolso' }
  }

  try {
    const supabase = await createServiceClient()
    await supabase.from('customer_credits').insert({
      tenant_id: tenantId.trim(),
      customer_phone: cleanPhone,
      customer_name: 'Jugador',
      amount_ars: Math.round(amountToRefund),
      status: 'AVAILABLE',
      reason,
      expires_at: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(),
    })
    return { success: true }
  } catch (err) {
    console.error('[refundWalletCreditInternal] Error:', err)
    return { success: false, error: 'Error al reincorporar saldo' }
  }
}

/**
 * Reintegra de forma atómica créditos de billetera virtual consumidos en una reserva al cancelarse.
 */
export async function refundWalletCreditForBookingInternal(
  tenantId: string,
  bookingId: string
): Promise<{ success: boolean; refundedCount?: number }> {
  if (!tenantId || !bookingId || !UUID_REGEX.test(bookingId.trim())) {
    return { success: false }
  }

  const cleanBookingId = bookingId.trim()

  try {
    const supabase = await createServiceClient()

    // 1. Intentar reversión atómica mediante PostgreSQL RPC
    try {
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('refund_customer_credits_atomic', {
        p_tenant_id: tenantId,
        p_booking_id: cleanBookingId,
      })

      if (!rpcErr && rpcRes && typeof rpcRes === 'object') {
        const resObj = rpcRes as { success: boolean; refunded_count?: number }
        if (resObj.success) {
          return { success: true, refundedCount: Number(resObj.refunded_count) || 0 }
        }
      }
    } catch (rpcEx) {
      console.warn('[refundWalletCreditForBookingInternal] RPC fallback to client query:', rpcEx)
    }

    const shortId = cleanBookingId.slice(0, 8).replace(/[^a-zA-Z0-9-]/g, '')

    const { data: usedCredits, error: findErr } = await supabase
      .from('customer_credits')
      .select('id, amount_ars, reason')
      .eq('tenant_id', tenantId)
      .eq('status', 'USED')
      .or(`source_booking_id.eq.${cleanBookingId},reason.ilike.%${shortId}%`)

    if (findErr || !usedCredits || usedCredits.length === 0) {
      return { success: true, refundedCount: 0 }
    }

    for (const credit of usedCredits) {
      await supabase
        .from('customer_credits')
        .update({
          status: 'AVAILABLE',
          reason: `Saldo reintegrado por cancelación de reserva ${shortId}`,
          used_at: null,
          source_booking_id: null,
        })
        .eq('id', credit.id)
    }

    return { success: true, refundedCount: usedCredits.length }
  } catch (err) {
    console.warn('[refundWalletCreditForBookingInternal] Error:', err)
    return { success: false }
  }
}
