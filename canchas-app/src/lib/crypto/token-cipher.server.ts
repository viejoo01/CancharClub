import 'server-only'

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'

const TOKEN_PREFIX = 'enc:v1:'
const ALGORITHM = 'aes-256-gcm'
const IV_BYTES = 12

function resolveEncryptionKey(): Buffer {
  const raw =
    process.env.MP_TOKEN_ENCRYPTION_KEY ||
    process.env.SUPERADMIN_SESSION_SECRET ||
    process.env.MP_CLIENT_SECRET

  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'Falta MP_TOKEN_ENCRYPTION_KEY (o SUPERADMIN_SESSION_SECRET) para cifrar tokens OAuth en producción.'
      )
    }
    return createHash('sha256')
      .update('dev-local-cancharclub-token-cipher-key')
      .digest()
  }

  return createHash('sha256').update(raw).digest()
}

export function isEncryptedToken(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(TOKEN_PREFIX)
}

/**
 * Cifra un token sensible (access_token / refresh_token de Mercado Pago) con AES-256-GCM.
 * Es idempotente: si el valor ya tiene prefijo `enc:v1:`, se devuelve sin recifrar.
 */
export function encryptSecretToken(plaintext: string): string {
  const clean = plaintext.trim()
  if (!clean) return ''
  if (isEncryptedToken(clean)) return clean

  const key = resolveEncryptionKey()
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv(ALGORITHM, key, iv)
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()])
  const authTag = cipher.getAuthTag()

  return `${TOKEN_PREFIX}${iv.toString('base64url')}:${authTag.toString('base64url')}:${encrypted.toString('base64url')}`
}

/**
 * Descifra un token protegido con `enc:v1:`.
 * Si el valor almacenado no tiene prefijo (tokens legacy en texto plano), lo devuelve tal cual
 * para garantizar retrocompatibilidad sin romper clubes existentes.
 */
export function decryptSecretToken(stored: string | null | undefined): string | null {
  if (!stored || typeof stored !== 'string') return null
  const trimmed = stored.trim()
  if (!trimmed) return null

  if (!isEncryptedToken(trimmed)) {
    return trimmed
  }

  try {
    const rest = trimmed.slice(TOKEN_PREFIX.length)
    const parts = rest.split(':')
    if (parts.length !== 3) return null

    const [ivB64, tagB64, dataB64] = parts
    const iv = Buffer.from(ivB64, 'base64url')
    const authTag = Buffer.from(tagB64, 'base64url')
    const ciphertext = Buffer.from(dataB64, 'base64url')

    if (iv.length !== IV_BYTES || authTag.length !== 16) return null

    const key = resolveEncryptionKey()
    const decipher = createDecipheriv(ALGORITHM, key, iv)
    decipher.setAuthTag(authTag)
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()])
    return decrypted.toString('utf8')
  } catch {
    return null
  }
}
