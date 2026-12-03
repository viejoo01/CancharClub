'use server'

import { createServiceClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { resolveEffectiveTenantId, assertTenantAdmin, assertTenantMember } from '@/lib/auth-security'

export interface DynamicPricingConfig {
  enable_last_minute: boolean
  last_minute_discount_pct: number // ej: 25%
  last_minute_hours_threshold: number // ej: dentro de las 3 hs antes del turno
  enable_happy_hour: boolean
  happy_hour_discount_pct: number // ej: 20%
  happy_hour_from: string // "13:00"
  happy_hour_to: string // "17:00"
  enable_peak_surge: boolean
  peak_surge_pct: number // ej: +15%
}

export interface OccupancyInsight {
  timeSlot: string
  occupancyRate: number
  avgBookingsPerWeek: number
  recommendationType: 'INCREASE_PRICE' | 'DISCOUNT_PROMO' | 'OPTIMAL'
  suggestedAction: string
  estimatedRevenueImpact: string
}

export async function getDynamicPricingSettings(tenantId?: string): Promise<DynamicPricingConfig> {
  const defaultConfig: DynamicPricingConfig = {
    enable_last_minute: false,
    last_minute_discount_pct: 20,
    last_minute_hours_threshold: 3,
    enable_happy_hour: false,
    happy_hour_discount_pct: 20,
    happy_hour_from: '12:00',
    happy_hour_to: '17:00',
    enable_peak_surge: false,
    peak_surge_pct: 15,
  }

  try {
    const targetTenantId = await resolveEffectiveTenantId(tenantId)
    if (!targetTenantId) return defaultConfig

    const supabase = await createServiceClient()
    const { data: tenant } = await supabase
      .from('tenants')
      .select('description')
      .eq('id', targetTenantId)
      .maybeSingle()

    if (tenant?.description) {
      try {
        const meta = JSON.parse(tenant.description)
        if (meta?.dynamic_pricing) {
          return {
            ...defaultConfig,
            ...meta.dynamic_pricing,
          }
        }
      } catch {}
    }
  } catch (err) {
    console.warn('[getDynamicPricingSettings] Error reading settings:', err)
  }

  return defaultConfig
}

export async function saveDynamicPricingSettings(
  tenantId?: string | null,
  config?: DynamicPricingConfig
): Promise<{ success: boolean; error?: string }> {
  try {
    const targetTenantId = await resolveEffectiveTenantId(tenantId)
    if (!targetTenantId) {
      return { success: false, error: 'No se pudo identificar el club' }
    }

    // Protección antifraude: Solo el dueño del club puede configurar tarifas dinámicas
    const auth = await assertTenantAdmin(targetTenantId)
    if (!auth.authorized) {
      return {
        success: false,
        error: auth.error || 'Solo el dueño del club tiene permisos para configurar tarifas dinámicas.',
      }
    }

    if (!config) {
      return { success: false, error: 'No se recibieron datos de configuración' }
    }

    const supabase = await createServiceClient()
    const { data: tenant } = await supabase
      .from('tenants')
      .select('description')
      .eq('id', targetTenantId)
      .maybeSingle()

    let meta: Record<string, unknown> = {}
    if (tenant?.description) {
      try {
        meta = JSON.parse(tenant.description)
      } catch {
        meta = { raw_notes: tenant.description }
      }
    }

    meta.dynamic_pricing = config

    const { error } = await supabase
      .from('tenants')
      .update({
        description: JSON.stringify(meta),
        updated_at: new Date().toISOString(),
      })
      .eq('id', targetTenantId)

    if (error) {
      console.error('[saveDynamicPricingSettings] DB Error:', error)
      return { success: false, error: error.message }
    }

    revalidatePath('/dashboard/precios')
    revalidatePath('/dashboard')
    revalidatePath('/club/[slug]', 'page')
    return { success: true }
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Error al guardar configuración dinámica' }
  }
}

function extractArgentinaStartHour(bookedAtRange: string | null | undefined): number | null {
  if (!bookedAtRange || typeof bookedAtRange !== 'string') return null
  const match = bookedAtRange.match(/\["?([^",]+)"?,/)
  if (!match?.[1]) return null
  const rawIso = match[1].replace(' ', 'T').replace(/\+00$/, 'Z')
  const dt = new Date(rawIso)
  if (isNaN(dt.getTime())) return null

  const hourStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Argentina/Buenos_Aires',
    hour: '2-digit',
    hour12: false,
  }).format(dt)
  const hour = parseInt(hourStr, 10)
  return isNaN(hour) ? null : hour % 24
}

export async function getOccupancyInsights(tenantIdParam?: string): Promise<OccupancyInsight[]> {
  try {
    const targetTenantId = await resolveEffectiveTenantId(tenantIdParam)
    if (!targetTenantId) return []

    const auth = await assertTenantMember(targetTenantId)
    if (!auth.authorized) return []

    const supabase = await createServiceClient()
    const twentyEightDaysAgoIso = new Date(Date.now() - 28 * 86_400_000).toISOString()

    const [{ count: activeCourtsRaw }, { data: bookings }] = await Promise.all([
      supabase
        .from('courts')
        .select('id', { count: 'exact', head: true })
        .eq('tenant_id', targetTenantId)
        .eq('is_active', true),
      supabase
        .from('bookings')
        .select('id, booked_at, price_total_cents, status')
        .eq('tenant_id', targetTenantId)
        .neq('status', 'cancelled')
        .gte('created_at', twentyEightDaysAgoIso)
        .limit(2000),
    ])

    const activeCourts = Math.max(1, activeCourtsRaw || 1)
    const rows = bookings || []
    const totalBookings = rows.length

    const bands: Array<{
      key: 'morning' | 'valley' | 'prime' | 'late'
      label: string
      slotsPerDay: number
      match: (h: number) => boolean
    }> = [
      {
        key: 'morning',
        label: 'Mañana (08:00 - 12:00)',
        slotsPerDay: 4,
        match: (h) => h >= 7 && h < 12,
      },
      {
        key: 'valley',
        label: 'Siesta / Valle (12:00 - 17:00)',
        slotsPerDay: 5,
        match: (h) => h >= 12 && h < 18,
      },
      {
        key: 'prime',
        label: 'Prime Nocturno (18:00 - 23:00)',
        slotsPerDay: 5,
        match: (h) => h >= 18 && h < 23,
      },
      {
        key: 'late',
        label: 'Trasnoche (23:00 - 01:00)',
        slotsPerDay: 2,
        match: (h) => h >= 23 || h < 2,
      },
    ]

    const counts: Record<string, { count: number; revenueCents: number }> = {
      morning: { count: 0, revenueCents: 0 },
      valley: { count: 0, revenueCents: 0 },
      prime: { count: 0, revenueCents: 0 },
      late: { count: 0, revenueCents: 0 },
    }

    let globalRevenueCents = 0
    for (const b of rows) {
      const hour = extractArgentinaStartHour(b.booked_at as string | null)
      const priceCents = Number(b.price_total_cents) || 0
      globalRevenueCents += priceCents
      if (hour === null) continue

      const band = bands.find((item) => item.match(hour))
      if (band) {
        counts[band.key].count += 1
        counts[band.key].revenueCents += priceCents
      }
    }

    const globalAvgTicketArs =
      totalBookings > 0 && globalRevenueCents > 0
        ? Math.round(globalRevenueCents / totalBookings / 100)
        : 25000

    return bands.map((band) => {
      const bucket = counts[band.key]
      const capacity = activeCourts * band.slotsPerDay * 28
      const occupancyRate = capacity > 0 ? Math.min(100, Math.round((bucket.count / capacity) * 100)) : 0
      const avgBookingsPerWeek = Math.round((bucket.count / 4) * 10) / 10
      const bandTicketArs =
        bucket.count > 0 && bucket.revenueCents > 0
          ? Math.round(bucket.revenueCents / bucket.count / 100)
          : globalAvgTicketArs

      if (totalBookings < 5) {
        return {
          timeSlot: band.label,
          occupancyRate,
          avgBookingsPerWeek,
          recommendationType: 'OPTIMAL',
          suggestedAction:
            totalBookings === 0
              ? 'Todavía no hay reservas registradas en los últimos 28 días para recomendar ajustes de tarifa.'
              : `Historial inicial (${totalBookings} reservas). Seguí operando para habilitar recomendaciones automáticas.`,
          estimatedRevenueImpact: 'Sin historial suficiente',
        }
      }

      if (occupancyRate >= 80) {
        const monthlyRevenueBand = bucket.count * bandTicketArs
        const extraImpact = Math.round(monthlyRevenueBand * 0.12)
        return {
          timeSlot: band.label,
          occupancyRate,
          avgBookingsPerWeek,
          recommendationType: 'INCREASE_PRICE',
          suggestedAction:
            'Demanda alta sostenida. Podés aplicar recargo del 10% al 15% en hora pico o exigir mayor porcentaje de seña.',
          estimatedRevenueImpact: extraImpact > 0 ? `+$${extraImpact.toLocaleString('es-AR')} / mes` : 'Estable',
        }
      }

      if (occupancyRate < 35) {
        const idleSlots = Math.max(0, capacity - bucket.count)
        const recoverableSlots = Math.round(idleSlots * 0.15)
        const extraImpact = Math.round(recoverableSlots * bandTicketArs * 0.8)
        return {
          timeSlot: band.label,
          occupancyRate,
          avgBookingsPerWeek,
          recommendationType: 'DISCOUNT_PROMO',
          suggestedAction:
            'Franja con baja ocupación. Activá Happy Hour (-20%) o cupones promocionales para captar turnos ociosos.',
          estimatedRevenueImpact: extraImpact > 0 ? `+$${extraImpact.toLocaleString('es-AR')} / mes` : 'Potencial de crecimiento',
        }
      }

      return {
        timeSlot: band.label,
        occupancyRate,
        avgBookingsPerWeek,
        recommendationType: 'OPTIMAL',
        suggestedAction: 'Ocupación saludable y equilibrada respecto a la capacidad instalada de tus canchas.',
        estimatedRevenueImpact: 'Estable',
      }
    })
  } catch {
    return []
  }
}
