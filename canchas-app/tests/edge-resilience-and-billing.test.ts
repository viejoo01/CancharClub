import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { NextRequest } from 'next/server'
import { getArgentinaTodayIso } from '@/lib/utils'

const ROOT_DIR = resolve(__dirname, '..')

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(ROOT_DIR, relativePath), 'utf8')
}

function createMockQueryBuilder(
  resolveFn: (state: {
    op: 'select' | 'insert' | 'update' | 'upsert'
    payload?: unknown
    filters: Array<{ method: string; args: unknown[] }>
  }) => Promise<{ data: unknown; error: unknown }> | { data: unknown; error: unknown }
) {
  const state: {
    op: 'select' | 'insert' | 'update' | 'upsert'
    payload?: unknown
    filters: Array<{ method: string; args: unknown[] }>
  } = {
    op: 'select',
    filters: [],
  }

  const builder: Record<string, unknown> = {}
  const filterMethods = [
    'eq',
    'neq',
    'gt',
    'gte',
    'lt',
    'lte',
    'ilike',
    'in',
    'is',
    'filter',
    'or',
    'order',
    'limit',
    'range',
    'single',
    'maybeSingle',
  ]

  builder.select = (...args: unknown[]) => {
    state.filters.push({ method: 'select', args })
    return builder
  }
  builder.insert = (payload: unknown) => {
    state.op = 'insert'
    state.payload = payload
    return builder
  }
  builder.update = (payload: unknown) => {
    state.op = 'update'
    state.payload = payload
    return builder
  }
  builder.upsert = (payload: unknown) => {
    state.op = 'upsert'
    state.payload = payload
    return builder
  }

  for (const method of filterMethods) {
    builder[method] = (...args: unknown[]) => {
      state.filters.push({ method, args })
      return builder
    }
  }

  builder.then = (
    onFulfilled?: (val: { data: unknown; error: unknown }) => unknown,
    onRejected?: (err: unknown) => unknown
  ) => Promise.resolve(resolveFn(state)).then(onFulfilled, onRejected)

  return builder
}

const hoisted = vi.hoisted(() => {
  return {
    createServiceClientMock: vi.fn(),
    createJsClientMock: vi.fn(),
    syncPreapprovalAmountIfNeededMock: vi.fn(async () => ({ synced: true })),
    executeTenantAutoDebitMock: vi.fn(async () => ({ success: false, status: 'FAILED' as const })),
    recordAutoDebitAlertInternalMock: vi.fn(async () => {}),
    confirmPreapprovalSubscriptionMock: vi.fn(async () => {}),
    sendSaaSBillingAlertEmailMock: vi.fn(async () => {}),
  }
})

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: hoisted.createServiceClientMock,
  createClient: hoisted.createServiceClientMock,
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: hoisted.createJsClientMock,
}))

vi.mock('@/lib/redis', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 100 })),
  acquireBookingLock: vi.fn(async () => true),
  releaseBookingLock: vi.fn(async () => {}),
}))

vi.mock('@/lib/recurring-slots.server', () => ({
  checkAndReleaseOverdueRecurringSlotsInternal: vi.fn(async () => {}),
  rollForwardActiveRecurringSlotsInternal: vi.fn(async () => {}),
}))

vi.mock('@/actions/waitlist.actions', () => ({
  advanceWaitlistCascade: vi.fn(async () => {}),
}))

vi.mock('@/lib/waitlist-internal.server', () => ({
  advanceWaitlistCascade: vi.fn(async () => {}),
}))

vi.mock('@/lib/billing/saas-billing-internal.server', () => ({
  syncPreapprovalAmountIfNeeded: hoisted.syncPreapprovalAmountIfNeededMock,
  executeTenantAutoDebit: hoisted.executeTenantAutoDebitMock,
  recordAutoDebitAlertInternal: hoisted.recordAutoDebitAlertInternalMock,
  confirmCardSetupFromMercadoPagoPaymentInternal: vi.fn(async () => {}),
  confirmPreapprovalSubscriptionFromMercadoPagoInternal: hoisted.confirmPreapprovalSubscriptionMock,
  applyReactivationPaymentInternal: vi.fn(async () => {}),
}))

vi.mock('@/lib/notifications/email.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/notifications/email.service')>()
  return {
    ...actual,
    sendSaaSBillingAlertEmail: hoisted.sendSaaSBillingAlertEmailMock,
  }
})

describe('Edge Resilience, Booking Persistence & SaaS Billing Guarantees', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it(
    'keeps expired bank_transfer pending_deposit slots occupied and releases only expired mercadopago locks in /api/availability',
    async () => {
      const expiredIso = new Date(Date.now() - 30 * 60 * 1000).toISOString()

      hoisted.createServiceClientMock.mockResolvedValue({
        from: (table: string) =>
          createMockQueryBuilder(async () => {
            if (table === 'courts') {
              return {
                data: {
                  id: '11111111-1111-4111-8111-111111111111',
                  tenant_id: '22222222-2222-4222-8222-222222222222',
                  slot_duration_minutes: 60,
                  sport: 'FUTBOL5',
                },
                error: null,
              }
            }
            if (table === 'bookings') {
              return {
                data: [
                  {
                    booked_at: '[2026-12-20T18:00:00-03:00,2026-12-20T19:00:00-03:00)',
                    status: 'pending_deposit',
                    lock_expires_at: expiredIso,
                    payment_method: 'bank_transfer',
                  },
                  {
                    booked_at: '[2026-12-20T20:00:00-03:00,2026-12-20T21:00:00-03:00)',
                    status: 'pending_deposit',
                    lock_expires_at: expiredIso,
                    payment_method: 'mercadopago',
                  },
                ],
                error: null,
              }
            }
            return { data: [], error: null }
          }),
      })

      const { GET } = await import('@/app/api/availability/route')
      const req = new NextRequest(
        'https://www.cancharclub.com.ar/api/availability?court_id=11111111-1111-4111-8111-111111111111&date_from=2026-12-20&date_to=2026-12-20'
      )
      const res = await GET(req)
      expect(res.status).toBe(200)
      expect(res.headers.get('cache-control')).toContain('no-store')

      const body = (await res.json()) as {
        slots: Array<{ slot_start: string; is_available: boolean }>
      }

      const slot18 = body.slots.find(
        (s) => s.slot_start === new Date('2026-12-20T18:00:00-03:00').toISOString()
      )
      const slot20 = body.slots.find(
        (s) => s.slot_start === new Date('2026-12-20T20:00:00-03:00').toISOString()
      )

      // bank_transfer pending_deposit must NEVER auto-expire after 7 min
      expect(slot18?.is_available).toBe(false)
      // mercadopago pending_deposit with expired lock SHOULD release the slot
      expect(slot20?.is_available).toBe(true)
    },
    15000
  )

  it(
    'never auto-cancels expired bank_transfer bookings in getClubOccupiedSlots and only cleans up mercadopago locks',
    async () => {
      const expiredIso = new Date(Date.now() - 30 * 60 * 1000).toISOString()
      const cancelledUpdates: Array<{ ids: string[]; paymentMethodFilter?: string }> = []

      hoisted.createServiceClientMock.mockResolvedValue({
        from: (table: string) =>
          createMockQueryBuilder(async (state) => {
            if (table === 'bookings' && state.op === 'select') {
              return {
                data: [
                  {
                    id: 'booking-transfer-1',
                    court_id: 'court-1',
                    booked_at: '[2026-12-20T18:00:00-03:00,2026-12-20T19:00:00-03:00)',
                    status: 'pending_deposit',
                    lock_expires_at: expiredIso,
                    payment_method: 'bank_transfer',
                    courts: { id: 'court-1', name: 'Cancha 1' },
                  },
                  {
                    id: 'booking-mp-2',
                    court_id: 'court-1',
                    booked_at: '[2026-12-20T20:00:00-03:00,2026-12-20T21:00:00-03:00)',
                    status: 'pending_deposit',
                    lock_expires_at: expiredIso,
                    payment_method: 'mercadopago',
                    courts: { id: 'court-1', name: 'Cancha 1' },
                  },
                ],
                error: null,
              }
            }
            if (table === 'bookings' && state.op === 'update') {
              const inCall = state.filters.find((f) => f.method === 'in')
              const eqCall = state.filters.find((f) => f.method === 'eq')
              cancelledUpdates.push({
                ids: (inCall?.args[1] as string[]) || [],
                paymentMethodFilter: eqCall ? `${String(eqCall.args[0])}=${String(eqCall.args[1])}` : undefined,
              })
              return { data: [], error: null }
            }
            return { data: [], error: null }
          }),
      })

      const { getClubOccupiedSlots } = await import('@/actions/club.actions')
      const occupied = await getClubOccupiedSlots('22222222-2222-4222-8222-222222222222', '2026-12-20')

      // 18:00 and 18:30 (bank_transfer) stay occupied; 20:00 (mercadopago) is released
      expect(occupied.some((s) => s.time === '18:00')).toBe(true)
      expect(occupied.some((s) => s.time === '20:00')).toBe(false)

      // Only booking-mp-2 is auto-cancelled, strictly filtered by payment_method=mercadopago
      expect(cancelledUpdates).toEqual([
        {
          ids: ['booking-mp-2'],
          paymentMethodFilter: 'payment_method=mercadopago',
        },
      ])
    },
    15000
  )

  it(
    'applies Day-2 GRACE_PERIOD for linked-card tenants vs Day-1..7 PAYMENT_PENDING for manual tenants in saas-dunning',
    async () => {
      vi.stubEnv('CRON_SECRET', 'cron-secret-test')

      const now = new Date()
      const twoDaysAgoIso = getArgentinaTodayIso(new Date(now.getTime() - 2 * 86_400_000))
      const fiveDaysAgoIso = getArgentinaTodayIso(new Date(now.getTime() - 5 * 86_400_000))
      const oldTrialCreatedAt = new Date(now.getTime() - 40 * 86_400_000).toISOString()

      const tenantUpdates: Array<{ id: string; subscription_status: string; is_active: boolean }> = []

      hoisted.createServiceClientMock.mockResolvedValue({
        from: (table: string) =>
          createMockQueryBuilder(async (state) => {
            if (table === 'tenants' && state.op === 'select') {
              return {
                data: [
                  {
                    id: 'tenant-card',
                    name: 'Club Tarjeta',
                    slug: 'club-tarjeta',
                    email: 'card@club.com',
                    subscription_status: 'ACTIVE',
                    is_active: true,
                    created_at: oldTrialCreatedAt,
                    description: JSON.stringify({
                      card_linked: true,
                      auto_debit_alerts: [{ type: 'FAILED', createdAt: now.toISOString() }],
                    }),
                    base_slots_plan: 2,
                    plan_id: 'PRO',
                    mp_preapproval_id: 'pre-123',
                  },
                  {
                    id: 'tenant-manual',
                    name: 'Club Manual',
                    slug: 'club-manual',
                    email: 'manual@club.com',
                    subscription_status: 'ACTIVE',
                    is_active: true,
                    created_at: oldTrialCreatedAt,
                    description: JSON.stringify({
                      auto_debit_alerts: [{ type: 'FAILED', createdAt: now.toISOString() }],
                    }),
                    base_slots_plan: 2,
                    plan_id: 'PRO',
                    mp_preapproval_id: null,
                  },
                ],
                error: null,
              }
            }

            if (table === 'tenants' && state.op === 'update') {
              const payload = (state.payload || {}) as {
                subscription_status?: string
                is_active?: boolean
              }
              const eqCall = state.filters.find((f) => f.method === 'eq' && f.args[0] === 'id')
              tenantUpdates.push({
                id: String(eqCall?.args[1] || ''),
                subscription_status: payload.subscription_status || '',
                is_active: Boolean(payload.is_active),
              })
              return { data: [], error: null }
            }

            if (table === 'tenant_invoices' && state.op === 'select') {
              const hasIn = state.filters.some((f) => f.method === 'in')
              if (hasIn) {
                return {
                  data: [
                    {
                      id: 'inv-card-2d',
                      tenant_id: 'tenant-card',
                      due_date: twoDaysAgoIso,
                      amount: 45000,
                      status: 'UNPAID',
                    },
                    {
                      id: 'inv-manual-5d',
                      tenant_id: 'tenant-manual',
                      due_date: fiveDaysAgoIso,
                      amount: 45000,
                      status: 'UNPAID',
                    },
                  ],
                  error: null,
                }
              }
              // Query del período actual (evitar re-emisión en test de dunning por mora)
              return {
                data: [{ id: 'existing-inv', due_date: twoDaysAgoIso, amount: 45000, status: 'UNPAID' }],
                error: null,
              }
            }

            return { data: [], error: null }
          }),
      })

      const { GET } = await import('@/app/api/cron/saas-dunning/route')
      const req = new NextRequest('https://www.cancharclub.com.ar/api/cron/saas-dunning?secret=cron-secret-test')
      const res = await GET(req)
      expect(res.status).toBe(200)

      const cardUpdate = tenantUpdates.find((u) => u.id === 'tenant-card')
      const manualUpdate = tenantUpdates.find((u) => u.id === 'tenant-manual')

      expect(cardUpdate?.subscription_status).toBe('GRACE_PERIOD')
      expect(manualUpdate?.subscription_status).toBe('PAYMENT_PENDING')
      expect(hoisted.sendSaaSBillingAlertEmailMock).toHaveBeenCalledTimes(2)
    },
    15000
  )

  it(
    'unlinks mp_preapproval_id and emits FAILED alert when MP webhook reports cancelled preapproval',
    async () => {
      const webhookSecret = 'test-mp-webhook-secret'
      vi.stubEnv('MP_WEBHOOK_SECRET', webhookSecret)
      vi.stubEnv('MP_ACCESS_TOKEN', 'APP_USR-live-token-test')

      const tenantId = '33333333-3333-4333-8333-333333333333'
      const preapprovalId = 'preapproval_cancelled_999'
      const updatedRows: Array<Record<string, unknown>> = []

      hoisted.createJsClientMock.mockReturnValue({
        from: (table: string) =>
          createMockQueryBuilder(async (state) => {
            if (table === 'processed_payments') {
              return { data: null, error: null }
            }
            if (table === 'tenants' && state.op === 'select') {
              return {
                data: {
                  id: tenantId,
                  name: 'Club Preapproval',
                  email: 'dueno@club.com',
                  description: JSON.stringify({ card_linked: true, auto_debit_enabled: true }),
                },
                error: null,
              }
            }
            if (table === 'tenants' && state.op === 'update') {
              updatedRows.push((state.payload || {}) as Record<string, unknown>)
              return { data: [], error: null }
            }
            return { data: [], error: null }
          }),
      })

      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({
          ok: true,
          json: async () => ({
            id: preapprovalId,
            status: 'cancelled',
            external_reference: `saas_preapproval_${tenantId}`,
          }),
        }))
      )

      const ts = String(Math.floor(Date.now() / 1000))
      const xRequestId = 'req-pre-1'
      const manifest = `id:${preapprovalId.toLowerCase()};request-id:${xRequestId};ts:${ts};`
      const v1 = crypto.createHmac('sha256', webhookSecret).update(manifest).digest('hex')

      const { POST } = await import('@/app/api/webhooks/billing/mercadopago/route')
      const req = new NextRequest('https://www.cancharclub.com.ar/api/webhooks/billing/mercadopago', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-signature': `ts=${ts},v1=${v1}`,
          'x-request-id': xRequestId,
        },
        body: JSON.stringify({
          type: 'subscription_preapproval',
          data: { id: preapprovalId },
        }),
      })

      const res = await POST(req)
      expect(res.status).toBe(200)
      const json = (await res.json()) as { card_unlinked?: boolean; status?: string }
      expect(json.card_unlinked).toBe(true)
      expect(json.status).toBe('cancelled')

      expect(updatedRows.length).toBe(1)
      expect(updatedRows[0].mp_preapproval_id).toBeNull()
      const parsedMeta = JSON.parse(String(updatedRows[0].description)) as Record<string, unknown>
      expect(parsedMeta.card_linked).toBe(false)
      expect(parsedMeta.mp_preapproval_status).toBe('cancelled')

      expect(hoisted.recordAutoDebitAlertInternalMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          tenantId,
          type: 'FAILED',
        })
      )
      expect(hoisted.sendSaaSBillingAlertEmailMock).toHaveBeenCalledWith(
        expect.objectContaining({
          clubEmail: 'dueno@club.com',
          status: 'PREAPPROVAL_CANCELLED',
        })
      )
    },
    15000
  )

  it('wires UI controls for promo coupons in checkout/precios and cost/min_stock_alert in cantina', () => {
    const checkoutSrc = readRepoFile('src/app/club/[slug]/checkout/page.tsx')
    const preciosSrc = readRepoFile('src/app/dashboard/precios/page.tsx')
    const couponsPanelSrc = readRepoFile('src/components/dashboard/promo-coupons-panel.tsx')
    const cantinaSrc = readRepoFile('src/app/dashboard/cantina/page.tsx')
    const bookingActionsSrc = readRepoFile('src/actions/booking.actions.ts')
    const calendarGridSrc = readRepoFile('src/components/dashboard/calendar-grid.tsx')
    const saasDunningSrc = readRepoFile('src/app/api/cron/saas-dunning/route.ts')

    expect(checkoutSrc).toContain('validatePromoCoupon')
    expect(checkoutSrc).toContain('coupon_code:')
    expect(preciosSrc).toContain('PromoCouponsPanel')
    expect(couponsPanelSrc).toContain('saveTenantCoupon')
    expect(cantinaSrc).toContain('min_stock_alert')
    expect(cantinaSrc).toContain('productForm.cost')
    expect(bookingActionsSrc).toContain("payload.payment_method === 'MERCADOPAGO' && initialStatus === 'pending_deposit'")
    expect(calendarGridSrc).toContain('selectedDate !== initialDate')
    expect(saasDunningSrc).toContain('await syncPreapprovalAmountIfNeeded(')
  })
})
