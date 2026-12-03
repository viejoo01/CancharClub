import {
  loadLocalEnv,
  ensureScreenshotsDir,
  launchBrowser,
  ensureServerRunning,
  provisionEphemeralClubAdmin,
} from './helpers.mjs'
import { runPublicBookingSuite } from './suite-public-booking.mjs'
import { runDashboardCajaSuite } from './suite-dashboard-caja.mjs'
import { runPwaAndLegalSuite } from './suite-pwa-and-legal.mjs'

async function main() {
  const env = loadLocalEnv()
  const baseUrl = (env.E2E_BASE_URL || 'http://127.0.0.1:3099').replace(/\/$/, '')
  const screenshotsDir = ensureScreenshotsDir()

  console.log('==================================================================')
  console.log('  CancharClub — Suite E2E de Navegador (Playwright)')
  console.log(`  Target URL: ${baseUrl}`)
  console.log(`  Capturas:   ${screenshotsDir}`)
  console.log('==================================================================\n')

  const server = await ensureServerRunning(baseUrl)
  console.log(
    server.startedByRunner
      ? '✓ Servidor Next.js local iniciado para pruebas E2E.'
      : '✓ Conectado a servidor en ejecución.'
  )

  let adminSession = null
  let browser = null
  const allResults = []

  try {
    adminSession = await provisionEphemeralClubAdmin(env)
    console.log(
      `✓ Club objetivo: ${adminSession.tenant.name} (${adminSession.tenant.slug}) | Admin temporal listo.\n`
    )

    browser = await launchBrowser()

    const publicResults = await runPublicBookingSuite({
      browser,
      baseUrl,
      tenant: adminSession.tenant,
      screenshotsDir,
    })
    allResults.push(...publicResults)

    const cajaResults = await runDashboardCajaSuite({
      browser,
      baseUrl,
      credentials: adminSession,
      screenshotsDir,
    })
    allResults.push(...cajaResults)

    const pwaResults = await runPwaAndLegalSuite({
      browser,
      baseUrl,
      screenshotsDir,
    })
    allResults.push(...pwaResults)
  } finally {
    if (browser) {
      await browser.close().catch(() => {})
    }
    if (adminSession) {
      await adminSession.cleanup().catch(() => {})
    }
    await server.stop().catch(() => {})
  }

  console.log('\n==================================================================')
  console.log('  RESUMEN FINAL — PLAYWRIGHT E2E')
  console.log('==================================================================')
  console.table(allResults)

  const passedCount = allResults.filter((r) => r.passed).length
  const totalCount = allResults.length
  console.log(`\nResultado E2E: ${passedCount}/${totalCount} pruebas superadas.`)

  if (passedCount !== totalCount || totalCount === 0) {
    process.exit(1)
  }
}

main().catch((err) => {
  console.error('\n[E2E FATAL ERROR]', err)
  process.exit(1)
})
