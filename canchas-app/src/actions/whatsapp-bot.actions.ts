'use server'
// src/actions/whatsapp-bot.actions.ts
// ==============================================================================
// SERVER ACTIONS — Automatización de Bot de WhatsApp para Clubes Deportivos
// Despacho 100% automático desatendido: Confirmación, Recordatorio 2h y Lista de Espera
// ==============================================================================

import { createServiceClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { assertTenantAdmin, assertTenantMember } from '@/lib/auth-security'
import { sanitizeText } from '@/lib/sanitize'
import { sendWhatsAppMessage } from '@/lib/whatsapp'
import { formatARS, isAbonoBooking, getArgentinaTodayIso } from '@/lib/utils'
import {
  getWhatsAppBotConfigInternal,
  sendAutomatedBookingConfirmationInternal,
} from '@/lib/whatsapp-bot-internal.server'

export interface WhatsAppBotConfig {
  tenant_id: string
  is_enabled: boolean
  auto_confirm_bookings: boolean   // Enviar confirmación automática al aprobarse la reserva
  auto_reminder_2h: boolean        // Recordatorio automático 2 horas antes del partido
  auto_waitlist_alert: boolean     // Aviso instantáneo al primero en lista de espera al liberarse un turno
  provider: 'META_CLOUD' | 'EVOLUTION_API' | 'SIMULATED'
  phone_number_id?: string
  api_key?: string
  custom_greeting?: string
  updated_at?: string
}

export interface AutomatedMessageLog {
  id: string
  tenant_id: string
  recipient_phone: string
  recipient_name: string
  message_type: 'CONFIRMATION' | 'REMINDER_2H' | 'WAITLIST_ALERT' | 'DEBT_REMINDER' | 'TEST'
  content: string
  status: 'SENT' | 'PENDING' | 'FAILED' | 'SIMULATED'
  sent_at: string
}

function maskApiKey(raw?: string): string | undefined {
  if (!raw) return undefined
  if (raw.length <= 4) return '••••'
  return `••••••••${raw.slice(-4)}`
}

/** Obtiene la configuración del bot de WhatsApp para el club (con api_key enmascarada) */
export async function getWhatsAppBotConfig(tenantId: string): Promise<WhatsAppBotConfig> {
  const auth = await assertTenantMember(tenantId)
  if (!auth.authorized) {
    return {
      tenant_id: tenantId,
      is_enabled: false,
      auto_confirm_bookings: false,
      auto_reminder_2h: false,
      auto_waitlist_alert: false,
      provider: 'SIMULATED',
    }
  }

  const rawCfg = await getWhatsAppBotConfigInternal(tenantId)
  return {
    ...rawCfg,
    api_key: maskApiKey(rawCfg.api_key),
  }
}

/** Guarda la configuración del bot de WhatsApp para el club */
export async function saveWhatsAppBotConfig(
  tenantId: string,
  config: Partial<WhatsAppBotConfig>
): Promise<{ success: boolean; config: WhatsAppBotConfig; error?: string }> {
  try {
    const auth = await assertTenantAdmin(tenantId)
    if (!auth.authorized) {
      return { success: false, config: config as WhatsAppBotConfig, error: auth.error || 'Sin permisos sobre este club' }
    }

    const current = await getWhatsAppBotConfigInternal(tenantId)
    const incomingKey = config.api_key?.trim()
    const preservedApiKey = (!incomingKey || incomingKey.startsWith('••••'))
      ? current.api_key
      : incomingKey

    const updated: WhatsAppBotConfig = {
      ...current,
      ...config,
      api_key: preservedApiKey,
      tenant_id: tenantId,
      updated_at: new Date().toISOString(),
    }

    const supabase = await createServiceClient()

    // 1. Guardar relacionalmente en tabla dedicada whatsapp_bot_configs
    try {
      await supabase.from('whatsapp_bot_configs').upsert({
        tenant_id: tenantId,
        is_enabled: updated.is_enabled,
        auto_confirm_bookings: updated.auto_confirm_bookings,
        auto_reminder_2h: updated.auto_reminder_2h,
        auto_waitlist_alert: updated.auto_waitlist_alert,
        provider: updated.provider,
        phone_number_id: updated.phone_number_id || null,
        api_key: updated.api_key || null,
        custom_greeting: updated.custom_greeting || null,
        updated_at: updated.updated_at,
      }, { onConflict: 'tenant_id' })
    } catch (tblErr) {
      console.warn('[saveWhatsAppBotConfig] Table write warning:', tblErr)
    }

    // 2. Dual-write a audit_log
    const { error } = await supabase.from('audit_log').insert({
      tenant_id: tenantId,
      action: 'WHATSAPP_BOT_CONFIG',
      table_name: 'tenants',
      record_id: tenantId,
      new_data: updated,
    })

    if (error) {
      console.error('[saveWhatsAppBotConfig] Error saving config:', error.message)
    }

    revalidatePath('/dashboard/whatsapp')
    return {
      success: true,
      config: {
        ...updated,
        api_key: maskApiKey(updated.api_key),
      },
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error al guardar configuración'
    return { success: false, config: config as WhatsAppBotConfig, error: msg }
  }
}

/** Obtiene el historial reciente de mensajes automatizados del club */
export async function getWhatsAppMessageLogs(tenantId: string): Promise<AutomatedMessageLog[]> {
  try {
    const auth = await assertTenantMember(tenantId)
    if (!auth.authorized) return []

    const supabase = await createServiceClient()

    // 1. Intentar consultar tabla dedicada whatsapp_message_logs
    const { data: dbLogs, error: dbErr } = await supabase
      .from('whatsapp_message_logs')
      .select('*')
      .eq('tenant_id', tenantId)
      .order('sent_at', { ascending: false })
      .limit(30)

    if (!dbErr && dbLogs && dbLogs.length > 0) {
      return dbLogs.map((row: {
        id: string
        tenant_id: string
        recipient_phone: string
        recipient_name: string
        message_type: 'CONFIRMATION' | 'REMINDER_2H' | 'WAITLIST_ALERT' | 'DEBT_REMINDER' | 'TEST'
        content: string
        status: 'SENT' | 'PENDING' | 'FAILED' | 'SIMULATED'
        sent_at: string
      }) => ({
        id: row.id,
        tenant_id: row.tenant_id,
        recipient_phone: row.recipient_phone,
        recipient_name: row.recipient_name,
        message_type: row.message_type,
        content: row.content,
        status: row.status,
        sent_at: row.sent_at,
      }))
    }

    // 2. Fallback a audit_log
    const { data } = await supabase
      .from('audit_log')
      .select('id, record_id, new_data, created_at')
      .eq('tenant_id', tenantId)
      .eq('action', 'WHATSAPP_MESSAGE_SENT')
      .order('created_at', { ascending: false })
      .limit(30)

    if (!data) return []

    return data.map((row) => ({
      id: row.id,
      tenant_id: tenantId,
      ...(row.new_data as Omit<AutomatedMessageLog, 'id' | 'tenant_id'>),
    }))
  } catch {
    return []
  }
}

/** Registra un log de mensaje en base de datos */
async function logAutomatedMessage(
  tenantId: string,
  log: Omit<AutomatedMessageLog, 'id' | 'tenant_id'>
) {
  try {
    const supabase = await createServiceClient()

    // 1. Intentar insertar en tabla dedicada whatsapp_message_logs
    try {
      await supabase.from('whatsapp_message_logs').insert({
        tenant_id: tenantId,
        recipient_phone: log.recipient_phone,
        recipient_name: log.recipient_name,
        message_type: log.message_type,
        content: log.content,
        status: log.status,
        sent_at: log.sent_at || new Date().toISOString(),
      })
    } catch (tblErr) {
      console.warn('[logAutomatedMessage] Relational log insert:', tblErr)
    }

    // 2. Dual-write inmutable a audit_log
    await supabase.from('audit_log').insert({
      tenant_id: tenantId,
      action: 'WHATSAPP_MESSAGE_SENT',
      table_name: 'whatsapp_logs',
      record_id: crypto.randomUUID(),
      new_data: log,
    })
  } catch (err) {
    console.warn('[logAutomatedMessage] Warning:', err)
  }
}

/**
 * Disparo automático de confirmación de reserva por WhatsApp
 * Se invoca inmediatamente tras aprobarse o pagarse la seña del turno.
 */
export async function sendAutomatedBookingConfirmation(
  bookingId: string
): Promise<{
  success: boolean
  isSimulated?: boolean
  waUrl?: string
  error?: string
  customerName?: string
  customerPhone?: string
  messageText?: string
}> {
  try {
    const supabase = await createServiceClient()
    const { data: booking } = await supabase
      .from('bookings')
      .select('tenant_id')
      .eq('id', bookingId)
      .maybeSingle()

    if (!booking?.tenant_id) {
      return { success: false, error: 'Reserva no encontrada' }
    }

    const auth = await assertTenantMember(booking.tenant_id)
    if (!auth.authorized) {
      return { success: false, error: auth.error || 'Sin permisos' }
    }

    return sendAutomatedBookingConfirmationInternal(bookingId)
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error al enviar confirmación'
    return { success: false, error: msg }
  }
}

/** Enviar mensaje de prueba para verificar conectividad del bot */
export async function testWhatsAppBotMessage(
  tenantId: string,
  targetPhone: string
): Promise<{ success: boolean; isSimulated: boolean; waUrl: string; error?: string }> {
  try {
    const auth = await assertTenantMember(tenantId)
    if (!auth.authorized) {
      return { success: false, isSimulated: false, waUrl: '', error: 'Sin permisos' }
    }

    const cleanPhone = sanitizeText(targetPhone, 30).replace(/[^\d+]/g, '')
    if (cleanPhone.length < 8) {
      return { success: false, isSimulated: false, waUrl: '', error: 'Número de WhatsApp inválido' }
    }

    const config = await getWhatsAppBotConfigInternal(tenantId)

    const testMessage = 
`🤖 *CANCHARCLUB — PRUEBA DE BOT WHATSAPP*

¡Conexión verificada con éxito!
Tu bot de automatización de CancharClub está activo y listo para despachar:
• Confirmaciones de reservas online
• Recordatorios automáticos 2 horas antes
• Alertas instantáneas a lista de espera

Fecha y hora: ${new Date().toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' })}`

    const sendRes = await sendWhatsAppMessage(cleanPhone, testMessage, {
      token: config.api_key,
      phoneId: config.phone_number_id,
    })

    await logAutomatedMessage(tenantId, {
      recipient_phone: cleanPhone,
      recipient_name: 'Prueba de Conexión',
      message_type: 'TEST',
      content: testMessage,
      status: sendRes.isSimulated ? 'SIMULATED' : (sendRes.success ? 'SENT' : 'FAILED'),
      sent_at: new Date().toISOString(),
    })

    return {
      success: sendRes.success,
      isSimulated: sendRes.isSimulated,
      waUrl: sendRes.waUrl,
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error en prueba de bot'
    return { success: false, isSimulated: false, waUrl: '', error: msg }
  }
}

/**
 * Envía avisos automáticos de lluvia masivos a los jugadores afectados
 */
export async function sendAutomatedRainAlerts(
  tenantId: string,
  affectedBookings: Array<{
    bookingId: string
    customerName: string
    customerPhone: string
    courtName: string
    timeStr: string
    depositArs: number
    rescheduleUrl?: string
  }>
): Promise<{ success: boolean; sentCount: number; errorsCount: number }> {
  try {
    const auth = await assertTenantMember(tenantId)
    if (!auth.authorized) {
      return { success: false, sentCount: 0, errorsCount: affectedBookings.length }
    }

    const config = await getWhatsAppBotConfigInternal(tenantId)
    let sentCount = 0
    let errorsCount = 0

    for (const item of affectedBookings) {
      if (!item.customerPhone || item.customerPhone.trim().length < 6) {
        errorsCount++
        continue
      }

      const message =
`🌧️ *AVISO DE LLUVIA — CANCELACIÓN PREVENTIVA*

Hola *${item.customerName}*, te escribimos de parte del club.
Debido a las condiciones climáticas adversas, el turno de hoy a las *${item.timeStr} hs* en *${item.courtName}* fue cancelado por protocolo de seguridad.

💰 *Tu seña de ${formatARS(item.depositArs)} ya quedó acreditada al 100% como saldo a favor en tu Billetera CancharClub*, disponible automáticamente para tu próxima reserva.

¡Cuidate y te esperamos en tu próximo partido!`

      try {
        const sendRes = await sendWhatsAppMessage(item.customerPhone, message, {
          token: config.api_key,
          phoneId: config.phone_number_id,
        })

        await logAutomatedMessage(tenantId, {
          recipient_phone: item.customerPhone,
          recipient_name: item.customerName,
          message_type: 'TEST',
          content: message,
          status: sendRes.isSimulated ? 'SIMULATED' : (sendRes.success ? 'SENT' : 'FAILED'),
          sent_at: new Date().toISOString(),
        })

        if (sendRes.success) sentCount++
        else errorsCount++
      } catch {
        errorsCount++
      }
    }

    return { success: true, sentCount, errorsCount }
  } catch (err) {
    console.error('[sendAutomatedRainAlerts] Error:', err)
    return { success: false, sentCount: 0, errorsCount: affectedBookings.length }
  }
}

/**
 * Envío de Recordatorio 2 Horas Antes por WhatsApp con ubicación y voucher
 */
export async function sendTurnoReminderWhatsApp(
  bookingId: string
): Promise<{ success: boolean; error?: string; waUrl?: string; isSimulated?: boolean }> {
  try {
    const supabase = await createServiceClient()
    const { data: booking, error: bErr } = await supabase
      .from('bookings')
      .select('id, tenant_id, customer_name, customer_phone, booked_at, price_total_cents, deposit_cents, staff_deposit_amount_cents, staff_notes, recurring_slot_id, courts(name, sport), tenants(name, address, google_maps_url)')
      .eq('id', bookingId)
      .maybeSingle()

    if (bErr || !booking) {
      return { success: false, error: 'Reserva no encontrada' }
    }

    const auth = await assertTenantMember(booking.tenant_id)
    if (!auth.authorized) {
      return { success: false, error: auth.error || 'Sin permisos' }
    }

    const phone = booking.customer_phone
    if (!phone || phone.trim().length < 6) {
      return { success: false, error: 'El cliente no tiene teléfono válido' }
    }

    const config = await getWhatsAppBotConfigInternal(booking.tenant_id)
    const courtObj = Array.isArray(booking.courts) ? booking.courts[0] : booking.courts
    const tenantObj = Array.isArray(booking.tenants) ? booking.tenants[0] : booking.tenants
    const courtName = courtObj?.name || 'Cancha'
    const clubName = tenantObj?.name || 'Club Deportivo'
    const mapsLink = tenantObj?.google_maps_url ? `📍 Ubicación: ${tenantObj.google_maps_url}\n` : ''

    let timeStr = '19:00'
    if (booking.booked_at) {
      const match = booking.booked_at.match(/\["?(.*?)"?,\s*"?(.*?)"?\)/)
      if (match?.[1]) {
        const raw = match[1].trim()
        const iso = raw.includes(' ') ? raw.replace(' ', 'T') : raw
        const d = new Date(iso)
        if (!isNaN(d.getTime())) {
          timeStr = d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' })
        }
      }
    }

    const isAbonoTurn = isAbonoBooking({
      recurring_slot_id: (booking as { recurring_slot_id?: string | null }).recurring_slot_id,
      staff_notes: (booking as { staff_notes?: string | null }).staff_notes,
    })

    const totalArs = Math.round(Number(booking.price_total_cents || 0) / 100)
    const paidArs = isAbonoTurn
      ? totalArs
      : Math.round(Number(booking.staff_deposit_amount_cents ?? booking.deposit_cents ?? 0) / 100)
    const balanceArs = isAbonoTurn ? 0 : Math.max(0, totalArs - paidArs)

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://www.cancharclub.com.ar'
    const splitUrl = `${appUrl}/partido/${booking.id}`

    const balanceMessageText = isAbonoTurn
      ? '$0 (Cubierto por abono mensual)'
      : (balanceArs > 0 ? formatARS(balanceArs) : '$0 (Al día)')

    const message =
`⏰ *RECORDATORIO DE TURNO — EN 2 HORAS* 🎾

Hola *${booking.customer_name}*, te recordamos que hoy tenés turno:

🏟️ *Cancha:* ${courtName} (${clubName})
⏰ *Horario:* ${timeStr} hs
${mapsLink}💰 *Saldo a abonar en mostrador:* ${balanceMessageText}

👥 ¿Jugás con amigos? Dividí el pago acá:
${splitUrl}

¡Te esperamos! Por favor presentate 10 minutos antes.`

    const sendRes = await sendWhatsAppMessage(phone, message, {
      token: config.api_key,
      phoneId: config.phone_number_id,
    })

    await logAutomatedMessage(booking.tenant_id, {
      recipient_phone: phone,
      recipient_name: booking.customer_name || 'Cliente',
      message_type: 'REMINDER_2H',
      content: message,
      status: sendRes.isSimulated ? 'SIMULATED' : (sendRes.success ? 'SENT' : 'FAILED'),
      sent_at: new Date().toISOString(),
    })

    return {
      success: sendRes.success,
      isSimulated: sendRes.isSimulated,
      waUrl: sendRes.waUrl,
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error al enviar recordatorio'
    return { success: false, error: msg }
  }
}

/**
 * Obtener turnos programados para hoy para la grilla de recordatorios de WhatsApp
 */
export async function getTodayTurnosForReminders(tenantId: string): Promise<Array<{
  id: string
  customerName: string
  customerPhone: string
  courtName: string
  timeStr: string
  balanceArs: number
  alreadyReminded: boolean
}>> {
  try {
    const auth = await assertTenantMember(tenantId)
    if (!auth.authorized) return []

    const supabase = await createServiceClient()
    const todayArg = getArgentinaTodayIso()
    const startOfDay = new Date(`${todayArg}T00:00:00-03:00`).toISOString()
    const endOfDay = new Date(`${todayArg}T23:59:59.999-03:00`).toISOString()

    const { data: bookings } = await supabase
      .from('bookings')
      .select('id, customer_name, customer_phone, booked_at, price_total_cents, deposit_cents, staff_deposit_amount_cents, staff_notes, recurring_slot_id, courts(name)')
      .eq('tenant_id', tenantId)
      .filter('booked_at', 'ov', `[${startOfDay},${endOfDay}]`)
      .not('status', 'ilike', '%cancel%')
      .order('booked_at', { ascending: true })

    if (!bookings || bookings.length === 0) return []

    // Obtener logs de recordatorios ya enviados hoy en horario local de Argentina
    const { data: todayLogs } = await supabase
      .from('audit_log')
      .select('new_data')
      .eq('tenant_id', tenantId)
      .eq('action', 'WHATSAPP_MESSAGE_SENT')
      .gte('created_at', startOfDay)
      .lte('created_at', endOfDay)

    const remindedPhones = new Set<string>()
    if (todayLogs) {
      todayLogs.forEach((l) => {
        const d = l.new_data as { recipient_phone?: string; message_type?: string }
        if (d?.message_type === 'REMINDER_2H' && d.recipient_phone) {
          remindedPhones.add(d.recipient_phone)
        }
      })
    }

    return bookings.map((b) => {
      const courtObj = Array.isArray(b.courts) ? b.courts[0] : b.courts
      let timeStr = '19:00'
      if (b.booked_at) {
        const match = b.booked_at.match(/\["?(.*?)"?,\s*"?(.*?)"?\)/)
        if (match?.[1]) {
          const raw = match[1].trim()
          const iso = raw.includes(' ') ? raw.replace(' ', 'T') : raw
          const d = new Date(iso)
          if (!isNaN(d.getTime())) {
            timeStr = d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' })
          }
        }
      }

      const isAbonoTurn = isAbonoBooking({
        recurring_slot_id: (b as { recurring_slot_id?: string | null }).recurring_slot_id,
        staff_notes: (b as { staff_notes?: string | null }).staff_notes,
      })

      const totalArs = Math.round(Number(b.price_total_cents || 0) / 100)
      const paidArs = isAbonoTurn
        ? totalArs
        : Math.round(Number(b.staff_deposit_amount_cents ?? b.deposit_cents ?? 0) / 100)
      const balanceArs = isAbonoTurn ? 0 : Math.max(0, totalArs - paidArs)
      const phone = b.customer_phone || ''

      return {
        id: b.id,
        customerName: b.customer_name || 'Cliente',
        customerPhone: phone,
        courtName: courtObj?.name || 'Cancha',
        timeStr,
        balanceArs,
        alreadyReminded: remindedPhones.has(phone),
      }
    })
  } catch (err) {
    console.error('[getTodayTurnosForReminders] Error:', err)
    return []
  }
}

