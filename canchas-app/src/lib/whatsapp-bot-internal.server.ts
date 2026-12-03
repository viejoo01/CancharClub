import 'server-only'

import { createServiceClient } from '@/lib/supabase/server'
import { sendWhatsAppMessage } from '@/lib/whatsapp'
import { formatARS, isAbonoBooking } from '@/lib/utils'

export interface WhatsAppBotConfigInternal {
  tenant_id: string
  is_enabled: boolean
  auto_confirm_bookings: boolean
  auto_reminder_2h: boolean
  auto_waitlist_alert: boolean
  provider: 'META_CLOUD' | 'EVOLUTION_API' | 'SIMULATED'
  phone_number_id?: string
  api_key?: string
  custom_greeting?: string
  updated_at?: string
}

export async function getWhatsAppBotConfigInternal(tenantId: string): Promise<WhatsAppBotConfigInternal> {
  const defaultConfig: WhatsAppBotConfigInternal = {
    tenant_id: tenantId,
    is_enabled: true,
    auto_confirm_bookings: true,
    auto_reminder_2h: true,
    auto_waitlist_alert: true,
    provider: (process.env.WHATSAPP_API_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID) ? 'META_CLOUD' : 'SIMULATED',
    custom_greeting: '¡Hola! Te escribimos de CancharClub en nombre de tu club.',
  }

  try {
    const supabase = await createServiceClient()

    const { data: dbConfig, error: dbErr } = await supabase
      .from('whatsapp_bot_configs')
      .select('*')
      .eq('tenant_id', tenantId)
      .maybeSingle()

    if (!dbErr && dbConfig) {
      const hasRealKeys = Boolean(
        (dbConfig.api_key && dbConfig.phone_number_id) ||
        (process.env.WHATSAPP_API_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID)
      )
      return {
        tenant_id: tenantId,
        is_enabled: dbConfig.is_enabled ?? true,
        auto_confirm_bookings: dbConfig.auto_confirm_bookings ?? true,
        auto_reminder_2h: dbConfig.auto_reminder_2h ?? true,
        auto_waitlist_alert: dbConfig.auto_waitlist_alert ?? true,
        provider: hasRealKeys ? 'META_CLOUD' : 'SIMULATED',
        phone_number_id: dbConfig.phone_number_id || undefined,
        api_key: dbConfig.api_key || undefined,
        custom_greeting: dbConfig.custom_greeting || defaultConfig.custom_greeting,
        updated_at: dbConfig.updated_at,
      }
    }

    const { data } = await supabase
      .from('audit_log')
      .select('new_data')
      .eq('tenant_id', tenantId)
      .eq('action', 'WHATSAPP_BOT_CONFIG')
      .order('created_at', { ascending: false })
      .limit(1)

    if (data && data.length > 0 && data[0].new_data) {
      const saved = data[0].new_data as WhatsAppBotConfigInternal
      const hasRealKeys = Boolean(
        (saved.api_key && saved.phone_number_id) ||
        (process.env.WHATSAPP_API_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID)
      )
      return {
        ...defaultConfig,
        ...saved,
        provider: hasRealKeys ? 'META_CLOUD' : 'SIMULATED',
        tenant_id: tenantId,
      }
    }

    return defaultConfig
  } catch (err) {
    console.error('[getWhatsAppBotConfigInternal] Error:', err)
    return defaultConfig
  }
}

export async function logAutomatedMessageInternal(
  tenantId: string,
  log: {
    recipient_phone: string
    recipient_name: string
    message_type: 'CONFIRMATION' | 'REMINDER_2H' | 'WAITLIST_ALERT' | 'DEBT_REMINDER' | 'TEST'
    content: string
    status: 'SENT' | 'PENDING' | 'FAILED' | 'SIMULATED'
    sent_at: string
  }
) {
  try {
    const supabase = await createServiceClient()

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
      console.warn('[logAutomatedMessageInternal] Relational log insert:', tblErr)
    }

    await supabase.from('audit_log').insert({
      tenant_id: tenantId,
      action: 'WHATSAPP_MESSAGE_SENT',
      table_name: 'whatsapp_logs',
      record_id: crypto.randomUUID(),
      new_data: log,
    })
  } catch (err) {
    console.warn('[logAutomatedMessageInternal] Warning:', err)
  }
}

export async function sendAutomatedBookingConfirmationInternal(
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
    const { data: booking, error: bErr } = await supabase
      .from('bookings')
      .select('id, tenant_id, customer_name, customer_phone, booked_at, price_total_cents, deposit_cents, staff_deposit_amount_cents, staff_notes, recurring_slot_id, courts(name, sport), tenants(name, address, bank_alias, phone_whatsapp)')
      .eq('id', bookingId)
      .maybeSingle()

    if (bErr || !booking) {
      console.error('[sendAutomatedBookingConfirmationInternal] Error al obtener reserva:', bErr?.message || 'No encontrada')
      return { success: false, error: 'Reserva no encontrada' }
    }

    const config = await getWhatsAppBotConfigInternal(booking.tenant_id)
    if (!config.is_enabled || !config.auto_confirm_bookings) {
      return { success: true, isSimulated: true, error: 'Automatización desactivada en el club' }
    }

    const phone = booking.customer_phone
    if (!phone || phone.trim().length < 6) {
      return { success: false, error: 'El cliente no tiene teléfono de WhatsApp válido' }
    }

    const courtObj = Array.isArray(booking.courts) ? booking.courts[0] : booking.courts
    const tenantObj = Array.isArray(booking.tenants) ? booking.tenants[0] : booking.tenants
    const courtName = courtObj?.name || 'Cancha'
    const clubName = tenantObj?.name || 'Club Deportivo'
    const clubAddress = tenantObj?.address ? `📍 ${tenantObj.address}\n` : ''

    let dateStr = ''
    let timeStr = ''
    if (booking.booked_at) {
      const match = booking.booked_at.match(/\["?(.*?)"?,\s*"?(.*?)"?\)/)
      if (match?.[1]) {
        const raw = match[1].trim()
        const isoNormalized = raw.includes(' ') ? raw.replace(' ', 'T') : raw
        const finalIso = isoNormalized.endsWith('+00')
          ? isoNormalized.replace('+00', 'Z')
          : (isoNormalized.endsWith('+00:00') ? isoNormalized.replace('+00:00', 'Z') : isoNormalized)
        const d = new Date(finalIso)
        if (!isNaN(d.getTime())) {
          dateStr = d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Argentina/Buenos_Aires' })
          timeStr = d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' })
        }
      }
    }
    if (dateStr) {
      dateStr = dateStr.charAt(0).toUpperCase() + dateStr.slice(1)
    }

    const isAbonoTurn = isAbonoBooking({
      recurring_slot_id: (booking as { recurring_slot_id?: string | null }).recurring_slot_id,
      staff_notes: booking.staff_notes,
    })

    const totalArs = Math.round(Number(booking.price_total_cents || 0) / 100)
    const paidArs = isAbonoTurn
      ? totalArs
      : Math.round(Number(booking.staff_deposit_amount_cents ?? booking.deposit_cents ?? 0) / 100)
    const balanceArs = isAbonoTurn ? 0 : Math.max(0, totalArs - paidArs)

    const balanceText = isAbonoTurn
      ? '$ 0 (Cubierto por abono mensual)'
      : (balanceArs > 0 ? formatARS(balanceArs) : '$ 0')

    const isPending = !isAbonoTurn && paidArs === 0
    const messageHeader = isPending
      ? `*SOLICITUD DE TURNO REGISTRADA - ${clubName.toUpperCase()}*`
      : `*TURNO CONFIRMADO - ${clubName.toUpperCase()}*`
    const introText = isPending
      ? `Hola *${booking.customer_name}*, registramos tu solicitud de reserva. El turno quedará formalmente confirmado una vez acreditado el pago de la seña correspondiente:`
      : `Hola *${booking.customer_name}*, tu reserva quedó validada y agendada con éxito:`
    const closingText = isPending
      ? 'Por favor completá o informá el pago de la seña para asegurar la cancha.'
      : 'Te recordamos presentarte 10 minutos antes.'

    const message =
`${messageHeader}

${introText}

• *Fecha:* ${dateStr}
• *Horario:* ${timeStr} hs
• *Cancha:* ${courtName}
${clubAddress}• *Total:* ${formatARS(totalArs)}
• *Seña abonada:* ${formatARS(paidArs)}
• *Saldo restante a pagar en cancha:* ${balanceText}

${closingText}
_Comprobante automático emitido por CancharClub._`

    const sendRes = await sendWhatsAppMessage(phone, message, {
      token: config.api_key,
      phoneId: config.phone_number_id,
    })

    await logAutomatedMessageInternal(booking.tenant_id, {
      recipient_phone: phone,
      recipient_name: booking.customer_name || 'Cliente',
      message_type: 'CONFIRMATION',
      content: message,
      status: sendRes.isSimulated ? 'SIMULATED' : (sendRes.success ? 'SENT' : 'FAILED'),
      sent_at: new Date().toISOString(),
    })

    return {
      success: sendRes.success,
      isSimulated: sendRes.isSimulated,
      waUrl: sendRes.waUrl,
      customerName: booking.customer_name || undefined,
      customerPhone: phone,
      messageText: message,
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error al enviar confirmación'
    console.error('[sendAutomatedBookingConfirmationInternal] Error:', msg)
    return { success: false, error: msg }
  }
}
