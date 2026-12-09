import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, execSync } from 'node:child_process'
import { chromium } from 'playwright'

/**
 * Carga variables de entorno desde .env.local dando prioridad a process.env.
 */
export function loadLocalEnv() {
  const env = {}
  const envPath = path.resolve(process.cwd(), '.env.local')
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, 'utf8')
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#') || !line.includes('=')) continue
      const idx = line.indexOf('=')
      const key = line.slice(0, idx).trim()
      const val = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '')
      env[key] = val
    }
  }
  for (const [key, val] of Object.entries(process.env)) {
    if (typeof val === 'string') {
      env[key] = val
    }
  }
  return env
}

/**
 * Garantiza carpeta de capturas E2E fuera del directorio de fuentes.
 */
export function ensureScreenshotsDir() {
  const dir = path.resolve(process.cwd(), '../capturas-demo/e2e')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * Inicia un navegador Chromium real (Chrome -> Edge -> Chromium default).
 */
export async function launchBrowser() {
  for (const options of [
    { channel: 'chrome', headless: true },
    { channel: 'msedge', headless: true },
    { headless: true },
  ]) {
    try {
      return await chromium.launch(options)
    } catch {
      // Probar siguiente canal disponible
    }
  }
  throw new Error('No se encontró ningún navegador compatible (Chrome, Edge o Chromium) para Playwright.')
}

async function isHealthOk(baseUrl) {
  try {
    const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(2500) })
    return res.ok
  } catch {
    return false
  }
}

/**
 * Verifica si el servidor ya está escuchando; si apunta a localhost/127.0.0.1 y no responde,
 * levanta `next dev` temporalmente y garantiza cierre limpio en Windows/Unix.
 */
export async function ensureServerRunning(baseUrl) {
  if (await isHealthOk(baseUrl)) {
    return { startedByRunner: false, stop: async () => {} }
  }

  const parsed = new URL(baseUrl)
  const isLocal = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost'
  if (!isLocal) {
    throw new Error(`El servidor remoto ${baseUrl} no respondió en /api/health`)
  }

  const port = parsed.port || '3099'
  const child = spawn(
    process.platform === 'win32' ? 'cmd.exe' : 'npx',
    process.platform === 'win32'
      ? ['/c', 'npx', 'next', 'dev', '-p', port, '-H', parsed.hostname]
      : ['next', 'dev', '-p', port, '-H', parsed.hostname],
    {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
    }
  )

  let stderrTail = ''
  child.stderr?.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-1500)
  })

  const stop = async () => {
    if (!child.pid) return
    try {
      if (process.platform === 'win32') {
        execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore' })
      } else {
        child.kill('SIGTERM')
      }
    } catch {
      // Proceso ya finalizado
    }
  }

  const deadline = Date.now() + 75_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      await stop()
      throw new Error(`next dev finalizó prematuramente (exit ${child.exitCode}): ${stderrTail}`)
    }
    if (await isHealthOk(baseUrl)) {
      return { startedByRunner: true, stop }
    }
    await new Promise((r) => setTimeout(r, 1000))
  }

  await stop()
  throw new Error(`Timeout esperando servidor Next.js en ${baseUrl}. Último stderr: ${stderrTail}`)
}

/**
 * Registra pageerror y console.error en la página actual.
 */
export function attachErrorWatchers(page) {
  const pageErrors = []
  const consoleErrors = []

  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text()
      if (!txt.includes('favicon') && !txt.includes('404')) {
        consoleErrors.push(txt)
      }
    }
  })

  return { pageErrors, consoleErrors }
}

/**
 * Ejecuta page.evaluate tolerando recargas transitorias de hidratación / Turbopack en next dev.
 */
export async function safeEvaluate(page, fn, arg) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await page.evaluate(fn, arg)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!msg.includes('Execution context was destroyed') || attempt === 3) {
        throw err
      }
      await page.waitForLoadState('domcontentloaded').catch(() => {})
      await page.waitForTimeout(500)
    }
  }
}

/**
 * Selecciona un club activo con canchas activas y aprovisiona un admin efímero para la corrida E2E.
 */
export async function provisionEphemeralClubAdmin(env) {
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY

  if (!supabaseUrl || !serviceKey) {
    throw new Error('Faltan NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY para ejecutar la suite E2E.')
  }

  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  }

  const tenantsRes = await fetch(
    `${supabaseUrl}/rest/v1/tenants?select=id,name,slug,is_active,subscription_status&is_active=eq.true&order=created_at.desc&limit=10`,
    { headers }
  )
  if (!tenantsRes.ok) {
    throw new Error(`No se pudieron consultar tenants en Supabase (${tenantsRes.status})`)
  }

  const tenants = await tenantsRes.json()
  let selectedTenant = null
  let ephemeralTenantId = null

  for (const tenant of tenants) {
    if (tenant.subscription_status === 'LOCKED' || tenant.subscription_status === 'PAUSED') continue
    const courtsRes = await fetch(
      `${supabaseUrl}/rest/v1/courts?select=id&tenant_id=eq.${tenant.id}&is_active=eq.true&limit=1`,
      { headers }
    )
    if (courtsRes.ok) {
      const courts = await courtsRes.json()
      if (Array.isArray(courts) && courts.length > 0) {
        selectedTenant = tenant
        break
      }
    }
  }

  if (!selectedTenant) {
    const uniqueTs = Date.now()
    const tenantCreateRes = await fetch(`${supabaseUrl}/rest/v1/tenants`, {
      method: 'POST',
      headers: {
        ...headers,
        Prefer: 'return=representation',
      },
      body: JSON.stringify({
        name: 'Club E2E Playwright',
        slug: `club-e2e-${uniqueTs}`,
        email: `e2e-club-${uniqueTs}@club.com`,
        is_active: true,
        subscription_status: 'ACTIVE',
        city: 'San Miguel de Tucumán',
        province: 'Tucumán',
        address: 'Av. Aconquija 1000',
        phone_whatsapp: '5493815550099',
        bank_alias: 'clube2e.demo',
        bank_cbu: '0000003100010000000099',
        description: JSON.stringify({
          trial_ends_at: new Date(Date.now() + 14 * 86400000).toISOString(),
          bank_name: 'Banco Demo',
          bank_account_holder: 'Club E2E SRL',
        }),
      }),
    })

    if (!tenantCreateRes.ok) {
      const tErr = await tenantCreateRes.text().catch(() => '')
      throw new Error(`No se pudo crear club efímero para E2E (${tenantCreateRes.status}): ${tErr}`)
    }

    const createdTenants = await tenantCreateRes.json()
    const ephemeralTenant = Array.isArray(createdTenants) ? createdTenants[0] : createdTenants
    if (!ephemeralTenant?.id) {
      throw new Error('No se recibió id del club efímero creado para E2E.')
    }
    ephemeralTenantId = ephemeralTenant.id

    const courtCreateRes = await fetch(`${supabaseUrl}/rest/v1/courts`, {
      method: 'POST',
      headers: {
        ...headers,
        Prefer: 'return=representation',
      },
      body: JSON.stringify({
        tenant_id: ephemeralTenantId,
        name: 'Cancha 1',
        sport: 'PADEL',
        surface: 'CRISTAL',
        slot_duration_minutes: 90,
        has_lights: true,
        is_indoor: false,
        is_active: true,
        display_order: 1,
      }),
    })

    if (!courtCreateRes.ok) {
      const cErr = await courtCreateRes.text().catch(() => '')
      await fetch(`${supabaseUrl}/rest/v1/tenants?id=eq.${ephemeralTenantId}`, { method: 'DELETE', headers }).catch(() => {})
      throw new Error(`No se pudo crear cancha efímera para E2E (${courtCreateRes.status}): ${cErr}`)
    }

    const createdCourts = await courtCreateRes.json()
    const ephemeralCourt = Array.isArray(createdCourts) ? createdCourts[0] : createdCourts

    if (ephemeralCourt?.id) {
      await fetch(`${supabaseUrl}/rest/v1/price_rules`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          tenant_id: ephemeralTenantId,
          court_id: ephemeralCourt.id,
          name: 'Tarifa Base E2E',
          day_of_week: [1, 2, 3, 4, 5, 6, 7],
          time_from: '08:00:00',
          time_to: '23:59:59',
          price_cents: 3000000,
          deposit_pct: 30,
          priority: 0,
          is_active: true,
        }),
      })
    }

    selectedTenant = {
      id: ephemeralTenant.id,
      name: ephemeralTenant.name,
      slug: ephemeralTenant.slug,
      is_active: true,
      subscription_status: 'ACTIVE',
    }
  }

  if (env.E2E_CLUB_EMAIL && env.E2E_CLUB_PASSWORD) {
    return {
      email: env.E2E_CLUB_EMAIL,
      password: env.E2E_CLUB_PASSWORD,
      tenant: selectedTenant,
      cleanup: async () => {},
    }
  }

  const email = `e2e-admin-${Date.now()}@cancharclub-test.local`
  const password = `E2E_${crypto.randomBytes(12).toString('hex')}!1`

  const createUserRes = await fetch(`${supabaseUrl}/auth/v1/admin/users`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        role: 'TENANT_ADMIN',
        tenant_id: selectedTenant.id,
        full_name: 'E2E Playwright Admin',
      },
    }),
  })

  if (!createUserRes.ok) {
    const errTxt = await createUserRes.text()
    throw new Error(`No se pudo crear usuario Auth temporal para E2E: ${createUserRes.status} ${errTxt}`)
  }

  const createdUser = await createUserRes.json()
  const userId = createdUser.id

  const profileRes = await fetch(`${supabaseUrl}/rest/v1/profiles`, {
    method: 'POST',
    headers: {
      ...headers,
      Prefer: 'resolution=merge-duplicates',
    },
    body: JSON.stringify({
      id: userId,
      role: 'TENANT_ADMIN',
      tenant_id: selectedTenant.id,
      full_name: 'E2E Playwright Admin',
    }),
  })

  if (!profileRes.ok) {
    const profileErr = await profileRes.text().catch(() => '')
    await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, { method: 'DELETE', headers }).catch(() => {})
    throw new Error(`No se pudo registrar perfil temporal para E2E (${profileRes.status}): ${profileErr}`)
  }

  const cleanup = async () => {
    await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${userId}`, { method: 'DELETE', headers }).catch(() => {})
    await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, { method: 'DELETE', headers }).catch(() => {})
    if (ephemeralTenantId) {
      await fetch(`${supabaseUrl}/rest/v1/booking_payments?tenant_id=eq.${ephemeralTenantId}`, { method: 'DELETE', headers }).catch(() => {})
      await fetch(`${supabaseUrl}/rest/v1/bookings?tenant_id=eq.${ephemeralTenantId}`, { method: 'DELETE', headers }).catch(() => {})
      await fetch(`${supabaseUrl}/rest/v1/price_rules?tenant_id=eq.${ephemeralTenantId}`, { method: 'DELETE', headers }).catch(() => {})
      await fetch(`${supabaseUrl}/rest/v1/courts?tenant_id=eq.${ephemeralTenantId}`, { method: 'DELETE', headers }).catch(() => {})
      await fetch(`${supabaseUrl}/rest/v1/profiles?tenant_id=eq.${ephemeralTenantId}`, { method: 'DELETE', headers }).catch(() => {})
      await fetch(`${supabaseUrl}/rest/v1/tenants?id=eq.${ephemeralTenantId}`, { method: 'DELETE', headers }).catch(() => {})
    }
  }

  return {
    email,
    password,
    tenant: selectedTenant,
    cleanup,
  }
}
