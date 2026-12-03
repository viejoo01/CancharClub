import { NextResponse } from 'next/server'
import { MercadoPagoConfig, PreApproval } from 'mercadopago'
import { createServiceClient } from '@/lib/supabase/server'
import { assertTenantAdmin } from '@/lib/auth-security'
import { getClubBillingSummaryInternal } from '@/lib/billing/saas-billing-internal.server'

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { token?: unknown; paymentMethodId?: unknown }
    const token = typeof body.token === 'string' ? body.token.trim() : ''
    const paymentMethodId = typeof body.paymentMethodId === 'string' ? body.paymentMethodId.trim() : ''

    if (!token) {
      return NextResponse.json({ error: 'Falta el token de tarjeta para realizar la vinculación.' }, { status: 400 })
    }

    const auth = await assertTenantAdmin()
    if (!auth.authorized || !auth.user?.tenantId) {
      return NextResponse.json({ error: auth.error || 'Requiere permisos de Dueño del Club (TENANT_ADMIN).' }, { status: 403 })
    }

    const mpAccessToken = process.env.MP_SUPERADMIN_ACCESS_TOKEN || process.env.MP_ACCESS_TOKEN || ''
    if (!mpAccessToken || mpAccessToken.startsWith('TEST-0000000000000000')) {
      return NextResponse.json(
        { error: 'Pasarela oficial de débito automático no configurada en el servidor.' },
        { status: 503 }
      )
    }

    const serviceClient = await createServiceClient()
    const { data: tenant } = await serviceClient
      .from('tenants')
      .select('id, name, email, trial_ends_at, description')
      .eq('id', auth.user.tenantId)
      .maybeSingle()

    if (!tenant) {
      return NextResponse.json({ error: 'Club no encontrado' }, { status: 404 })
    }

    const summary = await getClubBillingSummaryInternal(tenant.id)
    const transactionAmount = Number(summary.pricing?.monthlyFeeArs) || 0
    if (transactionAmount <= 0) {
      return NextResponse.json(
        { error: 'Configurá primero las tarifas de tus canchas para calcular tu cuota mensual antes de vincular la tarjeta.' },
        { status: 400 }
      )
    }

    // Calcular fecha del primer cobro (fin de los 15 días de prueba)
    const startDate = tenant.trial_ends_at 
      ? new Date(tenant.trial_ends_at).toISOString()
      : new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString()

    // 2. Crear contrato PreApproval en Mercado Pago con fecha diferida e idempotencia
    const mpClient = new MercadoPagoConfig({ accessToken: mpAccessToken })
    const preapproval = new PreApproval(mpClient)
    const mpSubscription = await preapproval.create({
      body: {
        payer_email: tenant.email,
        back_url: 'https://www.cancharclub.com.ar/dashboard/billing',
        reason: `CancharClub SaaS - ${tenant.name}`,
        auto_recurring: {
          frequency: 1,
          frequency_type: 'months',
          transaction_amount: transactionAmount,
          currency_id: 'ARS',
          start_date: startDate // MP no debita hoy; programa el primer cobro para esta fecha
        },
        card_token_id: token,
        status: 'authorized'
      },
      requestOptions: {
        idempotencyKey: `link_card_${tenant.id}_${Date.now()}`
      }
    })

    if (!mpSubscription.id || mpSubscription.status !== 'authorized') {
      return NextResponse.json({ 
        error: 'La tarjeta fue rechazada por la entidad bancaria.' 
      }, { status: 400 })
    }

    // 3. Persistir el ID permanente de suscripción en Supabase
    let meta: Record<string, unknown> = {}
    if (tenant.description) {
      try {
        meta = JSON.parse(tenant.description)
      } catch {}
    }
    meta.card_linked = true
    meta.card_brand = paymentMethodId
    meta.mp_preapproval_id = mpSubscription.id

    try {
      await serviceClient
        .from('tenants')
        .update({
          mp_preapproval_id: mpSubscription.id,
          card_brand: paymentMethodId,
          card_linked: true,
          description: JSON.stringify(meta),
          updated_at: new Date().toISOString()
        })
        .eq('id', tenant.id)
    } catch {
      await serviceClient
        .from('tenants')
        .update({
          mp_preapproval_id: mpSubscription.id,
          description: JSON.stringify(meta)
        })
        .eq('id', tenant.id)
    }

    return NextResponse.json({ success: true, preapprovalId: mpSubscription.id })

  } catch (error: unknown) {
    const errorMsg = error instanceof Error ? error.message : 'Error al procesar la vinculación con Mercado Pago'
    console.error('[LinkCard Error]:', error)
    return NextResponse.json({ 
      error: errorMsg 
    }, { status: 500 })
  }
}
