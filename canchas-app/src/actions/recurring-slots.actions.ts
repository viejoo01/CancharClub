'use server'
// src/actions/recurring-slots.actions.ts
// ==============================================================================
// SERVER ACTIONS — Gestión de Turnos Fijos Recurrentes (Abonados Semanales)
// ==============================================================================

import { createServiceClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { getArgentinaTodayIso, getArgentinaIsoTimestamp } from '@/lib/utils'
import type { RecurringSlot } from '@/types/database'
import { assertTenantMember } from '@/lib/auth-security'
import { invalidateDailyCashReportCache } from '@/lib/cache/server-caches.server'
import {
  generateMonthlyBookingsForSlotInternal,
  checkAndReleaseOverdueRecurringSlotsInternal,
  rollForwardActiveRecurringSlotsInternal,
} from '@/lib/recurring-slots.server'

const recurringSlotsCache = new Map<string, { data: RecurringSlot[]; expiresAt: number }>()

async function invalidateRecurringSlotsCache(tenantId?: string | null) {
  if (tenantId) recurringSlotsCache.delete(tenantId)
  else recurringSlotsCache.clear()
}

/** Obtener todos los turnos fijos del club */
export async function getRecurringSlots(tenantId: string): Promise<RecurringSlot[]> {
  try {
    if (!tenantId) return []

    const auth = await assertTenantMember(tenantId)
    if (!auth.authorized) {
      return []
    }

    const cached = recurringSlotsCache.get(tenantId)
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data
    }

    const serviceClient = await createServiceClient()
    const { data, error } = await serviceClient
      .from('recurring_slots')
      .select('*, court:courts(id, name, sport, slot_duration_minutes)')
      .eq('tenant_id', tenantId)
      .order('day_of_week', { ascending: true })

    if (!error && data && data.length > 0) {
      const res = data as unknown as RecurringSlot[]
      recurringSlotsCache.set(tenantId, { data: res, expiresAt: Date.now() + 60000 })

      // Saneamiento proactivo en segundo plano: asegurar que los turnos individuales de abonados
      // nunca figuren como cobros en efectivo en caja diaria
      void (async () => {
        try {
          await serviceClient
            .from('bookings')
            .update({
              deposit_cents: 0,
              staff_deposit_amount_cents: 0,
              payment_method: 'abono_fijo',
              paid_at: null,
            })
            .eq('tenant_id', tenantId)
            .or('staff_notes.ilike.%[ABONO%,staff_notes.ilike.ABONO FIJO:%,staff_notes.ilike.%TURNO FIJO%,recurring_slot_id.not.is.null')
            .neq('payment_method', 'abono_fijo')
        } catch {}
      })()

      return res
    }

    // Si la tabla no existe o está vacía, consultar audit_log para este tenant_id
    const { data: auditData } = await serviceClient
      .from('audit_log')
      .select('new_data')
      .eq('tenant_id', tenantId)
      .eq('action', 'RECURRING_SLOT')
      .eq('table_name', 'recurring_slots')
      .order('created_at', { ascending: true })

    if (auditData && auditData.length > 0) {
      const res = auditData
        .map(r => r.new_data as RecurringSlot)
        .filter(s => s && s.status !== 'CANCELLED')
      recurringSlotsCache.set(tenantId, { data: res, expiresAt: Date.now() + 60000 })
      return res
    }

    return []
  } catch (err) {
    console.error('[getRecurringSlots] Error:', err)
    return []
  }
}

/** Crear un nuevo turno fijo */
export async function createRecurringSlot(payload: {
  tenant_id: string
  court_id: string
  day_of_week: number
  start_time: string
  end_time: string
  customer_name: string
  customer_phone: string
  customer_email?: string
  monthly_price: number
  payment_due_day: number
  notes?: string
}): Promise<{ success: boolean; slot?: RecurringSlot; error?: string }> {
  try {
    const todayArg = getArgentinaTodayIso()
    const [tYear, tMonth] = todayArg.split('-').map(Number)

    // Miembro del club autorizado (Dueño o Encargado)
    const auth = await assertTenantMember(payload.tenant_id)
    if (!auth.authorized) {
      return {
        success: false,
        error: auth.error || 'Sin permisos para crear turnos fijos (abonados).',
      }
    }

    const serviceClient = await createServiceClient()
    const { data, error } = await serviceClient
      .from('recurring_slots')
      .insert({
        ...payload,
        status: 'ACTIVE',
      })
      .select()
      .single()

    if (error) {
      console.warn('[createRecurringSlot] DB insert fallback:', error.message)
      const newSlot: RecurringSlot = {
        id: `rec-${Date.now()}`,
        tenant_id: payload.tenant_id,
        court_id: payload.court_id,
        day_of_week: payload.day_of_week,
        start_time: payload.start_time,
        end_time: payload.end_time,
        customer_name: payload.customer_name,
        customer_phone: payload.customer_phone,
        customer_email: payload.customer_email,
        monthly_price: payload.monthly_price,
        payment_due_day: payload.payment_due_day,
        status: 'ACTIVE',
        last_generated_month: `${tYear}-${String(tMonth).padStart(2, '0')}`,
        notes: payload.notes || null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }

      try {
        await serviceClient.from('audit_log').insert({
          tenant_id: payload.tenant_id,
          action: 'RECURRING_SLOT',
          table_name: 'recurring_slots',
          record_id: newSlot.id,
          new_data: newSlot,
        })
      } catch (auditErr) {
        console.warn('audit_log insert fallback warning:', auditErr)
      }

      revalidatePath('/dashboard/fijos')
      revalidatePath('/dashboard')
      return { success: true, slot: newSlot }
    }

    // Auto-generar turnos para el mes en curso en horario de Argentina
    await generateMonthlyBookingsForSlot(data.id, tYear, tMonth)

    await invalidateRecurringSlotsCache(payload.tenant_id)
    revalidatePath('/dashboard/fijos')
    revalidatePath('/dashboard')
    return { success: true, slot: data as RecurringSlot }
  } catch (err) {
    console.error('[createRecurringSlot] Unexpected error:', err)
    return { success: false, error: 'Error interno al crear turno fijo' }
  }
}

/** Cambiar estado (ACTIVE, PAUSED, CANCELLED) */
export async function updateRecurringSlotStatus(
  slotId: string, 
  newStatus: 'ACTIVE' | 'PAUSED' | 'CANCELLED'
): Promise<{ success: boolean; error?: string }> {
  try {
    const serviceClient = await createServiceClient()
    const { data: slot } = await serviceClient
      .from('recurring_slots')
      .select('id, tenant_id')
      .eq('id', slotId)
      .maybeSingle()

    const targetTenantId = slot?.tenant_id
    const auth = await assertTenantMember(targetTenantId)
    if (!auth.authorized) {
      return { success: false, error: auth.error || 'Sin permisos para modificar turnos fijos.' }
    }

    const { error } = await serviceClient
      .from('recurring_slots')
      .update({ status: newStatus, updated_at: new Date().toISOString() })
      .eq('id', slotId)
      .eq('tenant_id', targetTenantId)

    if (error && targetTenantId) {
      // Fallback audit_log estrictamente aislado por tenant_id
      const { data } = await serviceClient
        .from('audit_log')
        .select('id, new_data')
        .eq('tenant_id', targetTenantId)
        .eq('action', 'RECURRING_SLOT')
        .eq('record_id', slotId)
        .limit(1)

      if (data && data.length > 0) {
        const existing = data[0].new_data as RecurringSlot
        existing.status = newStatus
        existing.updated_at = new Date().toISOString()
        await serviceClient
          .from('audit_log')
          .update({ new_data: existing })
          .eq('id', data[0].id)
          .eq('tenant_id', targetTenantId)
      }
    }

    await invalidateRecurringSlotsCache(targetTenantId)
    revalidatePath('/dashboard/fijos')
    revalidatePath('/dashboard')
    return { success: true }
  } catch (err) {
    console.error('[updateRecurringSlotStatus] Error:', err)
    return { success: false, error: 'Error al actualizar estado del turno fijo' }
  }
}

/** Actualizar datos de un turno fijo (precio mensual, día de corte, cliente, etc.) */
export async function updateRecurringSlot(
  slotId: string,
  payload: Partial<{
    court_id: string
    day_of_week: number
    start_time: string
    end_time: string
    customer_name: string
    customer_phone: string
    customer_email?: string
    monthly_price: number
    payment_due_day: number
    notes?: string
  }>
): Promise<{ success: boolean; slot?: RecurringSlot; error?: string }> {
  try {
    const serviceClient = await createServiceClient()
    const { data: slot } = await serviceClient
      .from('recurring_slots')
      .select('*')
      .eq('id', slotId)
      .maybeSingle()

    let targetTenantId = slot?.tenant_id
    if (!targetTenantId) {
      const { data: auditRow } = await serviceClient
        .from('audit_log')
        .select('tenant_id, new_data')
        .eq('action', 'RECURRING_SLOT')
        .eq('record_id', slotId)
        .maybeSingle()
      targetTenantId = auditRow?.tenant_id
    }

    const auth = await assertTenantMember(targetTenantId)
    if (!auth.authorized) {
      return { success: false, error: auth.error || 'Sin permisos para modificar el turno fijo.' }
    }

    const updateData: Record<string, unknown> = {
      ...payload,
      updated_at: new Date().toISOString(),
    }

    const { data: updatedDb, error } = await serviceClient
      .from('recurring_slots')
      .update(updateData)
      .eq('id', slotId)
      .select('*, court:courts(id, name, sport, slot_duration_minutes)')
      .maybeSingle()

    if (error || !updatedDb) {
      // Fallback audit_log
      const { data } = await serviceClient
        .from('audit_log')
        .select('id, new_data')
        .eq('action', 'RECURRING_SLOT')
        .eq('record_id', slotId)
        .limit(1)

      if (data && data.length > 0) {
        const existing = (data[0].new_data || {}) as Record<string, unknown>
        const merged = { ...existing, ...payload, updated_at: new Date().toISOString() } as RecurringSlot
        await serviceClient
          .from('audit_log')
          .update({ new_data: merged })
          .eq('id', data[0].id)
        
        revalidatePath('/dashboard/fijos')
        revalidatePath('/dashboard')
        revalidatePath('/dashboard/canchas')
        return { success: true, slot: merged }
      }
    }

    await invalidateRecurringSlotsCache(targetTenantId)
    revalidatePath('/dashboard/fijos')
    revalidatePath('/dashboard')
    revalidatePath('/dashboard/canchas')
    return { success: true, slot: updatedDb as unknown as RecurringSlot }
  } catch (err) {
    console.error('[updateRecurringSlot] Error:', err)
    return { success: false, error: 'Error al actualizar el abono recurrente' }
  }
}

/**
 * Eliminar un turno fijo recurrente (abonado)
 * Opcionalmente cancela las reservas futuras asociadas generadas en la grilla para liberar el horario.
 */
export async function deleteRecurringSlot(
  slotId: string,
  options?: { cancelFutureBookings?: boolean }
): Promise<{ success: boolean; error?: string }> {
  try {
    const serviceClient = await createServiceClient()

    // 1. Obtener datos del slot para auditoría y validación
    let targetTenantId: string | undefined
    let slotCustomerName: string | undefined
    let slotCourtId: string | undefined

    const { data: slot } = await serviceClient
      .from('recurring_slots')
      .select('id, tenant_id, customer_name, court_id')
      .eq('id', slotId)
      .maybeSingle()

    if (slot) {
      targetTenantId = slot.tenant_id
      slotCustomerName = slot.customer_name
      slotCourtId = slot.court_id
    } else {
      const { data: auditRow } = await serviceClient
        .from('audit_log')
        .select('tenant_id, new_data')
        .eq('action', 'RECURRING_SLOT')
        .eq('record_id', slotId)
        .maybeSingle()
      if (auditRow) {
        targetTenantId = auditRow.tenant_id
        const parsed = auditRow.new_data as Record<string, unknown> | null
        slotCustomerName = (parsed?.customer_name as string) || undefined
        slotCourtId = (parsed?.court_id as string) || undefined
      }
    }

    const auth = await assertTenantMember(targetTenantId)
    if (!auth.authorized) {
      return { success: false, error: auth.error || 'Sin permisos para eliminar el turno fijo.' }
    }

    // 2. Si se cancelan reservas futuras generadas por este abono
    const cancelBookings = options?.cancelFutureBookings ?? true
    if (cancelBookings && targetTenantId) {
      const todayIso = getArgentinaTodayIso()

      // Consultar reservas vinculadas a este abono y cancelar ÚNICAMENTE las de hoy en adelante (preservando el pasado)
      const { data: slotBookings } = await serviceClient
        .from('bookings')
        .select('id, booked_at')
        .eq('tenant_id', targetTenantId)
        .eq('recurring_slot_id', slotId)
        .neq('status', 'cancelled')

      const slotBookingIdsToCancel: string[] = []
      for (const b of slotBookings || []) {
        const bookedAtStr = String(b.booked_at || '')
        const dateMatch = bookedAtStr.match(/\d{4}-\d{2}-\d{2}/)
        const bookingDate = dateMatch ? dateMatch[0] : null
        // PRESERVAR HISTORIAL CONTABLE Y DEPORTIVO: Omitir turnos que ya se jugaron en el pasado
        if (bookingDate && bookingDate < todayIso) {
          continue
        }
        slotBookingIdsToCancel.push(b.id)
      }

      if (slotBookingIdsToCancel.length > 0) {
        await serviceClient
          .from('bookings')
          .update({
            status: 'cancelled',
            staff_notes: 'Turno cancelado por eliminación del abono fijo recurrente',
          })
          .in('id', slotBookingIdsToCancel)
      }

      // También cancelar reservas futuras asociadas identificadas por notas
      if (slotCustomerName && slotCourtId) {
        const { data: noteBookings } = await serviceClient
          .from('bookings')
          .select('id, booked_at')
          .eq('tenant_id', targetTenantId)
          .eq('court_id', slotCourtId)
          .ilike('staff_notes', `%ABONO FIJO: ${slotCustomerName}%`)
          .neq('status', 'cancelled')

        const noteBookingIdsToCancel: string[] = []
        for (const b of noteBookings || []) {
          const bookedAtStr = String(b.booked_at || '')
          const dateMatch = bookedAtStr.match(/\d{4}-\d{2}-\d{2}/)
          const bookingDate = dateMatch ? dateMatch[0] : null
          if (bookingDate && bookingDate < todayIso) {
            continue
          }
          noteBookingIdsToCancel.push(b.id)
        }

        if (noteBookingIdsToCancel.length > 0) {
          await serviceClient
            .from('bookings')
            .update({
              status: 'cancelled',
              staff_notes: 'Turno cancelado por eliminación del abono fijo recurrente',
            })
            .in('id', noteBookingIdsToCancel)
        }
      }
    }

    // 3. Eliminar de la tabla recurring_slots
    if (targetTenantId) {
      const { error: dbDeleteErr } = await serviceClient
        .from('recurring_slots')
        .delete()
        .eq('id', slotId)
        .eq('tenant_id', targetTenantId)

      if (dbDeleteErr) {
        console.warn('[deleteRecurringSlot] Error deleting from DB table:', dbDeleteErr.message)
      }
    }

    // 4. Eliminar de audit_log si existía allí (con aislamiento estricto por tenant_id)
    if (targetTenantId) {
      await serviceClient
        .from('audit_log')
        .delete()
        .eq('tenant_id', targetTenantId)
        .eq('action', 'RECURRING_SLOT')
        .eq('record_id', slotId)
    }

    await invalidateRecurringSlotsCache(targetTenantId)
    revalidatePath('/dashboard/fijos')
    revalidatePath('/dashboard')
    revalidatePath('/dashboard/canchas')

    return { success: true }
  } catch (err) {
    console.error('[deleteRecurringSlot] Error:', err)
    return { success: false, error: 'Error al eliminar el abono fijo' }
  }
}

/** 
 * Generar reservas automáticas en la tabla `bookings` para el mes y año dados
 * Encuentra todas las fechas en el mes que coincidan con `day_of_week`
 */
export async function generateMonthlyBookingsForSlot(
  slotId: string,
  year?: number,
  month?: number
): Promise<{
  success: boolean
  generatedCount: number
  alreadyExistingCount?: number
  message?: string
  error?: string
}> {
  try {
    const supabase = await createServiceClient()
    let slotTenantId: string | null = null
    const { data: dbSlot } = await supabase
      .from('recurring_slots')
      .select('tenant_id')
      .eq('id', slotId)
      .maybeSingle()

    if (dbSlot?.tenant_id) {
      slotTenantId = dbSlot.tenant_id
    } else {
      const { data: auditRow } = await supabase
        .from('audit_log')
        .select('tenant_id')
        .eq('action', 'RECURRING_SLOT')
        .eq('record_id', slotId)
        .maybeSingle()
      if (auditRow?.tenant_id) {
        slotTenantId = auditRow.tenant_id
      }
    }

    if (!slotTenantId) {
      return { success: false, generatedCount: 0, error: 'Turno fijo no encontrado' }
    }

    const auth = await assertTenantMember(slotTenantId)
    if (!auth.authorized) {
      return { success: false, generatedCount: 0, error: auth.error || 'Sin permisos para generar reservas' }
    }

    return generateMonthlyBookingsForSlotInternal(slotId, year, month)
  } catch (err) {
    console.error('[generateMonthlyBookingsForSlot] Error:', err)
    return { success: false, generatedCount: 0, error: 'Error al generar reservas mensuales' }
  }
}

/**
 * Registra el cobro de la mensualidad de un turno fijo UNA SOLA VEZ en la fecha real de pago.
 * Asienta el cobro real en booking_payments (para la Caja Diaria del club), registra la auditoría y
 * notificaciones, y actualiza last_paid_period en recurring_slots.
 */
export async function registerRecurringSlotPaymentAction(
  tenantIdOrPayload: string | {
    tenantId: string
    slotId: string
    amount?: number
    paymentMethod?: 'CASH' | 'TRANSFER' | 'MERCADOPAGO'
    paymentDate?: string // 'YYYY-MM-DD'
    period?: string // 'YYYY-MM'
    notes?: string
  },
  slotIdParam?: string,
  periodParam?: string
): Promise<{ 
  success: boolean; 
  error?: string; 
  period?: string; 
  generatedCount?: number; 
  alreadyExistingCount?: number; 
  message?: string 
}> {
  try {
    let tenantId: string
    let slotId: string
    let amount: number | undefined
    let paymentMethod: 'CASH' | 'TRANSFER' | 'MERCADOPAGO' = 'CASH'
    let paymentDate: string | undefined
    let period: string | undefined
    let notes: string | undefined

    if (typeof tenantIdOrPayload === 'object' && tenantIdOrPayload !== null) {
      tenantId = tenantIdOrPayload.tenantId
      slotId = tenantIdOrPayload.slotId
      amount = tenantIdOrPayload.amount
      paymentMethod = tenantIdOrPayload.paymentMethod || 'CASH'
      paymentDate = tenantIdOrPayload.paymentDate
      period = tenantIdOrPayload.period
      notes = tenantIdOrPayload.notes
    } else {
      tenantId = tenantIdOrPayload
      slotId = slotIdParam || ''
      period = periodParam
    }

    if (!tenantId || !slotId) {
      return { success: false, error: 'Identificadores inválidos para registrar pago' }
    }

    const auth = await assertTenantMember(tenantId)
    if (!auth.authorized) {
      return { success: false, error: auth.error || 'No autorizado' }
    }

    const supabase = await createServiceClient()
    const todayArg = getArgentinaTodayIso()
    const [tYear, tMonth] = todayArg.split('-').map(Number)
    const targetPeriod = period || `${tYear}-${String(tMonth).padStart(2, '0')}`
    const targetPaymentDate = paymentDate || todayArg

    const { data: slot, error: fetchErr } = await supabase
      .from('recurring_slots')
      .select('*, court:courts(id, name, sport)')
      .eq('id', slotId)
      .eq('tenant_id', tenantId)
      .single()

    if (fetchErr || !slot) {
      return { success: false, error: 'Turno fijo no encontrado' }
    }

    // 1. Verificación de idempotencia estricta: impedir cobros duplicados para el mismo período
    if (slot.last_paid_period === targetPeriod) {
      return {
        success: false,
        error: `El período ${targetPeriod} ya se encuentra registrado y cobrado para este abonado.`,
      }
    }

    const { data: existingPayment } = await supabase
      .from('booking_payments')
      .select('id, payment_date')
      .eq('tenant_id', tenantId)
      .eq('recurring_slot_id', slotId)
      .eq('payment_period', targetPeriod)
      .maybeSingle()

    if (existingPayment) {
      return {
        success: false,
        error: `El período ${targetPeriod} ya fue asentado en la caja diaria el día ${existingPayment.payment_date}.`,
      }
    }

    const effectiveAmount = typeof amount === 'number' && !isNaN(amount) && amount > 0 
      ? amount 
      : Number(slot.monthly_price) || 0

    const now = new Date()
    const paymentIso = getArgentinaIsoTimestamp(now, targetPaymentDate)

    // Buscar una reserva existente del abonado para asociar opcionalmente como booking_id si la DB lo requiere
    const { data: slotBooking } = await supabase
      .from('bookings')
      .select('id')
      .eq('tenant_id', tenantId)
      .eq('recurring_slot_id', slotId)
      .order('booked_at', { ascending: true })
      .limit(1)
      .maybeSingle()

    const paymentConcept = `Abono Mensual: ${slot.customer_name} (${targetPeriod})`
    const fullNotes = notes ? `${paymentConcept} - ${notes}` : paymentConcept

    // 2. Asentar cobro real e inmutable en booking_payments (para la Caja Diaria del día del pago)
    const payRecord: Record<string, unknown> = {
      tenant_id: tenantId,
      recurring_slot_id: slotId,
      payment_period: targetPeriod,
      amount_ars: effectiveAmount,
      amount_cents: Math.round(effectiveAmount * 100),
      payment_method: paymentMethod,
      payment_type: 'BALANCE',
      payment_date: targetPaymentDate,
      registered_at: paymentIso,
      notes: fullNotes,
    }
    if (slotBooking?.id) {
      payRecord.booking_id = slotBooking.id
    }

    const { error: insertErr } = await supabase.from('booking_payments').insert(payRecord)
    if (insertErr) {
      console.error('[registerRecurringSlotPaymentAction] Error al asentar en booking_payments:', insertErr.message)
      if (insertErr.code === '23505') {
        return {
          success: false,
          error: `El período ${targetPeriod} ya fue cobrado previamente (intento de duplicación bloqueado por base de datos).`,
        }
      }
      return {
        success: false,
        error: `No se pudo asentar el pago en la caja diaria: ${insertErr.message}`,
      }
    }

    // 2. Registrar en audit_log como PAYMENT_RECEIVED y CLUB_NOTIFICATION (una sola notificación real)
    try {
      await supabase.from('audit_log').insert([
        {
          tenant_id: tenantId,
          action: 'PAYMENT_RECEIVED',
          table_name: 'recurring_slots',
          record_id: slotId,
          new_data: {
            type: 'RECURRING_SLOT_PAYMENT',
            amount: effectiveAmount,
            payment_method: paymentMethod,
            customer_name: slot.customer_name,
            slot_id: slotId,
            period: targetPeriod,
            payment_date: targetPaymentDate,
            notes: fullNotes,
            created_at: paymentIso,
          },
        },
        {
          tenant_id: tenantId,
          action: 'CLUB_NOTIFICATION',
          table_name: 'recurring_slots',
          record_id: `notif-abono-${slotId}-${targetPeriod}`,
          new_data: {
            id: `abono-pay-${slotId}-${targetPeriod}`,
            tenant_id: tenantId,
            type: 'PAYMENT_RECEIVED',
            category: 'PAYMENTS',
            title: 'Pago de Abono Mensual Recibido',
            message: `Se recibió el cobro mensual de $${effectiveAmount.toLocaleString('es-AR')} (${paymentMethod === 'CASH' ? 'Efectivo en Caja' : paymentMethod === 'TRANSFER' ? 'Transferencia Bancaria' : 'Mercado Pago'}) de ${slot.customer_name}.`,
            created_at: paymentIso,
            read: false,
            metadata: {
              slot_id: slotId,
              customer_name: slot.customer_name,
              customer_phone: slot.customer_phone,
              amount_ars: effectiveAmount,
              period: targetPeriod,
              payment_method: paymentMethod,
            },
          },
        },
      ])
    } catch (auditEx) {
      console.warn('[registerRecurringSlotPaymentAction] Warning with audit_log:', auditEx)
    }

    // 3. Actualizar recurring_slots con last_paid_period y tag [LAST_PAID:YYYY-MM]
    let currentNotes = slot.notes || ''
    currentNotes = currentNotes.replace(/\[LAST_PAID:[0-9]{4}-[0-9]{2}\]/g, '').trim()
    const updatedNotes = currentNotes ? `${currentNotes} [LAST_PAID:${targetPeriod}]` : `[LAST_PAID:${targetPeriod}]`

    const { error: updateErr } = await supabase
      .from('recurring_slots')
      .update({
        notes: updatedNotes,
        last_paid_period: targetPeriod,
        status: 'ACTIVE',
        updated_at: new Date().toISOString(),
      })
      .eq('id', slotId)

    if (updateErr) {
      return { success: false, error: updateErr.message }
    }

    // 4. Generación autónoma de los turnos del mes al cobrar el abono mensual
    // Se proyectan y generan inmediatamente en la grilla todas las fechas correspondientes
    // al período cobrado para los días y horarios preestablecidos.
    const [pYear, pMonth] = targetPeriod.split('-').map(Number)
    let generatedCount = 0
    let alreadyExistingCount = 0
    let genMessage = ''
    try {
      const genResult = await generateMonthlyBookingsForSlotInternal(slotId, pYear, pMonth)
      if (genResult.success) {
        generatedCount = genResult.generatedCount
        alreadyExistingCount = genResult.alreadyExistingCount || 0
        genMessage = genResult.message || ''
      }
    } catch (genErr) {
      console.warn('[registerRecurringSlotPaymentAction] Advertencia generando reservas mensuales tras cobro:', genErr)
    }

    await invalidateRecurringSlotsCache(tenantId)
    await invalidateDailyCashReportCache(tenantId)
    revalidatePath('/dashboard')
    revalidatePath('/dashboard/fijos')
    revalidatePath('/dashboard/caja')
    revalidatePath('/dashboard/canchas')

    return { 
      success: true, 
      period: targetPeriod,
      generatedCount,
      alreadyExistingCount,
      message: genMessage || `Abono de ${targetPeriod} cobrado con éxito.`
    }
  } catch (err) {
    console.error('[registerRecurringSlotPaymentAction] Error:', err)
    return { success: false, error: 'Error al registrar pago de turno fijo' }
  }
}

/** 
 * Liberación automática de turnos fijos vencidos
 * Si la fecha actual supera el payment_due_day Y el abonado no registró el pago del mes actual,
 * se liberan ÚNICAMENTE las reservas FUTURAS del mes para la grilla pública.
 * Nunca cancela turnos pasados ni turnos de abonados que ya pagaron.
 */
export async function checkAndReleaseOverdueRecurringSlots(
  tenantId: string
): Promise<{ success: boolean; releasedCount: number; details: string[]; error?: string }> {
  const auth = await assertTenantMember(tenantId)
  if (!auth.authorized) {
    return { success: false, releasedCount: 0, details: [], error: auth.error }
  }
  return checkAndReleaseOverdueRecurringSlotsInternal(tenantId)
}

export async function rollForwardActiveRecurringSlots(
  tenantId: string
): Promise<{ success: boolean; generatedTotal: number; error?: string }> {
  const auth = await assertTenantMember(tenantId)
  if (!auth.authorized) return { success: false, generatedTotal: 0, error: auth.error }
  return rollForwardActiveRecurringSlotsInternal(tenantId)
}
