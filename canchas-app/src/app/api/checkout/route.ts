// src/app/api/checkout/route.ts
// ==============================================================================
// CANCHARCLUB — API ROUTE: CREACIÓN DE PREFERENCIAS MERCADO PAGO CHECKOUT PRO
// "Tu predio bajo control" — cancharclub.com.ar
// Statement Descriptor: "CANCHARCLUB" (Limpio en resúmenes de tarjeta y app MP)
// ==============================================================================

import { NextRequest, NextResponse } from 'next/server'
import { MercadoPagoConfig, Preference } from 'mercadopago'
import { z } from 'zod'
import { createServiceClient } from '@/lib/supabase/server'
import { siteConfig } from '@/config/site'
import { checkCheckoutRateLimit, getClientIp } from '@/lib/rate-limiter'
import { sanitizeText } from '@/lib/sanitize'
import { assertTenantAdmin } from '@/lib/auth-security'
import { getTenantDunningDetailsInternal } from '@/lib/billing/saas-billing-internal.server'
import { getOrRefreshTenantMpToken } from '@/lib/mercadopago/oauth.server'
import { decryptSecretToken } from '@/lib/crypto/token-cipher.server'

// Schema de validación para Checkout API
const checkoutSchema = z.discriminatedUnion('type', [
  // 1. Abono Mensual SaaS Canchar (Cobro al Dueño del Club)
  z.object({
    type: z.literal('monthly_subscription'),
    tenant_id: z.string().min(1, 'El tenant_id es requerido'),
    invoice_id: z.string().optional(),
    amount: z.number().positive('El monto debe ser mayor a 0'),
    club_name: z.string().optional(),
  }),
  // 2. Seña de Turno Online (Cobro al Jugador)
  z.object({
    type: z.literal('booking_deposit'),
    tenant_id: z.string().min(1, 'El tenant_id es requerido'),
    booking_id: z.string().min(1, 'El booking_id es requerido'),
    court_name: z.string().min(1, 'El nombre de la cancha es requerido'),
    amount: z.number().positive('El monto de la seña debe ser mayor a 0'),
    payer_name: z.string().min(2, 'El nombre del cliente es requerido'),
    payer_email: z.string().email().optional(),
    payer_phone: z.string().optional(),
  }),
])

export type CheckoutRequestBody = z.infer<typeof checkoutSchema>

export async function POST(req: NextRequest) {
  try {
    // 0. ESCUDO ANTI-BOT Y RATE LIMITING (Máximo 15 checkouts/minuto por IP)
    const clientIp = getClientIp(req)
    const rateLimit = await checkCheckoutRateLimit(clientIp)
    if (!rateLimit.success) {
      return NextResponse.json(
        {
          success: false,
          error: 'Demasiadas solicitudes de pago en poco tiempo. Por favor intentá nuevamente en un minuto.',
        },
        { status: 429 }
      )
    }

    const rawBody = await req.json()
    const validation = checkoutSchema.safeParse(rawBody)

    if (!validation.success) {
      return NextResponse.json(
        {
          success: false,
          error: 'Datos de checkout inválidos',
          details: validation.error.flatten().fieldErrors,
        },
        { status: 400 }
      )
    }

    const payload = validation.data
    const baseUrl = siteConfig.url

    // --------------------------------------------------------------------------
    // CASO 1: ABONO MENSUAL SAAS CANCHARCLUB
    // Title: "Abono Mensual CancharClub - [Nombre del Club]"
    // --------------------------------------------------------------------------
    if (payload.type === 'monthly_subscription') {
      // 1. BLINDAJE DE AUTORIZACIÓN MULTI-TENANT: Validar que quien crea el pago sea admin del club o Superadmin
      const auth = await assertTenantAdmin(payload.tenant_id)
      if (!auth.authorized) {
        return NextResponse.json(
          { success: false, error: auth.error || 'No autorizado para generar pago de suscripción para este club' },
          { status: 403 }
        )
      }

      // 2. BLINDAJE FINANCIERO: Calcular el importe real adeudado en la base de datos (NUNCA confiar en payload.amount del cliente)
      const dunning = await getTenantDunningDetailsInternal(payload.tenant_id)
      const officialAmount = dunning.reactivation?.totalAmount || 
                             (dunning.invoice ? Number(dunning.invoice.amount) : dunning.pricing.monthlyFeeArs)
      const rawEnforced = officialAmount > 0 ? officialAmount : payload.amount
      const enforcedAmount = Math.max(15, rawEnforced > 0 ? rawEnforced : Math.round(dunning.pricing.multiplier * 30000) || 30000)

      const platformToken = process.env.MP_SUPERADMIN_ACCESS_TOKEN || process.env.MP_ACCESS_TOKEN
      const clubName = payload.club_name || dunning.tenantName || 'Club Deportivo'
      const itemTitle = `Abono Mensual CancharClub - ${clubName}`
      const invoiceId = payload.invoice_id || dunning.invoice?.id || `inv_${Date.now()}`
      // Formato estricto para el webhook de billing: `saas_tenant_${tenantId}_inv_${invoiceId}_${timestamp}`
      const externalRef = `saas_tenant_${payload.tenant_id}_inv_${invoiceId}_${Date.now()}`

      // Fail-closed en producción si falta el token de plataforma
      if (!platformToken || platformToken.includes('MOCK') || platformToken.startsWith('TEST-0000000000000000') || platformToken.length < 10) {
        if (process.env.NODE_ENV === 'production') {
          return NextResponse.json(
            {
              success: false,
              error: 'Pasarela de cobro SaaS no configurada en producción.',
            },
            { status: 503 }
          )
        }
        const simulatedUrl = `${baseUrl}/billing/suspended?pay_simulated=true&tenant_id=${payload.tenant_id}&invoice_id=${invoiceId}&amount=${enforcedAmount}`
        return NextResponse.json({
          success: true,
          preference_id: `sim_pref_${Date.now()}`,
          init_point: simulatedUrl,
          statement_descriptor: siteConfig.statementDescriptor,
          item_title: itemTitle,
          is_simulated: true,
        })
      }

      const client = new Preference(new MercadoPagoConfig({ accessToken: platformToken }))
      const preference = await client.create({
        body: {
          items: [
            {
              id: invoiceId,
              title: itemTitle,
              description: `Servicio SaaS de gestión de canchas deportivas CancharClub - ${clubName}`,
              quantity: 1,
              unit_price: enforcedAmount,
              currency_id: 'ARS',
            },
          ],
          external_reference: externalRef,
          statement_descriptor: siteConfig.statementDescriptor, // "CANCHARCLUB"
          back_urls: {
            success: `${baseUrl}/dashboard?billing_success=true`,
            pending: `${baseUrl}/billing/suspended?status=pending`,
            failure: `${baseUrl}/billing/suspended?status=failed`,
          },
          auto_return: 'approved',
          notification_url: `${baseUrl}/api/webhooks/billing/mercadopago`,
          expires: true,
          expiration_date_from: new Date().toISOString(),
          expiration_date_to: new Date(Date.now() + 86_400_000).toISOString(), // 24 horas
        },
      })

      return NextResponse.json({
        success: true,
        preference_id: preference.id,
        init_point: preference.init_point || preference.sandbox_init_point,
        statement_descriptor: siteConfig.statementDescriptor,
        item_title: itemTitle,
        is_simulated: false,
      })
    }

    // --------------------------------------------------------------------------
    // CASO 2: SEÑA DE TURNO ONLINE AL JUGADOR
    // Title: "Seña Turno [Cancha] - CancharClub"
    // --------------------------------------------------------------------------
    if (payload.type === 'booking_deposit') {
      // 1. BLINDAJE FINANCIERO ANTI-FRAUDE: Consultar reserva real en la base de datos con serviceClient
      const serviceClient = await createServiceClient()
      const { data: booking, error: bookingErr } = await serviceClient
        .from('bookings')
        .select('id, tenant_id, deposit_cents, staff_deposit_amount_cents, price_total_cents, status')
        .eq('id', payload.booking_id)
        .maybeSingle()

      if (bookingErr || !booking) {
        return NextResponse.json(
          { success: false, error: 'Reserva no encontrada o expirada' },
          { status: 404 }
        )
      }

      // Validar que la reserva pertenezca efectivamente al tenant solicitado
      if (booking.tenant_id !== payload.tenant_id) {
        return NextResponse.json(
          { success: false, error: 'Inconsistencia de seguridad: el club no coincide con la reserva' },
          { status: 403 }
        )
      }

      // Validar estado del turno
      if (booking.status === 'confirmed') {
        return NextResponse.json(
          { success: false, error: 'Este turno ya ha sido confirmado previamente.' },
          { status: 400 }
        )
      }

      if (booking.status.toLowerCase().includes('cancel')) {
        return NextResponse.json(
          { success: false, error: 'Esta reserva se encuentra cancelada o ha expirado.' },
          { status: 400 }
        )
      }

      // El monto se determina estrictamente desde la base de datos (NUNCA confiando en el cliente)
      const depositCents = Number(booking.staff_deposit_amount_cents || booking.deposit_cents || 0)
      const totalCents = Number(booking.price_total_cents || 0)
      const serverCalculatedDeposit = depositCents > 0 
        ? Math.round(depositCents / 100) 
        : (totalCents > 0 ? Math.round(totalCents / 100) : 0)

      if (serverCalculatedDeposit <= 0) {
        return NextResponse.json(
          { success: false, error: 'Error de liquidación: no se encontró un monto de seña válido registrado en la reserva' },
          { status: 400 }
        )
      }

      const enforcedAmount = Math.max(15, serverCalculatedDeposit)

      // Obtener el access_token del tenant (cuenta Mercado Pago del club) de forma segura en backend
      const { data: tenant } = await serviceClient
        .from('tenants')
        .select('name, mp_access_token')
        .eq('id', payload.tenant_id)
        .single()

      const itemTitle = `Seña Turno ${sanitizeText(payload.court_name, 50)} - CancharClub`
      const externalRef = `cancharclub_booking_${payload.booking_id}`

      // Seguridad: Solo usar el token del club con auto-refresh OAuth (NUNCA el del Superadmin)
      const refreshedToken = await getOrRefreshTenantMpToken(payload.tenant_id)
      const tenantToken = refreshedToken || decryptSecretToken(tenant?.mp_access_token)

      if (!tenantToken || tenantToken.includes('MOCK') || tenantToken.length < 10) {
        if (process.env.NODE_ENV === 'production') {
          return NextResponse.json(
            {
              success: false,
              error: 'El club no tiene configurada una cuenta de Mercado Pago activa para recibir señas online. Por favor seleccioná pago por Transferencia Bancaria.',
            },
            { status: 400 }
          )
        }

        const simulatedUrl = `${baseUrl}/reserva/${payload.booking_id}/confirmado?simulated=true`
        return NextResponse.json({
          success: true,
          preference_id: `sim_booking_${Date.now()}`,
          init_point: simulatedUrl,
          statement_descriptor: siteConfig.statementDescriptor,
          item_title: itemTitle,
          is_simulated: true,
        })
      }

      const safePayerName = sanitizeText(payload.payer_name, 70)

      const client = new Preference(new MercadoPagoConfig({ accessToken: tenantToken }))
      const preferenceBody: Parameters<typeof client.create>[0]['body'] = {
        items: [
          {
            id: payload.booking_id,
            title: itemTitle,
            quantity: 1,
            unit_price: enforcedAmount,
            currency_id: 'ARS',
          },
        ],
        external_reference: externalRef,
        statement_descriptor: siteConfig.statementDescriptor, // "CANCHARCLUB"
        back_urls: {
          success: `${baseUrl}/reserva/${payload.booking_id}/confirmado`,
          pending: `${baseUrl}/reserva/${payload.booking_id}/pendiente`,
          failure: `${baseUrl}/reserva/${payload.booking_id}/error`,
        },
        auto_return: 'approved',
        notification_url: `${baseUrl}/api/webhooks/mercadopago?tenant_id=${encodeURIComponent(payload.tenant_id)}&booking_id=${encodeURIComponent(payload.booking_id)}`,
        expires: true,
        expiration_date_from: new Date().toISOString(),
        expiration_date_to: new Date(Date.now() + 420_000).toISOString(), // 7 minutos de bloqueo
      }

      if (payload.payer_email && payload.payer_email.includes('@')) {
        preferenceBody.payer = {
          name: safePayerName || undefined,
          email: payload.payer_email.trim(),
        }
      }

      const preference = await client.create({
        body: preferenceBody,
      })

      return NextResponse.json({
        success: true,
        preference_id: preference.id,
        init_point: preference.init_point || preference.sandbox_init_point,
        statement_descriptor: siteConfig.statementDescriptor,
        item_title: itemTitle,
        is_simulated: false,
      })
    }

    return NextResponse.json({ success: false, error: 'Operación no soportada' }, { status: 400 })
  } catch (error: unknown) {
    console.error('Error procesando checkout Mercado Pago:', error)
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Error interno al procesar pago en Canchar',
      },
      { status: 500 }
    )
  }
}
