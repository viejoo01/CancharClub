import 'server-only'

import { randomUUID } from 'crypto'
import {
  acquireDistributedLock,
  isRedisConfigured,
  releaseDistributedLock,
} from '@/lib/redis'

// Mutex secuencial por tenant para garantizar concurrencia atómica estricta en stock e inventario
const tenantStockLocks = new Map<string, Promise<unknown>>()

const CANTINA_LOCK_TTL_MS = 15_000
const CANTINA_LOCK_MAX_RETRIES = 25

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function withTenantStockLock<T>(
  tenantId: string,
  task: () => Promise<T>
): Promise<T> {
  const cleanId = tenantId.trim()
  const previousLock = tenantStockLocks.get(cleanId) || Promise.resolve()

  let releaseLock: () => void
  const currentLock = new Promise<void>((resolve) => {
    releaseLock = resolve
  })

  tenantStockLocks.set(cleanId, currentLock)

  try {
    await previousLock.catch(() => {})

    if (!isRedisConfigured()) {
      return await task()
    }

    const redisKey = `lock:cantina:stock:${cleanId}`
    const ownerToken = randomUUID()
    let acquired = false

    for (let attempt = 0; attempt < CANTINA_LOCK_MAX_RETRIES; attempt++) {
      acquired = await acquireDistributedLock(redisKey, ownerToken, CANTINA_LOCK_TTL_MS)
      if (acquired) break

      const jitter = Math.floor(Math.random() * 40)
      const delayMs = Math.min(250, 40 + attempt * 15) + jitter
      await sleep(delayMs)
    }

    if (!acquired) {
      throw new Error(
        'El inventario del club está procesando otra operación simultánea. Reintentá en unos segundos.'
      )
    }

    try {
      return await task()
    } finally {
      await releaseDistributedLock(redisKey, ownerToken)
    }
  } finally {
    releaseLock!()
    if (tenantStockLocks.get(cleanId) === currentLock) {
      tenantStockLocks.delete(cleanId)
    }
  }
}
