import path from 'node:path'
import { attachErrorWatchers, safeEvaluate } from './helpers.mjs'

/**
 * Suite E2E 1: Flujo Público de Reserva (Desktop + Mobile iPhone 14 Pro)
 * - Verifica carga del club público, metadatos SEO sin JSON crudo y renderizado responsive
 * - Selecciona un turno futuro, navega a /checkout y valida el formulario completo
 */
export async function runPublicBookingSuite({ browser, baseUrl, tenant, screenshotsDir }) {
  const results = []

  // 1. Desktop (1440x900)
  const desktopContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
  })

  try {
    const page = await desktopContext.newPage()
    const { pageErrors } = attachErrorWatchers(page)

    await page.goto(`${baseUrl}/club/${tenant.slug}`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('h1, main', { timeout: 20_000 })
    await page.waitForSelector('button:has-text("Mañ")', { timeout: 15_000 })
    await page.waitForLoadState('load').catch(() => {})
    await page.waitForTimeout(1000)

    const metaDesc = await safeEvaluate(page, () => {
      return document.querySelector('meta[name="description"]')?.getAttribute('content') || ''
    })

    const hasJsonLeak =
      metaDesc.trim().startsWith('{') ||
      metaDesc.includes('"card_linked"') ||
      metaDesc.includes('"mp_preapproval_id"')

    await page.screenshot({
      path: path.join(screenshotsDir, 'e2e_public_club_desktop.png'),
      fullPage: false,
    })

    results.push({
      suite: 'public-booking',
      test: 'Desktop club page loads cleanly with sanitized SEO description',
      passed: pageErrors.length === 0 && !hasJsonLeak && metaDesc.length > 0,
      detail: hasJsonLeak
        ? `Fuga JSON en meta description: ${metaDesc.slice(0, 60)}`
        : pageErrors.length > 0
          ? `PageErrors: ${pageErrors.join(' | ')}`
          : `OK (${tenant.slug})`,
    })
  } finally {
    await desktopContext.close()
  }

  // 2. Mobile (iPhone 14 Pro) + navegación al checkout
  const mobileContext = await browser.newContext({
    viewport: { width: 393, height: 852 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  })

  try {
    const page = await mobileContext.newPage()
    const { pageErrors } = attachErrorWatchers(page)

    await page.goto(`${baseUrl}/club/${tenant.slug}`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('h1, main', { timeout: 20_000 })
    await page.waitForLoadState('load').catch(() => {})
    await page.waitForTimeout(1000)

    // Seleccionar "Mañ" para garantizar turnos futuros disponibles a cualquier hora del día
    const tomorrowBtn = await page.waitForSelector('button:has-text("Mañ")', { timeout: 15_000 })
    await tomorrowBtn.click()
    await page.waitForSelector('a[href*="/checkout"]', { timeout: 15_000 })

    const overflowPx = await safeEvaluate(page, () => {
      return document.documentElement.scrollWidth - window.innerWidth
    })

    await page.screenshot({
      path: path.join(screenshotsDir, 'e2e_public_club_mobile.png'),
      fullPage: false,
    })

    results.push({
      suite: 'public-booking',
      test: 'Mobile club catalog renders available slots without horizontal overflow',
      passed: overflowPx <= 4 && pageErrors.length === 0,
      detail: `overflow=${overflowPx}px`,
    })

    // Navegar al checkout del primer turno disponible
    const firstSlotLink = page.locator('a[href*="/checkout"]').first()
    await Promise.all([
      page.waitForURL((url) => url.pathname.includes('/checkout'), { timeout: 20_000 }),
      firstSlotLink.click(),
    ])

    await page.waitForSelector('#name', { timeout: 20_000 })
    await page.waitForLoadState('load').catch(() => {})
    await page.waitForTimeout(800)
    await page.fill('#name', 'Jugador E2E Playwright')
    await page.fill('#phone', '3815550199')

    const checkoutControls = await safeEvaluate(page, () => {
      const text = document.body.innerText || ''
      const hasTransfer = text.includes('Transferencia')
      const hasConfirmBtn = Boolean(document.querySelector('button[type="submit"]'))
      return { hasTransfer, hasConfirmBtn }
    })

    await page.screenshot({
      path: path.join(screenshotsDir, 'e2e_public_checkout_mobile.png'),
      fullPage: false,
    })

    results.push({
      suite: 'public-booking',
      test: 'Mobile checkout accepts player contact info and shows payment options',
      passed:
        checkoutControls.hasTransfer &&
        checkoutControls.hasConfirmBtn &&
        pageErrors.length === 0,
      detail: pageErrors.length > 0 ? pageErrors.join(' | ') : 'Formulario de seña listo',
    })
  } finally {
    await mobileContext.close()
  }

  return results
}
