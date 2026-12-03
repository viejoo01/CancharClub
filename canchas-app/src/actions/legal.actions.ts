'use server'

import crypto from 'node:crypto'
import { z } from 'zod'
import { createServiceClient } from '@/lib/supabase/server'
import { checkAuthRateLimit, getClientIpFromHeaders } from '@/lib/rate-limiter'
import { sendSuperadminAlert } from '@/lib/superadmin-notifications'
import { sanitizeText } from '@/lib/sanitize'
import { getArgentinaTodayIso } from '@/lib/utils'

const withdrawalSchema = z.object({
  fullName: z.string().trim().min(2, 'Ingresá tu nombre completo o razón social').max(120),
  email: z.string().trim().email('Ingresá un correo electrónico válido').max(160),
  phone: z.string().trim().max(40).optional(),
  requestType: z.enum(['BAJA_SUSCRIPCION', 'ARREPENTIMIENTO_RESERVA']),
  reference: z.string().trim().min(2, 'Indicá el nombre del club o código de reserva').max(160),
  reason: z.string().trim().max(600).optional(),
})

export type WithdrawalRequestInput = z.infer<typeof withdrawalSchema>

export interface WithdrawalRequestResult {
  success: boolean
  receiptCode?: string
  error?: string
}

/**
 * Registra una solicitud formal de Baja de Suscripción o Botón de Arrepentimiento
 * (Ley 24.240 / Resolución 424/2020 de Defensa del Consumidor en Argentina).
 */
export async function submitWithdrawalRequestAction(
  input: WithdrawalRequestInput
): Promise<WithdrawalRequestResult> {
  try {
    const clientIp = await getClientIpFromHeaders()
    const rl = await checkAuthRateLimit(`withdrawal:${clientIp}`)
    if (!rl.success) {
      return {
        success: false,
        error: 'Demasiadas solicitudes en poco tiempo. Esperá unos minutos e intentá nuevamente.',
      }
    }

    const parsed = withdrawalSchema.safeParse(input)
    if (!parsed.success) {
      const firstError =
        parsed.error.issues[0]?.message || 'Verificá los datos ingresados en el formulario.'
      return { success: false, error: firstError }
    }

    const cleanFullName = sanitizeText(parsed.data.fullName, 120)
    const cleanEmail = parsed.data.email.trim().toLowerCase()
    const cleanPhone = parsed.data.phone ? sanitizeText(parsed.data.phone, 40) : ''
    const cleanReference = sanitizeText(parsed.data.reference, 160)
    const cleanReason = parsed.data.reason ? sanitizeText(parsed.data.reason, 600) : ''

    const dateStamp = getArgentinaTodayIso().replace(/-/g, '')
    const randomSuffix = crypto.randomBytes(3).toString('hex').toUpperCase()
    const receiptCode = `ARR-${dateStamp}-${randomSuffix}`

    try {
      const supabase = await createServiceClient()
      await supabase.from('audit_logs').insert({
        action: 'WITHDRAWAL_REQUEST',
        resource: parsed.data.requestType,
        ip_address: clientIp,
        details: {
          receiptCode,
          fullName: cleanFullName,
          email: cleanEmail,
          phone: cleanPhone || null,
          reference: cleanReference,
          reason: cleanReason || null,
        },
      })
    } catch (logErr) {
      console.warn('[submitWithdrawalRequestAction] audit_logs notice:', logErr)
    }

    try {
      await sendSuperadminAlert({
        event: 'WITHDRAWAL_REQUEST',
        title: 'Solicitud de Baja / Arrepentimiento (Ley 24.240)',
        clubName: cleanReference,
        priority: 'HIGH',
        details: {
          Comprobante: receiptCode,
          Tipo:
            parsed.data.requestType === 'BAJA_SUSCRIPCION'
              ? 'Baja de suscripción SaaS'
              : 'Arrepentimiento de compra / reserva online',
          Solicitante: cleanFullName,
          Email: cleanEmail,
          Teléfono: cleanPhone || 'No informado',
          Motivo: cleanReason || 'No especificado',
        },
      })
    } catch (alertErr) {
      console.warn('[submitWithdrawalRequestAction] Alert notice:', alertErr)
    }

    return {
      success: true,
      receiptCode,
    }
  } catch (err) {
    console.error('[submitWithdrawalRequestAction] Exception:', err)
    return {
      success: false,
      error: 'No pudimos registrar la solicitud en este momento. Escribinos a soporte@cancharclub.com.ar.',
    }
  }
}
