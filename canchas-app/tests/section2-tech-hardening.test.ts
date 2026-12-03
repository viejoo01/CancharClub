import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

vi.mock('server-only', () => ({}))

import { extractPublicClubDescription } from '@/lib/utils'
import {
  encryptSecretToken,
  decryptSecretToken,
  isEncryptedToken,
} from '@/lib/crypto/token-cipher.server'
import { validateAndRegisterCardWithMercadoPago } from '@/actions/saas-billing.actions'

const ROOT_DIR = resolve(__dirname, '..')

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(ROOT_DIR, relativePath), 'utf8')
}

describe('Section 2 High-Priority Technical Hardening', () => {
  it('sanitizes tenants.description to avoid leaking internal JSON into public SEO metadata', () => {
    // JSON interno sin texto público -> null
    const internalJson = JSON.stringify({
      card_linked: true,
      mp_preapproval_id: 'pre_123',
      transfer_confirmation_mode: 'MANUAL',
    })
    expect(extractPublicClubDescription(internalJson)).toBeNull()

    // JSON con public_description explícita -> texto limpio
    const withPublicBio = JSON.stringify({
      card_linked: true,
      public_description: '  Complejo de   pádel con 6 canchas climatizadas en Yerba Buena.  ',
    })
    expect(extractPublicClubDescription(withPublicBio)).toBe(
      'Complejo de pádel con 6 canchas climatizadas en Yerba Buena.'
    )

    // JSON malformado -> null (nunca exponer el payload crudo)
    expect(extractPublicClubDescription('{"broken_json": true')).toBeNull()

    // Texto plano -> normalizado y recortado si supera maxLength
    expect(extractPublicClubDescription('Canchas   techadas y cantina', 20)).toBe(
      'Canchas techadas y…'
    )

    const clubLayout = readRepoFile('src/app/club/[slug]/layout.tsx')
    expect(clubLayout).toContain('extractPublicClubDescription(club.description)')
  })

  it('encrypts and decrypts Mercado Pago OAuth tokens with AES-256-GCM and keeps legacy plaintext compatibility', () => {
    const plain = 'APP_USR-1234567890-abcdef-987654321'
    const cipher1 = encryptSecretToken(plain)
    const cipher2 = encryptSecretToken(plain)

    expect(isEncryptedToken(cipher1)).toBe(true)
    expect(cipher1).not.toBe(plain)
    expect(cipher1).not.toBe(cipher2) // IV único por cifrado
    expect(decryptSecretToken(cipher1)).toBe(plain)
    expect(decryptSecretToken(cipher2)).toBe(plain)

    // Idempotencia al re-cifrar un token ya cifrado
    expect(encryptSecretToken(cipher1)).toBe(cipher1)

    // Detección de manipulación en authTag / ciphertext
    const tampered = `${cipher1.slice(0, -4)}AAAA`
    expect(decryptSecretToken(tampered)).toBeNull()

    // Retrocompatibilidad para clubes con tokens legacy sin prefijo enc:v1:
    expect(decryptSecretToken('APP_USR-legacy-plain-token')).toBe('APP_USR-legacy-plain-token')
  })

  it('removes unsafe forced DEL from releaseBookingLock and uses Redis distributed lock in Cantina', () => {
    const redisSrc = readRepoFile('src/lib/redis.ts')
    expect(redisSrc).toContain('export async function acquireDistributedLock')
    expect(redisSrc).toContain('export async function releaseDistributedLock')

    const releaseFnBody = redisSrc.slice(
      redisSrc.indexOf('export async function releaseBookingLock'),
      redisSrc.indexOf('export async function acquireDistributedLock')
    )
    expect(releaseFnBody).not.toContain('redis.del(lockKey)')

    const stockLockSrc = readRepoFile('src/lib/cantina/stock-lock.server.ts')
    expect(stockLockSrc).toContain('acquireDistributedLock')
    expect(stockLockSrc).toContain('releaseDistributedLock')
    expect(stockLockSrc).toContain('lock:cantina:stock:')
  })

  it('enforces client-side PCI-DSS card tokenization across all SaaS card registration forms', async () => {
    for (const filePath of [
      'src/app/dashboard/plan/page.tsx',
      'src/app/onboarding/tarjeta/page.tsx',
      'src/components/dashboard/plan-activation-modal.tsx',
    ]) {
      const content = readRepoFile(filePath)
      expect(content).toContain('tokenizeCardWithMercadoPagoClient')
      expect(content).toContain('sdk.mercadopago.com/js/v2')

      const callMatch = content.match(/validateAndRegisterCardWithMercadoPago\([\s\S]{0,400}\)/)
      expect(callMatch).not.toBeNull()
      expect(callMatch![0]).not.toContain('cardNumber')
      expect(callMatch![0]).not.toContain('cardCvv')
    }

    // Backend fail-closed ante ausencia de cardTokenId o envío de PAN/CVV
    const missingTokenRes = await validateAndRegisterCardWithMercadoPago({
      cardBrand: 'VISA',
      cardLast4: '4242',
    })
    expect(missingTokenRes.success).toBe(false)
    expect(missingTokenRes.error).toContain('PCI-DSS')

    const rawPanRes = await validateAndRegisterCardWithMercadoPago({
      cardTokenId: 'tok_test_123',
      cardNumber: '4111111111111111',
    })
    expect(rawPanRes.success).toBe(false)
    expect(rawPanRes.error).toContain('PCI-DSS')
  })

  it('rolls back booking, wallet credit and Redis lock in initiateOnlineCheckout upon MP failure', () => {
    const bookingActionsSrc = readRepoFile('src/actions/booking.actions.ts')
    expect(bookingActionsSrc).toContain('rollbackCheckout')
    expect(bookingActionsSrc).toContain("await rollbackCheckout('Club sin cuenta Mercado Pago vinculada')")
    expect(bookingActionsSrc).toContain("await rollbackCheckout('Fallo al crear preferencia de Mercado Pago')")
  })

  it('adds qr_mp support to settle_booking_balance while keeping service_role-only execution', () => {
    const migrationSql = readRepoFile(
      'supabase/migrations/20261202010000_settle_booking_balance_qr_mp.sql'
    )
    expect(migrationSql).toContain("'qr_mp'")
    expect(migrationSql).toContain("'mercado_pago'")
    expect(migrationSql).toContain('SECURITY DEFINER')
    expect(migrationSql).toContain('SET search_path = public, pg_temp')
    expect(migrationSql).toContain(
      'REVOKE ALL ON FUNCTION public.settle_booking_balance(UUID, UUID, INT, TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;'
    )
    expect(migrationSql).toContain(
      'GRANT EXECUTE ON FUNCTION public.settle_booking_balance(UUID, UUID, INT, TEXT, UUID, TEXT) TO service_role;'
    )
  })
})
