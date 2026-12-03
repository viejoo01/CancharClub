import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT_DIR = resolve(__dirname, '..')

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(ROOT_DIR, relativePath), 'utf8')
}

describe('Phase 2 Infrastructure, CDN Cache, PWA & SEO Hardening', () => {
  it('configures ESLint ignores to skip build outputs (.open-next and .wrangler)', () => {
    const eslintConfig = readRepoFile('eslint.config.mjs')
    expect(eslintConfig).toContain('.open-next/**')
    expect(eslintConfig).toContain('.wrangler/**')
    expect(eslintConfig).toContain('public/sw.js')
  })

  it('excludes private/auth/dynamic and PWA control paths from CDN s-maxage caching', () => {
    const nextConfig = readRepoFile('next.config.ts')

    for (const token of ['login', 'registro', 'mis-reservas', 'reserva', 'sw\\\\.js', 'manifest\\\\.json']) {
      expect(nextConfig).toContain(token)
    }

    expect(nextConfig).toMatch(/source:\s*'\/sw\.js'/)
    expect(nextConfig).toContain('no-cache, no-store, must-revalidate')
  })

  it('hardens SEO sitemap and robots against indexing drafts or private routes', () => {
    const sitemap = readRepoFile('src/app/sitemap.ts')
    const robots = readRepoFile('src/app/robots.ts')

    expect(sitemap).not.toContain("'DRAFT'")
    expect(sitemap).toContain("'REGISTRATION'")
    expect(sitemap).not.toContain('/mis-reservas')

    for (const disallowed of [
      '/dashboard/',
      '/superadmin/',
      '/auth/',
      '/onboarding/',
      '/billing/',
      '/mis-reservas',
      '/reserva/',
      '/login',
      '/registro',
    ]) {
      expect(robots).toContain(`'${disallowed}'`)
    }
  })

  it('bumps PWA service worker to v10 and excludes signed Supabase URLs from caching', () => {
    const sw = readRepoFile('public/sw.js')
    expect(sw).toContain("const CACHE_NAME = 'canchar-pwa-v10'")
    expect(sw).toContain('/storage/v1/object/sign/')
  })

  it('uses canonical www origin in Cloudflare worker-entry cron triggers', () => {
    const workerEntry = readRepoFile('worker-entry.js')
    expect(workerEntry).toContain('https://www.cancharclub.com.ar')
    expect(workerEntry).toContain('if (!res.ok)')
  })
})
