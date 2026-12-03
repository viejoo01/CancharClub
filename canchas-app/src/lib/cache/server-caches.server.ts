import 'server-only'

// Cache compartido para invalidación entre Booking / Cantina / Cuenta Corriente / Webhooks
// sin exportar funciones de invalidación públicas en archivos 'use server'.

const calendarBookingsCache = new Map<string, { data: unknown; expiresAt: number }>()
const dailyCashReportCache = new Map<string, { report: unknown; expiresAt: number }>()

export function getCachedCalendarBookings<T>(cacheKey: string): T | null {
  const cached = calendarBookingsCache.get(cacheKey)
  if (cached && Date.now() < cached.expiresAt) {
    return cached.data as T
  }
  return null
}

export function setCachedCalendarBookings<T>(cacheKey: string, data: T, ttlMs = 20000): void {
  calendarBookingsCache.set(cacheKey, { data, expiresAt: Date.now() + ttlMs })
}

export function invalidateCalendarBookingsCache(tenantId?: string | null, dateIso?: string | null): void {
  if (!tenantId) {
    calendarBookingsCache.clear()
    return
  }
  if (dateIso) {
    calendarBookingsCache.delete(`${tenantId}_${dateIso}`)
  } else {
    for (const key of calendarBookingsCache.keys()) {
      if (key.startsWith(`${tenantId}_`)) {
        calendarBookingsCache.delete(key)
      }
    }
  }
}

export function getCachedDailyCashReport<T>(cacheKey: string): T | null {
  const cached = dailyCashReportCache.get(cacheKey)
  if (cached && Date.now() < cached.expiresAt) {
    return cached.report as T
  }
  return null
}

export function setCachedDailyCashReport<T>(cacheKey: string, report: T, ttlMs = 30000): void {
  dailyCashReportCache.set(cacheKey, { report, expiresAt: Date.now() + ttlMs })
}

export function invalidateDailyCashReportCache(tenantId?: string | null, date?: string | null): void {
  if (tenantId && date) {
    dailyCashReportCache.delete(`${tenantId}_${date}`)
  } else if (tenantId) {
    for (const key of dailyCashReportCache.keys()) {
      if (key.startsWith(`${tenantId}_`)) {
        dailyCashReportCache.delete(key)
      }
    }
  } else {
    dailyCashReportCache.clear()
  }
}
