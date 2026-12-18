import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

vi.mock('server-only', () => ({}))

const ROOT_DIR = resolve(__dirname, '..')

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(ROOT_DIR, relativePath), 'utf8')
}

describe('Payment Gateways Hardening (SaaS Billing + Club Booking Checkout)', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('sends official billing notification_url in both createInvoicePreference implementations', () => {
    const actionSrc = readRepoFile('src/app/actions/createInvoicePreference.ts')
    const libSrc = readRepoFile('src/lib/billing/createInvoicePreference.ts')

    expect(actionSrc).toContain('/api/webhooks/billing/mercadopago')
    expect(libSrc).toContain('/api/webhooks/billing/mercadopago')
    expect(libSrc).toContain('idempotencyKey')
    expect(libSrc).not.toMatch(/accessToken:\s*mpAccessToken\s*\|\|\s*'TEST-0000000000000000'/)
  })

  it('requires strict status === authorized + idempotencyKey in PreApproval card linking and fail-closed reactivation', () => {
    const saasBillingSrc = readRepoFile('src/actions/saas-billing.actions.ts')

    const preapprovalBlock = saasBillingSrc.slice(
      saasBillingSrc.indexOf('const preRes = await preApprovalClient.create('),
      saasBillingSrc.indexOf('// 4.1 ARQUITECTURA FAIL-CLOSED')
    )
    expect(preapprovalBlock).toContain('idempotencyKey')
    expect(preapprovalBlock).toContain("preRes.status === 'authorized'")
    expect(preapprovalBlock).not.toContain("preRes.status === 'pending'")

    const reactivationCatchBlock = saasBillingSrc.slice(
      saasBillingSrc.indexOf('catch (err: unknown) {\n    console.error(\'Error creating MP preference for reactivation:\''),
      saasBillingSrc.indexOf('// ==============================================================================\n// GESTIÓN DE ALERTAS')
    )
    expect(reactivationCatchBlock).toContain('success: false')
    expect(reactivationCatchBlock).toContain('isSimulated: false')
    expect(reactivationCatchBlock).not.toContain('reactivation_simulated=true')
  })

  it('wires 1-click MP OAuth into /dashboard/cobros and redirects callback to /dashboard/cobros', () => {
    const callbackSrc = readRepoFile('src/app/api/auth/mercadopago/callback/route.ts')
    expect(callbackSrc).toContain('/dashboard/cobros?tab=mercadopago&mp_connected=true')
    expect(callbackSrc).toContain('/dashboard/cobros?tab=mercadopago&mp_error=')
    expect(callbackSrc).not.toContain('/dashboard/plan?mp_connected=true')

    const cobrosPageSrc = readRepoFile('src/app/dashboard/cobros/page.tsx')
    expect(cobrosPageSrc).toContain('getMpOAuthConnectUrl')
    expect(cobrosPageSrc).toContain('Conectar Mercado Pago')

    const settingsSrc = readRepoFile('src/actions/tenant-payment-settings.actions.ts')
    expect(settingsSrc).toContain('mpConnectedViaOAuth')
    expect(settingsSrc).not.toContain('paymentSettingsCache')
  })

  it('verifies MP return synchronously only on approved+accredited matching bookingId and wires /confirmado page', async () => {
    const confirmedPageSrc = readRepoFile('src/app/reserva/[id]/confirmado/page.tsx')
    expect(confirmedPageSrc).toContain('verifyBookingMercadoPagoReturn')
    expect(confirmedPageSrc).toContain("searchParams.get('payment_id')")

    const bookingId = '11111111-1111-4111-8111-111111111111'
    const tenantId = '22222222-2222-4222-8222-222222222222'

    // Test direct call behavior via mocked Supabase + MP fetch
    vi.resetModules()
    const bookingUpdatePayloads: Array<Record<string, unknown>> = []
    const paymentsUpsertPayloads: Array<Record<string, unknown>> = []

    const mockSupabase = {
      from: (table: string) => {
        if (table === 'bookings') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: bookingId,
                    tenant_id: tenantId,
                    status: 'pending_deposit',
                    price_total_cents: 4000000,
                    deposit_cents: 1200000,
                    staff_deposit_amount_cents: null,
                    redis_lock_key: null,
                    staff_notes: null,
                    mp_payment_id: null,
                    customer_name: 'Juan Test',
                  },
                  error: null,
                }),
              }),
            }),
            update: (payload: Record<string, unknown>) => {
              bookingUpdatePayloads.push(payload)
              return { eq: async () => ({ error: null }) }
            },
          }
        }
        if (table === 'booking_payments') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
            upsert: async (payload: Record<string, unknown>) => {
              paymentsUpsertPayloads.push(payload)
              return { error: null }
            },
          }
        }
        return {
          insert: async () => ({ error: null }),
          upsert: async () => ({ error: null }),
          update: () => ({ eq: async () => ({ error: null }) }),
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
        }
      },
    }

    vi.doMock('@/lib/supabase/server', () => ({
      createServiceClient: async () => mockSupabase,
      createClient: async () => mockSupabase,
    }))
    vi.doMock('@/lib/mercadopago/oauth.server', () => ({
      getOrRefreshTenantMpToken: async () => 'APP_USR-club-token-real',
      refreshTenantMpToken: async () => 'APP_USR-club-token-real',
    }))
    vi.doMock('next/cache', () => ({ revalidatePath: vi.fn() }))

    // 1. Caso rechazo: pago pertenece a otro booking
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: '9999988888',
        status: 'approved',
        status_detail: 'accredited',
        transaction_amount: 12000,
        external_reference: '99999999-9999-4999-8999-999999999999',
      }),
    }) as unknown as typeof fetch

    const { verifyBookingMercadoPagoReturn } = await import('@/actions/booking.actions')
    const wrongRefRes = await verifyBookingMercadoPagoReturn(bookingId, '9999988888')
    expect(wrongRefRes.confirmed).toBe(false)
    expect(bookingUpdatePayloads).toHaveLength(0)

    // 2. Caso rechazo: pago aún rechazado por el banco
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: '9999988889',
        status: 'rejected',
        status_detail: 'cc_rejected_insufficient_amount',
        transaction_amount: 12000,
        external_reference: bookingId,
      }),
    }) as unknown as typeof fetch

    const rejectedRes = await verifyBookingMercadoPagoReturn(bookingId, '9999988889')
    expect(rejectedRes.confirmed).toBe(false)
    expect(bookingUpdatePayloads).toHaveLength(0)

    // 3. Caso éxito: approved + accredited + external_reference válido + cubre seña
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: '9999988890',
        status: 'approved',
        status_detail: 'accredited',
        transaction_amount: 12000,
        external_reference: `cancharclub_booking_${bookingId}`,
        date_approved: '2026-12-18T14:00:00.000Z',
      }),
    }) as unknown as typeof fetch

    const okRes = await verifyBookingMercadoPagoReturn(bookingId, '9999988890')
    expect(okRes.success).toBe(true)
    expect(okRes.confirmed).toBe(true)
    expect(bookingUpdatePayloads).toHaveLength(1)
    expect(bookingUpdatePayloads[0].status).toBe('confirmed')
    expect(bookingUpdatePayloads[0].mp_payment_id).toBe('9999988890')
    expect(paymentsUpsertPayloads).toHaveLength(1)
  }, 15000)
})
