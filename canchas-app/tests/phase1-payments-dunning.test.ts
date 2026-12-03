import { describe, it, expect } from 'vitest'
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgentinaDate } from '@/lib/utils'
import { calculateInvoiceSurcharge } from '@/lib/billing/dunning'
import {
  verifyMercadoPagoWebhookSignature,
  isMercadoPagoPingSimulation,
} from '@/lib/mercadopago/webhook-signature.server'

const ROOT_DIR = resolve(__dirname, '..')

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(ROOT_DIR, relativePath), 'utf8')
}

describe('Phase 1 Payments, Webhooks & UTC-3 Dunning', () => {
  it('parses date-only ISO strings cleanly in Argentina UTC-3 without NaN', () => {
    const parsed = parseArgentinaDate('2026-11-10')
    expect(Number.isNaN(parsed.getTime())).toBe(false)
    expect(parsed.toISOString()).toBe('2026-11-10T03:00:00.000Z')

    const dec31 = parseArgentinaDate('2026-12-31')
    const jan02 = parseArgentinaDate('2027-01-02')
    const deltaDays = Math.round((jan02.getTime() - dec31.getTime()) / 86_400_000)
    expect(deltaDays).toBe(2)
  })

  it('calculates invoice surcharge accurately for manual and linked-card clubs in Argentina calendar days', () => {
    const dueDate = '2026-11-01'

    // Manual club (7-day grace period, surcharge begins Day 8 = 1 day overdue = 3%)
    expect(
      calculateInvoiceSurcharge(30000, dueDate, { now: new Date('2026-11-01T15:00:00-03:00') }).surchargeAmount
    ).toBe(0)
    expect(
      calculateInvoiceSurcharge(30000, dueDate, { now: new Date('2026-11-08T15:00:00-03:00') }).surchargeAmount
    ).toBe(0)

    const manualDay8 = calculateInvoiceSurcharge(30000, dueDate, {
      now: new Date('2026-11-09T15:00:00-03:00'),
    })
    expect(manualDay8.daysOverdue).toBe(8)
    expect(manualDay8.surchargeDays).toBe(1)
    expect(manualDay8.surchargePercentage).toBe(3)
    expect(manualDay8.surchargeAmount).toBe(900)

    const manualDay10 = calculateInvoiceSurcharge(30000, dueDate, {
      now: new Date('2026-11-11T02:30:00Z'), // Still 2026-11-10 23:30 in Argentina (-03:00) -> 9 days elapsed, 2 surcharge days
    })
    expect(manualDay10.daysOverdue).toBe(9)
    expect(manualDay10.surchargeDays).toBe(2)

    const manualDay10Arg = calculateInvoiceSurcharge(30000, dueDate, {
      now: new Date('2026-11-11T15:00:00-03:00'),
    })
    expect(manualDay10Arg.daysOverdue).toBe(10)
    expect(manualDay10Arg.surchargeDays).toBe(3)
    expect(manualDay10Arg.surchargePercentage).toBe(9)
    expect(manualDay10Arg.surchargeAmount).toBe(2700)

    // Linked-card club (Day 0 attempt, Day 1 retry = 0%, Day 2 = 1 surcharge day = 3%)
    const linkedDay1 = calculateInvoiceSurcharge(30000, dueDate, {
      isLinkedCard: true,
      now: new Date('2026-11-02T15:00:00-03:00'),
    })
    expect(linkedDay1.surchargeAmount).toBe(0)

    const linkedDay2 = calculateInvoiceSurcharge(30000, dueDate, {
      isLinkedCard: true,
      now: new Date('2026-11-03T15:00:00-03:00'),
    })
    expect(linkedDay2.surchargeDays).toBe(1)
    expect(linkedDay2.surchargePercentage).toBe(3)
    expect(linkedDay2.surchargeAmount).toBe(900)

    const linkedDay4 = calculateInvoiceSurcharge(30000, dueDate, {
      isLinkedCard: true,
      now: new Date('2026-11-05T15:00:00-03:00'),
    })
    expect(linkedDay4.surchargeDays).toBe(3)
    expect(linkedDay4.surchargePercentage).toBe(9)
    expect(linkedDay4.surchargeAmount).toBe(2700)
  })

  it('verifies Mercado Pago HMAC webhook signatures fail-closed and excludes real app_id from simulation detection', () => {
    const secret = 'super-secret-webhook-key'
    const nowMs = 1_765_000_000_000
    const ts = String(Math.floor(nowMs / 1000))
    const xRequestId = 'req-abc-123'
    const rawDataId = 'ABC987654'
    const manifest = `id:${rawDataId.toLowerCase()};request-id:${xRequestId};ts:${ts};`
    const validV1 = crypto.createHmac('sha256', secret).update(manifest).digest('hex')

    expect(
      verifyMercadoPagoWebhookSignature({
        xSignature: `ts=${ts},v1=${validV1}`,
        xRequestId,
        dataId: rawDataId,
        secret,
        nowMs,
      })
    ).toBe(true)

    // Tampered signature
    expect(
      verifyMercadoPagoWebhookSignature({
        xSignature: `ts=${ts},v1=${'0'.repeat(validV1.length)}`,
        xRequestId,
        dataId: rawDataId,
        secret,
        nowMs,
      })
    ).toBe(false)

    // Mismatched length does not throw RangeError
    expect(
      verifyMercadoPagoWebhookSignature({
        xSignature: `ts=${ts},v1=short`,
        xRequestId,
        dataId: rawDataId,
        secret,
        nowMs,
      })
    ).toBe(false)

    // Expired timestamp (> 24h)
    const staleTs = String(Math.floor((nowMs - 25 * 60 * 60 * 1000) / 1000))
    const staleManifest = `id:${rawDataId.toLowerCase()};request-id:${xRequestId};ts:${staleTs};`
    const staleV1 = crypto.createHmac('sha256', secret).update(staleManifest).digest('hex')
    expect(
      verifyMercadoPagoWebhookSignature({
        xSignature: `ts=${staleTs},v1=${staleV1}`,
        xRequestId,
        dataId: rawDataId,
        secret,
        nowMs,
      })
    ).toBe(false)

    // Ping simulation vs real production webhook sharing platform application_id
    expect(
      isMercadoPagoPingSimulation(
        { id: '123456', data: { id: '123456' } },
        '{"data":{"id":"123456"}}',
        null
      )
    ).toBe(true)

    expect(
      isMercadoPagoPingSimulation(
        { id: '99887766', data: { id: '99887766' }, action: 'payment.created' },
        JSON.stringify({ id: '99887766', application_id: '3674151516054628', data: { id: '99887766' } }),
        null
      )
    ).toBe(false)
  })

  it('enforces fail-closed payment/webhook configuration across billing routes and actions', () => {
    const mpWebhook = readRepoFile('src/app/api/webhooks/mercadopago/route.ts')
    const billingWebhook = readRepoFile('src/app/api/webhooks/billing/mercadopago/route.ts')
    const linkCardRoute = readRepoFile('src/app/api/billing/link-card/route.ts')
    const createInvPref = readRepoFile('src/app/actions/createInvoicePreference.ts')

    expect(mpWebhook).not.toContain('3674151516054628')
    expect(billingWebhook).not.toContain('3674151516054628')
    expect(billingWebhook).not.toMatch(/authData\.status\s*===\s*'authorized'/)
    expect(billingWebhook).not.toMatch(/preData\.status\s*===\s*'pending'/)

    expect(linkCardRoute).not.toContain('100000')
    expect(linkCardRoute).toContain('TEST-0000000000000000')
    // Must never construct MercadoPagoConfig using the placeholder fallback
    expect(linkCardRoute).not.toMatch(/accessToken:\s*mpAccessToken\s*\|\|\s*'TEST-0000000000000000'/)

    expect(createInvPref).not.toMatch(/accessToken:\s*mpAccessToken\s*\|\|\s*'TEST-0000000000000000'/)
  })
})
