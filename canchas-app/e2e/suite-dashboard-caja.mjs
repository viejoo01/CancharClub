import path from 'node:path'
import { attachErrorWatchers } from './helpers.mjs'

/**
 * Suite E2E 2: Autenticación, Grilla del Dashboard y Caja Diaria (Desktop + Mobile)
 */
export async function runDashboardCajaSuite({ browser, baseUrl, credentials, screenshotsDir }) {
  const results = []

  const desktopContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
  })

  try {
    const page = await desktopContext.newPage()
    const { pageErrors } = attachErrorWatchers(page)

    // 1. Login en /auth/login
    await page.goto(`${baseUrl}/auth/login`, { waitUntil: 'domcontentloaded' })
    const emailInput = await page.waitForSelector(
      'input[type="text"], input[type="email"]',
      { timeout: 15_000 }
    )
    const forgotLinkVisible = await page.locator('a[href="/auth/forgot-password"]').isVisible()

    // Esperar a que termine clearAuthCookies() en useEffect de montaje antes de autenticar
    await page.waitForTimeout(700)

    await emailInput.fill(credentials.email)
    await page.fill('input[type="password"]', credentials.password)

    await Promise.all([
      page.waitForURL(
        (url) => url.pathname.includes('/dashboard') || url.pathname.includes('/onboarding/tarjeta'),
        { timeout: 25_000 }
      ),
      page.click('button[type="submit"]'),
    ])

    const postLoginUrl = page.url()
    results.push({
      suite: 'dashboard-caja',
      test: 'Club admin logs in and recovers forgot-password link is present',
      passed:
        forgotLinkVisible &&
        (postLoginUrl.includes('/dashboard') || postLoginUrl.includes('/onboarding/tarjeta')) &&
        pageErrors.length === 0,
      detail: `redirected to ${new URL(postLoginUrl).pathname}`,
    })

    // 2. Grilla / Dashboard principal en Desktop
    if (!postLoginUrl.includes('/dashboard')) {
      await page.goto(`${baseUrl}/dashboard`, { waitUntil: 'domcontentloaded' })
    }
    await page.waitForSelector('main', { timeout: 20_000 })
    await page.waitForTimeout(1500)

    await page.screenshot({
      path: path.join(screenshotsDir, 'e2e_dashboard_grilla_desktop.png'),
      fullPage: false,
    })

    results.push({
      suite: 'dashboard-caja',
      test: 'Desktop dashboard calendar/grid renders cleanly with 0 page errors',
      passed: page.url().includes('/dashboard') && pageErrors.length === 0,
      detail: pageErrors.length > 0 ? pageErrors.join(' | ') : `OK (${credentials.tenant.name})`,
    })

    // 3. Caja Diaria Desktop (/dashboard/caja)
    await page.goto(`${baseUrl}/dashboard/caja`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('main', { timeout: 20_000 })
    await page
      .waitForFunction(() => !document.body.innerText.includes('Cargando...'), {
        timeout: 15_000,
      })
      .catch(() => {})
    await page.waitForTimeout(1000)

    const cajaReady = await page.evaluate(() => {
      const txt = document.body.innerText || ''
      return txt.includes('Caja') && !txt.includes('Application error')
    })

    await page.screenshot({
      path: path.join(screenshotsDir, 'e2e_dashboard_caja_desktop.png'),
      fullPage: false,
    })

    results.push({
      suite: 'dashboard-caja',
      test: 'Desktop Caja Diaria & Arqueo renders without runtime errors',
      passed: cajaReady && pageErrors.length === 0,
      detail: pageErrors.length > 0 ? pageErrors.join(' | ') : 'Caja Desktop OK',
    })

    // 4. Caja Diaria Mobile reutilizando sesión autenticada
    const cookies = await desktopContext.cookies()
    const mobileContext = await browser.newContext({
      viewport: { width: 393, height: 852 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      locale: 'es-AR',
      timezoneId: 'America/Argentina/Buenos_Aires',
    })

    try {
      await mobileContext.addCookies(cookies)
      const mobilePage = await mobileContext.newPage()
      const mobileWatchers = attachErrorWatchers(mobilePage)

      await mobilePage.goto(`${baseUrl}/dashboard/caja`, { waitUntil: 'domcontentloaded' })
      await mobilePage.waitForSelector('main', { timeout: 20_000 })
      await mobilePage.waitForTimeout(1200)

      await mobilePage.screenshot({
        path: path.join(screenshotsDir, 'e2e_dashboard_caja_mobile.png'),
        fullPage: false,
      })

      results.push({
        suite: 'dashboard-caja',
        test: 'Mobile Caja Diaria renders responsively with authenticated session',
        passed:
          mobilePage.url().includes('/dashboard/caja') && mobileWatchers.pageErrors.length === 0,
        detail:
          mobileWatchers.pageErrors.length > 0
            ? mobileWatchers.pageErrors.join(' | ')
            : 'Caja Mobile OK',
      })
    } finally {
      await mobileContext.close()
    }
  } finally {
    await desktopContext.close()
  }

  return results
}
