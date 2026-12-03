import path from 'node:path'
import { attachErrorWatchers } from './helpers.mjs'

/**
 * Suite E2E 3: PWA (Mobile iOS Safari + Desktop), Motor Offline, Despachador /app y Rutas Legales
 */
export async function runPwaAndLegalSuite({ browser, baseUrl, screenshotsDir }) {
  const results = []

  // 1. Endpoints PWA + Headers críticos
  const apiContext = await browser.newContext()
  try {
    const page = await apiContext.newPage()

    const manifestRes = await page.goto(`${baseUrl}/manifest.json`, { waitUntil: 'domcontentloaded' })
    const manifestJson = manifestRes && manifestRes.ok() ? await manifestRes.json() : null
    const manifestValid = Boolean(
      manifestJson &&
        manifestJson.name &&
        manifestJson.display === 'standalone' &&
        Array.isArray(manifestJson.icons) &&
        manifestJson.icons.length >= 2
    )

    const swRes = await page.goto(`${baseUrl}/sw.js`, { waitUntil: 'domcontentloaded' })
    const swText = swRes ? await swRes.text() : ''
    const swCacheControl = swRes ? (swRes.headers()['cache-control'] || '') : ''
    const swValid = Boolean(
      swRes?.ok() &&
        swText.includes('canchar-pwa-v10') &&
        (swCacheControl.includes('no-store') || swCacheControl.includes('no-cache'))
    )

    const offlineRes = await page.goto(`${baseUrl}/offline.html`, { waitUntil: 'domcontentloaded' })
    const iconRes = await page.goto(`${baseUrl}/icon-192.png`, { waitUntil: 'domcontentloaded' })

    results.push({
      suite: 'pwa',
      test: 'PWA endpoints (/manifest.json, /sw.js v10, /offline.html, /icon-192.png) are healthy',
      passed: Boolean(manifestValid && swValid && offlineRes?.ok() && iconRes?.ok()),
      detail: `manifest=${manifestValid} sw=${swValid} cache=${swCacheControl}`,
    })
  } finally {
    await apiContext.close()
  }

  // 2. PWA Mobile (iPhone 14 Pro) + Modal selector de rol + Guía iOS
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

    await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('main', { timeout: 20_000 })
    await page.waitForTimeout(800)

    const metaTags = await page.evaluate(() => {
      const getMeta = (name) => document.querySelector(`meta[name="${name}"]`)?.getAttribute('content')
      const getLink = (rel) => document.querySelector(`link[rel="${rel}"]`)?.getAttribute('href')
      return {
        manifest: getLink('manifest'),
        appleCapable: getMeta('apple-mobile-web-app-capable'),
        appleTouchIcon: getLink('apple-touch-icon'),
        themeColor: getMeta('theme-color'),
      }
    })

    const metaOk = Boolean(
      metaTags.manifest &&
        metaTags.appleCapable === 'yes' &&
        metaTags.appleTouchIcon &&
        metaTags.themeColor
    )

    await page.evaluate(() => {
      window.dispatchEvent(new Event('open-pwa-install-dialog'))
    })
    await page.waitForSelector('#role-modal-title', { timeout: 10_000 })
    await page.click('button:has-text("Instalar como Jugador")')
    await page.waitForSelector('#ios-pwa-title', { timeout: 10_000 })

    await page.screenshot({
      path: path.join(screenshotsDir, 'e2e_pwa_install_mobile.png'),
      fullPage: false,
    })

    results.push({
      suite: 'pwa',
      test: 'Mobile PWA meta tags, role selector modal and iOS install guide work cleanly',
      passed: metaOk && pageErrors.length === 0,
      detail: `manifest=${metaTags.manifest}, errors=${pageErrors.length}`,
    })
  } finally {
    await mobileContext.close()
  }

  // 3. Motor Offline (/offline.html) con snapshot de 3 turnos
  const offlineContext = await browser.newContext({
    viewport: { width: 393, height: 852 },
    deviceScaleFactor: 2,
  })

  try {
    const page = await offlineContext.newPage()
    await page.goto(`${baseUrl}/offline.html`, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(500)

    const turnsRendered = await page.evaluate(() => {
      const mockSnapshot = {
        date: new Date().toLocaleDateString('es-AR'),
        updatedAt: new Date().toISOString(),
        bookings: [
          {
            starts_at: '2026-12-03T18:00:00-03:00',
            time_str: '18:00 hs',
            court_name: 'Cancha 1 (Pádel)',
            customer_name: 'Lucas Martínez',
            customer_phone: '+54 9 381 555-1234',
            status: 'confirmed',
            deposit_amount_ars: 5000,
            balance_due: 7000,
          },
          {
            starts_at: '2026-12-03T19:30:00-03:00',
            time_str: '19:30 hs',
            court_name: 'Cancha 2 (Fútbol 5)',
            customer_name: 'Los Galácticos',
            customer_phone: '+54 9 381 600-9876',
            status: 'confirmed',
            deposit_amount_ars: 8000,
            balance_due: 12000,
          },
          {
            starts_at: '2026-12-03T21:00:00-03:00',
            time_str: '21:00 hs',
            court_name: 'Cancha 3 (Tenis)',
            customer_name: 'Esteban Benítez',
            customer_phone: '+54 9 381 444-5566',
            status: 'deposit_paid',
            deposit_amount_ars: 4000,
            balance_due: 4000,
          },
        ],
      }
      localStorage.setItem('canchar_today_schedule_snapshot', JSON.stringify(mockSnapshot))
      if (typeof window.renderOfflineSchedule === 'function') {
        window.renderOfflineSchedule()
      }
      return document.querySelectorAll('.turn-item').length
    })

    await page.screenshot({
      path: path.join(screenshotsDir, 'e2e_pwa_offline_mobile.png'),
      fullPage: false,
    })

    results.push({
      suite: 'pwa',
      test: 'Offline contingency snapshot renders 3 cached bookings without network',
      passed: turnsRendered === 3,
      detail: `rendered=${turnsRendered}/3`,
    })
  } finally {
    await offlineContext.close()
  }

  // 4. Desktop: PWA meta + Dispatcher /app + Rutas Legales + Forgot Password
  const desktopContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
  })

  try {
    const page = await desktopContext.newPage()
    const { pageErrors } = attachErrorWatchers(page)

    await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('footer', { timeout: 15_000 })
    const homeHasLegalLinks = await page.evaluate(() => {
      return Boolean(
        document.querySelector('a[href="/terminos"]') &&
          document.querySelector('a[href="/privacidad"]') &&
          document.querySelector('a[href="/arrepentimiento"]')
      )
    })

    await page.goto(`${baseUrl}/app?role=player`, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(800)
    const playerRedirectOk = new URL(page.url()).pathname === '/'

    await page.goto(`${baseUrl}/app?role=club`, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(800)
    const clubPath = new URL(page.url()).pathname
    const clubRedirectOk = clubPath.includes('/dashboard') || clubPath.includes('/auth/login')

    let legalOk = true
    for (const route of ['/terminos', '/privacidad', '/arrepentimiento', '/auth/forgot-password']) {
      const r = await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('h1', { timeout: 15_000 })
      if (!r?.ok()) legalOk = false
    }

    results.push({
      suite: 'pwa-legal',
      test: 'Desktop PWA links, /app dispatcher and legal/recovery pages load with 0 errors',
      passed:
        homeHasLegalLinks &&
        playerRedirectOk &&
        clubRedirectOk &&
        legalOk &&
        pageErrors.length === 0,
      detail: `legalLinks=${homeHasLegalLinks} playerRedirect=${playerRedirectOk} clubRedirect=${clubRedirectOk}`,
    })
  } finally {
    await desktopContext.close()
  }

  return results
}
