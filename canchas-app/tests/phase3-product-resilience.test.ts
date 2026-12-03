import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT_DIR = resolve(__dirname, '..')

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(ROOT_DIR, relativePath), 'utf8')
}

describe('Phase 3 Product Resilience, Recovery & UI Hardening', () => {
  it('provides branded root error boundaries and 404 recovery views', () => {
    const errorPath = 'src/app/error.tsx'
    const globalErrorPath = 'src/app/global-error.tsx'
    const notFoundPath = 'src/app/not-found.tsx'

    for (const relPath of [errorPath, globalErrorPath, notFoundPath]) {
      expect(existsSync(resolve(ROOT_DIR, relPath)), `${relPath} must exist`).toBe(true)
    }

    const errorSrc = readRepoFile(errorPath)
    const globalErrorSrc = readRepoFile(globalErrorPath)
    const notFoundSrc = readRepoFile(notFoundPath)

    expect(errorSrc).toContain('reset')
    expect(errorSrc).toContain('href="/"')
    expect(globalErrorSrc).toContain('reset')
    expect(globalErrorSrc).toContain('href="/"')
    expect(notFoundSrc).toContain('href="/"')
  })

  it('implements rate-limited self-service password recovery routes and actions', () => {
    const forgotPagePath = 'src/app/auth/forgot-password/page.tsx'
    const resetPagePath = 'src/app/auth/reset-password/page.tsx'
    expect(existsSync(resolve(ROOT_DIR, forgotPagePath))).toBe(true)
    expect(existsSync(resolve(ROOT_DIR, resetPagePath))).toBe(true)

    const authActions = readRepoFile('src/actions/auth.actions.ts')
    const loginPage = readRepoFile('src/app/auth/login/page.tsx')

    expect(authActions).toContain('export async function requestPasswordResetAction')
    expect(authActions).toContain('export async function completePasswordResetAction')
    expect(authActions).toContain('checkAuthRateLimit')
    expect(authActions).toContain('validatePasswordStrength')
    expect(loginPage).toContain('/auth/forgot-password')
  })

  it('removes simulated payment shortcuts from reactivation modal and paused club screen', () => {
    const modalSrc = readRepoFile('src/components/dashboard/club-reactivation-modal.tsx')
    const pausedSrc = readRepoFile('src/components/dashboard/paused-club-screen.tsx')

    for (const src of [modalSrc, pausedSrc]) {
      expect(src).not.toContain('SIMULADO')
      expect(src).not.toContain('Modo Prueba / Simulación')
      expect(src).not.toContain('recordReactivationPaymentAction')
    }
  })

  it('gates demo_tenant_id cookie in auth callback and hardens health route in production', () => {
    const callbackSrc = readRepoFile('src/app/auth/callback/route.ts')
    const healthSrc = readRepoFile('src/app/api/health/route.ts')

    expect(callbackSrc).toMatch(/if\s*\(\s*!isProd\s*\)\s*\{[\s\S]*?demo_tenant_id/)
    expect(healthSrc).toContain('head: true')
    expect(healthSrc).toContain('Database health check failed')
    expect(healthSrc).toContain('Internal health check error')
  })
})
