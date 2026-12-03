import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT_DIR = resolve(__dirname, '..')

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(ROOT_DIR, relativePath), 'utf8')
}

describe('Phase 0 Security Hardening', () => {
  it('scrubs hardcoded JWTs and superadmin IDs from scripts and wrangler config', () => {
    const cleanDb = readRepoFile('scripts/clean_db.mjs')
    const migrateScript = readRepoFile('migrate-canchar.mjs')
    const wranglerConfig = readRepoFile('wrangler.jsonc')

    expect(cleanDb).not.toMatch(/eyJhbGciOi/)
    expect(migrateScript).not.toMatch(/eyJhbGciOi/)
    expect(wranglerConfig).not.toMatch(/"SUPERADMIN_USER_ID"\s*:/)
    expect(wranglerConfig).not.toMatch(/"SUPERADMIN_USERNAME"\s*:/)
    expect(wranglerConfig).not.toMatch(/SERVICE_ROLE/i)
  })

  it('removes dangerous internal exports from client-callable use-server modules', () => {
    const checks: Array<{ file: string; forbiddenExports: string[] }> = [
      {
        file: 'src/actions/saas-billing.actions.ts',
        forbiddenExports: [
          'executeTenantAutoDebit',
          'applyReactivationPayment',
          'setupMonthlySubscriptionPreapproval',
          'confirmAndActivateSubscriptionWithCard',
        ],
      },
      {
        file: 'src/actions/mp-marketplace.actions.ts',
        forbiddenExports: ['getOrRefreshTenantMpToken', 'refreshTenantMpToken'],
      },
      {
        file: 'src/actions/coupons-and-wallet.actions.ts',
        forbiddenExports: ['applyWalletCredit', 'refundWalletCredit'],
      },
      {
        file: 'src/actions/notifications.actions.ts',
        forbiddenExports: ['recordClubNotification'],
      },
      {
        file: 'src/actions/recurring-slots.actions.ts',
        forbiddenExports: ['invalidateRecurringSlotsCache'],
      },
      {
        file: 'src/actions/superadmin.actions.ts',
        forbiddenExports: ['cancelTenantMercadoPagoSubscription'],
      },
      {
        file: 'src/actions/club.actions.ts',
        forbiddenExports: ['invalidateCalendarBookingsCache'],
      },
      {
        file: 'src/actions/analytics.actions.ts',
        forbiddenExports: ['invalidateDailyCashReportCache'],
      },
      {
        file: 'src/actions/tournament.actions.ts',
        forbiddenExports: ['invalidateTournamentCache'],
      },
      {
        file: 'src/actions/cantina.actions.ts',
        forbiddenExports: ['atomicModifyStock', 'invalidateCantinaCache'],
      },
      {
        file: 'src/actions/afip.actions.ts',
        forbiddenExports: ['invalidateAfipCache'],
      },
    ]

    for (const { file, forbiddenExports } of checks) {
      const content = readRepoFile(file)
      for (const fnName of forbiddenExports) {
        const exportPattern = new RegExp(`export\\s+(async\\s+)?function\\s+${fnName}\\b`)
        expect(content, `${file} must not export ${fnName}`).not.toMatch(exportPattern)
      }
    }

    const saasBillingActions = readRepoFile('src/actions/saas-billing.actions.ts')
    expect(saasBillingActions).toContain('confirmCardSetupFromMercadoPagoPayment')
    expect(saasBillingActions).toContain('confirmCardSetupFromMercadoPagoPaymentInternal')
    expect(saasBillingActions).toContain('confirmPreapprovalSubscriptionFromMercadoPago')
    expect(saasBillingActions).toContain('confirmPreapprovalSubscriptionFromMercadoPagoInternal')
    expect(saasBillingActions).toContain('assertTenantAdmin')
  })

  it('hardens auth actions and eliminates plaintext password metadata', () => {
    const authActions = readRepoFile('src/actions/auth.actions.ts')
    const clubRegActions = readRepoFile('src/actions/club-registration.actions.ts')
    const superadminActions = readRepoFile('src/actions/superadmin.actions.ts')

    for (const content of [authActions, clubRegActions, superadminActions]) {
      expect(content).not.toMatch(/\bassigned_password\s*:/)
      expect(content).not.toMatch(/\binitial_password\s*:/)
    }

    expect(authActions).toMatch(/currentPassword/)
    expect(authActions).toMatch(/signInWithPassword/)
  })

  it('eliminates raw PostgREST .or() courtId interpolation', () => {
    const ogRoute = readRepoFile('src/app/api/og/club/route.tsx')
    const courtPage = readRepoFile('src/app/club/[slug]/cancha/[courtId]/page.tsx')

    expect(ogRoute).not.toContain('.or(`id.eq.${courtId}')
    expect(courtPage).not.toContain('.or(`id.eq.${courtId}')
  })

  it('includes all required idempotent PostgreSQL RLS and RPC hardening clauses', () => {
    const migration = readRepoFile(
      'supabase/migrations/20261202000000_phase0_security_rls_hardening.sql'
    )

    expect(migration).toContain('prevent_profile_privilege_escalation')
    expect(migration).toContain('REVOKE SELECT ON public.tenants')
    expect(migration).toContain('REVOKE SELECT ON public.tournament_teams')
    expect(migration).toContain('DROP POLICY IF EXISTS "Permitir lectura de pedidos"')
    expect(migration).toContain('REVOKE ALL ON FUNCTION')
    expect(migration).toContain('SET search_path = public, pg_temp')
    expect(migration).toContain('security_invoker = true')
  })
})
