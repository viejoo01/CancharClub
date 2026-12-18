import { MercadoPagoConfig, Preference } from 'mercadopago'

export interface InvoiceForPreference {
  id: string
  amount: number | string
  title?: string
}

export async function createInvoicePreference(invoice: InvoiceForPreference) {
  const mpAccessToken = process.env.MP_SUPERADMIN_ACCESS_TOKEN || process.env.MP_ACCESS_TOKEN || ''
  if (!mpAccessToken || mpAccessToken.startsWith('TEST-0000000000000000')) {
    throw new Error('Pasarela de Mercado Pago no configurada en el servidor.')
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://www.cancharclub.com.ar'
  const mpClient = new MercadoPagoConfig({ accessToken: mpAccessToken })
  const preferenceClient = new Preference(mpClient)

  const preference = await preferenceClient.create({
    body: {
      items: [{
        id: invoice.id,
        title: invoice.title || 'Abono Mensual CancharClub',
        quantity: 1,
        unit_price: Number(invoice.amount),
        currency_id: 'ARS'
      }],
      external_reference: invoice.id,
      payment_methods: {
        installments: 1,
        default_installments: 1
      },
      back_urls: {
        success: `${appUrl}/dashboard/billing?status=success`,
        failure: `${appUrl}/dashboard/billing?status=failure`
      },
      auto_return: 'approved',
      notification_url: `${appUrl}/api/webhooks/billing/mercadopago`,
      statement_descriptor: 'CANCHARCLUB',
    },
    requestOptions: {
      idempotencyKey: `invoice_pref_${invoice.id}_${Number(invoice.amount)}`
    }
  })

  return preference
}
