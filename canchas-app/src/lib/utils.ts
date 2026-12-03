// src/lib/utils.ts
import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { format, parseISO, addMinutes } from 'date-fns'
import { es } from 'date-fns/locale'
import type { SlotDuration, SportType, BookingStatus, PaymentMethod } from '@/types/database'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function setClientCookie(name: string, value: string, maxAge = 86400) {
  if (typeof document !== 'undefined') {
    document.cookie = `${name}=${value}; path=/; max-age=${maxAge}`
  }
}

// ─── Formato de fechas ────────────────────────────────────────────────────────

export function formatDate(iso: string, pattern = 'dd/MM/yyyy') {
  return format(parseISO(iso), pattern, { locale: es })
}

export function formatTime(iso: string) {
  return format(parseISO(iso), 'HH:mm', { locale: es })
}

export function formatDateTime(iso: string) {
  return format(parseISO(iso), "dd/MM/yyyy 'a las' HH:mm", { locale: es })
}

export function formatDateLong(iso: string) {
  return format(parseISO(iso), "EEEE d 'de' MMMM yyyy", { locale: es })
}

// ─── Duración de slot → minutos ───────────────────────────────────────────────

export function slotDurationToMinutes(duration: SlotDuration): number {
  const map: Record<SlotDuration, number> = {
    MIN_60: 60,
    MIN_90: 90,
    MIN_120: 120,
  }
  return map[duration]
}

export function slotDurationLabel(duration: SlotDuration): string {
  const map: Record<SlotDuration, string> = {
    MIN_60: '1 hora',
    MIN_90: '1:30 hs',
    MIN_120: '2 horas',
  }
  return map[duration]
}

/** Calcula ends_at a partir de starts_at y la duración del slot */
export function computeEndsAt(startsAt: string, duration: SlotDuration): string {
  const mins = slotDurationToMinutes(duration)
  return addMinutes(parseISO(startsAt), mins).toISOString()
}

// ─── Labels legibles ──────────────────────────────────────────────────────────

export function sportLabel(sport: SportType): string {
  const map: Record<SportType, string> = {
    PADEL: 'Pádel',
    FUTBOL_5: 'Fútbol 5',
    FUTBOL_7: 'Fútbol 7',
    FUTBOL_11: 'Fútbol 11',
    FUTBOL5: 'Fútbol 5',
    FUTBOL7: 'Fútbol 7',
    FUTBOL11: 'Fútbol 11',
    TENIS: 'Tenis',
    SQUASH: 'Squash',
    BASQUET: 'Básquet',
    OTHER: 'Otro',
  }
  return map[sport] ?? sport
}

export function bookingStatusLabel(status: BookingStatus): string {
  const map: Record<BookingStatus, string> = {
    SLOT_LOCKED: 'Bloqueado (checkout)',
    PENDING_DEPOSIT: 'Seña pendiente',
    DEPOSIT_PAID: 'Seña abonada',
    CONFIRMED: 'Confirmado',
    PARTIAL_PAID: 'Pago parcial',
    FULLY_PAID: 'Pagado',
    CANCELLED_USER: 'Cancelado por jugador',
    CANCELLED_CLUB: 'Cancelado por club',
    RAIN_CANCELLED: 'Suspendido por lluvia',
    NO_SHOW: 'No se presentó',
    COMPLETED: 'Completado',
  }
  return map[status] ?? status
}

export function bookingStatusColor(status: BookingStatus): string {
  const map: Record<BookingStatus, string> = {
    SLOT_LOCKED: 'bg-yellow-100 text-yellow-800 border-yellow-300',
    PENDING_DEPOSIT: 'bg-orange-100 text-orange-800 border-orange-300',
    DEPOSIT_PAID: 'bg-blue-100 text-blue-800 border-blue-300',
    CONFIRMED: 'bg-emerald-100 text-emerald-800 border-emerald-300',
    PARTIAL_PAID: 'bg-cyan-100 text-cyan-800 border-cyan-300',
    FULLY_PAID: 'bg-green-100 text-green-800 border-green-300',
    CANCELLED_USER: 'bg-gray-100 text-gray-500 border-gray-200',
    CANCELLED_CLUB: 'bg-red-100 text-red-800 border-red-300',
    RAIN_CANCELLED: 'bg-sky-100 text-sky-800 border-sky-300',
    NO_SHOW: 'bg-slate-100 text-slate-600 border-slate-200',
    COMPLETED: 'bg-purple-100 text-purple-800 border-purple-300',
  }
  return map[status] ?? 'bg-gray-100 text-gray-600'
}

export function paymentMethodLabel(method: string | PaymentMethod): string {
  const m = String(method || '').toUpperCase()
  if (m.includes('CORRIENTE') || m.includes('FIADO') || m === 'CUENTA_CORRIENTE') return 'Cuenta Corriente'
  if (m.includes('CASH') || m === 'EFECTIVO') return 'Efectivo'
  if (m.includes('TRANSFER') || m.includes('BANK')) return 'Transferencia'
  if (m.includes('MERCADO') || m.includes('MP')) return 'Mercado Pago'
  if (m.includes('DEBIT')) return 'Tarjeta Débito'
  if (m.includes('CREDIT')) return 'Tarjeta Crédito'
  if (m.includes('CARD') || m === 'TARJETA') return 'Tarjeta'
  if (m.includes('QR')) return 'QR Mercado Pago'
  if (m === 'OTHER' || m === 'OTRO') return 'Otro'
  return 'Efectivo'
}

/**
 * Traduce y normaliza notas internas eliminando identificadores en inglés (TRANSFER, CASH, etc.)
 * y dando formato estándar argentino (24hs, viñetas limpias, sin guiones sueltos).
 */
export function cleanNoteForDisplay(notes: string | undefined | null): string {
  if (!notes) return ''
  let cleaned = notes
    // Traducir identificadores y siglas técnicas en inglés a español
    .replace(/\(TRANSFER\)/gi, '(Transferencia)')
    .replace(/\(TRANSFERENCIA\)/gi, '(Transferencia)')
    .replace(/\(CASH\)/gi, '(Efectivo)')
    .replace(/\(EFECTIVO\)/gi, '(Efectivo)')
    .replace(/\(MERCADOPAGO\)/gi, '(Mercado Pago)')
    .replace(/\(MERCADO PAGO\)/gi, '(Mercado Pago)')
    .replace(/\(MP\)/gi, '(Mercado Pago)')
    .replace(/\(CARD\)/gi, '(Tarjeta)')
    .replace(/\(DEBIT_CARD\)/gi, '(Tarjeta Débito)')
    .replace(/\(CREDIT_CARD\)/gi, '(Tarjeta Crédito)')
    .replace(/\bTRANSFER\b/gi, 'Transferencia')
    .replace(/\bCASH\b/gi, 'Efectivo')
    .replace(/\bDEPOSIT\b/gi, 'Seña')
    .replace(/\bBALANCE\b/gi, 'Saldo')
    .replace(/\bNO-SHOW\b/gi, 'No asistió')
    .replace(/\bNO SHOW\b/gi, 'No asistió')
    .replace(/\bCONFIRMED\b/gi, 'Confirmado')
    .replace(/\bPENDING\b/gi, 'Pendiente')
    .replace(/\bCANCELLED\b/gi, 'Cancelado')
    .replace(/\bCANCELED\b/gi, 'Cancelado')
    // Normalizar horas en formato 12h (p. m. / a. m. / pm / am) a formato estándar argentino de 24 hs
    .replace(/(\d{1,2}):(\d{2})\s*(?:p\.\s*m\.|pm)\s*(?:hs)?/gi, (_, h, m) => {
      const hour = parseInt(h, 10)
      const hour24 = hour === 12 ? 12 : hour + 12
      return `${String(hour24).padStart(2, '0')}:${m} hs`
    })
    .replace(/(\d{1,2}):(\d{2})\s*(?:a\.\s*m\.|am)\s*(?:hs)?/gi, (_, h, m) => {
      const hour = parseInt(h, 10)
      const hour24 = hour === 12 ? 0 : hour
      return `${String(hour24).padStart(2, '0')}:${m} hs`
    })
    // Convertir timestamps ISO [YYYY-MM-DDTHH:mm:ss.sssZ] a hora local argentina (UTC-3)
    .replace(/\[(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)\]/gi, (_, iso) => {
      try {
        const d = new Date(iso)
        if (isNaN(d.getTime())) return ''
        const timeStr = d.toLocaleTimeString('es-AR', {
          timeZone: 'America/Argentina/Buenos_Aires',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
        return `a las ${timeStr} hs`
      } catch {
        return ''
      }
    })
    // Formatear montos sin separador de miles: $12500 -> $12.500
    .replace(/\$(\d{4,})/g, (_, num) => {
      return `$${Number(num).toLocaleString('es-AR')}`
    })
    // Si quedó duplicado 'a las XX:XX hs a las XX:XX hs' o 'a las XX:XX hs • a las XX:XX hs'
    .replace(/a las (\d{2}:\d{2} hs)(?:\s+(?:•\s+)?a las \1)+/gi, 'a las $1')
    // Ocultar IDs técnicos y hashes internos de pasarelas
    .replace(/\[MP Pref:[^\]]+\]/gi, '')
    .replace(/\[MP-ID:[^\]]+\]/gi, '')
    .replace(/\[PAGO:\s*[^\]]+\]/gi, '')
    // Reemplazar separadores internos con viñetas limpias
    .replace(/\s*-\s*\|\s*/g, ' • ')
    .replace(/\s*\|\s*/g, ' • ')
    .replace(/\s*-\s*-\s*/g, ' - ')
    .replace(/\s*•\s*•\s*/g, ' • ')
    .trim()

  // Eliminar guiones, barras o viñetas sueltas al inicio y al final
  cleaned = cleaned.replace(/^[\s\-•|]+/, '').replace(/[\s\-•|]+$/, '').trim()
  return cleaned
}

// ─── Moneda argentina ─────────────────────────────────────────────────────────

export function formatARS(amount: number): string {
  return new Intl.NumberFormat('es-AR', {
    style: 'currency',
    currency: 'ARS',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount)
}

// ─── WhatsApp ─────────────────────────────────────────────────────────────────

export function normalizePhoneForWhatsApp(phone: string): string {
  if (!phone) return ''
  let cleaned = phone.replace(/\D/g, '')
  if (!cleaned) return ''
  if (cleaned.startsWith('0')) {
    cleaned = cleaned.slice(1)
  }
  if (cleaned.startsWith('15') && cleaned.length === 10) {
    cleaned = cleaned.slice(2)
  }
  if (cleaned.startsWith('549')) {
    return cleaned
  }
  if (cleaned.startsWith('54')) {
    return `549${cleaned.slice(2)}`
  }
  return `549${cleaned}`
}

export function buildWhatsAppLink(phone?: string | null, message?: string | null): string {
  const norm = phone ? normalizePhoneForWhatsApp(phone) : ''
  const base = 'https://api.whatsapp.com/send'
  const params: string[] = []
  if (norm) {
    params.push(`phone=${norm}`)
  }
  if (message) {
    params.push(`text=${encodeURIComponent(message)}`)
  }
  return params.length > 0 ? `${base}?${params.join('&')}` : base
}

export function buildWhatsAppWebLink(phone?: string | null, message?: string | null): string {
  const norm = phone ? normalizePhoneForWhatsApp(phone) : ''
  const base = 'https://web.whatsapp.com/send'
  const params: string[] = []
  if (norm) {
    params.push(`phone=${norm}`)
  }
  if (message) {
    params.push(`text=${encodeURIComponent(message)}`)
  }
  return params.length > 0 ? `${base}?${params.join('&')}` : base
}

export function buildWhatsAppProtocolLink(phone?: string | null, message?: string | null): string {
  const norm = phone ? normalizePhoneForWhatsApp(phone) : ''
  const base = 'whatsapp://send'
  const params: string[] = []
  if (norm) {
    params.push(`phone=${norm}`)
  }
  if (message) {
    params.push(`text=${encodeURIComponent(message)}`)
  }
  return params.length > 0 ? `${base}?${params.join('&')}` : base
}

export function buildBookingWhatsAppMessage(params: {
  clubName: string
  courtName: string
  sport: SportType
  startsAt: string
  endsAt: string
  customerName: string
  bookingId: string
}): string {
  const { clubName, courtName, sport, startsAt, endsAt, customerName, bookingId } = params
  const date = formatDateLong(startsAt)
  const timeFrom = formatTime(startsAt)
  const timeTo = formatTime(endsAt)
  const sportStr = sportLabel(sport)

  return `¡Hola ${clubName}! 👋\n\n` +
    `Acabo de reservar una cancha:\n\n` +
    `🏟️ *${courtName}* (${sportStr})\n` +
    `📅 ${date}\n` +
    `🕐 ${timeFrom} - ${timeTo}\n` +
    `👤 ${customerName}\n` +
    `🔖 Reserva #${bookingId.slice(-8).toUpperCase()}\n\n` +
    `Por favor confirmame la reserva. ¡Gracias!`
}

// ─── Generación de external_reference para MP ─────────────────────────────────

export function generateExternalReference(): string {
  return crypto.randomUUID()
}

// ─── Formateo de Emails Oficiales (@club.com para dueños, @encargado.com para personal) ───

/**
 * Normaliza y formatea el correo electrónico de un club para que siempre sea
 * por defecto "usuario@club.com".
 * - Elimina espacios y mayúsculas.
 * - Convierte tildes y caracteres especiales a formato válido de correo (ej. "pádel" -> "padel").
 * - Si el usuario ingresa solo el nombre ("padelnorte"), se fija "@club.com".
 * - Si ingresa con "@algo", toma la parte del usuario y le fija "@club.com".
 */
export function formatClubEmail(rawInput?: string | null, fallbackName?: string): string {
  let base = (rawInput || fallbackName || 'club').trim().toLowerCase()
  if (base.includes('@')) {
    base = base.split('@')[0].trim()
  }

  // Normalizar tildes y caracteres especiales
  const sanitized = base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // Quitar tildes
    .replace(/[^a-z0-9._-]/g, '')     // Solo caracteres válidos de usuario
    .replace(/^[._-]+|[._-]+$/g, '')  // Sin puntos o guiones al inicio o final

  const finalUser = sanitized || 'club'
  return `${finalUser}@club.com`
}

/**
 * Normaliza y formatea el correo de un encargado del club para que siempre sea
 * por defecto "usuario@encargado.com".
 */
export function formatStaffEmail(rawInput?: string | null, fallbackName?: string): string {
  let base = (rawInput || fallbackName || 'encargado').trim().toLowerCase()
  if (base.includes('@')) {
    base = base.split('@')[0].trim()
  }

  const sanitized = base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/^[._-]+|[._-]+$/g, '')

  const finalUser = sanitized || 'encargado'
  return `${finalUser}@encargado.com`
}

// ─── Verificación de horario de atención ─────────────────────────────────────

export function isWithinBusinessHours(
  date: Date,
  hours: { open: string; close: string }
): boolean {
  const [openH, openM] = hours.open.split(':').map(Number)
  const [closeH, closeM] = hours.close.split(':').map(Number)
  const totalMinutes = date.getHours() * 60 + date.getMinutes()
  const openMinutes = openH * 60 + openM
  const closeMinutes = closeH * 60 + closeM
  return totalMinutes >= openMinutes && totalMinutes < closeMinutes
}

// ─── Utilidades de Zona Horaria Segura (Argentina UTC-3) ──────────────────────

/**
 * Obtiene la fecha actual en formato ISO 'YYYY-MM-DD' en la zona horaria de Argentina (America/Argentina/Buenos_Aires).
 * Previene bugs de salto de día entre las 21:00 y las 00:00 en servidores UTC.
 */
export function getArgentinaTodayIso(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  return formatter.format(now)
}

/**
 * Obtiene la hora actual en formato 'HH:MM' (24hs) en la zona horaria de Argentina.
 */
export function getArgentinaTimeStr(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  return formatter.format(now)
}

/**
 * Obtiene la fecha actual en formato 'D/M/AAAA' en la zona horaria de Argentina.
 */
export function getArgentinaDateStr(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
  })
  return formatter.format(now)
}

/**
 * Convierte un starts_at o fecha+hora a objeto Date forzando el offset de Argentina (-03:00) si no tiene zona horaria.
 * Evita desfasajes de 3 horas en entornos UTC (Vercel, Docker, Supabase).
 */
export function parseArgentinaDate(startsAt: string): Date {
  if (!startsAt) return new Date(NaN)
  const trimmed = startsAt.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return new Date(`${trimmed}T00:00:00-03:00`)
  }
  const hasTimezone =
    trimmed.includes('Z') ||
    trimmed.includes('+') ||
    (trimmed.length > 10 && trimmed.slice(10).includes('-'))
  const normalized = hasTimezone ? trimmed : `${trimmed}-03:00`
  return new Date(normalized)
}

/**
 * Determina si una fecha y horario de turno ya han pasado respecto a la hora oficial de Argentina.
 */
export function isSlotTimeInPast(dateIso: string, timeStr: string): boolean {
  if (!dateIso || !timeStr) return false
  const now = new Date()
  const todayIso = getArgentinaTodayIso(now)
  const currentTimeStr = getArgentinaTimeStr(now)
  return dateIso < todayIso || (dateIso === todayIso && timeStr <= currentTimeStr)
}

/**
 * Formatea fecha y hora para alertas de débito automático: 'DD/MM/AAAA HH:MM'
 * en la zona horaria oficial de Argentina.
 */
export function formatAutoDebitAlertDate(dateInput?: string | number | Date | null): string {
  const d = dateInput ? new Date(dateInput) : new Date()
  const dateObj = isNaN(d.getTime()) ? new Date() : d

  const formatter = new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })

  return formatter.format(dateObj).replace(',', '').trim()
}

/**
 * Obtiene el timestamp ISO actual respetando la zona horaria de Argentina (UTC-3),
 * con formato 'YYYY-MM-DDTHH:mm:ss-03:00' para evitar desfases de 3 horas en servidores UTC (Vercel).
 */
export function getArgentinaIsoTimestamp(now: Date = new Date(), overrideDate?: string): string {
  const datePart = overrideDate || getArgentinaTodayIso(now)
  const timeFormatter = new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
  const timePart = timeFormatter.format(now)
  return `${datePart}T${timePart}-03:00`
}

/**
 * Determina de forma estricta y unificada si una reserva corresponde a un Abonado Fijo (Turno Recurrente).
 * Evita falsos positivos por palabras sueltas como "abono" ("abono en efectivo") o "fijo" ("teléfono fijo").
 */
export function isAbonoBooking(booking?: {
  recurring_slot_id?: string | null
  payment_method?: string | null
  is_abono?: boolean
  origin?: string | null
  staff_notes?: string | null
  internal_notes?: string | null
  notes?: string | null
} | null): boolean {
  if (!booking) return false
  if (booking.is_abono) return true
  if (booking.recurring_slot_id && String(booking.recurring_slot_id).trim() !== '') return true
  if (booking.payment_method === 'abono_fijo') return true
  if (booking.origin === 'abono_fijo') return true

  const notes = (booking.staff_notes || booking.internal_notes || booking.notes || '').trim()
  if (!notes) return false

  // Etiquetas explícitas de abonados fijos (evita falsos positivos por 'abono en efectivo' o 'telefono fijo')
  return /(?:\[ABONO SEMANAL FIJO\]|\[ABONO FIJO\]|\[TURNO FIJO\]|^ABONO FIJO:|^TURNO FIJO:|\bABONO FIJO\b|\bTURNO FIJO\b)/i.test(notes)
}

/**
 * Extrae únicamente una descripción pública segura desde `tenants.description` para SEO / OpenGraph / JSON-LD.
 * Previene la fuga del JSON interno de configuración del club en buscadores.
 */
export function extractPublicClubDescription(
  rawDescription: string | null | undefined,
  maxLength = 280
): string | null {
  if (!rawDescription || typeof rawDescription !== 'string') return null
  const trimmed = rawDescription.trim()
  if (!trimmed) return null

  const clipText = (text: string): string | null => {
    const normalized = text.replace(/\s+/g, ' ').trim()
    if (!normalized) return null
    if (normalized.length <= maxLength) return normalized
    return `${normalized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>
        for (const key of ['public_description', 'bio', 'about']) {
          const val = record[key]
          if (typeof val === 'string') {
            const candidate = val.trim()
            if (candidate && !candidate.startsWith('{') && !candidate.startsWith('[')) {
              return clipText(candidate)
            }
          }
        }
      }
    } catch {
      return null
    }
    return null
  }

  return clipText(trimmed)
}



