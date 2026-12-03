// src/lib/redis.ts
// Cliente Upstash Redis + helpers para locking de slots de reserva
// ==============================================================================
// ESTRATEGIA DE LOCK ANTI-OVERBOOKING EN CHECKOUT
// ==============================================================================
// 1. Usuario selecciona un slot → frontend llama a acquireBookingLock()
// 2. SET key NX PX 420000 → solo un cliente puede adquirir el lock
// 3. Si falla (NX = ya existe) → slot tomado, mostrar error
// 4. Si éxito → crear booking en PG con status=SLOT_LOCKED
// 5. Usuario completa el pago en MP → webhook actualiza a DEPOSIT_PAID
// 6. Si el usuario abandona → Redis expira el key → cleanup_expired_slot_locks()
//    lo cancela en PostgreSQL
//
// El lock en Redis es una capa ADICIONAL a la restricción EXCLUDE GIST de PG.
// Redis previene la creación de registros duplicados durante el checkout.
// EXCLUDE GIST previene solapamientos en reservas ya confirmadas.
// ==============================================================================

import { Redis } from '@upstash/redis'
import { parseArgentinaDate } from '@/lib/utils'

export const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL || 'https://mock-redis.upstash.io',
  token: process.env.UPSTASH_REDIS_REST_TOKEN || 'mock-token',
})

export function isRedisConfigured(): boolean {
  const url = process.env.UPSTASH_REDIS_REST_URL
  return Boolean(url && !url.includes('mock-redis') && process.env.UPSTASH_REDIS_REST_TOKEN)
}

const LOCK_TTL_MS = (parseInt(process.env.BOOKING_LOCK_TTL_SECONDS || '420')) * 1000

// Registro de candados en memoria de proceso (previene colisiones simultáneas en el mismo servidor)
const LOCAL_LOCKS = new Map<string, { bookingId: string; expiresAt: number }>()
let hasLoggedMissingRedisInProd = false

function cleanExpiredLocalLocks(): void {
  const now = Date.now()
  for (const [key, val] of LOCAL_LOCKS.entries()) {
    if (val.expiresAt <= now) {
      LOCAL_LOCKS.delete(key)
    }
  }
}

function acquireLocalLock(lockKey: string, bookingId: string): boolean {
  const now = Date.now()
  // Limpieza periódica cada vez que el mapa crece para prevenir memory leaks
  if (LOCAL_LOCKS.size > 50) {
    cleanExpiredLocalLocks()
  }

  const existing = LOCAL_LOCKS.get(lockKey)
  if (existing && existing.expiresAt > now) {
    if (existing.bookingId === bookingId) return true
    return false // Bloqueado concurrentemente por otro usuario
  }
  LOCAL_LOCKS.set(lockKey, { bookingId, expiresAt: now + LOCK_TTL_MS })
  return true
}

function releaseLocalLock(lockKey: string, bookingId: string): boolean {
  const existing = LOCAL_LOCKS.get(lockKey)
  if (existing && existing.bookingId === bookingId) {
    LOCAL_LOCKS.delete(lockKey)
    return true
  }
  return false
}

/**
 * Genera la clave Redis para un lock de slot.
 * Normaliza la fecha y hora a la zona horaria oficial de Argentina.
 * Formato: lock:court:{courtId}:{startTimestampMs}
 */
export function buildLockKey(courtId: string, startsAt: string): string {
  const ts = parseArgentinaDate(startsAt).getTime()
  return `lock:court:${courtId}:${ts}`
}

/**
 * Intenta adquirir el lock atómico de un slot para checkout.
 *
 * @param lockKey - Clave generada por buildLockKey()
 * @param bookingId - UUID de la reserva a crear (valor del lock para rastreo)
 * @returns true si se adquirió el lock, false si ya está tomado
 */
export async function acquireBookingLock(
  lockKey: string,
  bookingId: string
): Promise<boolean> {
  // 1. Candado atómico a nivel de memoria (inmune a carreras en el mismo proceso/servidor)
  if (!acquireLocalLock(lockKey, bookingId)) {
    return false
  }

  // 2. Si no hay Redis configurado o es mock, advertir una sola vez en producción
  if (!process.env.UPSTASH_REDIS_REST_URL || process.env.UPSTASH_REDIS_REST_URL.includes('mock-redis')) {
    if (process.env.NODE_ENV === 'production' && !hasLoggedMissingRedisInProd) {
      hasLoggedMissingRedisInProd = true
      console.error('[Redis] ADVERTENCIA CRÍTICA: UPSTASH_REDIS_REST_URL/TOKEN no configurados en producción. El bloqueo de turnos opera solo en memoria local.')
    }
    return true
  }

  try {
    const result = await redis.set(lockKey, bookingId, {
      nx: true,          // Only if not exists
      px: LOCK_TTL_MS,   // Expire in ms
    })
    if (result !== 'OK') {
      releaseLocalLock(lockKey, bookingId)
      return false
    }
    return true
  } catch (err) {
    console.warn('[Redis] Fallback to local memory lock:', err)
    return true
  }
}

/**
 * Libera el lock de un slot solo si el propietario es el booking correcto.
 * Usa un script Lua para garantizar atomicidad (check-then-delete).
 *
 * @param lockKey - Clave del lock
 * @param bookingId - UUID del booking propietario
 * @returns true si se liberó, false si ya había expirado o era de otro booking
 */
export async function releaseBookingLock(
  lockKey: string,
  bookingId: string
): Promise<boolean> {
  releaseLocalLock(lockKey, bookingId)

  if (!process.env.UPSTASH_REDIS_REST_URL || process.env.UPSTASH_REDIS_REST_URL.includes('mock-redis')) {
    return true
  }
  try {
    const script = `
      if redis.call("GET", KEYS[1]) == ARGV[1] then
        return redis.call("DEL", KEYS[1])
      else
        return 0
      end
    `
    const result = await redis.eval(script, [lockKey], [bookingId])
    return result === 1 || result === '1'
  } catch (err) {
    console.warn('[Redis] Fallback release:', err)
    return true
  }
}

/**
 * Adquiere un mutex distribuido genérico en Redis con token de propiedad único.
 * Si Redis no está configurado (entorno local), retorna true para permitir el mutex en memoria.
 */
export async function acquireDistributedLock(
  lockKey: string,
  ownerToken: string,
  ttlMs = 15_000
): Promise<boolean> {
  if (!isRedisConfigured()) {
    return true
  }
  try {
    const result = await redis.set(lockKey, ownerToken, {
      nx: true,
      px: ttlMs,
    })
    return result === 'OK'
  } catch (err) {
    console.warn('[Redis] Error acquiring distributed lock:', err)
    return false
  }
}

/**
 * Libera un mutex distribuido únicamente si el propietario coincide (check-then-delete Lua).
 */
export async function releaseDistributedLock(
  lockKey: string,
  ownerToken: string
): Promise<boolean> {
  if (!isRedisConfigured()) {
    return true
  }
  try {
    const script = `
      if redis.call("GET", KEYS[1]) == ARGV[1] then
        return redis.call("DEL", KEYS[1])
      else
        return 0
      end
    `
    const result = await redis.eval(script, [lockKey], [ownerToken])
    return result === 1 || result === '1'
  } catch (err) {
    console.warn('[Redis] Error releasing distributed lock:', err)
    return false
  }
}

/**
 * Libera de forma inmediata e incondicional el bloqueo de un slot.
 * Se utiliza al cancelar reservas (por club o jugador), reagendas climáticas,
 * o cuando un jugador de lista de espera con prioridad de 10 min reclama su turno.
 */
export async function forceReleaseBookingLock(lockKey: string): Promise<boolean> {
  LOCAL_LOCKS.delete(lockKey)

  if (!process.env.UPSTASH_REDIS_REST_URL || process.env.UPSTASH_REDIS_REST_URL.includes('mock-redis')) {
    return true
  }
  try {
    await redis.del(lockKey)
    return true
  } catch (err) {
    console.warn('[Redis] Force release error:', err)
    return true
  }
}

/**
 * Verifica si un slot está actualmente bloqueado en Redis.
 * Se usa para mostrar estado "en checkout" en el portal público.
 */
export async function isSlotLocked(lockKey: string): Promise<boolean> {
  const value = await redis.get(lockKey)
  return value !== null
}

/**
 * Extiende el TTL de un lock existente (por si el usuario tarda más en pagar).
 * Solo extiende si el booking coincide (propietario del lock).
 */
export async function extendBookingLock(
  lockKey: string,
  bookingId: string,
  additionalMs: number = LOCK_TTL_MS
): Promise<boolean> {
  const script = `
    if redis.call("GET", KEYS[1]) == ARGV[1] then
      return redis.call("PEXPIRE", KEYS[1], ARGV[2])
    else
      return 0
    end
  `
  const result = await redis.eval(script, [lockKey], [bookingId, additionalMs.toString()])
  return result === 1
}

/**
 * Obtiene el tiempo restante (en segundos) de un lock.
 * -1 = no expira, -2 = no existe, > 0 = segundos restantes
 */
export async function getLockTTL(lockKey: string): Promise<number> {
  return await redis.pttl(lockKey) / 1000
}
