// src/config/site.ts
// ==============================================================================
// CONFIGURACIÓN CENTRALIZADA DEL SITIO Y BRANDING — CANCHARCLUB
// Dominio web oficial: cancharclub.com.ar
// ==============================================================================

export const siteConfig = {
  name: 'Canchar Club',
  shortName: 'Canchar',
  tagline: 'Tu predio bajo control',
  description: 'Plataforma de gestión integral y reservas online para complejos deportivos.',
  domain: 'cancharclub.com.ar',
  url: process.env.NEXT_PUBLIC_APP_URL || 'https://www.cancharclub.com.ar',
  ogImage: 'https://www.cancharclub.com.ar/og-cancharclub.jpg',
  supportEmail: 'soporte@cancharclub.com.ar',
  supportPhone: '+54 9 381 600-1122',
  statementDescriptor: 'CANCHARCLUB',

  legal: {
    companyName: 'CancharClub',
    cuit: process.env.NEXT_PUBLIC_COMPANY_CUIT || 'En trámite / Consultar soporte fiscal',
    jurisdiction: 'San Miguel de Tucumán, República Argentina',
    dpoEmail: 'soporte@cancharclub.com.ar',
    defensaConsumidorUrl: 'https://www.argentina.gob.ar/produccion/defensadelconsumidor/formulario',
  },

  // Enlaces de contacto y canales de atención
  links: {
    whatsapp: 'https://api.whatsapp.com/send/?phone=5493816001122',
    whatsappSupport: (customMessage?: string) => {
      const base = 'https://api.whatsapp.com/send/?phone=5493816001122'
      if (!customMessage) return base
      return `${base}&text=${encodeURIComponent(customMessage)}`
    },
    instagram: 'https://instagram.com/cancharclub',
    twitter: 'https://x.com/cancharclub',
    github: 'https://github.com/cancharclub',
  },

  // Datos bancarios para liquidación de abonos SaaS
  billing: {
    aliasCbu: 'cancharclub.mp',
    cbuNumber: '0000003100012345678901',
    accountHolder: 'CancharClub',
  },

  // Navegación principal del portal
  mainNav: [
    {
      title: 'Inicio',
      href: '/',
    },
    {
      title: 'Portal de Reservas',
      href: '/club/elite-1244',
    },
    {
      title: 'Panel Administrativo',
      href: '/dashboard',
    },
    {
      title: 'Planes SaaS',
      href: '/dashboard/plan',
    },
  ],
} as const

export type SiteConfig = typeof siteConfig
