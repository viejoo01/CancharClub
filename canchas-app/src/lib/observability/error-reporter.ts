export interface ParsedSentryDsn {
  storeUrl: string
  publicKey: string
}

/**
 * Parsea un DSN estándar de Sentry (`https://<publicKey>@<host>/<projectId>`)
 * hacia su endpoint REST `/api/<projectId>/store/` sin dependencias nativas.
 */
export function parseSentryDsn(dsn?: string | null): ParsedSentryDsn | null {
  if (!dsn || typeof dsn !== 'string') return null
  const trimmed = dsn.trim()
  if (!trimmed) return null

  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    const publicKey = url.username
    const projectId = url.pathname.replace(/^\/+/, '').split('/')[0]
    if (!publicKey || !projectId) return null

    const storeUrl = `${url.protocol}//${url.host}/api/${projectId}/store/`
    return { storeUrl, publicKey }
  } catch {
    return null
  }
}

export interface ReportErrorContext {
  area: string
  level?: 'error' | 'warning' | 'fatal'
  extra?: Record<string, unknown>
}

/**
 * Registra errores estructurados en consola y los reporta opcionalmente a Sentry
 * cuando `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` está configurada en producción.
 */
export async function reportError(
  error: unknown,
  context: ReportErrorContext
): Promise<void> {
  const errMessage =
    error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error'
  const errStack = error instanceof Error ? error.stack : undefined
  const level = context.level || 'error'

  console.error(
    JSON.stringify({
      source: 'cancharclub.observability',
      level,
      area: context.area,
      message: errMessage,
      extra: context.extra || {},
      timestamp: new Date().toISOString(),
    })
  )

  const dsn = process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN
  if (!dsn || process.env.NODE_ENV !== 'production') {
    return
  }

  const parsed = parseSentryDsn(dsn)
  if (!parsed) return

  try {
    await fetch(parsed.storeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=cancharclub/1.0`,
      },
      body: JSON.stringify({
        event_id: crypto.randomUUID().replace(/-/g, ''),
        timestamp: new Date().toISOString(),
        level,
        platform: 'javascript',
        logger: context.area,
        message: errMessage,
        extra: {
          ...context.extra,
          stack: errStack,
        },
        environment: process.env.NODE_ENV,
      }),
      signal: AbortSignal.timeout(3000),
    })
  } catch {
    // Observabilidad nunca debe lanzar ni bloquear la ruta principal
  }
}
