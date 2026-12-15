import { isAbonoBooking } from '@/lib/utils'
import { timeStrToMins } from '@/lib/aerial-map-utils'

export interface DashboardKpiCourtInput {
  id: string
  name: string
  is_active?: boolean | null
}

export interface DashboardKpiBookingInput {
  id: string
  court_id: string
  starts_at: string
  ends_at?: string | null
  status: string
  total_amount_ars: number
  balance_due: number
  is_abono?: boolean | null
  recurring_slot_id?: string | null
  internal_notes?: string | null
}

export interface DashboardKpiSummary {
  inPlayCount: number
  totalCourts: number
  isToday: boolean
  pendingBalanceArs: number
  pendingBookingsCount: number
  primeOccupancyPct: number
  dailyRevenueArs: number
  dailyBookingsCount: number
  dailyOccupancyPct: number
}

const PRIME_START_MINS = 18 * 60 // 18:00
const PRIME_END_MINS = 24 * 60   // 24:00
const PRIME_SLOTS_PER_COURT = 12 // 18:00..23:30 en bloques de 30 min
const DAILY_SLOTS_PER_COURT = 24 // 12 horas operativas estándar = 24 bloques de 30 min

export function computeDashboardKpis(params: {
  courts: DashboardKpiCourtInput[]
  bookings: DashboardKpiBookingInput[]
  selectedDate: string
  todayIso: string
  currentTimeStr: string
  formatTimeArg: (iso?: string | null) => string
}): DashboardKpiSummary {
  const { courts, bookings, selectedDate, todayIso, currentTimeStr, formatTimeArg } = params
  const activeCourts = courts.filter((c) => c.is_active !== false)
  const totalCourts = activeCourts.length
  const activeCourtIds = new Set(activeCourts.map((c) => c.id))
  const isToday = selectedDate === todayIso

  const nowMins = timeStrToMins(currentTimeStr || '19:00')
  const inPlayCourtIds = new Set<string>()
  const primeOccupiedKeys = new Set<string>()
  const dailyOccupiedKeys = new Set<string>()

  let pendingBalanceArs = 0
  let pendingBookingsCount = 0
  let dailyRevenueArs = 0
  let dailyBookingsCount = 0

  for (const b of bookings) {
    if (String(b.status) === 'CANCELLED') continue
    if (totalCourts > 0 && !activeCourtIds.has(b.court_id)) continue

    dailyBookingsCount++
    dailyRevenueArs += Number(b.total_amount_ars) || 0

    const isAbono = isAbonoBooking({
      is_abono: Boolean(b.is_abono),
      recurring_slot_id: b.recurring_slot_id,
      internal_notes: b.internal_notes,
    })

    const balance = Number(b.balance_due) || 0
    if (!isAbono && balance > 0) {
      pendingBalanceArs += balance
      pendingBookingsCount++
    }

    const sTime = formatTimeArg(b.starts_at)
    const eTime = b.ends_at ? formatTimeArg(b.ends_at) : ''
    const sMins = timeStrToMins(sTime)
    let eMins = eTime ? timeStrToMins(eTime) : sMins + 60
    if (eMins <= sMins) {
      eMins = sMins + 60
    }

    if (isToday && nowMins >= sMins && nowMins < eMins) {
      inPlayCourtIds.add(b.court_id)
    }

    // Cubrir bloques de 30 minutos para calcular ocupación prime (18-24) y global
    for (let m = sMins; m < eMins; m += 30) {
      dailyOccupiedKeys.add(`${b.court_id}_${m}`)
      if (m >= PRIME_START_MINS && m < PRIME_END_MINS) {
        primeOccupiedKeys.add(`${b.court_id}_${m}`)
      }
    }
  }

  const totalPrimeSlots = Math.max(1, totalCourts * PRIME_SLOTS_PER_COURT)
  const totalDailySlots = Math.max(1, totalCourts * DAILY_SLOTS_PER_COURT)

  const primeOccupancyPct =
    totalCourts === 0 ? 0 : Math.min(100, Math.round((primeOccupiedKeys.size / totalPrimeSlots) * 100))
  const dailyOccupancyPct =
    totalCourts === 0 ? 0 : Math.min(100, Math.round((dailyOccupiedKeys.size / totalDailySlots) * 100))

  return {
    inPlayCount: isToday ? inPlayCourtIds.size : Math.min(totalCourts, dailyBookingsCount),
    totalCourts,
    isToday,
    pendingBalanceArs,
    pendingBookingsCount,
    primeOccupancyPct,
    dailyRevenueArs,
    dailyBookingsCount,
    dailyOccupancyPct,
  }
}
