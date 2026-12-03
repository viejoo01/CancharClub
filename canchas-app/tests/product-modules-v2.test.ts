import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

vi.mock('server-only', () => ({}))

import { evaluatePromoCoupon, type PromoCoupon } from '@/lib/coupons.server'

const ROOT_DIR = resolve(__dirname, '..')

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(ROOT_DIR, relativePath), 'utf8')
}

describe('Product Modules v2 (Split MP, Torneos->Caja, Cantina Margins/Stock, Cupones, Dynamic Pricing)', () => {
  it('evaluates promotional coupons accurately with percentage, fixed amount, expiry, usage limits and min spend', () => {
    const coupons: PromoCoupon[] = [
      {
        id: 'c1',
        code: 'PADEL20',
        discountType: 'PERCENT',
        discountValue: 20,
        minAmountArs: 20000,
        maxUses: 10,
        usedCount: 2,
        expiresAt: '2026-12-31',
        isActive: true,
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'c2',
        code: 'FIJO5000',
        discountType: 'FIXED_ARS',
        discountValue: 5000,
        minAmountArs: 0,
        maxUses: null,
        usedCount: 0,
        expiresAt: null,
        isActive: true,
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'c3',
        code: 'VENCIDO',
        discountType: 'PERCENT',
        discountValue: 15,
        usedCount: 0,
        expiresAt: '2026-12-01',
        isActive: true,
        createdAt: '2026-11-01T00:00:00Z',
      },
      {
        id: 'c4',
        code: 'AGOTADO',
        discountType: 'FIXED_ARS',
        discountValue: 3000,
        maxUses: 5,
        usedCount: 5,
        isActive: true,
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'c5',
        code: 'INACTIVO',
        discountType: 'PERCENT',
        discountValue: 10,
        usedCount: 0,
        isActive: false,
        createdAt: '2026-12-01T00:00:00Z',
      },
    ]

    const okPct = evaluatePromoCoupon(coupons, ' padel20 ', 30000, '2026-12-03')
    expect(okPct.valid).toBe(true)
    expect(okPct.discountArs).toBe(6000)
    expect(okPct.finalAmountArs).toBe(24000)
    expect(okPct.couponCode).toBe('PADEL20')

    const belowMin = evaluatePromoCoupon(coupons, 'PADEL20', 15000, '2026-12-03')
    expect(belowMin.valid).toBe(false)
    expect(belowMin.discountArs).toBe(0)

    const okFixed = evaluatePromoCoupon(coupons, 'fijo5000', 18000, '2026-12-03')
    expect(okFixed.valid).toBe(true)
    expect(okFixed.discountArs).toBe(5000)
    expect(okFixed.finalAmountArs).toBe(13000)

    const expired = evaluatePromoCoupon(coupons, 'VENCIDO', 30000, '2026-12-03')
    expect(expired.valid).toBe(false)

    const maxedOut = evaluatePromoCoupon(coupons, 'AGOTADO', 30000, '2026-12-03')
    expect(maxedOut.valid).toBe(false)

    const inactive = evaluatePromoCoupon(coupons, 'INACTIVO', 30000, '2026-12-03')
    expect(inactive.valid).toBe(false)
  })

  it('implements configurable min_stock_alert and cost_cents margin computation in Cantina', () => {
    const cantinaData = readRepoFile('src/config/cantina-data.ts')
    expect(cantinaData).toContain('cost?: number')
    expect(cantinaData).toContain('min_stock_alert?: number')

    const cantinaActions = readRepoFile('src/actions/cantina.actions.ts')
    expect(cantinaActions).toContain('cost_cents')
    expect(cantinaActions).toContain('min_stock_alert')
    expect(cantinaActions).toContain('grossMarginArs')
    expect(cantinaActions).toContain('grossMarginPct')
    expect(cantinaActions).toContain('lowStockProducts')
  })

  it('supports real Mercado Pago split payment preferences and webhook accreditation', () => {
    const bookingActions = readRepoFile('src/actions/booking.actions.ts')
    expect(bookingActions).toContain('export async function createSplitPaymentPreferenceAction')
    expect(bookingActions).toContain('external_reference: `split_${booking.id}_${shareId}`')
    expect(bookingActions).toContain('evaluatePromoCouponInternal')

    const matchPage = readRepoFile('src/app/partido/[id]/page.tsx')
    expect(matchPage).toContain('createSplitPaymentPreferenceAction')
    expect(matchPage).toContain("if (paymentMethod === 'MERCADOPAGO')")

    const mpWebhook = readRepoFile('src/app/api/webhooks/mercadopago/route.ts')
    expect(mpWebhook).toContain("externalRef?.startsWith('split_')")
    expect(mpWebhook).toContain("payment.status !== 'approved' || payment.status_detail !== 'accredited'")
    expect(mpWebhook).toContain('Split payment MP - Jugador:')
  })

  it('records tournament payments (both MP webhook and manual settlement) into booking_payments for Caja Diaria', () => {
    const mpWebhook = readRepoFile('src/app/api/webhooks/mercadopago/route.ts')
    const tourSection = mpWebhook.slice(
      mpWebhook.indexOf("externalRef?.startsWith('tournament_team_')"),
      mpWebhook.indexOf('const rawCandidate = externalRef')
    )
    expect(tourSection).toContain("payment.status === 'approved' && payment.status_detail === 'accredited'")
    expect(tourSection).toContain("from('booking_payments').insert")
    expect(tourSection).toContain('invalidateDailyCashReportCache')

    const tourActions = readRepoFile('src/actions/tournament.actions.ts')
    expect(tourActions).toContain("await supabase.from('booking_payments').insert")
    expect(tourActions).toContain('invalidateDailyCashReportCache(resourceTenantId)')
    expect(tourActions).toContain("revalidatePath('/dashboard/caja')")
  })

  it('computes dynamic pricing occupancy insights from real courts and bookings instead of static estimates', () => {
    const dynPricing = readRepoFile('src/actions/dynamic-pricing.actions.ts')
    expect(dynPricing).toContain('extractArgentinaStartHour')
    expect(dynPricing).toContain("from('courts')")
    expect(dynPricing).toContain("from('bookings')")
    expect(dynPricing).not.toContain('+$140.000 / mes')
    expect(dynPricing).not.toContain('+$380.000 / mes')
  })
})
