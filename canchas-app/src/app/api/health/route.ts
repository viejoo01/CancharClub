// src/app/api/health/route.ts
// Health check y Keep-Alive para mantener despierta la base de datos Supabase
// Previene el auto-pausado del plan Free de Supabase tras 7 días de inactividad.

import { createServiceClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET() {
  const startTime = Date.now()
  const isProd = process.env.NODE_ENV === 'production'
  const noStoreHeaders = {
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  }

  try {
    const supabase = await createServiceClient()

    // 1. Consulta liviana sin lectura de filas para mantener despierta la BD Supabase
    const { count, error } = await supabase
      .from('tenants')
      .select('id', { count: 'exact', head: true })

    const latencyMs = Date.now() - startTime

    if (error) {
      console.error('[HealthCheck] Error al consultar Supabase:', error.message)
      return NextResponse.json(
        {
          status: 'degraded',
          database: 'error',
          error: isProd ? 'Database health check failed' : error.message,
          latencyMs,
          timestamp: new Date().toISOString(),
        },
        { status: 503, headers: noStoreHeaders }
      )
    }

    return NextResponse.json(
      {
        status: 'healthy',
        database: 'awake',
        tenantsFound: count ?? 0,
        latencyMs,
        environment: process.env.NODE_ENV || 'production',
        timestamp: new Date().toISOString(),
      },
      {
        status: 200,
        headers: noStoreHeaders,
      }
    )
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown health error'
    console.error('[HealthCheck] Excepción no controlada:', message)

    return NextResponse.json(
      {
        status: 'unhealthy',
        database: 'unreachable',
        error: isProd ? 'Internal health check error' : message,
        latencyMs: Date.now() - startTime,
        timestamp: new Date().toISOString(),
      },
      { status: 500, headers: noStoreHeaders }
    )
  }
}
