'use server'
// src/actions/waitlist.actions.ts
// ==============================================================================
// SERVER ACTIONS — Lista de Espera Automática con Prioridad de 10 min (Horarios Pico)
// Acciones públicas y de staff endurecidas (operaciones internas en waitlist-internal.server.ts).
// ==============================================================================

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { isSlotTimeInPast } from '@/lib/utils'
import { assertTenantMember } from '@/lib/auth-security'
import { sanitizeText } from '@/lib/sanitize'
import {
  advanceWaitlistCascade,
  processWaitlistOnCancellation,
  type WaitlistNotificationResult,
} from '@/lib/waitlist-internal.server'
import type { WaitlistEntry } from '@/types/database'

export type { WaitlistNotificationResult }

function isValidUuid(id?: string | null): boolean {
  return Boolean(id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
}

function maskWaitlistPhone(rawPhone?: string | null): string {
  const digits = String(rawPhone || '').replace(/\D/g, '')
  if (!digits) return ''
  if (digits.length <= 4) return '••••'
  return `••••${digits.slice(-4)}`
}

/**
 * Inscribir un cliente en la lista de espera para un horario ocupado.
 * Persistencia atómica en PostgreSQL con aislamiento estricto por tenant_id.
 */
export async function addToWaitlist(payload: {
  tenant_id: string
  court_id?: string | null
  date: string
  time_slot: string
  customer_name: string
  customer_phone: string
}): Promise<{ success: boolean; entry?: WaitlistEntry; error?: string }> {
  try {
    if (!isValidUuid(payload.tenant_id)) {
      return { success: false, error: 'Identificador de club inválido.' }
    }

    if (payload.court_id && !isValidUuid(payload.court_id)) {
      return { success: false, error: 'Identificador de cancha inválido.' }
    }

    const cleanName = sanitizeText(payload.customer_name || '', 60).trim()
    const cleanPhone = (payload.customer_phone || '').replace(/[^\d+]/g, '').trim()

    if (cleanName.length < 2) {
      return { success: false, error: 'Por favor ingresá un nombre válido.' }
    }
    if (cleanPhone.length < 6) {
      return { success: false, error: 'Por favor ingresá un número de WhatsApp válido.' }
    }

    if (isSlotTimeInPast(payload.date, payload.time_slot)) {
      return {
        success: false,
        error: 'No podés anotarte en lista de espera para un horario que ya pasó.',
      }
    }

    const supabase = await createServiceClient()
    const { data, error } = await supabase
      .from('waitlists')
      .insert({
        tenant_id: payload.tenant_id,
        court_id: payload.court_id || null,
        date: payload.date,
        time_slot: payload.time_slot,
        customer_name: cleanName,
        customer_phone: cleanPhone,
        status: 'WAITING',
      })
      .select()
      .single()

    if (error || !data) {
      console.error('[addToWaitlist] Error al insertar en PostgreSQL:', error?.message)
      return { success: false, error: error?.message || 'Error al guardar inscripción en lista de espera.' }
    }

    try { revalidatePath('/dashboard') } catch {}
    return { success: true, entry: data as WaitlistEntry }
  } catch (err) {
    console.error('[addToWaitlist] Unexpected error:', err)
    return { success: false, error: 'Error al anotarse en la lista de espera' }
  }
}

/**
 * Obtener la lista de espera activa de un club para una fecha (solo personal autorizado).
 */
export async function getTenantWaitlists(
  tenantId: string,
  date?: string
): Promise<WaitlistEntry[]> {
  try {
    if (!isValidUuid(tenantId)) return []

    const authCheck = await assertTenantMember(tenantId)
    if (!authCheck.authorized) {
      return []
    }

    await advanceWaitlistCascade(tenantId)

    const supabase = await createClient()
    let query = supabase
      .from('waitlists')
      .select('*, court:courts(name, sport)')
      .eq('tenant_id', tenantId)
      .in('status', ['WAITING', 'NOTIFIED'])
      .order('created_at', { ascending: true })

    if (date) {
      query = query.eq('date', date)
    }

    const { data, error } = await query
    if (error) {
      console.error('[getTenantWaitlists] DB error:', error.message)
      return []
    }

    return (data as unknown as WaitlistEntry[]) || []
  } catch (err) {
    console.error('[getTenantWaitlists] Unexpected error:', err)
    return []
  }
}

/**
 * Verifica si un token claim_slot de lista de espera es válido, está activo y dentro de sus 10 min.
 * Enmascara el teléfono del jugador para evitar exposición de PII si un tercero accede al enlace.
 */
export async function verifyWaitlistClaim(claimId: string): Promise<{
  valid: boolean
  entry?: WaitlistEntry
  secondsRemaining?: number
  error?: string
}> {
  try {
    const cleanId = (claimId || '').trim()
    if (!isValidUuid(cleanId)) {
      return { valid: false, error: 'Identificador de reclamo inválido.' }
    }

    const supabase = await createServiceClient()
    const { data: entry, error } = await supabase
      .from('waitlists')
      .select('*')
      .eq('id', cleanId)
      .maybeSingle()

    if (error || !entry) {
      return { valid: false, error: 'No se encontró la reserva de lista de espera.' }
    }

    if (entry.status === 'CLAIMED') {
      return { valid: false, error: 'Este turno ya fue reservado.' }
    }

    if (entry.status === 'EXPIRED') {
      return {
        valid: false,
        error: 'Tu tiempo de prioridad exclusiva de 10 minutos ha expirado. El turno fue ofrecido al siguiente jugador en espera.',
      }
    }

    if (entry.status !== 'NOTIFIED') {
      return { valid: false, error: 'Esta reserva de lista de espera no cuenta con prioridad activa.' }
    }

    const expTime = entry.priority_expires_at ? new Date(entry.priority_expires_at).getTime() : 0
    const nowTime = Date.now()
    const secondsRemaining = Math.max(0, Math.floor((expTime - nowTime) / 1000))

    if (secondsRemaining <= 0) {
      await supabase
        .from('waitlists')
        .update({ status: 'EXPIRED' })
        .eq('id', cleanId)
        .eq('status', 'NOTIFIED')

      void processWaitlistOnCancellation({
        tenantId: entry.tenant_id,
        courtId: entry.court_id,
        date: entry.date,
        timeSlot: entry.time_slot,
      })

      return {
        valid: false,
        error: 'Tu tiempo de prioridad exclusiva de 10 minutos ha expirado. El turno fue ofrecido al siguiente jugador en espera.',
      }
    }

    const safeEntry: WaitlistEntry = {
      ...(entry as WaitlistEntry),
      customer_phone: maskWaitlistPhone(entry.customer_phone),
    }

    return {
      valid: true,
      entry: safeEntry,
      secondsRemaining,
    }
  } catch (err) {
    console.error('[verifyWaitlistClaim] Error:', err)
    return { valid: false, error: 'Error al verificar prioridad de lista de espera' }
  }
}

/**
 * Obtiene turnos con prioridad activa de lista de espera para un club y fecha.
 * Omite el token secreto `id` de la respuesta pública para evitar secuestro de prioridad.
 */
export async function getWaitlistActivePriorities(
  tenantId: string,
  date: string
): Promise<Array<{ court_id: string | null; time_slot: string; expires_at: string }>> {
  try {
    if (!isValidUuid(tenantId)) return []

    await advanceWaitlistCascade(tenantId)

    const supabase = await createServiceClient()
    const nowIso = new Date().toISOString()
    const { data } = await supabase
      .from('waitlists')
      .select('court_id, time_slot, priority_expires_at')
      .eq('tenant_id', tenantId)
      .eq('date', date)
      .eq('status', 'NOTIFIED')
      .gt('priority_expires_at', nowIso)

    const list: Array<{ court_id: string | null; time_slot: string; expires_at: string }> = []
    if (data) {
      for (const row of data) {
        list.push({
          court_id: row.court_id,
          time_slot: row.time_slot,
          expires_at: row.priority_expires_at,
        })
      }
    }

    return list
  } catch (err) {
    console.warn('[getWaitlistActivePriorities] Error:', err)
    return []
  }
}
