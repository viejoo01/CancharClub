'use client'

import { useState, useMemo, useEffect, use } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { 
  MapPin, 
  Phone, 
  Clock, 
  Calendar as CalendarIcon, 
  ChevronRight, 
  Sparkles,
  ShieldCheck,
  Trophy,
  Zap,
  AlertCircle,
  ArrowLeft,
  Star,
  Coffee,
  Car,
  Bell,
  Droplets,
  Video,
  Flame,
  Wifi,
  Navigation,
  ExternalLink,
  Copy,
  Check,
  Layers,
  Share2
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { formatARS, getArgentinaTodayIso, getArgentinaTimeStr, buildWhatsAppLink } from '@/lib/utils'
import { WaitlistModal } from '@/components/public/waitlist-modal'
import { PlayerBookingsModal } from '@/components/public/player-bookings-modal'
import { AerialBookingExperience } from '@/components/public/aerial-booking-experience'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { 
  getClubBySlug, 
  generateClubSlots, 
  type SportCategory,
  type GeneratedSlot,
  type ClubData,
  normalizeToSportCategory,
  normalizeSocialUrl,
  extractSocialHandle,
  getGoogleMapsEmbedUrl,
  getGoogleMapsDirectUrl,
  getWazeDirectUrl,
  extractGoogleMapsEmbedUrl,
  extractCoordsFromGoogleMapsUrl,
} from '@/config/clubs-catalog'
import {
  InstagramIcon,
  FacebookIcon,
  TikTokIcon,
} from '@/components/icons/social-icons'
import { getClubPublicData, getClubOccupiedSlots, type OccupiedSlotInfo, geocodeClubAddress } from '@/actions/club.actions'
import { verifyWaitlistClaim } from '@/actions/waitlist.actions'

// Función auxiliar para formatear superficies técnicas a nombres legibles para el jugador
function formatSurface(surface?: string | null): string {
  if (!surface) return ''
  const map: Record<string, string> = {
    CESPED_SINTETICO: 'Césped Sintético',
    CESPED_NATURAL: 'Césped Natural',
    CEMENTO: 'Cemento',
    POLVO_LADRILLO: 'Polvo de Ladrillo',
    PARQUET: 'Parquet',
    ALFOMBRA: 'Alfombra',
    BLINDEX: 'Cristal / Blindex',
    CAUCHO: 'Caucho',
    TECHADA: 'Techada',
    DESCUBIERTA: 'Descubierta',
  }
  return map[surface.toUpperCase()] || surface.replace(/_/g, ' ')
}

// Generador dinámico de los próximos 14 días para el carousel táctil móvil
function getNextDays(count = 14) {
  const days = []
  const today = new Date()
  const daysOfWeek = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
  const months = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']

  for (let i = 0; i < count; i++) {
    const d = new Date()
    d.setDate(today.getDate() + i)
    const yyyy = d.getFullYear()
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    const isoDate = `${yyyy}-${mm}-${dd}`
    
    let label = daysOfWeek[d.getDay()]
    if (i === 0) label = 'Hoy'
    else if (i === 1) label = 'Mañ'

    days.push({
      isoDate,
      dayName: label,
      dayNumber: d.getDate(),
      monthName: months[d.getMonth()],
      isWeekend: d.getDay() === 0 || d.getDay() === 6
    })
  }
  return days
}

export default function ClubPublicPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = use(params)
  const searchParams = useSearchParams()

  // Buscar datos del club: inicial sincronizado + carga reactiva desde Supabase
  const initialClub = useMemo(() => getClubBySlug(slug), [slug])
  const [club, setClub] = useState<ClubData>(initialClub)
  const [subscriptionStatus, setSubscriptionStatus] = useState<string>(() => {
    if (typeof document !== 'undefined') {
      const cookies = document.cookie.split('; ')
      const statusCookie = cookies.find(c => c.startsWith('demo_subscription_status='))
      if (statusCookie) {
        return statusCookie.split('=')[1]
      }
    }
    return initialClub.subscriptionStatus || 'ACTIVE'
  })

  useEffect(() => {
    let active = true
    getClubPublicData(slug)
      .then((data) => {
        if (active && data) {
          setClub(data)
          if (data.subscriptionStatus) {
            setSubscriptionStatus(data.subscriptionStatus)
          }
        }
      })
      .catch((err) => console.error('[ClubPublicPage] getClubPublicData error:', err))
    return () => {
      active = false
    }
  }, [slug])

  // Identificar deporte preseleccionado por query param (ej: ?sport=FUTBOL) o por defecto el primer deporte del club
  const urlSport = searchParams.get('sport')?.toUpperCase() as SportCategory | null

  const [userSelectedSport, setUserSelectedSport] = useState<SportCategory | null>(null)
  const [selectedFootballFormat, setSelectedFootballFormat] = useState<'ALL' | 'FUTBOL11' | 'FUTBOL7' | 'FUTBOL5'>(() => {
    const f = (searchParams.get('format') || searchParams.get('sport') || '').toUpperCase()
    if (f.includes('11')) return 'FUTBOL11'
    if (f.includes('7')) return 'FUTBOL7'
    if (f.includes('5')) return 'FUTBOL5'
    return 'ALL'
  })

  // Deporte activo: si el usuario lo cambió manualmente lo usamos, de lo contrario usamos el del query param o el principal del club
  const selectedSport: SportCategory = useMemo(() => {
    const normUser = userSelectedSport ? normalizeToSportCategory(userSelectedSport) : null
    if (normUser && club.sports.some(s => normalizeToSportCategory(s) === normUser)) {
      return normUser
    }
    const normUrl = urlSport ? normalizeToSportCategory(urlSport) : null
    if (normUrl && club.sports.some(s => normalizeToSportCategory(s) === normUrl)) {
      return normUrl
    }
    return club.sports[0] ? normalizeToSportCategory(club.sports[0]) : 'PADEL'
  }, [userSelectedSport, club.sports, urlSport])

  const [selectedDate, setSelectedDate] = useState<string>(() => getArgentinaTodayIso())
  const [timeFilter, setTimeFilter] = useState<'ALL' | 'MAÑANA' | 'TARDE' | 'NOCHE'>('ALL')
  const [selectedCourtFilter, setSelectedCourtFilter] = useState<string>('ALL')
  const [slotViewMode, setSlotViewMode] = useState<'GROUPED' | 'LIST'>('GROUPED')

  // Reloj reactivo para invalidar en tiempo real los turnos que ya pasaron durante el día (Zona Argentina)
  const [currentTimeStr, setCurrentTimeStr] = useState<string>(() => getArgentinaTimeStr())
  const [currentNowMs, setCurrentNowMs] = useState<number>(() => Date.now())
  const [occupiedSlots, setOccupiedSlots] = useState<OccupiedSlotInfo[]>([])

  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentTimeStr(getArgentinaTimeStr())
      setCurrentNowMs(Date.now())
    }, 15000)
    return () => clearInterval(interval)
  }, [])

  // Sincronización en tiempo real de turnos ocupados (0ms entre pestañas + revalidación automática)
  useEffect(() => {
    let active = true
    if (!club.id) return

    const fetchOccupied = () => {
      getClubOccupiedSlots(club.id, selectedDate)
        .then((data) => {
          if (active && data) {
            setOccupiedSlots(data)
          }
        })
        .catch((err) => console.warn('[ClubPublicPage] getClubOccupiedSlots error:', err))
    }

    fetchOccupied()

    // Intervalo periódico de sincronización cada 20 segundos
    const pollTimer = setInterval(fetchOccupied, 20000)

    // Listener BroadcastChannel para recibir confirmaciones de reservas de otras pestañas o checkout
    let bc: BroadcastChannel | null = null
    try {
      bc = new BroadcastChannel('canchar_bookings')
      bc.onmessage = (event) => {
        if (event.data?.type === 'BOOKING_CONFIRMED') {
          fetchOccupied()
        }
      }
    } catch {}

    // Suscripción Realtime en Supabase (WebSockets) para sincronización cruzada inmediata (bookings + waitlists)
    const supabase = createClient()
    const realtimeChannel = supabase
      .channel(`public_club_${club.id}_sync`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'bookings',
        },
        (payload: { new: unknown; old: unknown }) => {
          const newRec = payload.new as { tenant_id?: string } | null
          const oldRec = payload.old as { tenant_id?: string } | null
          if ((newRec?.tenant_id && newRec.tenant_id !== club.id) || (oldRec?.tenant_id && oldRec.tenant_id !== club.id)) {
            return
          }
          fetchOccupied()
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'waitlists',
        },
        (payload: { new: unknown; old: unknown }) => {
          const newRec = payload.new as { tenant_id?: string } | null
          const oldRec = payload.old as { tenant_id?: string } | null
          if ((newRec?.tenant_id && newRec.tenant_id !== club.id) || (oldRec?.tenant_id && oldRec.tenant_id !== club.id)) {
            return
          }
          fetchOccupied()
        }
      )
      .subscribe()

    const onFocus = () => fetchOccupied()
    window.addEventListener('focus', onFocus)

    return () => {
      active = false
      clearInterval(pollTimer)
      if (bc) bc.close()
      void supabase.removeChannel(realtimeChannel)
      window.removeEventListener('focus', onFocus)
    }
  }, [club.id, selectedDate])

  const availableDays = useMemo(() => getNextDays(14), [])

  const [waitlistSlot, setWaitlistSlot] = useState<{
    courtId: string
    courtName: string
    time: string
    sport: string
  } | null>(null)
  const [isWaitlistOpen, setIsWaitlistOpen] = useState(false)
  const [isReservasModalOpen, setIsReservasModalOpen] = useState(false)
  const [geocodedCoords, setGeocodedCoords] = useState<{ lat: number; lon: number } | null>(null)

  // Reclamo de Lista de Espera con prioridad de 10 min (?claim_slot=...)
  const claimSlotParam = searchParams.get('claim_slot')
  const claimDateParam = searchParams.get('date')

  const [activeClaim, setActiveClaim] = useState<{
    claimId: string
    timeSlot: string
    date: string
    courtId?: string | null
    customerName: string
    customerPhone: string
    secondsRemaining: number
  } | null>(null)

  useEffect(() => {
    let claimIdToVerify = claimSlotParam

    // Auto-detección: si el jugador no vino con ?claim_slot en el link, chequear si tiene una espera activa en su navegador
    if (!claimIdToVerify && typeof window !== 'undefined') {
      try {
        const rawSaved = localStorage.getItem('canchar_active_waitlist')
        if (rawSaved) {
          const saved = JSON.parse(rawSaved)
          if (saved?.id && saved.tenantId === club.id && saved.date === selectedDate) {
            claimIdToVerify = saved.id
          }
        }
      } catch {}
    }

    if (!claimIdToVerify) return
    let active = true

    verifyWaitlistClaim(claimIdToVerify).then((res) => {
      if (!active) return
      if (res.valid && res.entry) {
        const claimDate = res.entry.date || claimDateParam || selectedDate
        setSelectedDate(claimDate)
        setActiveClaim({
          claimId: res.entry.id,
          timeSlot: res.entry.time_slot,
          date: claimDate,
          courtId: res.entry.court_id,
          customerName: res.entry.customer_name,
          customerPhone: res.entry.customer_phone,
          secondsRemaining: res.secondsRemaining || 600,
        })
        toast.success('¡Turno prioritario disponible para vos!', {
          description: `Tenés exclusividad por 10 minutos para las ${res.entry.time_slot} hs.`,
          duration: 6000,
        })
      } else {
        if (claimSlotParam) {
          toast.error(res.error || 'La prioridad de lista de espera ha expirado o no es válida.')
        }
        try {
          localStorage.removeItem('canchar_active_waitlist')
        } catch {}
      }
    })

    return () => {
      active = false
    }
  }, [claimSlotParam, claimDateParam, club.id, selectedDate])

  useEffect(() => {
    if (!activeClaim || activeClaim.secondsRemaining <= 0) return

    const timer = setInterval(() => {
      setActiveClaim((prev) => {
        if (!prev) return null
        if (prev.secondsRemaining <= 1) {
          clearInterval(timer)
          toast.error('Tu prioridad exclusiva de 10 minutos ha expirado.')
          try {
            localStorage.removeItem('canchar_active_waitlist')
          } catch {}
          getClubOccupiedSlots(club.id, selectedDate).then(setOccupiedSlots)
          return null
        }
        return { ...prev, secondsRemaining: prev.secondsRemaining - 1 }
      })
    }, 1000)

    return () => clearInterval(timer)
  }, [activeClaim, club.id, selectedDate])

  const claimCountdownFormatted = useMemo(() => {
    if (!activeClaim) return ''
    const mins = Math.floor(activeClaim.secondsRemaining / 60)
    const secs = activeClaim.secondsRemaining % 60
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }, [activeClaim])

  // Geocodificar automáticamente si no hay embed oficial de Google Maps
  useEffect(() => {
    if (extractGoogleMapsEmbedUrl(club.googleMapsUrl) || extractCoordsFromGoogleMapsUrl(club.googleMapsUrl)) {
      return
    }

    const queryParts = [club.exactAddress || club.address, club.city, club.province || 'Argentina'].filter(Boolean)
    const query = queryParts.join(', ')

    let isMounted = true
    const timer = setTimeout(() => {
      if (!query || query.length < 4) {
        if (isMounted) setGeocodedCoords(null)
        return
      }

      geocodeClubAddress(query).then((coords) => {
        if (isMounted && coords) {
          setGeocodedCoords(coords)
        }
      })
    }, 400)

    return () => {
      isMounted = false
      clearTimeout(timer)
    }
  }, [club.exactAddress, club.address, club.city, club.province, club.googleMapsUrl])

  const isPublicPaused = 
    subscriptionStatus === 'PARTIALLY_SUSPENDED' || 
    subscriptionStatus === 'PAUSED' || 
    subscriptionStatus === 'LOCKED' ||
    club.subscriptionStatus === 'PARTIALLY_SUSPENDED' ||
    club.subscriptionStatus === 'PAUSED' ||
    club.subscriptionStatus === 'LOCKED'

  // Generar turnos dinámicos del club para el deporte seleccionado y la fecha elegida
  const slots: GeneratedSlot[] = useMemo(() => {
    return generateClubSlots(club, selectedSport, selectedDate)
  }, [club, selectedSport, selectedDate])

  // Filtros combinados de horario, canchas, exclusión de horas pasadas y marcado de ocupados
  const filteredSlots = useMemo(() => {
    const todayIso = getArgentinaTodayIso()

    return slots
      .filter(slot => {
        // 1. Omitir turnos cuya hora ya pasó si se está viendo el día de hoy en hora argentina
        if (selectedDate === todayIso) {
          if (slot.time <= currentTimeStr) {
            return false
          }
        } else if (selectedDate < todayIso) {
          // En fechas pasadas no se permite reservar ningún turno
          return false
        }

        if (selectedCourtFilter !== 'ALL' && slot.courtId !== selectedCourtFilter) return false

        if (selectedSport === 'FUTBOL' && selectedFootballFormat !== 'ALL') {
          const matchCourt = club.courts.find(c => c.id === slot.courtId)
          const s = (slot.specificSport || matchCourt?.specificSport || slot.sport || '').toUpperCase()
          const f = (slot.features || []).join(' ').toLowerCase()
          if (selectedFootballFormat === 'FUTBOL11' && !(s.includes('11') || f.includes('11'))) return false
          if (selectedFootballFormat === 'FUTBOL7' && !(s.includes('7') || f.includes('7'))) return false
          if (selectedFootballFormat === 'FUTBOL5' && !(s.includes('5') || f.includes('5'))) return false
        }
        
        const hour = parseInt(slot.time.split(':')[0], 10)
        if (timeFilter === 'MAÑANA' && hour >= 14) return false
        if (timeFilter === 'TARDE' && (hour < 14 || hour >= 19)) return false
        if (timeFilter === 'NOCHE' && hour < 19) return false

        return true
      })
      .map(slot => {
        // 2. Comprobar si el turno coincide con el reclamo activo de lista de espera del jugador
        const isClaimMatch = Boolean(
          activeClaim &&
          activeClaim.timeSlot === slot.time &&
          (!activeClaim.courtId || activeClaim.courtId === slot.courtId)
        )

        // 3. Comprobar si el turno ya está ocupado en memoria o base de datos
        let isOccupied = false
        let isWaitlistPriority = false

        for (const occ of occupiedSlots) {
          const matchCourt = occ.courtId === 'any' || occ.courtId === slot.courtId || (occ.courtName && slot.courtName && occ.courtName.toLowerCase() === slot.courtName.toLowerCase())
          if (matchCourt && occ.time === slot.time) {
            if (occ.isWaitlistPriority) {
              // Si la prioridad de 10 min ya venció según el reloj actual, ignorar y dejar disponible
              if (occ.priorityExpiresAt && new Date(occ.priorityExpiresAt).getTime() <= currentNowMs) {
                continue
              }
              isWaitlistPriority = true
              // Si este jugador tiene el reclamo activo para este turno, ¡no está bloqueado para él!
              if (isClaimMatch) {
                isOccupied = false
                break
              }
            }
            isOccupied = true
            break
          }
        }

        return {
          ...slot,
          isAvailable: isClaimMatch || !isOccupied,
          isClaimMatch,
          isWaitlistPriority,
        }
      })
  }, [slots, selectedCourtFilter, timeFilter, selectedDate, currentTimeStr, currentNowMs, occupiedSlots, selectedSport, selectedFootballFormat, club.courts, activeClaim])

  const availableCount = filteredSlots.filter(s => s.isAvailable).length

  // Agrupamiento cronológico de turnos por hora para visualización ergonómica sin scroll masivo
  const groupedSlotsByHour = useMemo(() => {
    const map = new Map<string, typeof filteredSlots>()
    for (const slot of filteredSlots) {
      const existing = map.get(slot.time) || []
      existing.push(slot)
      map.set(slot.time, existing)
    }
    const sortedHours = Array.from(map.keys()).sort((a, b) => a.localeCompare(b))
    return sortedHours.map(hour => ({
      hour,
      slots: map.get(hour) || [],
      hasAvailable: (map.get(hour) || []).some(s => s.isAvailable),
    }))
  }, [filteredSlots])

  // Obtener lista única de canchas del club para el deporte actual
  const courtsList = useMemo(() => {
    let list = club.courts.filter(c => normalizeToSportCategory(c.sport) === selectedSport)
    if (selectedSport === 'FUTBOL' && selectedFootballFormat !== 'ALL') {
      list = list.filter(c => {
        const s = (c.specificSport || c.sport || '').toUpperCase()
        const f = (c.features || []).join(' ').toLowerCase()
        if (selectedFootballFormat === 'FUTBOL11') return s.includes('11') || f.includes('11')
        if (selectedFootballFormat === 'FUTBOL7') return s.includes('7') || f.includes('7')
        if (selectedFootballFormat === 'FUTBOL5') return s.includes('5') || f.includes('5')
        return true
      })
    }
    return list.slice().sort((a, b) => {
      if (a.createdAt && b.createdAt) {
        const timeA = new Date(a.createdAt).getTime()
        const timeB = new Date(b.createdAt).getTime()
        if (!isNaN(timeA) && !isNaN(timeB) && timeA !== timeB) {
          return timeA - timeB
        }
      }
      return 0
    })
  }, [club.courts, selectedSport, selectedFootballFormat])

  const hasF11 = useMemo(() => {
    return club.courts.some(c => {
      const s = (c.specificSport || c.sport || '').toUpperCase()
      const f = (c.features || []).join(' ').toLowerCase()
      return s.includes('11') || f.includes('11')
    })
  }, [club.courts])

  const hasF7 = useMemo(() => {
    return club.courts.some(c => {
      const s = (c.specificSport || c.sport || '').toUpperCase()
      const f = (c.features || []).join(' ').toLowerCase()
      return s.includes('7') || f.includes('7')
    })
  }, [club.courts])

  const hasF5 = useMemo(() => {
    return club.courts.some(c => {
      const s = (c.specificSport || c.sport || '').toUpperCase()
      const f = (c.features || []).join(' ').toLowerCase()
      return s.includes('5') || f.includes('5')
    })
  }, [club.courts])

  // Estado para copiar la dirección al portapapeles
  const [copiedAddress, setCopiedAddress] = useState(false)

  const handleCopyAddress = (textToCopy: string) => {
    if (!textToCopy) return
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(textToCopy)
        setCopiedAddress(true)
        toast.success('Dirección copiada al portapapeles')
        setTimeout(() => setCopiedAddress(false), 2000)
      }
    } catch {}
  }

  // Lista de servicios activos para mostrar en la sección dedicada
  const activeServicesList = useMemo(() => {
    const list: Array<{ id: string; label: string; description: string; icon: React.ReactNode; color: string; bg: string; border: string }> = []
    
    const s = club.services || {
      parking: club.hasParking,
      cantina: club.hasCantina,
      showers: club.hasShowers,
      cameras: club.hasCameras,
      lighting: club.hasLighting,
      indoor: club.isIndoor,
      grill: club.hasGrill,
      wifi: club.hasWifi,
      equipment_rental: club.hasEquipmentRental,
    }

    if (s.parking ?? club.hasParking) {
      list.push({
        id: 'parking',
        label: 'Estacionamiento',
        description: 'Espacio disponible para autos y motos dentro o frente al predio.',
        icon: <Car className="w-4 h-4 text-blue-400" />,
        color: 'text-blue-300',
        bg: 'bg-blue-500/10',
        border: 'border-blue-500/30',
      })
    }
    if (s.cantina ?? club.hasCantina) {
      list.push({
        id: 'cantina',
        label: 'Cantina / Bar',
        description: 'Bebidas frías, cafetería, tercer tiempo y comidas rápidas.',
        icon: <Coffee className="w-4 h-4 text-amber-400" />,
        color: 'text-amber-300',
        bg: 'bg-amber-500/10',
        border: 'border-amber-500/30',
      })
    }
    if (s.showers ?? club.hasShowers) {
      list.push({
        id: 'showers',
        label: 'Duchas y Vestuarios',
        description: 'Vestuarios completos con agua caliente para refrescarte post-partido.',
        icon: <Droplets className="w-4 h-4 text-cyan-400" />,
        color: 'text-cyan-300',
        bg: 'bg-cyan-500/10',
        border: 'border-cyan-500/30',
      })
    }
    if (s.cameras ?? club.hasCameras) {
      list.push({
        id: 'cameras',
        label: 'Cámaras de Partidos',
        description: 'Cámaras para ver partidos en vivo o revivir tus mejores jugadas.',
        icon: <Video className="w-4 h-4 text-purple-400" />,
        color: 'text-purple-300',
        bg: 'bg-purple-500/10',
        border: 'border-purple-500/30',
      })
    }
    if (s.lighting ?? club.hasLighting) {
      list.push({
        id: 'lighting',
        label: 'Iluminación LED',
        description: 'Luces profesionales de alta potencia para turnos nocturnos.',
        icon: <Zap className="w-4 h-4 text-yellow-400" />,
        color: 'text-yellow-300',
        bg: 'bg-yellow-500/10',
        border: 'border-yellow-500/30',
      })
    }
    if (s.indoor ?? club.isIndoor) {
      list.push({
        id: 'indoor',
        label: 'Canchas Techadas',
        description: 'Instalaciones cubiertas para jugar sin preocuparte por la lluvia o el sol.',
        icon: <Sparkles className="w-4 h-4 text-teal-400" />,
        color: 'text-teal-300',
        bg: 'bg-teal-500/10',
        border: 'border-teal-500/30',
      })
    }
    if (s.grill ?? club.hasGrill) {
      list.push({
        id: 'grill',
        label: 'Parrilla / Quincho',
        description: 'Espacio de asador o quincho habilitado para tercer tiempo y peñas.',
        icon: <Flame className="w-4 h-4 text-orange-400" />,
        color: 'text-orange-300',
        bg: 'bg-orange-500/10',
        border: 'border-orange-500/30',
      })
    }
    if (s.wifi ?? club.hasWifi) {
      list.push({
        id: 'wifi',
        label: 'Wi-Fi Libre',
        description: 'Internet inalámbrico de alta velocidad en todo el predio.',
        icon: <Wifi className="w-4 h-4 text-emerald-400" />,
        color: 'text-emerald-300',
        bg: 'bg-emerald-500/10',
        border: 'border-emerald-500/30',
      })
    }
    if (s.equipment_rental ?? club.hasEquipmentRental) {
      list.push({
        id: 'equipment_rental',
        label: 'Alquiler de Paletas/Pelotas',
        description: 'Paletas de pádel, raquetas y tubos de pelotas disponibles para alquilar.',
        icon: <Trophy className="w-4 h-4 text-rose-400" />,
        color: 'text-rose-300',
        bg: 'bg-rose-500/10',
        border: 'border-rose-500/30',
      })
    }

    return list
  }, [club])

  // Modo de visualización de mapa: Satelital por defecto
  const [mapViewMode, setMapViewMode] = useState<'hybrid' | 'roadmap'>('hybrid')

  // URLs generadas para Google Maps y Waze
  const mapsEmbedUrl = useMemo(() => {
    return getGoogleMapsEmbedUrl({
      address: club.exactAddress || club.address,
      city: club.city,
      province: club.province || 'Argentina',
      google_maps_url: club.googleMapsUrl,
      coords: geocodedCoords,
      mapType: mapViewMode,
    })
  }, [club, geocodedCoords, mapViewMode])

  const mapsDirectUrl = useMemo(() => {
    return getGoogleMapsDirectUrl({
      address: club.exactAddress || club.address,
      city: club.city,
      province: club.province || 'Argentina',
      google_maps_url: club.googleMapsUrl,
    })
  }, [club])

  const wazeDirectUrl = useMemo(() => {
    return getWazeDirectUrl({
      address: club.exactAddress || club.address,
      city: club.city,
      province: club.province || 'Argentina',
      google_maps_url: club.googleMapsUrl,
      coords: geocodedCoords,
    })
  }, [club, geocodedCoords])

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col items-center overflow-x-hidden">
      {/* Contenedor Mobile First optimizado para Smartphones, Tablets y Notebooks */}
      <div className="w-full max-w-lg md:max-w-3xl lg:max-w-4xl flex-1 flex flex-col pb-16 border-x border-slate-900 bg-slate-950 min-w-0">
        
        {/* Barra Superior Flotante Mobile */}
        <header className="sticky top-0 z-30 px-4 py-3 flex items-center justify-between border-b border-slate-800/90 bg-slate-950/90 backdrop-blur-md">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Inicio</span>
          </Link>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setIsReservasModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 hover:border-emerald-500/50 text-xs font-semibold text-slate-200 transition-colors shadow-xs"
            >
              <CalendarIcon className="w-3.5 h-3.5 text-emerald-400" />
              <span>Mis reservas</span>
            </button>
          </div>
        </header>

        {/* Hero Card del Club con Detalles Visuales y Datos Reales */}
        <div className="relative p-5 bg-linear-to-b from-slate-900 via-slate-900/90 to-slate-950 border-b border-slate-800">
          <div className="flex items-start gap-3.5">
            <div className="w-14 h-14 rounded-2xl bg-linear-to-tr from-emerald-600 to-teal-400 p-0.5 shadow-lg shadow-emerald-950/50 shrink-0">
              <div className="w-full h-full bg-slate-950 rounded-[14px] flex items-center justify-center">
                <Trophy className="w-7 h-7 text-emerald-400" />
              </div>
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-black text-white tracking-tight truncate">
                  {club.name}
                </h1>
                <Badge className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 text-[10px] px-1.5 py-0 shrink-0">
                  ✓ Verificado
                </Badge>
              </div>

              <a
                href="#ubicacion"
                className="flex items-center gap-1.5 text-xs text-slate-300 hover:text-emerald-400 transition-colors mt-1 group"
                title="Ver ubicación en Google Maps"
              >
                <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0 group-hover:scale-110 transition-transform" />
                <span className="truncate font-medium underline underline-offset-2 decoration-slate-700 group-hover:decoration-emerald-400">
                  {club.address}, {club.city}
                </span>
                <span className="text-[10px] text-emerald-400/90 font-semibold bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20 shrink-0 hidden sm:inline-block">
                  Ver Mapa
                </span>
              </a>

              {/* Rating y contacto rápido */}
              <div className="flex items-center justify-between mt-2.5 pt-2 border-t border-slate-800/80 text-xs">
                {club.reviewsCount > 0 ? (
                  <div className="flex items-center gap-1 text-amber-400 font-bold">
                    <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                    <span>{club.rating}</span>
                    <span className="text-slate-400 font-normal text-[11px]">({club.reviewsCount} opiniones)</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 text-slate-300 font-medium text-xs">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-300 font-semibold">Club Habilitado</span>
                    <span className="text-slate-400 font-normal text-[11px]">(Nuevo en CancharClub)</span>
                  </div>
                )}

                <a
                  href={buildWhatsAppLink(club.whatsappPhone)}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1 text-emerald-400 hover:text-emerald-300 font-bold text-xs"
                >
                  <Phone className="w-3 h-3" />
                  <span>WhatsApp Club</span>
                </a>
              </div>
            </div>
          </div>

          {/* Chips de Características y Servicios del Club */}
          <div className="flex items-center gap-1.5 mt-3.5 overflow-x-auto no-scrollbar pb-0.5">
            {(club.services?.parking ?? club.hasParking) && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-800 text-[11px] text-slate-300 shrink-0">
                <Car className="w-3 h-3 text-blue-400" /> Estacionamiento
              </span>
            )}
            {(club.services?.cantina ?? club.hasCantina) && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-800 text-[11px] text-slate-300 shrink-0">
                <Coffee className="w-3 h-3 text-amber-400" /> Cantina / Bar
              </span>
            )}
            {(club.services?.showers ?? club.hasShowers) && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-800 text-[11px] text-slate-300 shrink-0">
                <Droplets className="w-3 h-3 text-cyan-400" /> Duchas
              </span>
            )}
            {(club.services?.cameras ?? club.hasCameras) && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-800 text-[11px] text-slate-300 shrink-0">
                <Video className="w-3 h-3 text-purple-400" /> Cámaras Partidos
              </span>
            )}
            {(club.services?.lighting ?? club.hasLighting) && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-800 text-[11px] text-slate-300 shrink-0">
                <Zap className="w-3 h-3 text-yellow-400" /> Iluminación LED
              </span>
            )}
            {(club.services?.indoor ?? club.isIndoor) && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-800 text-[11px] text-slate-300 shrink-0">
                <Sparkles className="w-3 h-3 text-teal-400" /> Canchas Techadas
              </span>
            )}
            {(club.services?.grill ?? club.hasGrill) && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-800 text-[11px] text-slate-300 shrink-0">
                <Flame className="w-3 h-3 text-orange-400" /> Parrilla
              </span>
            )}
            {(club.services?.wifi ?? club.hasWifi) && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-800 text-[11px] text-slate-300 shrink-0">
                <Wifi className="w-3 h-3 text-emerald-400" /> Wi-Fi
              </span>
            )}
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-800 text-[11px] text-slate-400 shrink-0">
              <Clock className="w-3 h-3 text-slate-400" /> {club.openHours}
            </span>
          </div>

          {/* Redes Sociales Oficiales del Club para Jugadores */}
          {Boolean(
            club.socialLinks &&
            (club.socialLinks.instagram || club.socialLinks.facebook || club.socialLinks.tiktok)
          ) && (
            <div className="flex items-center gap-2 mt-3 pt-3 border-t border-slate-800/80 overflow-x-auto no-scrollbar">
              <span className="text-[11px] font-bold text-slate-400 shrink-0">
                Redes del club:
              </span>

              {club.socialLinks?.instagram && (
                <a
                  href={normalizeSocialUrl('instagram', club.socialLinks.instagram)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-pink-500/10 hover:bg-pink-500/20 text-pink-300 hover:text-pink-200 border border-pink-500/30 transition-all text-xs font-semibold shrink-0 group shadow-xs cursor-pointer"
                  title="Visitar Instagram del club"
                >
                  <InstagramIcon className="w-3.5 h-3.5 text-pink-400 group-hover:scale-110 transition-transform" />
                  <span>{extractSocialHandle('instagram', club.socialLinks.instagram) || 'Instagram'}</span>
                </a>
              )}

              {club.socialLinks?.facebook && (
                <a
                  href={normalizeSocialUrl('facebook', club.socialLinks.facebook)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-300 hover:text-blue-200 border border-blue-500/30 transition-all text-xs font-semibold shrink-0 group shadow-xs cursor-pointer"
                  title="Visitar Facebook del club"
                >
                  <FacebookIcon className="w-3.5 h-3.5 text-blue-400 group-hover:scale-110 transition-transform" />
                  <span>{extractSocialHandle('facebook', club.socialLinks.facebook) || 'Facebook'}</span>
                </a>
              )}

              {club.socialLinks?.tiktok && (
                <a
                  href={normalizeSocialUrl('tiktok', club.socialLinks.tiktok)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/90 hover:bg-slate-800 text-slate-200 hover:text-white border border-slate-700 hover:border-slate-500 transition-all text-xs font-semibold shrink-0 group shadow-xs cursor-pointer"
                  title="Visitar TikTok del club"
                >
                  <TikTokIcon className="w-3.5 h-3.5 text-cyan-400 group-hover:scale-110 transition-transform" />
                  <span>{extractSocialHandle('tiktok', club.socialLinks.tiktok) || 'TikTok'}</span>
                </a>
              )}
            </div>
          )}

          {/* Banner de Información Destacada / Promoción del Club para los Jugadores */}
          {club.highlightText && (
            <div className="mt-4 relative overflow-hidden rounded-2xl border border-amber-500/40 bg-linear-to-r from-amber-950/40 via-slate-900/95 to-emerald-950/40 p-3.5 shadow-lg shadow-amber-950/20">
              <div className="absolute top-0 right-0 w-32 h-32 bg-amber-500/10 rounded-full blur-2xl pointer-events-none" />
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30 shrink-0 mt-0.5">
                  <Sparkles className="w-4 h-4 animate-pulse" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <Badge className="bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-bold px-2 py-0.5">
                      {club.highlightBadge || '🔥 Promoción Especial'}
                    </Badge>
                    <span className="text-[10px] text-emerald-400 font-semibold flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      Anuncio del Club
                    </span>
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed font-medium whitespace-pre-line">
                    {club.highlightText}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ────────────────────────────────────────────────────────── */}
        {/* PASO 1: SELECCIONAR DEPORTE                               */}
        {/* ────────────────────────────────────────────────────────── */}
        <section className="px-4 pt-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              1. Elegí tu Deporte en {club.name}
            </span>
          </div>

          <div className={`grid gap-2 ${
            club.sports.length === 1 ? 'grid-cols-1' :
            club.sports.length === 2 ? 'grid-cols-2' :
            'grid-cols-3'
          }`}>
            {club.sports.map((sp) => {
              const isSelected = selectedSport === sp
              const sportName = sp === 'FUTBOL' ? 'Fútbol' : sp === 'PADEL' ? 'Pádel' : sp === 'TENIS' ? 'Tenis' : 'Básquet'
              const sportIcon = sp === 'FUTBOL' ? '⚽' : sp === 'PADEL' ? '🎾' : sp === 'TENIS' ? '🎾' : '🏀'
              const countForSport = club.courts.filter(c => normalizeToSportCategory(c.sport) === normalizeToSportCategory(sp)).length

              return (
                <button
                  key={sp}
                  onClick={() => {
                    setUserSelectedSport(sp)
                    setSelectedCourtFilter('ALL')
                  }}
                  className={`py-3 px-2 rounded-2xl text-xs font-bold transition-all flex flex-col items-center gap-1 border active:scale-95 cursor-pointer ${
                    isSelected
                      ? 'bg-linear-to-b from-emerald-500/20 to-emerald-500/10 border-emerald-500 text-emerald-300 shadow-md shadow-emerald-950/40'
                      : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span className="text-xl leading-none">{sportIcon}</span>
                  <span className="font-extrabold text-[13px]">{sportName}</span>
                  <span className="text-[10px] font-normal text-slate-400">
                    {countForSport} {countForSport === 1 ? 'Cancha' : 'Canchas'}
                  </span>
                </button>
              )
            })}
          </div>
        </section>

        {/* ────────────────────────────────────────────────────────── */}
        {/* PASO 2: SELECTOR DE FECHAS ESTILO APP (CAROUSEL TÁCTIL)    */}
        {/* ────────────────────────────────────────────────────────── */}
        <section className="px-4 pt-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              2. Seleccioná el Día
            </span>
            <span className="text-xs text-emerald-400 font-semibold flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping inline-block" />
              {availableCount} turnos libres
            </span>
          </div>

          {/* Carousel Táctil de Días */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar touch-momentum pb-1">
            {availableDays.map((day) => {
              const isSelected = selectedDate === day.isoDate
              return (
                <button
                  key={day.isoDate}
                  onClick={() => setSelectedDate(day.isoDate)}
                  className={`flex flex-col items-center justify-center min-w-15.5 h-18.5 rounded-2xl border transition-all active:scale-95 shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-linear-to-b from-emerald-500 to-teal-600 border-emerald-400 text-white shadow-lg shadow-emerald-950/50'
                      : 'bg-slate-900/80 border-slate-800/90 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <span className={`text-[10px] font-bold uppercase tracking-wider ${
                    isSelected ? 'text-emerald-100' : 'text-slate-400'
                  }`}>
                    {day.dayName}
                  </span>
                  <span className="text-lg font-black leading-tight my-0.5">
                    {day.dayNumber}
                  </span>
                  <span className={`text-[10px] font-semibold ${
                    isSelected ? 'text-emerald-100' : 'text-slate-400'
                  }`}>
                    {day.monthName}
                  </span>
                </button>
              )
            })}

            {/* Input nativo de fecha para elegir cualquier día */}
            <div className="relative min-w-12.5 h-18.5 shrink-0">
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full z-10"
                title="Elegir otra fecha"
              />
              <div className="w-full h-full rounded-2xl border border-slate-800 bg-slate-900/60 flex flex-col items-center justify-center text-slate-400 hover:text-white">
                <CalendarIcon className="w-5 h-5" />
                <span className="text-[9px] mt-1 font-semibold">Más</span>
              </div>
            </div>
          </div>
        </section>

        {/* ────────────────────────────────────────────────────────── */}
        {/* FILTROS RÁPIDOS: HORARIOS Y CANCHAS                        */}
        {/* ────────────────────────────────────────────────────────── */}
        <section className="px-4 pt-4">
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar touch-momentum pb-1">
            <button
              onClick={() => setTimeFilter('ALL')}
              className={`px-3.5 py-2 min-h-10 rounded-xl text-xs font-bold shrink-0 transition-colors ${
                timeFilter === 'ALL'
                  ? 'bg-slate-200 text-slate-950'
                  : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              Todos los horarios
            </button>
            <button
              onClick={() => setTimeFilter('MAÑANA')}
              className={`px-3.5 py-2 min-h-10 rounded-xl text-xs font-bold shrink-0 transition-colors ${
                timeFilter === 'MAÑANA'
                  ? 'bg-emerald-500 text-slate-950 font-black'
                  : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              Mañana (hasta 14 hs)
            </button>
            <button
              onClick={() => setTimeFilter('TARDE')}
              className={`px-3.5 py-2 min-h-10 rounded-xl text-xs font-bold shrink-0 transition-colors ${
                timeFilter === 'TARDE'
                  ? 'bg-emerald-500 text-slate-950 font-black'
                  : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              Tarde (14 a 19 hs)
            </button>
            <button
              onClick={() => setTimeFilter('NOCHE')}
              className={`px-3.5 py-2 min-h-10 rounded-xl text-xs font-bold shrink-0 transition-colors ${
                timeFilter === 'NOCHE'
                  ? 'bg-emerald-500 text-slate-950 font-black'
                  : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              Noche (19 a 00 hs)
            </button>
          </div>

          {/* Modalidad de Fútbol si corresponde */}
          {selectedSport === 'FUTBOL' && (hasF11 || hasF7 || hasF5) && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar touch-momentum mt-2 pb-0.5">
              <span className="text-[10px] text-slate-400 font-semibold mr-0.5 shrink-0">Modalidad:</span>
              <button
                onClick={() => {
                  setSelectedFootballFormat('ALL')
                  setSelectedCourtFilter('ALL')
                }}
                className={`px-2.5 py-1 min-h-8 rounded-lg text-xs font-semibold shrink-0 transition-colors ${
                  selectedFootballFormat === 'ALL'
                    ? 'bg-slate-800 text-white border border-slate-700'
                    : 'bg-slate-950 border border-slate-800 text-slate-400'
                }`}
              >
                Todas
              </button>
              {hasF11 && (
                <button
                  onClick={() => {
                    setSelectedFootballFormat('FUTBOL11')
                    setSelectedCourtFilter('ALL')
                  }}
                  className={`px-3 py-1 min-h-8 rounded-lg text-xs font-bold shrink-0 transition-all flex items-center gap-1 ${
                    selectedFootballFormat === 'FUTBOL11'
                      ? 'bg-emerald-600 border border-emerald-500 text-white shadow-sm'
                      : 'bg-slate-950 border border-slate-800 text-emerald-400 hover:border-emerald-600/50'
                  }`}
                >
                  <span>⚽</span>
                  <span>Fútbol 11</span>
                </button>
              )}
              {hasF7 && (
                <button
                  onClick={() => {
                    setSelectedFootballFormat('FUTBOL7')
                    setSelectedCourtFilter('ALL')
                  }}
                  className={`px-3 py-1 min-h-8 rounded-lg text-xs font-medium shrink-0 transition-all flex items-center gap-1 ${
                    selectedFootballFormat === 'FUTBOL7'
                      ? 'bg-emerald-600 border border-emerald-500 text-white shadow-sm'
                      : 'bg-slate-950 border border-slate-800 text-slate-300'
                  }`}
                >
                  <span>⚽</span>
                  <span>Fútbol 7</span>
                </button>
              )}
              {hasF5 && (
                <button
                  onClick={() => {
                    setSelectedFootballFormat('FUTBOL5')
                    setSelectedCourtFilter('ALL')
                  }}
                  className={`px-3 py-1 min-h-8 rounded-lg text-xs font-medium shrink-0 transition-all flex items-center gap-1 ${
                    selectedFootballFormat === 'FUTBOL5'
                      ? 'bg-emerald-600 border border-emerald-500 text-white shadow-sm'
                      : 'bg-slate-950 border border-slate-800 text-slate-300'
                  }`}
                >
                  <span>⚽</span>
                  <span>Fútbol 5</span>
                </button>
              )}
            </div>
          )}

          {/* Filtro por Cancha si hay más de una */}
          {courtsList.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar touch-momentum mt-2 pb-0.5">
              <span className="text-[10px] text-slate-400 font-semibold mr-0.5 shrink-0">Cancha:</span>
              <button
                onClick={() => setSelectedCourtFilter('ALL')}
                className={`px-3 py-1.5 min-h-9 rounded-lg text-xs font-semibold shrink-0 transition-colors ${
                  selectedCourtFilter === 'ALL'
                    ? 'bg-slate-800 text-white border border-slate-700'
                    : 'bg-slate-950 border border-slate-800 text-slate-400'
                }`}
              >
                Todas
              </button>
              {courtsList.map((court) => {
                const s = (court.specificSport || court.sport || '').toUpperCase()
                const f = (court.features || []).join(' ').toLowerCase()
                const badge = s.includes('11') || f.includes('11') ? ' • F11' : s.includes('7') || f.includes('7') ? ' • F7' : s.includes('5') || f.includes('5') ? ' • F5' : ''
                return (
                  <button
                    key={court.id}
                    onClick={() => setSelectedCourtFilter(court.id)}
                    className={`px-3 py-1.5 min-h-9 rounded-lg text-xs font-semibold shrink-0 transition-colors ${
                      selectedCourtFilter === court.id
                        ? 'bg-emerald-500/20 border border-emerald-500 text-emerald-300'
                        : 'bg-slate-950 border border-slate-800 text-slate-400'
                    }`}
                  >
                    <span>{court.name}</span>
                    {badge && <span className="text-[10px] text-emerald-400 font-bold ml-1">{badge}</span>}
                  </button>
                )
              })}
            </div>
          )}
        </section>

        {/* ────────────────────────────────────────────────────────── */}
        {/* PLANO CENITAL EN VIVO CON ZOOM POR CANCHA                  */}
        {/* ────────────────────────────────────────────────────────── */}
        {!isPublicPaused && courtsList.length > 0 && (
          <AerialBookingExperience
            club={club}
            courts={courtsList}
            selectedDate={selectedDate}
            allGeneratedSlots={slots}
            occupiedSlots={occupiedSlots}
            claimId={activeClaim?.claimId}
            onSelectCourtFilter={(cid) => setSelectedCourtFilter(cid)}
          />
        )}

        {/* ────────────────────────────────────────────────────────── */}
        {/* PASO 3: LISTADO DE TURNOS DISPONIBLES                      */}
        {/* ────────────────────────────────────────────────────────── */}
        <section className="px-4 pt-5 flex-1">
          <div className="flex items-center justify-between mb-3">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              3. Turnos en {club.name}
            </span>
            <Badge variant="outline" className="text-[10px] border-emerald-500/40 text-emerald-400 bg-emerald-950/30">
              ⚡ Reserva con Seña Online
            </Badge>
          </div>

          {/* Banner de Prioridad Exclusiva de Lista de Espera si hay reclamo activo */}
          {activeClaim && (
            <div className="mb-4 p-4 rounded-2xl bg-linear-to-r from-emerald-950 via-teal-950 to-emerald-900 border-2 border-emerald-500/70 shadow-xl shadow-emerald-950/40 text-emerald-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in slide-in-from-top-2 duration-300">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 flex items-center justify-center shrink-0">
                  <Zap className="w-5 h-5 text-emerald-300 animate-pulse" />
                </div>
                <div>
                  <div className="font-extrabold text-sm text-white flex items-center gap-2 flex-wrap">
                    <span>¡Hola {activeClaim.customerName}! Turno liberado para vos</span>
                    <Badge className="bg-emerald-500 text-slate-950 font-black text-[10px] px-2">
                      PRIORIDAD 10 MIN
                    </Badge>
                  </div>
                  <p className="text-xs text-emerald-200/90 mt-0.5">
                    Se liberó el turno de las <strong>{activeClaim.timeSlot} hs</strong> del {activeClaim.date}. Tenés exclusividad antes de que se publique a otros.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center">
                <div className="text-right">
                  <span className="text-[10px] text-emerald-300 block font-medium">Prioridad vence en:</span>
                  <span className="font-mono font-black text-sm text-amber-300 bg-slate-950/60 px-2 py-0.5 rounded border border-amber-500/30">
                    {claimCountdownFormatted}
                  </span>
                </div>
              </div>
            </div>
          )}

          {isPublicPaused ? (
            <div className="bg-linear-to-b from-amber-950/40 to-slate-900 border border-amber-800/60 rounded-3xl p-6 text-center space-y-4 shadow-xl mb-6">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/20 border border-amber-500/40 text-amber-400 mx-auto flex items-center justify-center">
                <AlertCircle className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="font-bold text-white text-base">Reservas Online Momentáneamente en Pausa</h3>
                <p className="text-xs text-slate-300 max-w-sm mx-auto leading-relaxed">
                  Las reservas automáticas por la web están pausadas momentáneamente en {club.name}. Podés consultar disponibilidad y reservar tu turno directamente con la recepción del club por WhatsApp.
                </p>
              </div>
              <Button
                asChild
                className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-5 rounded-2xl shadow-lg shadow-emerald-950/40"
              >
                <a
                  href={buildWhatsAppLink(club.whatsappPhone, `¡Hola ${club.name}! Quisiera consultar disponibilidad y reservar una cancha para hoy.`)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Phone className="w-4 h-4 mr-2" />
                  Consultar Turnos por WhatsApp
                </a>
              </Button>
            </div>
          ) : club.courts.length === 0 ? (
            <div className="bg-linear-to-b from-slate-900 to-slate-950 border border-slate-800 rounded-3xl p-6 text-center space-y-4 shadow-xl mb-6">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 mx-auto flex items-center justify-center">
                <Clock className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="font-bold text-white text-base">Club en Configuración Inicial</h3>
                <p className="text-xs text-slate-300 max-w-sm mx-auto leading-relaxed">
                  {club.name} está finalizando la configuración de sus canchas y horarios en CancharClub. Muy pronto vas a poder reservar turnos online en segundos.
                </p>
              </div>
              {club.whatsappPhone && (
                <Button
                  asChild
                  className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-5 rounded-2xl shadow-lg shadow-emerald-950/40"
                >
                  <a
                    href={buildWhatsAppLink(club.whatsappPhone, `¡Hola ${club.name}! Vi su perfil en CancharClub y quisiera consultar disponibilidad de canchas.`)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Phone className="w-4 h-4 mr-2" />
                    Consultar Disponibilidad por WhatsApp
                  </a>
                </Button>
              )}
            </div>
          ) : filteredSlots.length === 0 ? (
            <div className="p-8 text-center bg-slate-900/50 rounded-3xl border border-slate-800 space-y-3">
              <Clock className="w-8 h-8 text-slate-400 mx-auto" />
              <div className="text-sm font-bold text-slate-200">
                {(() => {
                  const now = new Date()
                  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
                  return selectedDate === todayIso
                    ? 'No hay más turnos disponibles para hoy'
                    : 'No hay turnos para los filtros seleccionados'
                })()}
              </div>
              <p className="text-xs text-slate-400">
                {(() => {
                  const now = new Date()
                  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
                  return selectedDate === todayIso
                    ? 'Los horarios anteriores ya pasaron o están completos. Probá seleccionando el día de mañana.'
                    : 'Probá seleccionando otro día o quitando los filtros de horario.'
                })()}
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setTimeFilter('ALL')
                  setSelectedCourtFilter('ALL')
                }}
                className="text-xs rounded-xl border-slate-700 text-slate-200"
              >
                Ver todos los turnos
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Selector de Modo de Visualización: Por Horario (Cronológico) vs Lista Completa */}
              <div className="flex items-center justify-between bg-slate-900/60 p-2 rounded-xl border border-slate-800 text-xs">
                <span className="text-slate-400 font-medium text-[11px]">
                  {availableCount} {availableCount === 1 ? 'turno disponible' : 'turnos disponibles'}
                </span>
                <div className="inline-flex rounded-lg bg-slate-950 p-0.5 border border-slate-800 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setSlotViewMode('GROUPED')}
                    className={`px-2.5 py-1 rounded-md transition-all cursor-pointer flex items-center gap-1 ${
                      slotViewMode === 'GROUPED'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Clock className="w-3 h-3" />
                    <span>Por Horario</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSlotViewMode('LIST')}
                    className={`px-2.5 py-1 rounded-md transition-all cursor-pointer flex items-center gap-1 ${
                      slotViewMode === 'LIST'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Layers className="w-3 h-3" />
                    <span>Todas las Canchas</span>
                  </button>
                </div>
              </div>

              {slotViewMode === 'GROUPED' ? (
                /* Vista Agrupada por Hora: Ergonómica y rápida para móvil */
                <div className="space-y-3">
                  {groupedSlotsByHour.map((hourGroup) => {
                    const freeInHour = hourGroup.slots.filter(s => s.isAvailable).length

                    return (
                      <div
                        key={hourGroup.hour}
                        className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-hidden shadow-xs"
                      >
                        {/* Cabecera del Horario */}
                        <div className="flex items-center justify-between px-3.5 py-2.5 bg-slate-900/90 border-b border-slate-800/80">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-black text-emerald-400 tracking-tight">
                              HS {hourGroup.hour}
                            </span>
                            <span className="text-[11px] text-slate-400">
                              • {hourGroup.slots.length} {hourGroup.slots.length === 1 ? 'cancha' : 'canchas'}
                            </span>
                          </div>
                          <span className={`text-[11px] font-semibold ${
                            freeInHour > 0 ? 'text-emerald-400' : 'text-slate-500'
                          }`}>
                            {freeInHour > 0
                              ? `${freeInHour} ${freeInHour === 1 ? 'disponible' : 'disponibles'}`
                              : 'Completo'}
                          </span>
                        </div>

                        {/* Canchas disponibles en este horario */}
                        <div className="p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {hourGroup.slots.map((slot, sIdx) => {
                            const checkoutUrl = slot.isClaimMatch && activeClaim
                              ? `/club/${club.slug}/checkout?tenantId=${club.id}&courtId=${slot.courtId}&courtName=${encodeURIComponent(slot.courtName)}&time=${slot.time}&date=${selectedDate}&total=${slot.totalPrice}&deposit=${slot.depositPrice}&sport=${encodeURIComponent(slot.specificSport || slot.sport)}&club=${encodeURIComponent(club.name)}&claimId=${activeClaim.claimId}&name=${encodeURIComponent(activeClaim.customerName)}&phone=${encodeURIComponent(activeClaim.customerPhone)}`
                              : `/club/${club.slug}/checkout?tenantId=${club.id}&courtId=${slot.courtId}&courtName=${encodeURIComponent(slot.courtName)}&time=${slot.time}&date=${selectedDate}&total=${slot.totalPrice}&deposit=${slot.depositPrice}&sport=${encodeURIComponent(slot.specificSport || slot.sport)}&club=${encodeURIComponent(club.name)}`

                            return (
                              <div
                                key={`${slot.courtId}-${slot.time}-${sIdx}`}
                                className={`p-2.5 rounded-xl border flex items-center justify-between gap-2.5 transition-all ${
                                  slot.isClaimMatch
                                    ? 'bg-emerald-950/60 border-emerald-400 ring-1 ring-emerald-500/40'
                                    : slot.isAvailable
                                    ? 'bg-slate-950/80 border-slate-800 hover:border-emerald-500/50'
                                    : 'bg-slate-950/40 border-slate-800/60 opacity-60'
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="font-bold text-xs text-slate-100 truncate flex items-center justify-between gap-1">
                                    <div className="flex items-center gap-1.5 truncate">
                                      <span className="truncate">{slot.courtName}</span>
                                      {slot.isClaimMatch && (
                                        <Badge className="bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[9px] px-1 py-0">
                                          Tu Turno
                                        </Badge>
                                      )}
                                    </div>
                                    <a
                                      href={`https://api.whatsapp.com/send?text=${encodeURIComponent(
                                        `¡Miren esta cancha en ${club.name}! 🎾\n*${slot.courtName}*\nTurno: ${slot.time} hs (${selectedDate})\nTarifa: ${formatARS(slot.totalPrice)}\n\nReservá tu turno acá:\nhttps://cancharclub.com.ar/club/${club.slug}/cancha/${slot.courtId}`
                                      )}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      title="Compartir cancha por WhatsApp"
                                      className="text-slate-400 hover:text-emerald-400 p-1 rounded-md hover:bg-slate-800 transition-colors shrink-0"
                                    >
                                      <Share2 className="w-3 h-3" />
                                    </a>
                                  </div>
                                  {slot.features && slot.features.length > 0 && (
                                    <div className="flex items-center gap-1 mt-0.5 truncate">
                                      {slot.features.slice(0, 2).map((feat, fIdx) => (
                                        <span key={fIdx} className="text-[9px] px-1.5 py-0.2 rounded bg-slate-800/90 text-slate-300 font-medium truncate">
                                          {formatSurface(feat)}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  <div className="text-[11px] text-slate-400 mt-1">
                                    Total {formatARS(slot.totalPrice)} • <span className="text-emerald-400 font-bold">Seña {formatARS(slot.depositPrice)}</span>
                                  </div>
                                </div>

                                <div className="shrink-0">
                                  {slot.isClaimMatch ? (
                                    <Link href={checkoutUrl}>
                                      <Button
                                        size="sm"
                                        className="h-8 px-2.5 rounded-lg bg-linear-to-r from-emerald-500 to-teal-400 text-slate-950 font-black text-xs shadow-md shadow-emerald-950/40 gap-1 active:scale-95"
                                      >
                                        <Zap className="w-3 h-3 fill-slate-950" />
                                        <span>Reclamar</span>
                                      </Button>
                                    </Link>
                                  ) : slot.isAvailable ? (
                                    <Link href={checkoutUrl}>
                                      <Button
                                        size="sm"
                                        className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs shadow-xs gap-1 active:scale-95"
                                      >
                                        <span>Reservar</span>
                                        <ChevronRight className="w-3 h-3" />
                                      </Button>
                                    </Link>
                                  ) : (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => {
                                        setWaitlistSlot({
                                          courtId: slot.courtId,
                                          courtName: slot.courtName,
                                          time: slot.time,
                                          sport: slot.sport,
                                        })
                                        setIsWaitlistOpen(true)
                                      }}
                                      className="h-7 px-2 text-[11px] text-amber-400/90 hover:bg-amber-950/40 rounded-lg gap-1 font-semibold cursor-pointer"
                                      title="Avisarme si se libera"
                                    >
                                      <Bell className="w-3 h-3 text-amber-400" />
                                      <span>Avisar</span>
                                    </Button>
                                  )}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                /* Vista Lista Clásica de Tarjetas */
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {filteredSlots.map((slot, index) => {
                    const checkoutUrl = slot.isClaimMatch && activeClaim
                      ? `/club/${club.slug}/checkout?tenantId=${club.id}&courtId=${slot.courtId}&courtName=${encodeURIComponent(slot.courtName)}&time=${slot.time}&date=${selectedDate}&total=${slot.totalPrice}&deposit=${slot.depositPrice}&sport=${encodeURIComponent(slot.specificSport || slot.sport)}&club=${encodeURIComponent(club.name)}&claimId=${activeClaim.claimId}&name=${encodeURIComponent(activeClaim.customerName)}&phone=${encodeURIComponent(activeClaim.customerPhone)}`
                      : `/club/${club.slug}/checkout?tenantId=${club.id}&courtId=${slot.courtId}&courtName=${encodeURIComponent(slot.courtName)}&time=${slot.time}&date=${selectedDate}&total=${slot.totalPrice}&deposit=${slot.depositPrice}&sport=${encodeURIComponent(slot.specificSport || slot.sport)}&club=${encodeURIComponent(club.name)}`

                    return (
                      <Card
                        key={`${slot.courtId}-${slot.time}-${index}`}
                        className={`transition-all rounded-2xl ${
                          slot.isClaimMatch
                            ? 'bg-emerald-950/40 border-2 border-emerald-400 shadow-xl shadow-emerald-950/60 ring-2 ring-emerald-500/30'
                            : slot.isAvailable
                            ? 'bg-slate-900/80 border border-slate-800 hover:border-emerald-500/50 hover:shadow-lg hover:shadow-emerald-950/20 active:scale-[0.99]'
                            : 'bg-slate-900/40 border border-slate-800/70'
                        }`}
                      >
                        <CardContent className="p-3.5 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            {/* Pill de Hora Grande */}
                            <div className={`w-14 h-14 rounded-2xl flex flex-col items-center justify-center font-black shrink-0 border ${
                              slot.isClaimMatch
                                ? 'bg-emerald-950 border-emerald-400 text-emerald-200 shadow-sm'
                                : slot.isAvailable
                                ? 'bg-slate-950 border-emerald-500/30 text-slate-100 shadow-sm'
                                : 'bg-slate-950 border-slate-800 text-slate-400'
                            }`}>
                              <span className={`text-[10px] font-bold tracking-wider ${slot.isClaimMatch ? 'text-amber-300' : 'text-emerald-400'}`}>
                                HS
                              </span>
                              <span className="text-base font-black leading-none">{slot.time}</span>
                            </div>

                            {/* Información de la Cancha y Precios */}
                            <div className="min-w-0">
                              <div className="font-bold text-sm text-slate-100 truncate flex items-center justify-between gap-1.5">
                                <div className="flex items-center gap-1.5 truncate">
                                  <span className="truncate">{slot.courtName}</span>
                                  {slot.isClaimMatch && (
                                    <Badge className="bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[9px] px-1 py-0">
                                      Tu Turno
                                    </Badge>
                                  )}
                                </div>
                                <a
                                  href={`https://api.whatsapp.com/send?text=${encodeURIComponent(
                                    `¡Miren esta cancha en ${club.name}! 🎾\n*${slot.courtName}*\nTurno: ${slot.time} hs (${selectedDate})\nTarifa: ${formatARS(slot.totalPrice)}\n\nReservá tu turno acá:\nhttps://cancharclub.com.ar/club/${club.slug}/cancha/${slot.courtId}`
                                  )}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  title="Compartir cancha por WhatsApp"
                                  className="text-slate-400 hover:text-emerald-400 p-1 rounded-md hover:bg-slate-800 transition-colors shrink-0"
                                >
                                  <Share2 className="w-3.5 h-3.5" />
                                </a>
                              </div>
                              
                              {/* Features chips con formato legible */}
                              {slot.features && slot.features.length > 0 && (
                                <div className="flex items-center gap-1 mt-0.5">
                                  {slot.features.slice(0, 2).map((feat, fIdx) => (
                                    <span key={fIdx} className="text-[9px] px-1.5 py-0.2 rounded bg-slate-800/90 text-slate-300 font-medium">
                                      {formatSurface(feat)}
                                    </span>
                                  ))}
                                </div>
                              )}

                              <div className="text-xs text-slate-400 mt-1">
                                Total {formatARS(slot.totalPrice)} • <span className="text-emerald-400 font-extrabold">Seña {formatARS(slot.depositPrice)}</span>
                              </div>
                            </div>
                          </div>

                          {/* Botón de Acción Táctil */}
                          <div className="shrink-0">
                            {slot.isClaimMatch ? (
                              <Link href={checkoutUrl}>
                                <Button
                                  size="sm"
                                  className="h-10 px-3.5 rounded-xl bg-linear-to-r from-emerald-500 to-teal-400 text-slate-950 font-black text-xs shadow-lg shadow-emerald-950/50 gap-1.5 active:scale-95 transition-transform"
                                >
                                  <Zap className="w-3.5 h-3.5 fill-slate-950" />
                                  <span>Reclamar</span>
                                </Button>
                              </Link>
                            ) : slot.isAvailable ? (
                              <Link href={checkoutUrl}>
                                <Button
                                  size="sm"
                                  className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs shadow-md shadow-emerald-950/40 gap-1 active:scale-95 transition-transform"
                                >
                                  <span>Reservar</span>
                                  <ChevronRight className="w-3.5 h-3.5" />
                                </Button>
                              </Link>
                            ) : (
                              <div className="flex flex-col items-end gap-1.5">
                                <Badge variant="secondary" className={`text-[10px] ${
                                  slot.isWaitlistPriority
                                    ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                    : 'bg-slate-800 text-slate-400'
                                }`}>
                                  {slot.isWaitlistPriority ? 'Prioridad 10 min' : 'Ocupado'}
                                </Badge>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    setWaitlistSlot({
                                      courtId: slot.courtId,
                                      courtName: slot.courtName,
                                      time: slot.time,
                                      sport: slot.sport,
                                    })
                                    setIsWaitlistOpen(true)
                                  }}
                                  className="h-8 px-2.5 text-xs border-amber-500/40 text-amber-300 hover:bg-amber-950/50 hover:text-amber-200 font-bold rounded-xl gap-1.5 transition-colors cursor-pointer"
                                >
                                  <Bell className="w-3.5 h-3.5 text-amber-400" />
                                  <span>Avisarme</span>
                                </Button>
                              </div>
                            )}
                          </div>
                        </CardContent>
                      </Card>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </section>

        {/* ────────────────────────────────────────────────────────── */}
        {/* SERVICIOS E INSTALACIONES DEL CLUB                          */}
        {/* ────────────────────────────────────────────────────────── */}
        {activeServicesList.length > 0 && (
          <section className="px-4 pt-6">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">Servicios e Instalaciones</h3>
                  <p className="text-[11px] text-slate-400">Comodidades disponibles para los jugadores en {club.name}</p>
                </div>
              </div>
              <Badge variant="outline" className="text-slate-400 border-slate-800 text-[10px]">
                {activeServicesList.length} servicios
              </Badge>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {activeServicesList.map((srv) => (
                <div
                  key={srv.id}
                  className="p-3 rounded-xl bg-slate-900/70 border border-slate-800/80 hover:border-slate-700 transition-colors flex items-start gap-3"
                >
                  <div className={`p-2 rounded-lg ${srv.bg} ${srv.border} border shrink-0 mt-0.5`}>
                    {srv.icon}
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className={`text-xs font-bold ${srv.color} block`}>
                      {srv.label}
                    </span>
                    <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                      {srv.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* ────────────────────────────────────────────────────────── */}
        {/* UBICACIÓN Y CÓMO LLEGAR (GOOGLE MAPS)                      */}
        {/* ────────────────────────────────────────────────────────── */}
        <section id="ubicacion" className="px-4 pt-6 scroll-mt-6">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800">
              <div className="flex items-start gap-3">
                <div className="p-2.5 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 shrink-0 mt-0.5">
                  <MapPin className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-white">Ubicación y Cómo Llegar</h3>
                    <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] px-2 py-0.5">
                      GPS Directo
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-300 mt-1 font-medium">
                    {club.exactAddress || club.address}, {club.city}{club.province ? `, ${club.province}` : ''}
                  </p>
                  {club.addressReference && (
                    <p className="text-[11px] text-emerald-400/90 mt-1 flex items-center gap-1.5 font-medium">
                      <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>Referencia:</span>
                      <span className="italic">{club.addressReference}</span>
                    </p>
                  )}
                </div>
              </div>

              {/* Botones de acción rápida */}
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {/* Selector Satélite / Mapa Callejero */}
                <div className="inline-flex items-center p-0.5 rounded-xl bg-slate-900 border border-slate-800 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setMapViewMode('hybrid')}
                    className={`px-2.5 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${
                      mapViewMode === 'hybrid'
                        ? 'bg-emerald-600 text-white shadow-xs font-bold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                    title="Vista satelital de Google Maps"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Satélite</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMapViewMode('roadmap')}
                    className={`px-2.5 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${
                      mapViewMode === 'roadmap'
                        ? 'bg-emerald-600 text-white shadow-xs font-bold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                    title="Vista callejera de Google Maps"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    <span>Mapa</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => handleCopyAddress(`${club.exactAddress || club.address}, ${club.city}`)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-700 text-xs font-medium transition-colors cursor-pointer"
                  title="Copiar dirección"
                >
                  {copiedAddress ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-emerald-400">Copiada</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copiar</span>
                    </>
                  )}
                </button>

                <a
                  href={mapsDirectUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-md shadow-emerald-950/40 transition-colors cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>Google Maps</span>
                  <ExternalLink className="w-3 h-3 opacity-70" />
                </a>

                <a
                  href={wazeDirectUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-600/30 hover:bg-cyan-600/50 text-cyan-200 border border-cyan-500/40 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Navigation className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Waze</span>
                  <ExternalLink className="w-3 h-3 opacity-70" />
                </a>
              </div>
            </div>

            {/* Mapa Interactivo */}
            {mapsEmbedUrl ? (
              <div className="relative w-full h-64 sm:h-72 rounded-xl overflow-hidden border border-slate-800 bg-slate-950/60 shadow-inner">
                <iframe
                  title={`Mapa de ubicación de ${club.name}`}
                  src={mapsEmbedUrl}
                  width="100%"
                  height="100%"
                  style={{ border: 0, filter: 'contrast(1.05)' }}
                  allowFullScreen={false}
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                  className="w-full h-full"
                />
                <div className="absolute bottom-2 right-2 pointer-events-none">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-900/90 border border-slate-800 text-[10px] text-slate-300 font-mono shadow-md backdrop-blur-xs">
                    <MapPin className="w-2.5 h-2.5 text-emerald-400" />
                    {mapViewMode === 'hybrid' ? 'Google Maps Satelital' : 'Google Maps'}
                  </span>
                </div>
              </div>
            ) : (
              <div className="p-6 rounded-xl border border-slate-800 bg-slate-950/40 text-center space-y-3">
                <div className="w-12 h-12 rounded-full bg-emerald-500/10 text-emerald-400 flex items-center justify-center mx-auto">
                  <MapPin className="w-6 h-6" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-white">{club.exactAddress || club.address}</h4>
                  <p className="text-xs text-slate-400">{club.city}{club.province ? `, ${club.province}` : ''}</p>
                </div>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <a
                    href={mapsDirectUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-md transition-colors"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>Abrir en Google Maps</span>
                  </a>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Footer Seguridad y Confianza */}
        <footer className="px-4 pt-8 text-center text-xs text-slate-400 space-y-3">
          {Boolean(
            club.socialLinks &&
            (club.socialLinks.instagram || club.socialLinks.facebook || club.socialLinks.tiktok)
          ) && (
            <div className="flex items-center justify-center gap-2 pb-1">
              <span className="text-[11px] text-slate-400 mr-1 font-medium">Seguinos:</span>
              {club.socialLinks?.instagram && (
                <a
                  href={normalizeSocialUrl('instagram', club.socialLinks.instagram)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-pink-400 hover:text-pink-300 hover:border-pink-500/40 transition-colors"
                  aria-label="Instagram del club"
                  title="Instagram"
                >
                  <InstagramIcon className="w-4 h-4" />
                </a>
              )}
              {club.socialLinks?.facebook && (
                <a
                  href={normalizeSocialUrl('facebook', club.socialLinks.facebook)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-blue-400 hover:text-blue-300 hover:border-blue-500/40 transition-colors"
                  aria-label="Facebook del club"
                  title="Facebook"
                >
                  <FacebookIcon className="w-4 h-4" />
                </a>
              )}
              {club.socialLinks?.tiktok && (
                <a
                  href={normalizeSocialUrl('tiktok', club.socialLinks.tiktok)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white hover:border-slate-600 transition-colors"
                  aria-label="TikTok del club"
                  title="TikTok"
                >
                  <TikTokIcon className="w-4 h-4" />
                </a>
              )}
            </div>
          )}

          <div className="flex items-center justify-center gap-1.5 text-emerald-400/90 font-medium">
            <ShieldCheck className="w-4 h-4" />
            <span>Pago seguro protegido mediante Mercado Pago</span>
          </div>
          <p className="text-[11px] text-slate-400">
            Confirmación automática e inmediata con comprobante digital para WhatsApp de {club.name}.
          </p>
          <p className="text-xs text-slate-500 pt-3 border-t border-slate-800/40">
            © 2026 CancharClub. Todos los derechos reservados.
          </p>
        </footer>

        {/* Modal de Lista de Espera Automática */}
        {waitlistSlot && (
          <WaitlistModal
            isOpen={isWaitlistOpen}
            onClose={() => {
              setIsWaitlistOpen(false)
              setWaitlistSlot(null)
            }}
            tenantId={club.id}
            courtId={waitlistSlot.courtId}
            courtName={waitlistSlot.courtName}
            date={selectedDate}
            timeSlot={waitlistSlot.time}
          />
        )}

        {/* Modal de Consulta de Reservas para Jugadores */}
        <PlayerBookingsModal
          open={isReservasModalOpen}
          onOpenChange={setIsReservasModalOpen}
        />
      </div>
    </div>
  )
}
