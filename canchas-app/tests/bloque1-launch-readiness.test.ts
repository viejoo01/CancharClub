import { describe, it, expect, afterEach, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { sendEmail } from '@/lib/notifications/email.service'

const ROOT_DIR = resolve(__dirname, '..')

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(ROOT_DIR, relativePath), 'utf8')
}

describe('Bloque 1 Production Legal & Service Readiness', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('provides Argentine legal pages (/terminos, /privacidad, /arrepentimiento) and rate-limited withdrawal action', () => {
    const requiredFiles = [
      'src/app/terminos/page.tsx',
      'src/app/privacidad/page.tsx',
      'src/app/arrepentimiento/page.tsx',
      'src/components/legal/withdrawal-form.tsx',
      'src/actions/legal.actions.ts',
    ]

    for (const file of requiredFiles) {
      expect(existsSync(resolve(ROOT_DIR, file)), `${file} must exist`).toBe(true)
    }

    const privacySrc = readRepoFile('src/app/privacidad/page.tsx')
    const withdrawalPageSrc = readRepoFile('src/app/arrepentimiento/page.tsx')
    const legalActionSrc = readRepoFile('src/actions/legal.actions.ts')

    expect(privacySrc).toContain('25.326')
    expect(withdrawalPageSrc).toContain('24.240')
    expect(withdrawalPageSrc).toContain('424/2020')
    expect(legalActionSrc).toContain('submitWithdrawalRequestAction')
    expect(legalActionSrc).toContain('checkAuthRateLimit')
  })

  it('wires legal links into public footers, sitemap.ts, and robots.ts', () => {
    const landing = readRepoFile('src/app/page.tsx')
    const sumarClub = readRepoFile('src/app/sumar-club/page.tsx')
    const sitemap = readRepoFile('src/app/sitemap.ts')
    const robots = readRepoFile('src/app/robots.ts')

    for (const route of ['/terminos', '/privacidad', '/arrepentimiento']) {
      expect(landing).toContain(route)
      expect(sumarClub).toContain(route)
      expect(sitemap).toContain(route)
      expect(robots).toContain(route)
    }
  })

  it('fails closed in sendEmail when RESEND_API_KEY is missing in production, and allows dev fallback otherwise', async () => {
    vi.stubEnv('RESEND_API_KEY', '')
    vi.stubEnv('NODE_ENV', 'production')
    const prodRes = await sendEmail({
      to: 'club@example.com',
      subject: 'Test Prod',
      html: '<p>Test</p>',
    })
    expect(prodRes.success).toBe(false)
    expect(prodRes.error).toBeTruthy()

    vi.stubEnv('NODE_ENV', 'test')
    const devRes = await sendEmail({
      to: 'club@example.com',
      subject: 'Test Dev',
      html: '<p>Test</p>',
    })
    expect(devRes.success).toBe(true)
  })

  it('provides pre-deploy production readiness script and package.json verify:prod command', () => {
    expect(existsSync(resolve(ROOT_DIR, 'scripts/verify-prod-readiness.mjs'))).toBe(true)
    const pkg = JSON.parse(readRepoFile('package.json')) as { scripts?: Record<string, string> }
    expect(pkg.scripts?.['verify:prod']).toBe('node scripts/verify-prod-readiness.mjs')
  })
})
