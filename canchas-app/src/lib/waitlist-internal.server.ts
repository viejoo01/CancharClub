import { createServiceClient } from '@/lib/supabase/server'
import { buildWhatsAppLink, isSlotTimeInPast } from '@/lib/utils'
import { sendWhatsAppMessage } from '@/lib/whatsapp'
import type { WaitlistEntry } from '@/types/database'

export interface WaitlistNotificationResult {
  hasWaitlistMatch: boolean
  notifiedEntry?: WaitlistEntry
  whatsAppUrl?: string
  messageText?: string
  priorityExpiresAt?: string
}

function isValidUuid(id?: string | null): boolean {
  return Boolean(id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
}

/**
 * Trigger al cancelar una reserva:
 * Busca si hay alguien esperando ese día y horario y le asigna 10 minutos de exclusividad.
 * Orden FIFO estricto (created_at ASC) priorizando cancha específica sobre cancha libre.
 * Solo uso interno desde Server Actions y Cron Routes.
 */
export async function processWaitlistOnCancellation(params: {
  tenantId: string
  date: string
  timeSlot: string
  courtId?: string | null
}): Promise<WaitlistNotificationResult> {
  try {
    if (!isValidUuid(params.tenantId)) {
      return { hasWaitlistMatch: false }
    }

    if (isSlotTimeInPast(params.date, params.timeSlot)) {
      return { hasWaitlistMatch: false }
    }

    const supabase = await createServiceClient()
    const nowIso = new Date().toISOString()

    // 0. Si ya existe un jugador con prioridad exclusiva NOTIFIED aún no expirada para este horario, no sobreescribir
    const { data: currentActive } = await supabase
      .from('waitlists')
      .select('id, priority_expires_at')
      .eq('tenant_id', params.tenantId)
      .eq('date', params.date)
      .eq('time_slot', params.timeSlot)
      .eq('status', 'NOTIFIED')
      .gt('priority_expires_at', nowIso)
      .limit(1)
      .maybeSingle()

    if (currentActive) {
      return { hasWaitlistMatch: false }
    }

    // 1. Buscar primer cliente en espera para esa fecha y horario (FIFO: created_at ASC)
    let query = supabase
      .from('waitlists')
      .select('*')
      .eq('tenant_id', params.tenantId)
      .eq('date', params.date)
      .eq('time_slot', params.timeSlot)
      .eq('status', 'WAITING')

    if (params.courtId && isValidUuid(params.courtId)) {
      query = query.or(`court_id.eq.${params.courtId},court_id.is.null`)
    }

    const { data: candidates, error } = await query
      .order('court_id', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: true })
      .limit(1)

    const waitlist = candidates?.[0] as WaitlistEntry | undefined
    if (error || !waitlist) {
      return { hasWaitlistMatch: false }
    }

    // 2. Asignar ventana de prioridad de 10 minutos de forma atómica
    const priorityExpiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()
    const notifiedAt = new Date().toISOString()

    const { data: updatedEntry, error: updateErr } = await supabase
      .from('waitlists')
      .update({
        status: 'NOTIFIED',
        priority_expires_at: priorityExpiresAt,
        notified_at: notifiedAt,
      })
      .eq('id', waitlist.id)
      .eq('status', 'WAITING')
      .select()
      .maybeSingle()

    if (updateErr || !updatedEntry) {
      console.warn('[processWaitlistOnCancellation] No se pudo asignar status NOTIFIED de forma atómica')
      return { hasWaitlistMatch: false }
    }

    // 3. Obtener metadatos del club para el enlace y mensaje de WhatsApp
    const { data: tenant } = await supabase
      .from('tenants')
      .select('name, slug')
      .eq('id', params.tenantId)
      .single()

    const clubName = tenant?.name || 'CancharClub'
    const clubSlug = tenant?.slug || 'club'
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://cancharclub.com.ar'
    const courtParam = params.courtId || updatedEntry.court_id ? `&courtId=${params.courtId || updatedEntry.court_id}` : ''
    const claimUrl = `${appUrl}/club/${clubSlug}?claim_slot=${updatedEntry.id}&time=${params.timeSlot}&date=${params.date}${courtParam}`

    const messageText = `¡Buenas noticias ${updatedEntry.customer_name}! Se liberó un turno para el día ${params.date} a las ${params.timeSlot} hs en ${clubName}. Tenés 10 minutos de prioridad exclusiva para confirmar tu reserva en este link antes de publicarlo a otros jugadores:\n${claimUrl}`

    const whatsAppUrl = buildWhatsAppLink(updatedEntry.customer_phone, messageText)

    if (updatedEntry.customer_phone) {
      sendWhatsAppMessage(updatedEntry.customer_phone, messageText).catch((err) =>
        console.error('[Waitlist WhatsApp AutoSend Error]', err)
      )
    }

    return {
      hasWaitlistMatch: true,
      notifiedEntry: updatedEntry as WaitlistEntry,
      whatsAppUrl,
      messageText,
      priorityExpiresAt,
    }
  } catch (err) {
    console.error('[processWaitlistOnCancellation] Error:', err)
    return { hasWaitlistMatch: false }
  }
}

/**
 * Cascada Automática y Secuencial de Lista de Espera:
 * Si pasaron los 10 minutos de exclusividad y el turno no fue reclamado,
 * expira la notificación actual y le otorga 10 minutos al siguiente jugador en la fila (FIFO).
 */
export async function advanceWaitlistCascade(tenantId?: string): Promise<{
  expiredCount: number
  cascadedCount: number
}> {
  let expiredCount = 0
  let cascadedCount = 0

  try {
    const supabase = await createServiceClient()
    const nowIso = new Date().toISOString()

    let query = supabase
      .from('waitlists')
      .select('id, tenant_id, court_id, date, time_slot, customer_name, customer_phone')
      .eq('status', 'NOTIFIED')
      .lte('priority_expires_at', nowIso)

    if (tenantId && isValidUuid(tenantId)) {
      query = query.eq('tenant_id', tenantId)
    }

    const { data: expiredEntries, error } = await query
    if (error || !expiredEntries || expiredEntries.length === 0) {
      return { expiredCount: 0, cascadedCount: 0 }
    }

    for (const exp of expiredEntries) {
      const { data: marked } = await supabase
        .from('waitlists')
        .update({ status: 'EXPIRED' })
        .eq('id', exp.id)
        .eq('status', 'NOTIFIED')
        .select('id')
        .maybeSingle()

      if (!marked) continue
      expiredCount++

      const startsAt = `${exp.date}T${exp.time_slot}:00-03:00`
      const { data: alreadyBooked } = await supabase
        .from('bookings')
        .select('id')
        .eq('tenant_id', exp.tenant_id)
        .eq('court_id', exp.court_id)
        .eq('starts_at', startsAt)
        .neq('status', 'cancelled')
        .limit(1)

      if (alreadyBooked && alreadyBooked.length > 0) {
        continue
      }

      const cascadeResult = await processWaitlistOnCancellation({
        tenantId: exp.tenant_id,
        courtId: exp.court_id,
        date: exp.date,
        timeSlot: exp.time_slot,
      })

      if (cascadeResult.hasWaitlistMatch) {
        cascadedCount++
      }
    }

    return { expiredCount, cascadedCount }
  } catch (err) {
    console.error('[advanceWaitlistCascade] Error:', err)
    return { expiredCount, cascadedCount }
  }
}

/**
 * Reclama un turno de lista de espera de forma estrictamente atómica.
 * Solo uso interno desde Server Actions de checkout.
 */
export async function claimWaitlistSlotAtomically(claimId: string): Promise<boolean> {
  try {
    const cleanId = (claimId || '').trim()
    if (!isValidUuid(cleanId)) return false

    const supabase = await createServiceClient()

    try {
      const { data: rpcSuccess, error: rpcErr } = await supabase.rpc('claim_waitlist_slot_atomic', {
        p_claim_id: cleanId,
      })
      if (!rpcErr && typeof rpcSuccess === 'boolean') {
        return rpcSuccess
      }
    } catch {
      // Fallback a UPDATE directo atómico
    }

    const nowIso = new Date().toISOString()
    const { data: updated, error } = await supabase
      .from('waitlists')
      .update({ status: 'CLAIMED' })
      .eq('id', cleanId)
      .eq('status', 'NOTIFIED')
      .gt('priority_expires_at', nowIso)
      .select('id')
      .maybeSingle()

    if (error || !updated) {
      return false
    }

    return true
  } catch (err) {
    console.error('[claimWaitlistSlotAtomically] Error:', err)
    return false
  }
}

export async function markWaitlistAsClaimed(claimId: string): Promise<boolean> {
  return claimWaitlistSlotAtomically(claimId)
}
