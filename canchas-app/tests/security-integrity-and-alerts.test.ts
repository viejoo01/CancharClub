import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { StaffRole } from '@/actions/staff.actions'
import type { CalendarBooking } from '@/components/dashboard/calendar-grid'

const ROOT_DIR = resolve(__dirname, '..')

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(ROOT_DIR, relativePath), 'utf8')
}

const hoisted = vi.hoisted(() => ({
  auditInserts: [] as Array<Record<string, unknown>>,
  processedPaymentInsertError: null as { code: string; message: string } | null,
  rateLimitAllowed: true,
  mockUserTenantId: '11111111-1111-4111-8111-111111111111',
  mockBookingRows: [] as Array<Record<string, unknown>>,
}))

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    get: vi.fn(() => undefined),
    getAll: vi.fn(() => []),
    has: vi.fn(() => false),
    set: vi.fn(),
    delete: vi.fn(),
  })),
  headers: vi.fn(async () => ({
    get: vi.fn(() => '127.0.0.1'),
  })),
}))

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

vi.mock('@/lib/rate-limiter', () => ({
  checkRateLimit: vi.fn(async () => ({
    success: hoisted.rateLimitAllowed,
    limit: 20,
    remaining: hoisted.rateLimitAllowed ? 19 : 0,
    reset: Date.now() + 60000,
  })),
  getClientIpFromHeaders: vi.fn(async () => '190.10.20.30'),
  checkAuthRateLimit: vi.fn(async () => ({
    success: true,
    limit: 10,
    remaining: 9,
    reset: Date.now() + 60000,
  })),
}))

vi.mock('@/lib/auth-security', () => ({
  assertTenantAdmin: vi.fn(async (targetId?: string) => ({
    authorized: true,
    user: {
      id: 'admin-1',
      email: 'admin@club.com',
      fullName: 'Dueño Club',
      role: 'TENANT_ADMIN',
      tenantId: targetId || hoisted.mockUserTenantId,
    },
  })),
  assertTenantMember: vi.fn(async (targetId?: string) => ({
    authorized: true,
    user: {
      id: 'staff-1',
      email: 'staff@club.com',
      fullName: 'Encargado Club',
      role: 'TENANT_STAFF',
      tenantId: targetId || hoisted.mockUserTenantId,
    },
  })),
  assertSuperadmin: vi.fn(async () => ({
    authorized: true,
    user: {
      id: 'superadmin',
      email: 'superadmin@canchar.club',
      fullName: 'Superadmin',
      role: 'SUPERADMIN',
      tenantId: null,
    },
  })),
  resolveEffectiveTenantId: vi.fn(async (id?: string) => id || hoisted.mockUserTenantId),
  validatePasswordStrength: vi.fn(() => ({ valid: true })),
  clearUserProfileServerCache: vi.fn(),
}))

vi.mock('@/lib/notifications/email.service', () => ({
  sendEmail: vi.fn(async () => ({ success: false })),
  sendSaaSBillingAlertEmail: vi.fn(async () => ({ success: false })),
}))

vi.mock('@/lib/whatsapp', () => ({
  sendWhatsAppMessage: vi.fn(async () => ({ success: false, isSimulated: true })),
}))

vi.mock('@/lib/supabase/server', () => {
  const buildChain = (table: string) => {
    const state = { op: 'select', payload: null as unknown }
    const chain: Record<string, unknown> = {}
    const resolveResult = async (isSingle = false) => {
      if (table === 'audit_log' && state.op === 'insert') {
        hoisted.auditInserts.push(state.payload as Record<string, unknown>)
        return { data: { id: '101' }, error: null }
      }
      if (table === 'processed_payments' && state.op === 'insert') {
        return {
          data: hoisted.processedPaymentInsertError ? null : { payment_id: 'pay-1' },
          error: hoisted.processedPaymentInsertError,
        }
      }
      if (table === 'bookings') {
        return { data: hoisted.mockBookingRows, error: null }
      }
      if (table === 'waitlists') {
        return {
          data: [
            {
              id: 'secret-claim-uuid',
              court_id: 'court-1',
              time_slot: '20:00',
              priority_expires_at: new Date(Date.now() + 600000).toISOString(),
            },
          ],
          error: null,
        }
      }
      if (table === 'tenants') {
        return {
          data: {
            id: hoisted.mockUserTenantId,
            name: 'Club Norte',
            slug: 'club-norte',
            subscription_status: 'LOCKED',
            is_active: false,
            base_slots_plan: 2,
            created_at: new Date(Date.now() - 40 * 86400000).toISOString(),
            description: JSON.stringify({ trial_forfeited: true }),
          },
          error: null,
        }
      }
      if (table === 'tenant_invoices') {
        const inv = {
          id: 'inv-1',
          amount: 30000,
          status: 'UNPAID',
          due_date: new Date(Date.now() - 5 * 86400000).toISOString().split('T')[0],
        }
        return {
          data: isSingle ? inv : [inv],
          error: null,
        }
      }
      if (table === 'courts') {
        return { data: [{ id: 'c1' }, { id: 'c2' }], error: null }
      }
      if (table === 'price_rules') {
        return { data: [{ price_cents: 1500000, is_active: true }], error: null }
      }
      return { data: null, error: null }
    }

    const filterFn = () => chain
    for (const m of ['select', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'ilike', 'in', 'or', 'order', 'limit']) {
      chain[m] = filterFn
    }
    chain.insert = (payload: unknown) => {
      state.op = 'insert'
      state.payload = payload
      return chain
    }
    chain.update = (payload: unknown) => {
      state.op = 'update'
      state.payload = payload
      return chain
    }
    chain.single = () => resolveResult(true)
    chain.maybeSingle = () => resolveResult(true)
    chain.then = (onFulfilled: (val: unknown) => unknown, onRejected: (err: unknown) => unknown) =>
      resolveResult(false).then(onFulfilled, onRejected)
    return chain
  }

  const client = {
    from: (table: string) => buildChain(table),
    auth: {
      getUser: vi.fn(async () => ({ data: { user: null }, error: null })),
    },
  }

  return {
    createClient: vi.fn(async () => client),
    createServiceClient: vi.fn(async () => client),
  }
})

describe('Security Integrity, Anti-Leak & Superadmin Alerts Folder', () => {
  beforeEach(() => {
    hoisted.auditInserts = []
    hoisted.processedPaymentInsertError = null
    hoisted.rateLimitAllowed = true
    hoisted.mockBookingRows = []
    vi.restoreAllMocks()
  })

  it('rejects privilege escalation to SUPERADMIN in inviteStaffMember and updateStaffRole', async () => {
    const { inviteStaffMember, updateStaffRole } = await import('@/actions/staff.actions')

    const invRes = await inviteStaffMember({
      tenantId: hoisted.mockUserTenantId,
      fullName: 'Atacante',
      email: 'atacante@club.com',
      role: 'SUPERADMIN' as unknown as StaffRole,
    })
    expect(invRes.success).toBe(false)
    expect(invRes.error).toContain('Rol inválido')

    const updRes = await updateStaffRole(
      '22222222-2222-4222-8222-222222222222',
      'SUPERADMIN' as unknown as StaffRole,
      hoisted.mockUserTenantId
    )
    expect(updRes.success).toBe(false)
    expect(updRes.error).toContain('Rol inválido')
  })

  it('isolates in-memory venue bookings strictly by tenant_id', async () => {
    const { addVenueBooking, getVenueBookings } = await import('@/config/venues-data')
    const today = new Date().toISOString().split('T')[0]

    addVenueBooking({
      id: 'bk-no-tenant',
      court_id: 'c1',
      customer_name: 'Sin Tenant',
      starts_at: `${today}T19:00:00-03:00`,
      ends_at: `${today}T20:00:00-03:00`,
      status: 'CONFIRMED',
    } as unknown as CalendarBooking)

    addVenueBooking({
      id: 'bk-tenant-a',
      tenant_id: 'tenant-a',
      court_id: 'c1',
      customer_name: 'Tenant A',
      starts_at: `${today}T20:00:00-03:00`,
      ends_at: `${today}T21:00:00-03:00`,
      status: 'CONFIRMED',
    } as unknown as CalendarBooking)

    const tenantBBookings = getVenueBookings('tenant-b', today)
    expect(tenantBBookings.some((b) => b.id === 'bk-no-tenant')).toBe(false)
    expect(tenantBBookings.some((b) => b.id === 'bk-tenant-a')).toBe(false)

    const tenantABookings = getVenueBookings('tenant-a', today)
    expect(tenantABookings.some((b) => b.id === 'bk-tenant-a')).toBe(true)
    expect(tenantABookings.some((b) => b.id === 'bk-no-tenant')).toBe(false)
  }, 15000)

  it('validates booking lookup code length after stripping prefix and masks customer PII', async () => {
    const { lookupPlayerBookings } = await import('@/actions/booking.actions')

    const shortPrefixed = await lookupPlayerBookings({ code: 'RES-12' })
    expect(shortPrefixed.success).toBe(false)
    expect(shortPrefixed.error).toContain('6 caracteres')

    hoisted.mockBookingRows = [
      {
        id: 'aaaaaaaa-bbbb-4ccc-8ddd-123456abcdef',
        tenant_id: hoisted.mockUserTenantId,
        court_id: 'c1',
        customer_name: 'Juan Pérez',
        customer_phone: '+5493814556677',
        customer_email: 'juan.perez@gmail.com',
        booked_at: '["2026-12-20T22:00:00Z","2026-12-20T23:00:00Z"]',
        status: 'confirmed',
        price_total_cents: 2000000,
        deposit_cents: 1000000,
        staff_notes: '',
        created_at: new Date().toISOString(),
        tenants: { name: 'Club Norte', address: 'Av. 1', city: 'Tucumán', phone_whatsapp: '+5493814000000' },
        courts: { name: 'Cancha 1', sport: 'PADEL' },
      },
    ]

    const validRes = await lookupPlayerBookings({ code: 'RES-ABCDEF' })
    expect(validRes.success).toBe(true)
    expect(validRes.data?.[0].customerPhone).toBe('••••6677')
    expect(validRes.data?.[0].customerEmail).toBe('j***@gmail.com')
  })

  it('does not expose unauthenticated waitlist mutators or secret waitlist token IDs', async () => {
    const waitlistModule = (await import('@/actions/waitlist.actions')) as Record<string, unknown>

    expect(waitlistModule.processWaitlistOnCancellation).toBeUndefined()
    expect(waitlistModule.advanceWaitlistCascade).toBeUndefined()
    expect(waitlistModule.claimWaitlistSlotAtomically).toBeUndefined()
    expect(waitlistModule.markWaitlistAsClaimed).toBeUndefined()

    const { getWaitlistActivePriorities } = await import('@/actions/waitlist.actions')
    const priorities = await getWaitlistActivePriorities(hoisted.mockUserTenantId, '2026-12-20')
    expect(priorities.length).toBeGreaterThan(0)
    expect((priorities[0] as Record<string, unknown>).id).toBeUndefined()
  })

  it('enforces accredited status, exact external_reference, amount and replay protection in reactivation verification', async () => {
    process.env.MP_SUPERADMIN_ACCESS_TOKEN = 'APP_USR-valid-prod-token'
    const { verifyAndApplyReactivationPaymentAction } = await import('@/actions/saas-billing.actions')

    // 1. Unaccredited payment rejected
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 9001,
          status: 'approved',
          status_detail: 'pending_contingency',
          external_reference: `reactivation_tenant_${hoisted.mockUserTenantId}_1`,
          transaction_amount: 999999,
        }),
        { status: 200 }
      )
    )
    const unaccredited = await verifyAndApplyReactivationPaymentAction({
      tenantId: hoisted.mockUserTenantId,
      paymentId: '9001',
    })
    expect(unaccredited.success).toBe(false)

    // 2. Wrong external_reference rejected
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 9002,
          status: 'approved',
          status_detail: 'accredited',
          external_reference: `reactivation_tenant_99999999-9999-4999-8999-999999999999_1`,
          transaction_amount: 999999,
        }),
        { status: 200 }
      )
    )
    const wrongRef = await verifyAndApplyReactivationPaymentAction({
      tenantId: hoisted.mockUserTenantId,
      paymentId: '9002',
    })
    expect(wrongRef.success).toBe(false)

    // 3. Underpayment rejected
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 9003,
          status: 'approved',
          status_detail: 'accredited',
          external_reference: `reactivation_tenant_${hoisted.mockUserTenantId}_1`,
          transaction_amount: 100,
        }),
        { status: 200 }
      )
    )
    const underpaid = await verifyAndApplyReactivationPaymentAction({
      tenantId: hoisted.mockUserTenantId,
      paymentId: '9003',
    })
    expect(underpaid.success).toBe(false)

    // 4. Duplicate payment_id (23505) rejected
    hoisted.processedPaymentInsertError = { code: '23505', message: 'duplicate key value violates unique constraint' }
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 9004,
          status: 'approved',
          status_detail: 'accredited',
          external_reference: `reactivation_tenant_${hoisted.mockUserTenantId}_1`,
          transaction_amount: 500000,
        }),
        { status: 200 }
      )
    )
    const replayed = await verifyAndApplyReactivationPaymentAction({
      tenantId: hoisted.mockUserTenantId,
      paymentId: '9004',
    })
    expect(replayed.success).toBe(false)
    expect((replayed as { error?: string }).error).toContain('ya fue utilizado')
  })

  it('persists NEW_CLUB_REGISTRATION, CLUB_LOGIN and ACCESS_DENIED alerts in audit_log', async () => {
    const { sendSuperadminAlert } = await import('@/lib/superadmin-notifications')

    await sendSuperadminAlert({
      event: 'NEW_CLUB_REGISTRATION',
      title: 'Nuevo Club',
      clubName: 'Club Tucumán',
      clubSlug: 'club-tucuman',
      tenantId: hoisted.mockUserTenantId,
      actorEmail: 'dueno@club.com',
      ipAddress: '190.10.20.30',
      priority: 'HIGH',
    })

    await sendSuperadminAlert({
      event: 'CLUB_LOGIN',
      title: 'Ingreso al Club',
      clubName: 'Club Tucumán',
      tenantId: hoisted.mockUserTenantId,
      actorEmail: 'dueno@club.com',
      ipAddress: '190.10.20.30',
      priority: 'NORMAL',
    })

    await sendSuperadminAlert({
      event: 'ACCESS_DENIED',
      title: 'Acceso Denegado',
      clubName: 'Desconocido',
      tenantId: null,
      actorEmail: 'intruso@evil.com',
      ipAddress: '190.10.20.30',
      priority: 'HIGH',
    })

    expect(hoisted.auditInserts).toHaveLength(3)
    for (const row of hoisted.auditInserts) {
      expect(row.action).toBe('SUPERADMIN_ALERT')
      expect(row.table_name).toBe('superadmin_alerts')
      expect(String(row.record_id)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
    }
    expect((hoisted.auditInserts[2].new_data as Record<string, unknown>).event).toBe('ACCESS_DENIED')
    expect(hoisted.auditInserts[2].tenant_id).toBeNull()
  })

  it('verifies proxy, billing IDOR removal, UI link fixes and superadmin login layout invariants', () => {
    const proxySrc = readRepoFile('src/proxy.ts')
    expect(proxySrc).toContain('ALLOWED_DASHBOARD_ROLES')
    expect(proxySrc).toContain("pathname.startsWith('/onboarding')")
    expect(proxySrc).toContain("normalizedTenant?.is_active === false")
    const publicPathsMatch = proxySrc.match(/const PUBLIC_PATHS = \[([\s\S]*?)\]/)
    expect(publicPathsMatch?.[1] || '').not.toContain("'/onboarding'")

    const billingSrc = readRepoFile('src/app/dashboard/billing/page.tsx')
    expect(billingSrc).not.toContain(".eq('email', user.email)")
    expect(billingSrc).toContain('ALLOWED_BILLING_ROLES')

    const cajaSrc = readRepoFile('src/app/dashboard/caja/page.tsx')
    expect(cajaSrc).not.toContain('/dashboard/cuentas')

    const checklistSrc = readRepoFile('src/components/dashboard/onboarding-checklist.tsx')
    expect(checklistSrc).not.toContain('/dashboard/horarios')

    const superLayoutSrc = readRepoFile('src/app/superadmin/layout.tsx')
    expect(superLayoutSrc).toContain("pathname === '/superadmin/login'")
  })
})
