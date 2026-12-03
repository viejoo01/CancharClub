import 'server-only'
import crypto from 'node:crypto'

export interface VerifyWebhookSignatureParams {
  xSignature: string | null | undefined
  xRequestId: string | null | undefined
  dataId: string | number | null | undefined
  secret: string
  nowMs?: number
}

const MAX_WEBHOOK_AGE_MS = 24 * 60 * 60 * 1000

/**
 * Verificación criptográfica HMAC-SHA256 oficial de webhooks de Mercado Pago:
 * Manifiesto firmado: `id:${dataId.toLowerCase()};request-id:${xRequestId};ts:${ts};`
 * con escudo anti-replay (<= 24 horas) y comparación constant-time.
 */
export function verifyMercadoPagoWebhookSignature({
  xSignature,
  xRequestId,
  dataId,
  secret,
  nowMs,
}: VerifyWebhookSignatureParams): boolean {
  try {
    if (!xSignature || !xRequestId || !secret || dataId === null || dataId === undefined) {
      return false
    }

    const normalizedId = String(dataId).trim().toLowerCase()
    if (!normalizedId) {
      return false
    }

    const parts = xSignature.split(',').map((p) => p.trim())
    const tsEntry = parts.find((p) => p.startsWith('ts='))
    const v1Entry = parts.find((p) => p.startsWith('v1='))

    if (!tsEntry || !v1Entry) {
      return false
    }

    const ts = tsEntry.slice(3).trim()
    const v1 = v1Entry.slice(3).trim()
    if (!ts || !v1) {
      return false
    }

    const tsNumber = parseInt(ts, 10)
    const tsMs = ts.length === 10 ? tsNumber * 1000 : tsNumber
    const currentMs = nowMs ?? Date.now()
    if (isNaN(tsNumber) || Math.abs(currentMs - tsMs) > MAX_WEBHOOK_AGE_MS) {
      return false
    }

    const manifest = `id:${normalizedId};request-id:${xRequestId};ts:${ts};`
    const expectedHmac = crypto
      .createHmac('sha256', secret)
      .update(manifest)
      .digest('hex')

    const v1Buf = Buffer.from(v1, 'utf8')
    const expectedBuf = Buffer.from(expectedHmac, 'utf8')
    if (v1Buf.length !== expectedBuf.length) {
      return false
    }

    return crypto.timingSafeEqual(v1Buf, expectedBuf)
  } catch {
    return false
  }
}

/**
 * Detecta exclusivamente el ping de prueba enviado desde el panel de desarrolladores de Mercado Pago (ID 123456).
 * NUNCA trata el application_id real de la plataforma como simulación.
 */
export function isMercadoPagoPingSimulation(
  notification: {
    id?: string | number
    action?: string
    date?: string
    data?: { id?: string | number }
  },
  rawBody: string,
  queryId?: string | null
): boolean {
  const dataIdStr = notification.data?.id !== undefined ? String(notification.data.id) : ''
  const rootIdStr = notification.id !== undefined ? String(notification.id) : ''

  return (
    dataIdStr === '123456' ||
    rootIdStr === '123456' ||
    queryId === '123456' ||
    notification.date === '2021-11-01T02:02:02Z' ||
    (Boolean(rawBody) &&
      rawBody.includes('"123456"') &&
      (notification.action === 'updated' || notification.action === 'created'))
  )
}
