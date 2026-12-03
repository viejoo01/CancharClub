import { describe, it, expect, afterEach, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { emitElectronicInvoice, type AfipConfig } from '@/lib/afip'
import { parseSentryDsn, reportError } from '@/lib/observability/error-reporter'

const ROOT_DIR = resolve(__dirname, '..')
const REPO_ROOT = resolve(ROOT_DIR, '..')

function readAppFile(relativePath: string): string {
  return readFileSync(resolve(ROOT_DIR, relativePath), 'utf8')
}

describe('Bloques 2, 3 & 4 Market-Readiness Hardening', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('gates simulated AFIP CAE generation in production without WSFE proxy', async () => {
    const sampleConfig: AfipConfig = {
      cuit: '30712345678',
      puntoVenta: 1,
      razonSocial: 'Club Demo SRL',
      condicionIva: 'MONOTRIBUTO',
      domicilioComercial: 'Av. Siempreviva 123',
      inicioActividades: '2026-01-01',
      ingresosBrutos: '',
      environment: 'TESTING',
    }

    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('AFIP_WSFE_PROXY_URL', '')
    const prodRes = await emitElectronicInvoice(sampleConfig, {
      nombreCliente: 'Consumidor Final',
      items: [{ description: 'Turno Cancha 1', quantity: 1, unitPrice: 30000, total: 30000 }],
    })
    expect(prodRes.success).toBe(false)
    expect(prodRes.error).toContain('WSFEv1')

    vi.stubEnv('NODE_ENV', 'test')
    const devRes = await emitElectronicInvoice(sampleConfig, {
      nombreCliente: 'Consumidor Final',
      items: [{ description: 'Turno Cancha 1', quantity: 1, unitPrice: 30000, total: 30000 }],
    })
    expect(devRes.success).toBe(true)
    expect(devRes.cae).toHaveLength(12)
  })

  it('updates facturacion UI badge and cleans simulated hooks from billing/suspended', () => {
    const facturacionSrc = readAppFile('src/app/dashboard/facturacion/page.tsx')
    const suspendedSrc = readAppFile('src/app/billing/suspended/page.tsx')

    expect(facturacionSrc).toContain('Modo Homologación / Próximamente')
    expect(facturacionSrc).not.toContain('CAE Oficial RG 4291')

    expect(suspendedSrc).not.toContain('pay_simulated')
    expect(suspendedSrc).not.toContain('SIMULADO')
    expect(suspendedSrc).not.toContain('recordReactivationPaymentAction')
  })

  it('parses Sentry DSNs cleanly and reports errors without throwing', async () => {
    const parsed = parseSentryDsn('https://abc123key@o456.ingest.us.sentry.io/789012')
    expect(parsed).toEqual({
      storeUrl: 'https://o456.ingest.us.sentry.io/api/789012/store/',
      publicKey: 'abc123key',
    })

    expect(parseSentryDsn('')).toBeNull()
    expect(parseSentryDsn('not-a-url')).toBeNull()

    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(
      reportError(new Error('Sample failure'), { area: 'test.suite' })
    ).resolves.toBeUndefined()
    expect(spy).toHaveBeenCalledTimes(1)
    spy.mockRestore()
  })

  it('provides GitHub CI workflow, launch runbook, and rate-limited player cancellation', () => {
    const ciPath = resolve(REPO_ROOT, '.github/workflows/ci.yml')
    const runbookPath = resolve(ROOT_DIR, 'docs/PRODUCTION_GO_LIVE.md')
    expect(existsSync(ciPath)).toBe(true)
    expect(existsSync(runbookPath)).toBe(true)

    const ciSrc = readFileSync(ciPath, 'utf8')
    expect(ciSrc).toContain('tsc --noEmit')
    expect(ciSrc).toContain('npm run lint')
    expect(ciSrc).toContain('vitest')

    const bookingActions = readAppFile('src/actions/booking.actions.ts')
    expect(bookingActions).toMatch(/cancelBookingByPlayer[\s\S]*?checkRateLimit\(`cancel-player:/)
  })
})
