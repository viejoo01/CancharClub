import 'server-only'

import { createServiceClient } from '@/lib/supabase/server'
import { createHmac, randomBytes, timingSafeEqual } from 'crypto'
import { encryptSecretToken, decryptSecretToken } from '@/lib/crypto/token-cipher.server'

function resolveOAuthStateSecret(): string | null {
  const secret = process.env.MP_OAUTH_STATE_SECRET || process.env.SUPERADMIN_SESSION_SECRET
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      return null
    }
    return 'dev-local-mp-oauth-state-secret'
  }
  return secret
}

/**
 * Genera un token HMAC criptográfico para el parámetro state de OAuth.
 * Incluye tenantId, timestamp y nonce para prevenir ataques CSRF y fijación de sesión.
 */
export async function generateMpOAuthState(tenantId: string): Promise<string> {
  const secret = resolveOAuthStateSecret()
  if (!secret) {
    throw new Error('Configuración de seguridad incompleta: falta MP_OAUTH_STATE_SECRET o SUPERADMIN_SESSION_SECRET.')
  }
  const timestamp = Date.now().toString()
  const nonce = randomBytes(16).toString('hex')
  const payload = `${tenantId}:${timestamp}:${nonce}`
  const signature = createHmac('sha256', secret).update(payload).digest('hex')
  return Buffer.from(`${payload}:${signature}`).toString('base64url')
}

/**
 * Valida criptográficamente el parámetro state retornado por el flujo OAuth de Mercado Pago.
 */
export async function verifyMpOAuthState(state: string): Promise<{ valid: boolean; tenantId?: string }> {
  try {
    const secret = resolveOAuthStateSecret()
    if (!secret) {
      return { valid: false }
    }
    const decoded = Buffer.from(state, 'base64url').toString('utf-8')
    const parts = decoded.split(':')
    if (parts.length < 4) return { valid: false }
    const signature = parts.pop()!
    const [tenantId, timestampStr, nonce] = parts
    const timestamp = parseInt(timestampStr, 10)

    // 15 minutos de ventana de validez para el flujo OAuth
    if (isNaN(timestamp) || Date.now() - timestamp > 15 * 60 * 1000 || Date.now() - timestamp < -60000) {
      return { valid: false }
    }

    const payload = `${tenantId}:${timestampStr}:${nonce}`
    const expected = createHmac('sha256', secret).update(payload).digest('hex')
    const sigBuf = Buffer.from(signature, 'hex')
    const expBuf = Buffer.from(expected, 'hex')
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      return { valid: false }
    }

    return { valid: true, tenantId }
  } catch {
    return { valid: false }
  }
}

/**
 * Renueva el access_token de Mercado Pago para un club utilizando su mp_refresh_token.
 * Previene la caída por expiración a los 180 días.
 */
export async function refreshTenantMpToken(tenantId: string): Promise<string | null> {
  try {
    const supabase = await createServiceClient()
    const { data: tenant } = await supabase
      .from('tenants')
      .select('id, mp_access_token, mp_refresh_token')
      .eq('id', tenantId)
      .maybeSingle()

    if (!tenant?.mp_refresh_token) {
      return decryptSecretToken(tenant?.mp_access_token)
    }

    const plainRefreshToken = decryptSecretToken(tenant.mp_refresh_token)
    if (!plainRefreshToken) {
      return decryptSecretToken(tenant?.mp_access_token)
    }

    const clientId = process.env.MP_CLIENT_ID
    const clientSecret = process.env.MP_CLIENT_SECRET

    if (!clientId || !clientSecret) {
      return decryptSecretToken(tenant.mp_access_token)
    }

    const response = await fetch('https://api.mercadopago.com/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_secret: clientSecret,
        client_id: clientId,
        grant_type: 'refresh_token',
        refresh_token: plainRefreshToken,
      }),
    })

    const data = await response.json()
    if (response.ok && data.access_token) {
      const nextRefreshPlain = data.refresh_token || plainRefreshToken
      await supabase
        .from('tenants')
        .update({
          mp_access_token: encryptSecretToken(data.access_token),
          mp_refresh_token: nextRefreshPlain ? encryptSecretToken(nextRefreshPlain) : null,
          mp_connected_at: new Date().toISOString(),
        })
        .eq('id', tenantId)

      return data.access_token
    } else {
      console.warn('[refreshTenantMpToken] Error de renovación en Mercado Pago:', data)
      return decryptSecretToken(tenant.mp_access_token)
    }
  } catch (err) {
    console.error('[refreshTenantMpToken] Error inesperado:', err)
    return null
  }
}

/**
 * Obtiene el access_token del club, renovándolo de forma transparente si tiene más de 150 días de antigüedad
 * para evitar que falle a los 180 días.
 */
export async function getOrRefreshTenantMpToken(tenantId: string): Promise<string | null> {
  try {
    const supabase = await createServiceClient()
    const { data: tenant } = await supabase
      .from('tenants')
      .select('id, mp_access_token, mp_refresh_token, mp_connected_at')
      .eq('id', tenantId)
      .maybeSingle()

    const plainToken = decryptSecretToken(tenant?.mp_access_token)
    if (!plainToken) return null

    // Si es un token de prueba/simulado, no requiere refresh
    if (plainToken.startsWith('TEST-') || plainToken.startsWith('sim_')) {
      return plainToken
    }

    // Verificar antigüedad del token: si tiene más de 150 días (12.960.000.000 ms), renovar preventivamente
    const connectedAtMs = tenant?.mp_connected_at ? new Date(tenant.mp_connected_at).getTime() : 0
    const ageMs = Date.now() - connectedAtMs
    const MS_150_DAYS = 150 * 24 * 60 * 60 * 1000

    if (tenant?.mp_refresh_token && (connectedAtMs === 0 || ageMs > MS_150_DAYS)) {
      const refreshed = await refreshTenantMpToken(tenantId)
      if (refreshed) return refreshed
    }

    return plainToken
  } catch (err) {
    console.error('[getOrRefreshTenantMpToken] Error:', err)
    return null
  }
}
