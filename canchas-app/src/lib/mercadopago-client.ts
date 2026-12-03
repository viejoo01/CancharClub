export interface MercadoPagoInstance {
  createCardToken: (params: {
    cardNumber: string
    cardholderName: string
    cardExpirationMonth: string
    cardExpirationYear: string
    securityCode: string
    identificationType: string
    identificationNumber: string
  }) => Promise<{ id?: string; status?: string }>
}

declare global {
  interface Window {
    MercadoPago?: new (publicKey: string) => MercadoPagoInstance
  }
}

export interface TokenizeCardParams {
  cardNumber: string
  cardholderName: string
  cardExpiration: string // 'MM/AA'
  securityCode: string
  identificationNumber: string
}

const MP_SDK_SRC = 'https://sdk.mercadopago.com/js/v2'

/**
 * Garantiza que el SDK v2 oficial de Mercado Pago esté cargado en window antes de tokenizar.
 * Evita race conditions si el usuario envía el formulario antes de que termine el lazy load.
 */
export async function ensureMercadoPagoSdkLoaded(timeoutMs = 10000): Promise<boolean> {
  if (typeof window === 'undefined') return false
  if (window.MercadoPago) return true

  return new Promise<boolean>((resolve) => {
    const start = Date.now()
    let settled = false

    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      resolve(ok)
    }

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${MP_SDK_SRC}"]`
    )

    if (!existingScript) {
      const script = document.createElement('script')
      script.src = MP_SDK_SRC
      script.async = true
      script.onload = () => finish(Boolean(window.MercadoPago))
      script.onerror = () => finish(false)
      document.head.appendChild(script)
    }

    const interval = window.setInterval(() => {
      if (window.MercadoPago) {
        window.clearInterval(interval)
        finish(true)
      } else if (Date.now() - start >= timeoutMs) {
        window.clearInterval(interval)
        finish(false)
      }
    }, 100)
  })
}

/**
 * Tokeniza una tarjeta directamente en el navegador del cliente contra la API de Mercado Pago MLA
 * evitando que los números completos de tarjeta y el CVV viajen a los servidores de CancharClub (PCI-DSS SAQ A-EP).
 */
export async function tokenizeCardWithMercadoPagoClient(
  params: TokenizeCardParams
): Promise<{ success: boolean; token?: string; error?: string }> {
  const publicKey = process.env.NEXT_PUBLIC_MP_PUBLIC_KEY
  if (!publicKey) {
    return { success: false, error: 'NEXT_PUBLIC_MP_PUBLIC_KEY no configurada' }
  }

  if (typeof window === 'undefined') {
    return { success: false, error: 'La tokenización de tarjeta requiere un navegador activo' }
  }

  const sdkReady = await ensureMercadoPagoSdkLoaded()
  if (!sdkReady || !window.MercadoPago) {
    return { success: false, error: 'No se pudo cargar el SDK de Mercado Pago v2 en el navegador' }
  }

  try {
    const mp = new window.MercadoPago(publicKey)
    const [month, yearRaw] = params.cardExpiration.split('/')
    if (!month || !yearRaw) {
      return { success: false, error: 'Formato de fecha de vencimiento inválido' }
    }

    const fullYear = yearRaw.length === 2 ? `20${yearRaw}` : yearRaw

    const cardToken = await mp.createCardToken({
      cardNumber: params.cardNumber.replace(/\D/g, ''),
      cardholderName: params.cardholderName.trim().toUpperCase(),
      cardExpirationMonth: month.padStart(2, '0'),
      cardExpirationYear: fullYear,
      securityCode: params.securityCode.trim(),
      identificationType: 'DNI',
      identificationNumber: params.identificationNumber.replace(/\D/g, ''),
    })

    if (cardToken && cardToken.id) {
      return { success: true, token: cardToken.id }
    }

    return { success: false, error: 'Mercado Pago no retornó un token de tarjeta válido' }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    console.warn('[MercadoPagoClient] Error al tokenizar tarjeta en el navegador:', message)
    return { success: false, error: message }
  }
}

