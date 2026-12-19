'use client'

import { useMemo, useState } from 'react'
import {
  Activity,
  Clock,
  DollarSign,
  Flame,
  Zap,
  CheckCircle2,
  Loader2,
  UserPlus,
  Plus,
  Banknote,
  ArrowRightLeft,
  QrCode,
} from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { toast } from 'sonner'
import { formatARS, getArgentinaTodayIso, isAbonoBooking } from '@/lib/utils'
import { type ClubScheduleConfig } from '@/lib/time-slots'
import { computeSlotPrice, type QuickBookingPriceRule } from './quick-booking-modal'
import type { CalendarBooking, CourtItem } from './calendar-grid'
import { AerialComplexMap, type AerialCourtState } from '@/components/shared/aerial-complex-map'
import {
  timeStrToMins,
  minsToTimeStr,
  type AerialCourtInput,
  type AerialComplexLayout,
} from '@/lib/aerial-map-utils'
import { createManualBooking, settleBookingBalance } from '@/actions/booking.actions'
import { saveClubAerialLayout } from '@/actions/club.actions'
import { useUserRole } from '@/hooks/use-tenant-id'

interface LiveComplexPanelProps {
  tenantId: string
  courts: CourtItem[]
  bookings: CalendarBooking[]
  selectedDate: string
  currentTimeStr: string
  priceRules?: QuickBookingPriceRule[]
  schedule: ClubScheduleConfig
  formatTimeArg: (iso?: string | null) => string
  onRefreshBookings: () => void
  onSelectBookingDetails: (booking: CalendarBooking) => void
  onOpenQuickBook: (courtId: string, time: string) => void
  initialAerialLayout?: AerialComplexLayout | null
}

export function LiveComplexPanel({
  tenantId,
  courts,
  bookings,
  selectedDate,
  currentTimeStr,
  priceRules = [],
  schedule,
  formatTimeArg,
  onRefreshBookings,
  onSelectBookingDetails,
  onOpenQuickBook,
  initialAerialLayout = null,
}: LiveComplexPanelProps) {
  const { isOwner } = useUserRole()
  const activeCourts = useMemo(() => courts.filter((c) => c.is_active !== false), [courts])
  const [selectedCourtId, setSelectedCourtId] = useState<string | null>(() => activeCourts[0]?.id || null)
  const [activeTimeFilter, setActiveTimeFilter] = useState<string>('Ahora')
  const [customLayout, setCustomLayout] = useState<AerialComplexLayout | null>(() => initialAerialLayout ?? null)
  const [walkInLoading, setWalkInLoading] = useState(false)
  const [settlingBookingId, setSettlingBookingId] = useState<string | null>(null)
  const [settleMethodPickId, setSettleMethodPickId] = useState<string | null>(null)

  const todayIso = getArgentinaTodayIso()
  const isToday = selectedDate === todayIso

  const inspectTime = useMemo(() => {
    if (activeTimeFilter !== 'Ahora') return activeTimeFilter
    const [hh, mm] = (currentTimeStr || '19:00').split(':').map(Number)
    const rounded = (mm || 0) < 30 ? '00' : '30'
    return `${String(hh || 19).padStart(2, '0')}:${rounded}`
  }, [activeTimeFilter, currentTimeStr])

  const inspectMins = useMemo(() => timeStrToMins(inspectTime), [inspectTime])

  const nonCancelledBookings = useMemo(
    () => bookings.filter((b) => String(b.status) !== 'CANCELLED'),
    [bookings]
  )

  // KPIs Operativos (estilo Picado + Bandeja Prime 18–24 hs)
  const kpis = useMemo(() => {
    const inPlayCourtIds = new Set<string>()
    const inPlayCourtNames: string[] = []
    let remainingToday = 0
    let nextStartTime: string | null = null
    let balancePendingArs = 0

    const currentNowMins = timeStrToMins(currentTimeStr || '19:00')

    for (const b of nonCancelledBookings) {
      const sTime = formatTimeArg(b.starts_at)
      const eTime = formatTimeArg(b.ends_at)
      const sMins = timeStrToMins(sTime)
      let eMins = timeStrToMins(eTime)
      if (eMins <= sMins) eMins = sMins + 60

      if (inspectMins >= sMins && inspectMins < eMins) {
        if (!inPlayCourtIds.has(b.court_id)) {
          inPlayCourtIds.add(b.court_id)
          const c = activeCourts.find((item) => item.id === b.court_id)
          if (c) inPlayCourtNames.push(c.name)
        }
      }

      if (sMins > currentNowMins) {
        remainingToday++
        if (!nextStartTime || sTime < nextStartTime) {
          nextStartTime = sTime
        }
      }

      const isAbono = isAbonoBooking({
        is_abono: b.is_abono,
        recurring_slot_id: b.recurring_slot_id,
        internal_notes: b.internal_notes,
      })
      if (!isAbono && b.balance_due > 0) {
        balancePendingArs += b.balance_due
      }
    }

    // Ocupación franja prime (18:00 a 24:00)
    const primeStart = 18 * 60
    const closingMins = timeStrToMins(schedule.closing_time === '00:00' ? '24:00' : schedule.closing_time || '23:30')
    const effectiveClosing = closingMins <= primeStart ? 24 * 60 : Math.min(24 * 60, closingMins)
    const primeSlotCapacityPerCourt = Math.max(1, Math.floor((effectiveClosing - primeStart) / 30))
    const totalPrimeCapacity = activeCourts.length * primeSlotCapacityPerCourt

    let occupiedPrimeHalfHours = 0
    for (const b of nonCancelledBookings) {
      const sMins = timeStrToMins(formatTimeArg(b.starts_at))
      let eMins = timeStrToMins(formatTimeArg(b.ends_at))
      if (eMins <= sMins) eMins = sMins + 60
      const overlapStart = Math.max(sMins, primeStart)
      const overlapEnd = Math.min(eMins, effectiveClosing)
      if (overlapEnd > overlapStart) {
        occupiedPrimeHalfHours += Math.round((overlapEnd - overlapStart) / 30)
      }
    }
    const primeOccupancyPct = totalPrimeCapacity > 0
      ? Math.min(100, Math.round((occupiedPrimeHalfHours / totalPrimeCapacity) * 100))
      : 0

    return {
      inPlayCount: inPlayCourtIds.size,
      totalCourts: activeCourts.length,
      inPlayNames: inPlayCourtNames.slice(0, 4).join(', '),
      remainingToday,
      nextStartTime,
      balancePendingArs,
      primeOccupancyPct,
    }
  }, [nonCancelledBookings, activeCourts, inspectMins, currentTimeStr, formatTimeArg, schedule.closing_time])

  const aerialCourts: AerialCourtInput[] = useMemo(
    () =>
      activeCourts.map((c) => ({
        id: c.id,
        name: c.name,
        sport: c.sport,
        isIndoor: c.is_indoor,
        hasLights: c.has_lights ?? c.has_lighting,
        isActive: c.is_active,
        slotDurationMinutes: c.slot_duration === 'MIN_60' ? 60 : c.slot_duration === 'MIN_120' ? 120 : 90,
      })),
    [activeCourts]
  )

  const bookingsByCourt = useMemo(() => {
    const map = new Map<string, CalendarBooking[]>()
    for (const c of activeCourts) {
      map.set(c.id, [])
    }
    for (const b of nonCancelledBookings) {
      const list = map.get(b.court_id)
      if (list) list.push(b)
    }
    for (const list of map.values()) {
      list.sort((a, b) => formatTimeArg(a.starts_at).localeCompare(formatTimeArg(b.starts_at)))
    }
    return map
  }, [activeCourts, nonCancelledBookings, formatTimeArg])

  const courtStates = useMemo<Record<string, AerialCourtState>>(() => {
    const rec: Record<string, AerialCourtState> = {}
    for (const court of activeCourts) {
      const list = bookingsByCourt.get(court.id) || []
      const activeBooking = list.find((b) => {
        const sMins = timeStrToMins(formatTimeArg(b.starts_at))
        let eMins = timeStrToMins(formatTimeArg(b.ends_at))
        if (eMins <= sMins) eMins = sMins + 60
        return inspectMins >= sMins && inspectMins < eMins
      })

      const nextBooking = list.find((b) => timeStrToMins(formatTimeArg(b.starts_at)) > inspectMins)
      const pendingBalance = list.reduce((sum, b) => sum + (b.balance_due > 0 ? b.balance_due : 0), 0)
      const hasMissing = list.some((b) => Boolean(b.internal_notes?.includes('[Faltan')))

      rec[court.id] = {
        isOccupied: Boolean(activeBooking),
        statusText: activeBooking
          ? `Hasta ${formatTimeArg(activeBooking.ends_at)}`
          : nextBooking
          ? `Libre hasta ${formatTimeArg(nextBooking.starts_at)}`
          : 'Libre hoy',
        activeBookingName: activeBooking?.customer_name,
        balanceDueArs: pendingBalance,
        hasMissingPlayers: hasMissing,
      }
    }
    return rec
  }, [activeCourts, bookingsByCourt, inspectMins, formatTimeArg])

  const inspectedCourt = useMemo(
    () => activeCourts.find((c) => c.id === selectedCourtId) || activeCourts[0] || null,
    [activeCourts, selectedCourtId]
  )

  const inspectedCourtBookings = useMemo(
    () => (inspectedCourt ? bookingsByCourt.get(inspectedCourt.id) || [] : []),
    [inspectedCourt, bookingsByCourt]
  )

  const isInspectedCourtCurrentlyFree = useMemo(() => {
    if (!inspectedCourt) return false
    return !inspectedCourtBookings.some((b) => {
      const sMins = timeStrToMins(formatTimeArg(b.starts_at))
      let eMins = timeStrToMins(formatTimeArg(b.ends_at))
      if (eMins <= sMins) eMins = sMins + 60
      return inspectMins >= sMins && inspectMins < eMins
    })
  }, [inspectedCourt, inspectedCourtBookings, inspectMins, formatTimeArg])

  const handleWalkInNow = async () => {
    if (!inspectedCourt || !tenantId) return
    setWalkInLoading(true)
    try {
      const durationMins =
        inspectedCourt.slot_duration === 'MIN_60'
          ? 60
          : inspectedCourt.slot_duration === 'MIN_120'
          ? 120
          : 90
      const startTime = inspectTime
      const priceArs = computeSlotPrice(inspectedCourt.id, selectedDate, startTime, priceRules)
      const startsAt = `${selectedDate}T${startTime}:00-03:00`

      const res = await createManualBooking({
        tenant_id: tenantId,
        court_id: inspectedCourt.id,
        court_name: inspectedCourt.name,
        customer_name: `Walk-in ${inspectedCourt.name} (${startTime})`,
        starts_at: startsAt,
        total_amount_ars: priceArs,
        deposit_amount_ars: 0,
        origin: 'WALK_IN',
        payment_method: 'CASH',
        duration_minutes: durationMins,
        internal_notes: `Prendida al instante en mostrador (${startTime} - ${minsToTimeStr(timeStrToMins(startTime) + durationMins)})`,
      })

      if (!res.success) {
        toast.error(res.error || 'No se pudo activar la cancha ahora')
        return
      }
      toast.success(`¡${inspectedCourt.name} activada desde las ${startTime} hs!`)
      onRefreshBookings()
    } catch {
      toast.error('Error creando turno rápido en mostrador')
    } finally {
      setWalkInLoading(false)
    }
  }

  const handleQuickSettle = async (
    booking: CalendarBooking,
    method: 'CASH' | 'TRANSFER' | 'QR_MP'
  ) => {
    setSettlingBookingId(booking.id)
    try {
      const res = await settleBookingBalance({
        booking_id: booking.id,
        amount_ars: booking.balance_due,
        payment_method: method,
        notes: 'Cobro rápido desde Torre de Control en Vivo',
      })
      if (!res.success) {
        toast.error(res.error || 'No se pudo cobrar el saldo')
        return
      }
      toast.success(`¡Saldo de ${formatARS(booking.balance_due)} cobrado a ${booking.customer_name}!`)
      setSettleMethodPickId(null)
      onRefreshBookings()
    } catch {
      toast.error('Error al cobrar saldo')
    } finally {
      setSettlingBookingId(null)
    }
  }

  const handleSaveAerialLayout = async (
    nextLayout: AerialComplexLayout | null
  ): Promise<{ success: boolean; error?: string }> => {
    try {
      const res = await saveClubAerialLayout(tenantId, nextLayout)
      if (!res.success) {
        toast.error(res.error || 'No se pudo guardar la vista de las canchas')
        return { success: false, error: res.error }
      }
      setCustomLayout(res.layout ?? null)
      toast.success(
        nextLayout
          ? 'Vista del complejo guardada correctamente'
          : 'Vista restablecida al orden automático'
      )
      return { success: true }
    } catch {
      toast.error('Error de conexión al guardar la vista')
      return { success: false, error: 'Error de conexión al guardar la vista' }
    }
  }

  const timeScrubberOptions = ['Ahora', '18:00', '19:00', '20:00', '21:00', '22:00', '23:00']

  return (
    <div className="space-y-4">
      {/* 4 KPIs Operativos */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-3.5 rounded-2xl bg-white/95 dark:bg-[#0C1220] border-slate-200/90 dark:border-white/[0.08] shadow-xs dark:shadow-lg dark:shadow-black/30">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Canchas en juego
            </span>
            <Activity className="w-4 h-4 text-emerald-600 dark:text-lime-400" />
          </div>
          <div className="mt-1.5 font-display text-xl font-black text-slate-900 dark:text-white tabular-nums">
            {kpis.inPlayCount} <span className="text-sm font-semibold text-slate-400">de {kpis.totalCourts}</span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
            {kpis.inPlayNames || 'Todas disponibles ahora'}
          </p>
        </Card>

        <Card className="p-3.5 rounded-2xl bg-white/95 dark:bg-[#0C1220] border-slate-200/90 dark:border-white/[0.08] shadow-xs dark:shadow-lg dark:shadow-black/30">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Turnos que faltan hoy
            </span>
            <Clock className="w-4 h-4 text-sky-600 dark:text-sky-400" />
          </div>
          <div className="mt-1.5 font-display text-xl font-black text-slate-900 dark:text-white tabular-nums">
            {kpis.remainingToday}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
            {kpis.nextStartTime ? `Próximo: ${kpis.nextStartTime} hs` : 'Sin turnos pendientes hoy'}
          </p>
        </Card>

        <Card className="p-3.5 rounded-2xl bg-amber-50/80 dark:bg-[#141008]/95 border-amber-300/90 dark:border-amber-500/35 shadow-xs dark:shadow-lg dark:shadow-black/30">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
              Por cobrar en mostrador
            </span>
            <DollarSign className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-1.5 text-xl font-black text-amber-900 dark:text-amber-300 font-mono tabular-nums">
            {formatARS(kpis.balancePendingArs)}
          </div>
          <p className="text-[11px] text-amber-700/80 dark:text-amber-200/70 truncate mt-0.5">
            Saldo pendiente de turnos del día
          </p>
        </Card>

        <Card className="p-3.5 rounded-2xl bg-white/95 dark:bg-[#0C1220] border-slate-200/90 dark:border-white/[0.08] shadow-xs dark:shadow-lg dark:shadow-black/30">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Ocupación Prime (18 a 24)
            </span>
            <Flame className="w-4 h-4 text-orange-500 dark:text-orange-400" />
          </div>
          <div className="mt-1.5 font-display text-xl font-black text-emerald-700 dark:text-lime-300 tabular-nums">
            {kpis.primeOccupancyPct}%
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
            Franja horaria de mayor facturación
          </p>
        </Card>
      </div>

      {/* Plano Cenital + Inspector Operativo en 1 Toque */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-7 min-w-0">
          <AerialComplexMap
            courts={aerialCourts}
            courtStates={courtStates}
            selectedCourtId={selectedCourtId}
            onSelectCourt={(id) => setSelectedCourtId(id)}
            timeScrubberOptions={timeScrubberOptions}
            activeTimeFilter={activeTimeFilter}
            onChangeTimeFilter={setActiveTimeFilter}
            mode="OWNER"
            headline={isToday ? 'Torre de Control — El complejo ahora' : `Estado del complejo (${selectedDate})`}
            subtitle="Tocá cualquier cancha para prender walk-in o cobrar saldo en mostrador."
            customLayout={customLayout}
            canEditLayout={isOwner}
            onSaveLayout={handleSaveAerialLayout}
          />
        </div>

        {/* Panel de Acciones Rápidas de la Cancha Seleccionada */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] bg-white/95 dark:bg-[#0C1220] p-4 space-y-3.5 min-w-0 shadow-xs dark:shadow-xl dark:shadow-black/30">
          {inspectedCourt ? (
            <>
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80 dark:border-white/[0.08]">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h4 className="font-display text-base font-black text-slate-900 dark:text-white truncate">{inspectedCourt.name}</h4>
                    <Badge
                      className={
                        isInspectedCourtCurrentlyFree
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35 text-[10px]'
                          : 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35 text-[10px]'
                      }
                    >
                      {isInspectedCourtCurrentlyFree ? `Libre (${inspectTime})` : `En juego (${inspectTime})`}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {inspectedCourtBookings.length} {inspectedCourtBookings.length === 1 ? 'turno hoy' : 'turnos hoy'}
                  </p>
                </div>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onOpenQuickBook(inspectedCourt.id, inspectTime)}
                  className="h-8 text-xs rounded-xl border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#080D18] text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white gap-1 shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-emerald-600 dark:text-lime-400" />
                  <span>Agendar</span>
                </Button>
              </div>

              {/* Botón 1 toque: Prender ahora (Walk-in sin reserva previa) */}
              {isToday && isInspectedCourtCurrentlyFree && (
                <Button
                  type="button"
                  disabled={walkInLoading}
                  onClick={handleWalkInNow}
                  className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-lime-400 dark:hover:bg-lime-300 dark:text-slate-950 font-black text-xs gap-2 shadow-sm dark:shadow-[0_0_20px_rgba(212,255,0,0.16)] cursor-pointer"
                >
                  {walkInLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Zap className="w-4 h-4" />
                  )}
                  <span>Prender ahora ({inspectTime} hs — sin reserva)</span>
                </Button>
              )}

              {/* Lista de turnos de esta cancha con cobro 1-toque */}
              <div className="space-y-2 max-h-96 overflow-y-auto pr-0.5">
                {inspectedCourtBookings.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-[#080D18] rounded-xl border border-dashed border-slate-200 dark:border-white/[0.08]">
                    Sin reservas registradas para {inspectedCourt.name} en esta fecha.
                  </div>
                ) : (
                  inspectedCourtBookings.map((b) => {
                    const startT = formatTimeArg(b.starts_at)
                    const endT = formatTimeArg(b.ends_at)
                    const isAbono = isAbonoBooking({
                      is_abono: b.is_abono,
                      recurring_slot_id: b.recurring_slot_id,
                      internal_notes: b.internal_notes,
                    })
                    const faltanMatch = b.internal_notes?.match(/\[Faltan\s+(\d+)\s+jugadores\]/i)
                    const isPicking = settleMethodPickId === b.id
                    const isSettling = settlingBookingId === b.id

                    return (
                      <div
                        key={b.id}
                        className="p-3 rounded-xl bg-slate-50/90 dark:bg-[#080D18] border border-slate-200/90 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.16] transition-colors space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectBookingDetails(b)}
                            className="text-left min-w-0 flex-1 cursor-pointer"
                          >
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-mono font-bold text-emerald-700 dark:text-lime-300 tabular-nums">
                                {startT}–{endT}
                              </span>
                              <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                                {b.customer_name}
                              </span>
                              {isAbono && (
                                <Badge className="bg-purple-500/15 text-purple-800 dark:text-purple-300 border-purple-500/30 text-[9px] px-1.5 py-0">
                                  Fijo
                                </Badge>
                              )}
                              {faltanMatch && (
                                <Badge className="bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-500/30 text-[9px] px-1.5 py-0 gap-0.5">
                                  <UserPlus className="w-2.5 h-2.5" />
                                  Faltan {faltanMatch[1]}
                                </Badge>
                              )}
                            </div>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                              Total {formatARS(b.total_amount_ars)}
                              {b.deposit_amount_ars > 0 ? ` · Seña ${formatARS(b.deposit_amount_ars)}` : ''}
                            </span>
                          </button>

                          {!isAbono && b.balance_due > 0 ? (
                            <Button
                              type="button"
                              size="sm"
                              disabled={isSettling}
                              onClick={() => setSettleMethodPickId(isPicking ? null : b.id)}
                              className="h-8 px-2.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white dark:bg-amber-400 dark:hover:bg-amber-300 dark:text-slate-950 font-black text-[11px] shrink-0 cursor-pointer tabular-nums"
                            >
                              {isSettling ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                `Cobrar ${formatARS(b.balance_due)}`
                              )}
                            </Button>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {isAbono ? 'Abono' : 'Pago'}
                            </span>
                          )}
                        </div>

                        {isPicking && !isAbono && b.balance_due > 0 && (
                          <div className="pt-2 border-t border-slate-200/80 dark:border-white/[0.08] flex items-center gap-1.5 flex-wrap">
                            <span className="text-[10px] text-slate-400 mr-1">Medio:</span>
                            <Button
                              type="button"
                              size="sm"
                              disabled={isSettling}
                              onClick={() => handleQuickSettle(b, 'CASH')}
                              className="h-7 px-2 text-[10px] rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white gap-1 cursor-pointer"
                            >
                              <Banknote className="w-3 h-3" />
                              Efectivo
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              disabled={isSettling}
                              onClick={() => handleQuickSettle(b, 'TRANSFER')}
                              className="h-7 px-2 text-[10px] rounded-lg bg-sky-600 hover:bg-sky-500 text-white gap-1 cursor-pointer"
                            >
                              <ArrowRightLeft className="w-3 h-3" />
                              Transf.
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              disabled={isSettling}
                              onClick={() => handleQuickSettle(b, 'QR_MP')}
                              className="h-7 px-2 text-[10px] rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white gap-1 cursor-pointer"
                            >
                              <QrCode className="w-3 h-3" />
                              QR MP
                            </Button>
                          </div>
                        )}
                      </div>
                    )
                  })
                )}
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-400">Seleccioná una cancha del plano para ver acciones en vivo.</p>
          )}
        </div>
      </div>
    </div>
  )
}
