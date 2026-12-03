#!/usr/bin/env node
/**
 * Script de auditoría pre-deploy para verificar que todas las credenciales y
 * variables de entorno obligatorias de producción estén configuradas sin valores de prueba.
 */
import fs from 'node:fs'
import path from 'node:path'

function loadEnvFallback() {
  const candidates = ['.env.production', '.env.local', '.env']
  for (const filename of candidates) {
    const filePath = path.resolve(process.cwd(), filename)
    if (!fs.existsSync(filePath)) continue
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/)
    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#')) continue
      const eqIdx = line.indexOf('=')
      if (eqIdx <= 0) continue
      const key = line.slice(0, eqIdx).trim()
      let val = line.slice(eqIdx + 1).trim()
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1)
      }
      if (!process.env[key]) {
        process.env[key] = val
      }
    }
  }
}

loadEnvFallback()

const UNSAFE_PATTERNS = [
  'TEST-0000000000000000',
  'mock-redis',
  'test_webhook_secret',
  'tu-proyecto',
  'tu-cluster',
  'placeholder',
  'http://localhost',
  'https://localhost',
]

function isValidEnvValue(value) {
  if (!value || value.trim().length === 0) return false
  const lower = value.toLowerCase()
  return !UNSAFE_PATTERNS.some((pattern) => lower.includes(pattern.toLowerCase()))
}

const REQUIRED_VARS = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
  'RESEND_API_KEY',
  'MP_WEBHOOK_SECRET',
  'CRON_SECRET',
  'SUPERADMIN_SESSION_SECRET',
  'NEXT_PUBLIC_APP_URL',
]

const rows = REQUIRED_VARS.map((name) => {
  const val = process.env[name]
  const ok = isValidEnvValue(val)
  return { Variable: name, Estado: ok ? 'OK' : val ? 'PLACEHOLDER / INSEGURO' : 'FALTANTE' }
})

const mpPlatformOk =
  isValidEnvValue(process.env.MP_SUPERADMIN_ACCESS_TOKEN) ||
  isValidEnvValue(process.env.MP_ACCESS_TOKEN)

rows.push({
  Variable: 'MP_SUPERADMIN_ACCESS_TOKEN | MP_ACCESS_TOKEN',
  Estado: mpPlatformOk ? 'OK' : 'FALTANTE / TEST',
})

console.table(rows)

const failures = rows.filter((r) => r.Estado !== 'OK')
if (failures.length > 0) {
  console.error(`\n[verify-prod-readiness] Fallaron ${failures.length} chequeo(s) obligatorios para producción.`)
  process.exit(1)
}

console.log('\n[verify-prod-readiness] Todas las variables críticas de producción están configuradas.')
process.exit(0)
