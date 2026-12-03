import type { MetadataRoute } from 'next'

export default function robots(): MetadataRoute.Robots {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://www.cancharclub.com.ar'

  return {
    rules: [
      {
        userAgent: '*',
        allow: [
          '/',
          '/sumar-club',
          '/club/',
          '/torneo/',
          '/partido/',
          '/terminos',
          '/privacidad',
          '/arrepentimiento',
          '/api/availability',
          '/llms.txt',
        ],
        disallow: [
          '/dashboard/',
          '/superadmin/',
          '/auth/',
          '/onboarding/',
          '/billing/',
          '/mis-reservas',
          '/reserva/',
          '/totem/',
          '/login',
          '/registro',
          '/api/',
          '/_next/',
        ],
      },
      // Reglas específicas para rastreadores de motores de búsqueda con IA
      {
        userAgent: ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', 'Applebot-Extended'],
        allow: [
          '/',
          '/sumar-club',
          '/club/',
          '/torneo/',
          '/partido/',
          '/terminos',
          '/privacidad',
          '/arrepentimiento',
          '/llms.txt',
        ],
        disallow: [
          '/dashboard/',
          '/superadmin/',
          '/auth/',
          '/onboarding/',
          '/billing/',
          '/mis-reservas',
          '/reserva/',
          '/totem/',
          '/login',
          '/registro',
          '/api/',
        ],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
    host: baseUrl,
  }
}
