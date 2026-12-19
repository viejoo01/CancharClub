// src/config/clubs-catalog.ts
// ==============================================================================
// CATÁLOGO CENTRALIZADO DE CLUBES Y DISPONIBILIDAD — CANCHARCLUB
// ==============================================================================

import { DEFAULT_CLUB_SCHEDULE, type ClubScheduleConfig } from '@/lib/time-slots'
import { getArgentinaTodayIso, parseArgentinaDate } from '@/lib/utils'
import type { ClubExtraItem, AerialComplexLayout } from '@/lib/aerial-map-utils'

export type SportCategory = 'PADEL' | 'FUTBOL' | 'TENIS' | 'BASQUET'

/**
 * Normaliza cualquier variante de deporte a una de las categorías públicas de la plataforma
 */
export function normalizeToSportCategory(sport?: string | null): SportCategory {
  if (!sport) return 'PADEL'
  const s = sport.toUpperCase().trim().replace(/[\s_-]/g, '')
  if (s.includes('FUTBOL') || s.includes('SOCCER') || s.includes('F5') || s.includes('F7') || s.includes('F11') || s.includes('FUT')) {
    return 'FUTBOL'
  }
  if (s.includes('TENIS') || s.includes('TENNIS')) {
    return 'TENIS'
  }
  if (s.includes('BASQUET') || s.includes('BASKET')) {
    return 'BASQUET'
  }
  return 'PADEL'
}

export interface CourtDefinition {
  id: string
  name: string
  sport: SportCategory
  specificSport?: string
  features: string[]
  pricePerHour: number
  depositPercentage: number // e.g. 0.5 for 50%
  slotDurationMinutes?: number
  createdAt?: string | null
}

export interface PriceRuleDefinition {
  id: string
  courtId?: string | null
  name: string
  dayOfWeek: number[]
  timeFrom: string
  timeTo: string
  priceArs: number
  depositPct: number
}

export interface ClubBankDetails {
  bankName: string
  accountHolder: string
  alias: string
  cbu: string
  cuit?: string
}

export interface ClubSocialLinks {
  instagram?: string
  facebook?: string
  tiktok?: string
}

export interface ClubServicesConfig {
  parking?: boolean           // Estacionamiento para jugadores/socios
  cantina?: boolean           // Cantina, buffet, bar y cafetería
  showers?: boolean           // Duchas y vestuarios
  cameras?: boolean           // Cámaras para ver partidos en vivo o grabar jugadas
  lighting?: boolean          // Iluminación LED profesional
  indoor?: boolean            // Canchas techadas / cubiertas
  grill?: boolean             // Parrilla / Quincho para tercer tiempo
  wifi?: boolean              // Wi-Fi libre de alta velocidad
  equipment_rental?: boolean  // Alquiler de paletas o pelotas
}

export interface ClubLocationConfig {
  address?: string
  city?: string
  province?: string
  reference?: string
  google_maps_url?: string
}

export interface ClubServicesAndLocationData {
  services: ClubServicesConfig
  location: ClubLocationConfig
}

/**
 * Extrae la URL limpia de Google Maps Embed si el usuario pegó la etiqueta iframe completa o una URL directa de embed
 */
export function extractGoogleMapsEmbedUrl(raw?: string | null): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null

  // Si pegaron la etiqueta <iframe> de Google Maps (Compartir -> Insertar un mapa)
  const iframeMatch = trimmed.match(/src=["'](https:\/\/(?:www\.)?google\.com\/maps\/embed[^"']+)["']/i)
  if (iframeMatch && iframeMatch[1]) {
    return iframeMatch[1]
  }

  // Si pegaron directamente la URL de embed
  if (/^https:\/\/(?:www\.)?google\.com\/maps\/embed/i.test(trimmed)) {
    return trimmed
  }

  return null
}

/**
 * Extrae coordenadas de una URL de Google Maps (@lat,lon o ?q=lat,lon o ll=lat,lon)
 */
export function extractCoordsFromGoogleMapsUrl(raw?: string | null): { lat: number; lon: number } | null {
  if (!raw) return null
  const trimmed = raw.trim()

  const atMatch = trimmed.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/)
  if (atMatch) {
    const lat = parseFloat(atMatch[1])
    const lon = parseFloat(atMatch[2])
    if (!isNaN(lat) && !isNaN(lon)) return { lat, lon }
  }

  const pbMatch = trimmed.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/)
  if (pbMatch) {
    const lat = parseFloat(pbMatch[1])
    const lon = parseFloat(pbMatch[2])
    if (!isNaN(lat) && !isNaN(lon)) return { lat, lon }
  }

  const qMatch = trimmed.match(/[?&](?:q|ll)=(-?\d+\.\d+),(-?\d+\.\d+)/)
  if (qMatch) {
    const lat = parseFloat(qMatch[1])
    const lon = parseFloat(qMatch[2])
    if (!isNaN(lat) && !isNaN(lon)) return { lat, lon }
  }

  return null
}

export type GoogleMapType = 'satellite' | 'hybrid' | 'roadmap'

/**
 * Genera una URL de incrustación de Google Maps con vista satelital u ordinaria (compatible con iframe y sin API key obligatoria)
 */
export function buildGoogleMapsEmbedUrl(options: {
  lat?: number
  lon?: number
  query?: string
  mapType?: GoogleMapType
  zoom?: number
}): string {
  const { lat, lon, query, mapType = 'hybrid', zoom } = options
  // Google Maps URL params:
  // t=k: Satélite puro (Keyhole / Satellite imagery)
  // t=h: Satélite híbrido (imágenes satelitales con nombres de calles y rutas superpuestas)
  // t=m: Mapa estándar vectorial / callejero
  const t = mapType === 'roadmap' ? 'm' : mapType === 'satellite' ? 'k' : 'h'
  const z = zoom || (lat !== undefined && lon !== undefined ? 17 : 16)

  if (lat !== undefined && lon !== undefined && !isNaN(lat) && !isNaN(lon)) {
    return `https://maps.google.com/maps?q=${lat},${lon}&t=${t}&z=${z}&output=embed`
  }

  if (query && query.trim()) {
    return `https://maps.google.com/maps?q=${encodeURIComponent(query.trim())}&t=${t}&z=${z}&output=embed`
  }

  return ''
}

/**
 * Genera una URL de incrustación de OpenStreetMap para coordenadas dadas (fallback de respaldo)
 */
export function buildOsmEmbedUrl(lat: number, lon: number, delta = 0.006): string {
  const minLon = (lon - delta).toFixed(6)
  const minLat = (lat - delta / 1.5).toFixed(6)
  const maxLon = (lon + delta).toFixed(6)
  const maxLat = (lat + delta / 1.5).toFixed(6)
  return `https://www.openstreetmap.org/export/embed.html?bbox=${minLon}%2C${minLat}%2C${maxLon}%2C${maxLat}&layer=mapnik&marker=${lat}%2C${lon}`
}

/**
 * Genera la URL para incrustar el mapa interactivo de Google Maps.
 * Prioriza el embed oficial si fue provisto; de lo contrario genera el mapa satelital de Google Maps
 * usando coordenadas exactas o dirección/localidad como fallback directo.
 */
export function getGoogleMapsEmbedUrl(location: {
  address?: string
  city?: string
  province?: string
  google_maps_url?: string
  coords?: { lat: number; lon: number } | null
  mapType?: GoogleMapType
  zoom?: number
}): string {
  // 1. Si hay un embed oficial de Google Maps (Compartir > Insertar un mapa), usarlo directamente
  const officialEmbed = extractGoogleMapsEmbedUrl(location.google_maps_url)
  if (officialEmbed) {
    return officialEmbed
  }

  // 2. Coordenadas provistas o extraídas del enlace de Google Maps
  const coords = location.coords || extractCoordsFromGoogleMapsUrl(location.google_maps_url)
  if (coords) {
    return buildGoogleMapsEmbedUrl({
      lat: coords.lat,
      lon: coords.lon,
      mapType: location.mapType || 'hybrid',
      zoom: location.zoom || 17,
    })
  }

  // 3. Fallback directo a Google Maps satelital por dirección, ciudad o provincia
  const queryParts = [location.address, location.city, location.province || 'Argentina'].filter(Boolean)
  const query = queryParts.join(', ')
  if (query) {
    return buildGoogleMapsEmbedUrl({
      query,
      mapType: location.mapType || 'hybrid',
      zoom: location.zoom || 16,
    })
  }

  return ''
}

/**
 * Genera el enlace de navegación para abrir directamente en Google Maps
 */
export function getGoogleMapsDirectUrl(location: { address?: string; city?: string; province?: string; google_maps_url?: string }): string {
  const coords = extractCoordsFromGoogleMapsUrl(location.google_maps_url)
  if (coords) {
    return `https://www.google.com/maps/search/?api=1&query=${coords.lat},${coords.lon}`
  }

  if (location.google_maps_url && location.google_maps_url.trim()) {
    const raw = location.google_maps_url.trim()
    if (!raw.includes('<iframe') && !raw.includes('/embed')) {
      if (/^https?:\/\//i.test(raw)) return raw
      return `https://${raw}`
    }
  }

  const queryParts = [location.address, location.city, location.province || 'Argentina'].filter(Boolean)
  const query = queryParts.join(', ')
  if (!query) return 'https://maps.google.com'

  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`
}

/**
 * Genera el enlace de navegación para abrir en Waze
 */
export function getWazeDirectUrl(location: { address?: string; city?: string; province?: string; google_maps_url?: string; coords?: { lat: number; lon: number } | null }): string {
  const coords = location.coords || extractCoordsFromGoogleMapsUrl(location.google_maps_url)
  if (coords) {
    return `https://waze.com/ul?ll=${coords.lat},${coords.lon}&navigate=yes`
  }

  const queryParts = [location.address, location.city, location.province || 'Argentina'].filter(Boolean)
  const query = queryParts.join(', ')
  if (!query) return 'https://waze.com'
  return `https://waze.com/ul?q=${encodeURIComponent(query)}`
}

/**
 * Normaliza cualquier entrada de red social (handle, @handle, url corta o completa) a una URL válida
 */
export function normalizeSocialUrl(platform: 'instagram' | 'facebook' | 'tiktok', input?: string | null): string {
  if (!input) return ''
  let val = input.trim()
  if (!val) return ''

  // Si ya tiene protocolo http o https
  if (/^https?:\/\//i.test(val)) {
    return val
  }

  // Si comienza con www.
  if (/^www\./i.test(val)) {
    return `https://${val}`
  }

  // Si comienza con dominio directo
  if (/^(instagram\.com|facebook\.com|tiktok\.com|fb\.com)/i.test(val)) {
    return `https://${val}`
  }

  // Quitar arroba si fue provista
  val = val.replace(/^@+/, '')

  switch (platform) {
    case 'instagram':
      return `https://instagram.com/${val}`
    case 'facebook':
      return `https://facebook.com/${val}`
    case 'tiktok':
      return `https://tiktok.com/@${val}`
  }
}

/**
 * Extrae un nombre de usuario o handle legible para mostrar en badges o píldoras
 */
export function extractSocialHandle(platform: 'instagram' | 'facebook' | 'tiktok', urlOrHandle?: string | null): string {
  if (!urlOrHandle) return ''
  const trimmed = urlOrHandle.trim()
  if (!trimmed) return ''

  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      const parsed = new URL(trimmed)
      const path = parsed.pathname.replace(/^\/+|\/+$/g, '')
      if (platform === 'tiktok') {
        return path ? (path.startsWith('@') ? path : `@${path}`) : ''
      }
      return path ? `@${path}` : ''
    }
  } catch {}

  const clean = trimmed.replace(/^@+/, '')
  return clean ? `@${clean}` : ''
}

export interface ClubData {
  id: string
  name: string
  slug: string
  address: string
  city: string
  province?: string
  exactAddress?: string
  addressReference?: string
  googleMapsUrl?: string
  coords?: { lat: number; lon: number } | null
  phone: string
  whatsappPhone: string
  sports: SportCategory[]
  courtsCount: number
  startingPrice: number
  hasLighting: boolean
  isIndoor: boolean
  hasCantina: boolean
  hasParking: boolean
  hasShowers?: boolean
  hasCameras?: boolean
  hasGrill?: boolean
  hasWifi?: boolean
  hasEquipmentRental?: boolean
  services?: ClubServicesConfig
  rating: number
  reviewsCount: number
  availableToday: boolean
  openHours: string
  courts: CourtDefinition[]
  priceRules?: PriceRuleDefinition[]
  bankDetails?: ClubBankDetails
  paymentMethods?: ('TRANSFER' | 'MERCADOPAGO')[]
  mpConnected?: boolean
  schedule?: ClubScheduleConfig
  subscriptionStatus?: string
  isActive?: boolean
  highlightText?: string
  highlightBadge?: string
  isHighlightActive?: boolean
  socialLinks?: ClubSocialLinks
  extras?: ClubExtraItem[]
  aerialLayout?: AerialComplexLayout | null
  dynamicPricing?: {
    enable_last_minute?: boolean
    last_minute_discount_pct?: number
    last_minute_hours_threshold?: number
    enable_happy_hour?: boolean
    happy_hour_discount_pct?: number
    happy_hour_from?: string
    happy_hour_to?: string
    enable_peak_surge?: boolean
    peak_surge_pct?: number
  }
}

export const CLUBS_DATABASE: ClubData[] = []

export interface GeneratedSlot {
  time: string
  courtId: string
  courtName: string
  courtCreatedAt?: string | null
  sport: SportCategory
  specificSport?: string
  totalPrice: number
  depositPrice: number
  isAvailable: boolean
  features: string[]
}

/**
 * Busca un club por su slug. Si no existe, devuelve una plantilla por defecto con el nombre formateado.
 */
export function getClubBySlug(slug: string): ClubData {
  const normalizedSlug = (slug || '').trim().toLowerCase()
  const found = CLUBS_DATABASE.find(c => c.slug.toLowerCase() === normalizedSlug)
  if (found) return found

  const formattedName = normalizedSlug
    .replace(/-/g, ' ')
    .replace(/\b\w/g, l => l.toUpperCase())

  return {
    id: `club-${normalizedSlug}`,
    name: formattedName || 'Club Deportivo',
    slug: normalizedSlug,
    address: 'Argentina',
    city: 'Argentina',
    phone: '',
    whatsappPhone: '',
    sports: [],
    courtsCount: 0,
    startingPrice: 0,
    hasLighting: false,
    isIndoor: false,
    hasCantina: false,
    hasParking: false,
    hasShowers: false,
    hasCameras: false,
    hasGrill: false,
    hasWifi: false,
    hasEquipmentRental: false,
    services: {
      parking: false,
      cantina: false,
      showers: false,
      cameras: false,
      lighting: false,
      indoor: false,
      grill: false,
      wifi: false,
      equipment_rental: false,
    },
    exactAddress: '',
    addressReference: '',
    googleMapsUrl: '',
    province: 'Argentina',
    rating: 5.0,
    reviewsCount: 0,
    availableToday: true,
    openHours: '08:00 a 00:00 hs',
    courts: [],
    priceRules: []
  }
}

/**
 * Genera la grilla de turnos para un club y deporte dado respetando el horario de apertura, cierre
 * y aplicando las tarifas dinámicas reales según día de la semana y franja horaria.
 */
export function generateClubSlots(
  club: ClubData,
  sport: SportCategory,
  targetDate?: string
): GeneratedSlot[] {
  const targetCategory = normalizeToSportCategory(sport)
  const matchingCourts = club.courts.filter(c => normalizeToSportCategory(c.sport) === targetCategory)
  if (matchingCourts.length === 0) return []

  const opening = club.schedule?.opening_time || DEFAULT_CLUB_SCHEDULE.opening_time
  const closing = club.schedule?.closing_time || DEFAULT_CLUB_SCHEDULE.closing_time

  const [startH, startM] = opening.split(':').map(Number)
  const [endH, endM] = closing.split(':').map(Number)
  const startMins = startH * 60 + (startM || 0)
  let endMins = endH * 60 + (endM || 0)
  if (endMins < startMins) endMins += 24 * 60

  // Determinar día de la semana correspondiente a targetDate (0 = Dom, 1 = Lun, ..., 6 = Sáb)
  let dayOfWeek = new Date().getDay()
  if (targetDate) {
    const parts = targetDate.split('-').map(Number)
    if (parts.length === 3) {
      dayOfWeek = new Date(parts[0], parts[1] - 1, parts[2]).getDay()
    }
  }

  const slots: GeneratedSlot[] = []

  matchingCourts.forEach((court, courtIndex) => {
    const isCourtPadel = normalizeToSportCategory(court.sport) === 'PADEL'
    const duration = court.slotDurationMinutes || (isCourtPadel ? 90 : 60)
    // Si hay más de una cancha y duración 90m, escalonar 30 min la cancha secundaria para flujo parejo
    const courtOffset = (matchingCourts.length > 1 && duration === 90 && courtIndex % 2 === 1) ? 30 : 0
    const courtStart = startMins + courtOffset

    for (let m = courtStart; m <= endMins; m += duration) {
      const totalMinutes = m % (24 * 60)
      const hh = Math.floor(totalMinutes / 60).toString().padStart(2, '0')
      const mm = (totalMinutes % 60).toString().padStart(2, '0')
      const time = `${hh}:${mm}`

      // Calcular precio dinámico según reglas de tarifas configuradas por el club
      let totalPrice = court.pricePerHour
      let depositPct = court.depositPercentage || 0.5

      if (club.priceRules && club.priceRules.length > 0) {
        const slotStartMins = totalMinutes
        const slotEndMins = totalMinutes + duration

        // Filtrar reglas que correspondan a esta cancha (o aplicables a todas) y a este día de la semana (normalizando Domingo 0 y 7)
        const matchingRulesWithOverlap = club.priceRules
          .filter(rule => {
            const matchesCourt = !rule.courtId || rule.courtId === court.id
            const matchesDay =
              !rule.dayOfWeek ||
              rule.dayOfWeek.length === 0 ||
              (Array.isArray(rule.dayOfWeek) &&
                (rule.dayOfWeek.includes(dayOfWeek) ||
                  (dayOfWeek === 0 && rule.dayOfWeek.includes(7)) ||
                  (dayOfWeek === 7 && rule.dayOfWeek.includes(0))))
            return matchesCourt && matchesDay
          })
          .map(rule => {
            const [rfH, rfM] = (rule.timeFrom || '00:00').split(':').map(Number)
            const [rtH, rtM] = (rule.timeTo || '23:59').split(':').map(Number)
            let toM = (rtH || 0) * 60 + (rtM || 0)
            if (toM === 0) toM = 24 * 60
            const fromM = (rfH || 0) * 60 + (rfM || 0)
            const overlapMins = Math.max(0, Math.min(slotEndMins, toM) - Math.max(slotStartMins, fromM))
            return { rule, overlapMins }
          })
          .filter(item => item.overlapMins > 0)
          .sort((a, b) => {
            // Cancha específica primero
            const aCourtSpec = a.rule.courtId === court.id ? 1 : 0
            const bCourtSpec = b.rule.courtId === court.id ? 1 : 0
            if (bCourtSpec !== aCourtSpec) return bCourtSpec - aCourtSpec
            // Mayor tarifa primero (protección suplemento luz nocturna en turnos cross-boundary)
            if (b.rule.priceArs !== a.rule.priceArs) return b.rule.priceArs - a.rule.priceArs
            // Mayor solapamiento
            return b.overlapMins - a.overlapMins
          })

        if (matchingRulesWithOverlap.length > 0) {
          const chosen = matchingRulesWithOverlap[0].rule
          totalPrice = chosen.priceArs
          depositPct = (chosen.depositPct || 50) / 100
        } else {
          // Si no hubo regla para este día, buscar si hay una regla general sin restricción de día para la cancha
          const generalCourtRules = club.priceRules.filter(
            rule => (!rule.courtId || rule.courtId === court.id) && (!rule.dayOfWeek || rule.dayOfWeek.length === 0)
          )
          const fallbackMatches = generalCourtRules
            .map(rule => {
              const [rfH, rfM] = (rule.timeFrom || '00:00').split(':').map(Number)
              const [rtH, rtM] = (rule.timeTo || '23:59').split(':').map(Number)
              let toM = (rtH || 0) * 60 + (rtM || 0)
              if (toM === 0) toM = 24 * 60
              const fromM = (rfH || 0) * 60 + (rfM || 0)
              const overlapMins = Math.max(0, Math.min(slotEndMins, toM) - Math.max(slotStartMins, fromM))
              return { rule, overlapMins }
            })
            .filter(item => item.overlapMins > 0)
            .sort((a, b) => b.rule.priceArs - a.rule.priceArs)

          if (fallbackMatches.length > 0) {
            totalPrice = fallbackMatches[0].rule.priceArs
            depositPct = (fallbackMatches[0].rule.depositPct || 50) / 100
          }
          // Si no hay reglas generales, conserva de forma segura el precio base de la cancha (court.pricePerHour)
        }
      }

      if (club.dynamicPricing) {
        const dp = club.dynamicPricing
        if (dp.enable_happy_hour && dp.happy_hour_from && dp.happy_hour_to) {
          if (time >= dp.happy_hour_from && time < dp.happy_hour_to) {
            const discount = Math.max(0, Math.min(80, Number(dp.happy_hour_discount_pct) || 20))
            totalPrice = Math.round(totalPrice * (1 - discount / 100))
          }
        }
        if (dp.enable_peak_surge) {
          if (time >= '18:00' && time < '23:00') {
            const surge = Math.max(0, Math.min(100, Number(dp.peak_surge_pct) || 15))
            totalPrice = Math.round(totalPrice * (1 + surge / 100))
          }
        }
        if (dp.enable_last_minute && targetDate) {
          const now = new Date()
          const todayIso = getArgentinaTodayIso(now)
          if (targetDate === todayIso) {
            const slotDate = parseArgentinaDate(`${targetDate}T${time}:00`)
            const hoursDiff = (slotDate.getTime() - now.getTime()) / (1000 * 60 * 60)
            const threshold = Number(dp.last_minute_hours_threshold) || 3
            if (hoursDiff > 0 && hoursDiff <= threshold) {
              const discount = Math.max(0, Math.min(80, Number(dp.last_minute_discount_pct) || 25))
              totalPrice = Math.round(totalPrice * (1 - discount / 100))
            }
          }
        }
      }

      const depositPrice = Math.round(totalPrice * depositPct)

      slots.push({
        time,
        courtId: court.id,
        courtName: court.name,
        courtCreatedAt: court.createdAt ?? null,
        sport: normalizeToSportCategory(court.sport),
        specificSport: court.specificSport || court.sport,
        totalPrice,
        depositPrice,
        isAvailable: true,
        features: court.features
      })
    }
  })

  // Ordenar por horario y luego por fecha de creación de la cancha (de más antigua a más nueva)
  return slots.sort((a, b) => {
    const timeDiff = a.time.localeCompare(b.time)
    if (timeDiff !== 0) return timeDiff
    if (a.courtCreatedAt && b.courtCreatedAt) {
      const timeA = new Date(a.courtCreatedAt).getTime()
      const timeB = new Date(b.courtCreatedAt).getTime()
      if (!isNaN(timeA) && !isNaN(timeB) && timeA !== timeB) {
        return timeA - timeB
      }
    }
    return a.courtName.localeCompare(b.courtName)
  })
}

/**
 * Obtiene los datos bancarios del club para transferencias de seña directas.
 * Retorna undefined si el club aún no ha configurado sus datos bancarios.
 */
export function getClubBankDetails(club: ClubData): ClubBankDetails | undefined {
  if (club.bankDetails && (club.bankDetails.alias || club.bankDetails.cbu)) {
    return club.bankDetails
  }
  return undefined
}
