import 'server-only'

import { createServiceClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { parseArgentinaDate, getArgentinaTodayIso } from '@/lib/utils'
import { addVenueBooking } from '@/config/venues-data'

export async function generateMonthlyBookingsForSlotInternal(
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
    let slot = null
    const { data: dbSlot, error: slotErr } = await supabase
      .from('recurring_slots')
      .select('*, court:courts(id, name, sport, slot_duration_minutes)')
      .eq('id', slotId)
      .maybeSingle()

    if (dbSlot) {
      slot = dbSlot
    } else {
      const { data: auditRow } = await supabase
        .from('audit_log')
        .select('new_data')
        .eq('action', 'RECURRING_SLOT')
        .eq('record_id', slotId)
        .maybeSingle()

      if (auditRow?.new_data) {
        slot = auditRow.new_data as typeof dbSlot
      }
    }

    if (!slot) {
      console.error('[generateMonthlyBookingsForSlotInternal] Error al obtener turno fijo:', slotErr)
      return { success: false, generatedCount: 0, error: 'Turno fijo no encontrado' }
    }

    const todayArg = getArgentinaTodayIso()
    const [defYear, defMonth] = todayArg.split('-').map(Number)
    const targetYear = year ?? defYear
    const targetMonth = month ?? defMonth

    const dates: Date[] = []
    const daysInMonth = new Date(targetYear, targetMonth, 0).getDate()

    for (let day = 1; day <= daysInMonth; day++) {
      const d = new Date(targetYear, targetMonth - 1, day, 12, 0, 0)
      if (d.getDay() === slot.day_of_week) {
        dates.push(d)
      }
    }

    let generatedCount = 0
    let alreadyExistingCount = 0

    let durationMinutes = 90
    if (slot.start_time && slot.end_time) {
      const [sh, sm] = slot.start_time.slice(0, 5).split(':').map(Number)
      const [eh, em] = slot.end_time.slice(0, 5).split(':').map(Number)
      let diff = (eh * 60 + em) - (sh * 60 + sm)
      if (diff <= 0) diff += 24 * 60
      if (diff > 0) durationMinutes = diff
    } else if (slot.court?.slot_duration_minutes) {
      durationMinutes = slot.court.slot_duration_minutes
    }

    const pricePerTurn = Math.round(slot.monthly_price / (dates.length || 4))
    const priceTotalCents = Math.round(pricePerTurn * 100)

    for (const date of dates) {
      const yearStr = date.getFullYear()
      const monthStr = String(date.getMonth() + 1).padStart(2, '0')
      const dayStr = String(date.getDate()).padStart(2, '0')
      const dateIsoStr = `${yearStr}-${monthStr}-${dayStr}`

      const startsAtLocal = `${dateIsoStr}T${slot.start_time.slice(0, 5)}:00`
      const slotStartDate = parseArgentinaDate(startsAtLocal)

      if (slotStartDate.getTime() <= Date.now() - 60_000) {
        continue
      }

      const startsAtIso = slotStartDate.toISOString()
      const endsAtIso = new Date(slotStartDate.getTime() + durationMinutes * 60000).toISOString()
      const bookingRange = `[${startsAtIso},${endsAtIso})`

      const { data: alreadyGeneratedSlot } = await supabase
        .from('bookings')
        .select('id, status, staff_notes')
        .eq('tenant_id', slot.tenant_id)
        .eq('court_id', slot.court_id)
        .eq('recurring_slot_id', slot.id)
        .filter('booked_at', 'ov', bookingRange)
        .limit(1)
        .maybeSingle()

      if (alreadyGeneratedSlot) {
        if (alreadyGeneratedSlot.status === 'confirmed') {
          alreadyExistingCount++
          continue
        }

        const wasCancelledDueToOverdue =
          alreadyGeneratedSlot.status === 'cancelled' &&
          alreadyGeneratedSlot.staff_notes &&
          (alreadyGeneratedSlot.staff_notes.includes('falta de pago') ||
            alreadyGeneratedSlot.staff_notes.includes('Liberado por'))

        if (wasCancelledDueToOverdue) {
          const { data: conflictBooking } = await supabase
            .from('bookings')
            .select('id')
            .eq('tenant_id', slot.tenant_id)
            .eq('court_id', slot.court_id)
            .filter('booked_at', 'ov', bookingRange)
            .neq('status', 'cancelled')
            .neq('id', alreadyGeneratedSlot.id)
            .limit(1)
            .maybeSingle()

          if (!conflictBooking) {
            const reactivatedNotes = `ABONO FIJO: ${slot.customer_name} (Mensualidad día ${slot.payment_due_day} - Confirmado tras cobro)`
            await supabase
              .from('bookings')
              .update({
                status: 'confirmed',
                staff_notes: reactivatedNotes,
                price_total_cents: priceTotalCents,
                deposit_cents: 0,
                staff_deposit_amount_cents: 0,
                payment_method: 'abono_fijo',
                paid_at: null,
              })
              .eq('id', alreadyGeneratedSlot.id)

            addVenueBooking({
              id: alreadyGeneratedSlot.id,
              tenant_id: slot.tenant_id,
              court_id: slot.court_id,
              customer_name: slot.customer_name,
              customer_phone: slot.customer_phone,
              customer_email: slot.customer_email || undefined,
              starts_at: startsAtIso,
              ends_at: endsAtIso,
              status: 'CONFIRMED',
              origin: 'STAFF_MANUAL',
              total_amount_ars: pricePerTurn,
              deposit_amount_ars: 0,
              total_paid: 0,
              balance_due: 0,
              internal_notes: reactivatedNotes,
              courts: {
                name: slot.court?.name || 'Cancha',
                sport: (slot.court as { sport?: string } | null)?.sport || 'FUTBOL5',
                slot_duration: durationMinutes === 60 ? 'MIN_60' : durationMinutes === 120 ? 'MIN_120' : 'MIN_90',
              },
            })

            generatedCount++
            continue
          }
        }

        alreadyExistingCount++
        continue
      }

      try {
        const { data: existingBlock } = await supabase
          .from('court_blocks')
          .select('id, reason')
          .eq('court_id', slot.court_id)
          .filter('block_range', 'ov', bookingRange)
          .limit(1)
          .maybeSingle()

        if (existingBlock) {
          alreadyExistingCount++
          continue
        }
      } catch {}

      const { data: existingBooking } = await supabase
        .from('bookings')
        .select('id, customer_name, status')
        .eq('tenant_id', slot.tenant_id)
        .eq('court_id', slot.court_id)
        .filter('booked_at', 'ov', bookingRange)
        .neq('status', 'cancelled')
        .limit(1)
        .maybeSingle()

      if (existingBooking) {
        alreadyExistingCount++
        continue
      }

      const bookingId = crypto.randomUUID()
      const staffNotes = `ABONO FIJO: ${slot.customer_name} (Mensualidad día ${slot.payment_due_day})`

      const { error: insertErr } = await supabase
        .from('bookings')
        .insert({
          id: bookingId,
          tenant_id: slot.tenant_id,
          court_id: slot.court_id,
          booked_at: bookingRange,
          status: 'confirmed',
          sport: (slot.court as { sport?: string } | null)?.sport || 'FUTBOL5',
          price_total_cents: priceTotalCents,
          deposit_cents: 0,
          staff_deposit_amount_cents: 0,
          payment_method: 'abono_fijo',
          paid_at: null,
          customer_name: slot.customer_name,
          customer_phone: slot.customer_phone,
          customer_email: slot.customer_email || null,
          staff_notes: staffNotes,
          recurring_slot_id: slot.id,
        })

      if (insertErr) {
        if (insertErr.code === '23P01') {
          alreadyExistingCount++
          continue
        }
        console.warn('[generateMonthlyBookingsForSlotInternal] DB insert notice:', insertErr.message)
      } else {
        generatedCount++
      }

      addVenueBooking({
        id: bookingId,
        tenant_id: slot.tenant_id,
        court_id: slot.court_id,
        customer_name: slot.customer_name,
        customer_phone: slot.customer_phone,
        customer_email: slot.customer_email || undefined,
        starts_at: startsAtIso,
        ends_at: endsAtIso,
        status: 'CONFIRMED',
        origin: 'STAFF_MANUAL',
        total_amount_ars: pricePerTurn,
        deposit_amount_ars: 0,
        total_paid: 0,
        balance_due: 0,
        internal_notes: staffNotes,
        courts: {
          name: slot.court?.name || 'Cancha',
          sport: (slot.court as { sport?: string } | null)?.sport || 'FUTBOL5',
          slot_duration: durationMinutes === 60 ? 'MIN_60' : durationMinutes === 120 ? 'MIN_120' : 'MIN_90',
        },
      })
    }

    await supabase
      .from('recurring_slots')
      .update({ last_generated_month: `${targetYear}-${String(targetMonth).padStart(2, '0')}` })
      .eq('id', slotId)

    try {
      revalidatePath('/dashboard/fijos')
      revalidatePath('/dashboard')
      revalidatePath('/dashboard/canchas')
    } catch {}

    let message = ''
    if (generatedCount > 0) {
      message = `¡Se generaron ${generatedCount} reserva${generatedCount > 1 ? 's' : ''} en la grilla para este mes!`
      if (alreadyExistingCount > 0) {
        message += ` (${alreadyExistingCount} ya estaban agendadas)`
      }
    } else if (alreadyExistingCount > 0) {
      message = `Los turnos de este mes ya estaban reservados en la grilla (${alreadyExistingCount} reservas).`
    } else {
      message = 'No quedan fechas futuras pendientes en este mes para generar.'
    }

    return {
      success: true,
      generatedCount,
      alreadyExistingCount,
      message,
    }
  } catch (err) {
    console.error('[generateMonthlyBookingsForSlotInternal] Error:', err)
    return { success: false, generatedCount: 0, error: 'Error al generar reservas mensuales' }
  }
}

export async function checkAndReleaseOverdueRecurringSlotsInternal(
  tenantId: string
): Promise<{ success: boolean; releasedCount: number; details: string[]; error?: string }> {
  try {
    const supabase = await createServiceClient()
    const todayIsoDate = getArgentinaTodayIso()
    const [tYear, tMonth, tDay] = todayIsoDate.split('-').map(Number)
    const currentDayOfMonth = tDay
    const currentPeriod = `${tYear}-${String(tMonth).padStart(2, '0')}`

    const { data: slots } = await supabase
      .from('recurring_slots')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('status', 'ACTIVE')
      .lt('payment_due_day', currentDayOfMonth)

    const releasedDetails: string[] = []
    let count = 0

    if (slots && slots.length > 0) {
      for (const slot of slots) {
        if (slot.last_paid_period === currentPeriod || (slot.notes && slot.notes.includes(`[LAST_PAID:${currentPeriod}]`))) {
          continue
        }

        let pendingBookings: Array<{ id: string; booked_at: unknown; staff_notes?: string | null }> = []

        const { data: bySlotId } = await supabase
          .from('bookings')
          .select('id, booked_at, staff_notes')
          .eq('tenant_id', tenantId)
          .eq('recurring_slot_id', slot.id)
          .neq('status', 'cancelled')

        if (bySlotId && bySlotId.length > 0) {
          pendingBookings = bySlotId
        } else {
          const { data: byNotes } = await supabase
            .from('bookings')
            .select('id, booked_at, staff_notes')
            .eq('tenant_id', tenantId)
            .eq('court_id', slot.court_id)
            .ilike('staff_notes', `%ABONO FIJO%${slot.customer_name}%`)
            .neq('status', 'cancelled')

          if (byNotes) {
            pendingBookings = byNotes
          }
        }

        if (pendingBookings && pendingBookings.length > 0) {
          for (const b of pendingBookings) {
            const bookedAtStr = String(b.booked_at || '')
            const dateMatch = bookedAtStr.match(/\d{4}-\d{2}-\d{2}/)
            const startDateStr = dateMatch ? dateMatch[0] : null
            if (startDateStr && startDateStr < todayIsoDate) {
              continue
            }

            const cancellationNote = `Liberado por falta de pago del abono de ${currentPeriod} (venció día ${slot.payment_due_day})`
            const updatedNotes = b.staff_notes ? `${b.staff_notes} | ${cancellationNote}` : cancellationNote
            await supabase
              .from('bookings')
              .update({
                status: 'cancelled',
                staff_notes: updatedNotes,
              })
              .eq('id', b.id)

            releasedDetails.push(`${slot.customer_name} - Turno ID: ${b.id}`)
            count++
          }
        }
      }
    }

    try {
      revalidatePath('/dashboard')
      revalidatePath('/dashboard/fijos')
    } catch {}
    return { success: true, releasedCount: count, details: releasedDetails }
  } catch (err) {
    console.error('[checkAndReleaseOverdueRecurringSlotsInternal] Error:', err)
    return { success: false, releasedCount: 0, details: [] }
  }
}

export async function rollForwardActiveRecurringSlotsInternal(
  tenantId: string
): Promise<{ success: boolean; generatedTotal: number; error?: string }> {
  try {
    const supabase = await createServiceClient()
    const todayIsoDate = getArgentinaTodayIso()
    const [tYear, tMonth, tDay] = todayIsoDate.split('-').map(Number)

    const { data: slots, error: fetchErr } = await supabase
      .from('recurring_slots')
      .select('id, court_id, day_of_week')
      .eq('tenant_id', tenantId)
      .eq('status', 'ACTIVE')

    if (fetchErr || !slots || slots.length === 0) {
      return { success: true, generatedTotal: 0 }
    }

    let generatedTotal = 0

    for (const s of slots) {
      const resCurr = await generateMonthlyBookingsForSlotInternal(s.id, tYear, tMonth)
      if (resCurr.success) generatedTotal += resCurr.generatedCount
    }

    if (tDay >= 15) {
      const nextMonth = tMonth === 12 ? 1 : tMonth + 1
      const nextYear = tMonth === 12 ? tYear + 1 : tYear
      for (const s of slots) {
        const resNext = await generateMonthlyBookingsForSlotInternal(s.id, nextYear, nextMonth)
        if (resNext.success) generatedTotal += resNext.generatedCount
      }
    }

    return { success: true, generatedTotal }
  } catch (err) {
    console.error('[rollForwardActiveRecurringSlotsInternal] Error:', err)
    return { success: false, generatedTotal: 0, error: 'Error interno en roll-forward' }
  }
}
