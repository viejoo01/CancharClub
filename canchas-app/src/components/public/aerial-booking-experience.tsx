'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Clock,
  Users,
  Minus,
  Plus,
  Sparkles,
  ArrowRight,
  ZoomOut,
  Package,
  UserPlus,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { formatARS, getArgentinaTimeStr, getArgentinaTodayIso } from '@/lib/utils'
import type { ClubData, CourtDefinition, GeneratedSlot } from '@/config/clubs-catalog'
import type { OccupiedSlotInfo } from '@/actions/club.actions'
import {
  AerialComplexMap,
  type AerialCourtState,
} from '@/components/shared/aerial-complex-map'
import {
  computeCourtLiveStatusAtTime,
  getDefaultPlayersCount,
  type AerialCourtInput,
  type ClubExtraItem,
} from '@/lib/aerial-map-utils'

interface AerialBookingExperienceProps {
  club: ClubData
  courts: CourtDefinition[]
  selectedDate: string
  allGeneratedSlots: GeneratedSlot[]
  occupiedSlots: OccupiedSlotInfo[]
  claimId?: string
  onSelectCourtFilter?: (courtId: string) => void
}

export function AerialBookingExperience({
  club,
  courts,
  selectedDate,
  allGeneratedSlots,
  occupiedSlots,
  claimId,
  onSelectCourtFilter,
}: AerialBookingExperienceProps) {
  const [zoomedCourtId, setZoomedCourtId] = useState<string | null>(null)
  const [activeTimeFilter, setActiveTimeFilter] = useState<string>('Ahora')
  const [selectedSlotTime, setSelectedSlotTime] = useState<string | null>(null)
  const [playersCount, setPlayersCount] = useState<number>(4)
  const [missingPlayersEnabled, setMissingPlayersEnabled] = useState<boolean>(false)
  const [missingPlayersCount, setMissingPlayersCount] = useState<number>(2)
  const [selectedExtras, setSelectedExtras] = useState<Record<string, number>>({})

  const activeExtras: ClubExtraItem[] = useMemo(
    () => (club.extras || []).filter((e) => e.isActive !== false && e.priceArs > 0),
    [club.extras]
  )

  const todayIso = getArgentinaTodayIso()
  const nowArgTime = getArgentinaTimeStr()

  const aerialCourts: AerialCourtInput[] = useMemo(
    () =>
      courts.map((c) => ({
        id: c.id,
        name: c.name,
        sport: c.sport,
        specificSport: c.specificSport,
        features: c.features,
        isActive: true,
        slotDurationMinutes: c.slotDurationMinutes,
      })),
    [courts]
  )

  const slotsByCourt = useMemo(() => {
    const map = new Map<string, Array<GeneratedSlot & { isAvailable: boolean }>>()
    for (const c of courts) {
      map.set(c.id, [])
    }

    for (const slot of allGeneratedSlots) {
      if (selectedDate === todayIso && slot.time <= nowArgTime) continue
      if (selectedDate < todayIso) continue

      const isOccupied = occupiedSlots.some((occ) => {
        const matchCourt =
          occ.courtId === 'any' ||
          occ.courtId === slot.courtId ||
          (occ.courtName &&
            slot.courtName &&
            occ.courtName.toLowerCase() === slot.courtName.toLowerCase())
        return matchCourt && occ.time === slot.time
      })

      const list = map.get(slot.courtId)
      if (list) {
        list.push({ ...slot, isAvailable: !isOccupied })
      }
    }
    return map
  }, [courts, allGeneratedSlots, occupiedSlots, selectedDate, todayIso, nowArgTime])

  const timeScrubberOptions = useMemo(() => {
    const base = ['Ahora']
    const eveningDefaults = ['19:00', '20:00', '21:00', '22:00', '23:00']
    const allTimes = new Set<string>()
    for (const list of slotsByCourt.values()) {
      for (const s of list) {
        if (eveningDefaults.includes(s.time) || s.time.endsWith(':00')) {
          allTimes.add(s.time)
        }
      }
    }
    const sorted = Array.from(allTimes).sort((a, b) => a.localeCompare(b)).slice(0, 6)
    return [...base, ...(sorted.length > 0 ? sorted : eveningDefaults)]
  }, [slotsByCourt])

  const inspectTime = useMemo(() => {
    if (activeTimeFilter !== 'Ahora') return activeTimeFilter
    const [hh, mm] = nowArgTime.split(':').map(Number)
    const rounded = (mm || 0) < 30 ? '00' : '30'
    return `${String(hh || 18).padStart(2, '0')}:${rounded}`
  }, [activeTimeFilter, nowArgTime])

  const courtStates = useMemo<Record<string, AerialCourtState>>(() => {
    const record: Record<string, AerialCourtState> = {}
    for (const court of courts) {
      const cSlots = slotsByCourt.get(court.id) || []
      const occupiedTimes = cSlots.filter((s) => !s.isAvailable).map((s) => s.time)
      // Also include raw occupiedSlots before "today past filter" when inspecting Ahora
      for (const occ of occupiedSlots) {
        const matchCourt =
          occ.courtId === 'any' ||
          occ.courtId === court.id ||
          (occ.courtName && occ.courtName.toLowerCase() === court.name.toLowerCase())
        if (matchCourt && !occupiedTimes.includes(occ.time)) {
          occupiedTimes.push(occ.time)
        }
      }

      const availableTimes = cSlots.filter((s) => s.isAvailable).map((s) => s.time)
      const liveStatus = computeCourtLiveStatusAtTime({
        inspectTime,
        slotDurationMinutes: court.slotDurationMinutes,
        occupiedTimes,
        availableTimes,
      })

      record[court.id] = {
        isOccupied: liveStatus.isOccupied,
        statusText: liveStatus.statusText,
        priceLabel: court.pricePerHour > 0 ? formatARS(court.pricePerHour) : undefined,
        freeSlots: availableTimes,
      }
    }
    return record
  }, [courts, slotsByCourt, occupiedSlots, inspectTime])

  const selectedCourt = useMemo(
    () => (zoomedCourtId ? courts.find((c) => c.id === zoomedCourtId) || null : null),
    [courts, zoomedCourtId]
  )

  const selectedCourtSlots = useMemo(
    () => (selectedCourt ? slotsByCourt.get(selectedCourt.id) || [] : []),
    [selectedCourt, slotsByCourt]
  )

  const resolvedSlotTime = useMemo(() => {
    const available = selectedCourtSlots.filter((s) => s.isAvailable)
    if (selectedSlotTime && available.some((a) => a.time === selectedSlotTime)) {
      return selectedSlotTime
    }
    if (activeTimeFilter !== 'Ahora' && available.some((a) => a.time === activeTimeFilter)) {
      return activeTimeFilter
    }
    return available[0]?.time || null
  }, [selectedCourtSlots, selectedSlotTime, activeTimeFilter])

  const handleSelectCourt = (courtId: string | null) => {
    setZoomedCourtId(courtId)
    if (courtId) {
      const found = courts.find((c) => c.id === courtId)
      if (found) {
        setPlayersCount(getDefaultPlayersCount(found.sport, found.specificSport, found.name))
        const available = (slotsByCourt.get(found.id) || []).filter((s) => s.isAvailable)
        if (activeTimeFilter !== 'Ahora' && available.some((a) => a.time === activeTimeFilter)) {
          setSelectedSlotTime(activeTimeFilter)
        } else {
          setSelectedSlotTime(available[0]?.time || null)
        }
      }
    } else {
      setSelectedSlotTime(null)
    }
    if (courtId && onSelectCourtFilter) {
      onSelectCourtFilter(courtId)
    } else if (!courtId && onSelectCourtFilter) {
      onSelectCourtFilter('ALL')
    }
  }

  const chosenSlot = useMemo(
    () => selectedCourtSlots.find((s) => s.time === resolvedSlotTime && s.isAvailable) || null,
    [selectedCourtSlots, resolvedSlotTime]
  )

  const extrasSubtotalArs = useMemo(() => {
    return activeExtras.reduce((sum, ex) => {
      const qty = Math.max(0, selectedExtras[ex.id] || 0)
      if (qty === 0) return sum
      return sum + (ex.pricingMode === 'FLAT' ? ex.priceArs : ex.priceArs * qty)
    }, 0)
  }, [activeExtras, selectedExtras])

  const baseTotalArs = chosenSlot?.totalPrice || selectedCourt?.pricePerHour || 0
  const finalTotalArs = baseTotalArs + extrasSubtotalArs
  const baseDepositArs = chosenSlot
    ? chosenSlot.depositPrice
    : Math.round(baseTotalArs * (selectedCourt?.depositPercentage || 0.5))
  const perPlayerArs = playersCount > 0 ? Math.round(finalTotalArs / playersCount) : finalTotalArs

  const checkoutHref = useMemo(() => {
    if (!selectedCourt || !chosenSlot) return null
    const q = new URLSearchParams({
      courtId: selectedCourt.id,
      courtName: selectedCourt.name,
      date: selectedDate,
      time: chosenSlot.time,
      total: String(chosenSlot.totalPrice),
      deposit: String(chosenSlot.depositPrice),
      sport: selectedCourt.sport,
      tenantId: club.id,
      players: String(playersCount),
    })
    if (claimId) q.set('claimId', claimId)
    if (missingPlayersEnabled && missingPlayersCount > 0) {
      q.set('missingPlayers', String(missingPlayersCount))
    }
    const extrasList = Object.entries(selectedExtras)
      .filter(([, qty]) => qty > 0)
      .map(([id, qty]) => ({ id, qty }))
    if (extrasList.length > 0) {
      q.set('extras', JSON.stringify(extrasList))
    }
    return `/club/${club.slug}/checkout?${q.toString()}`
  }, [
    selectedCourt,
    chosenSlot,
    selectedDate,
    club.id,
    club.slug,
    playersCount,
    claimId,
    missingPlayersEnabled,
    missingPlayersCount,
    selectedExtras,
  ])

  const buildQuickPeekHref = (courtId: string, time: string) => {
    const c = courts.find((item) => item.id === courtId)
    const slot = (slotsByCourt.get(courtId) || []).find((s) => s.time === time)
    const q = new URLSearchParams({
      courtId,
      courtName: c?.name || 'Cancha',
      date: selectedDate,
      time,
      total: String(slot?.totalPrice || c?.pricePerHour || 25000),
      deposit: String(slot?.depositPrice || Math.round((c?.pricePerHour || 25000) * 0.5)),
      sport: c?.sport || 'PADEL',
      tenantId: club.id,
    })
    if (claimId) q.set('claimId', claimId)
    return `/club/${club.slug}/checkout?${q.toString()}`
  }

  if (courts.length === 0) return null

  return (
    <section className="px-4 pt-5">
      <div className="flex items-center justify-between mb-2.5 gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
          Plano Interactivo en Vivo — Tocá una cancha para hacer zoom
        </span>
        {zoomedCourtId && (
          <button
            type="button"
            onClick={() => handleSelectCourt(null)}
            className="text-[11px] font-bold text-emerald-400 hover:text-emerald-300 flex items-center gap-1 cursor-pointer shrink-0"
          >
            <ZoomOut className="w-3.5 h-3.5" />
            <span>Vista completa</span>
          </button>
        )}
      </div>

      <div className={zoomedCourtId ? 'grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start' : ''}>
        {/* Mapa Cenital con Zoom */}
        <div className={zoomedCourtId ? 'lg:col-span-7 min-w-0' : 'w-full min-w-0'}>
          <AerialComplexMap
            courts={aerialCourts}
            courtStates={courtStates}
            selectedCourtId={zoomedCourtId}
            onSelectCourt={handleSelectCourt}
            timeScrubberOptions={timeScrubberOptions}
            activeTimeFilter={activeTimeFilter}
            onChangeTimeFilter={setActiveTimeFilter}
            mode="PUBLIC"
            customLayout={club.aerialLayout || null}
            headline={
              activeTimeFilter === 'Ahora'
                ? `Prendé tu cancha en ${club.name}`
                : `Disponibilidad a las ${activeTimeFilter} hs`
            }
            subtitle="Las encendidas están en juego; tocá cualquier cancha para hacer zoom y reservar."
            quickPeekSlotHref={buildQuickPeekHref}
          />
        </div>

        {/* Drawer lateral (Desktop) / Panel táctil debajo del mapa (Mobile) al hacer zoom */}
        {selectedCourt && (
          <div className="lg:col-span-5 rounded-2xl border border-emerald-500/35 bg-slate-900/95 p-4 shadow-2xl space-y-3.5 min-w-0">
            {/* Switcher rápido entre canchas sin salir del zoom */}
            {courts.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                {courts.map((c) => {
                  const isCurr = c.id === selectedCourt.id
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => handleSelectCourt(c.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 transition-colors cursor-pointer ${
                        isCurr
                          ? 'bg-emerald-500 text-slate-950'
                          : 'bg-slate-950 border border-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      {c.name}
                    </button>
                  )
                })}
              </div>
            )}

            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 text-[10px]">
                    {selectedCourt.slotDurationMinutes || 60} min
                  </Badge>
                  <span className="text-[11px] text-slate-400 truncate">
                    {selectedCourt.features.slice(0, 2).join(' · ') || 'Lista para jugar'}
                  </span>
                </div>
                <h4 className="text-base font-black text-white mt-1 truncate">
                  {selectedCourt.name}
                </h4>
              </div>
              <span className="text-sm font-mono font-black text-emerald-400 shrink-0">
                {formatARS(finalTotalArs)}
              </span>
            </div>

            {/* Grilla de horarios disponibles de la cancha */}
            <div className="space-y-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                <Clock className="w-3 h-3 text-emerald-400" />
                <span>Elegí horario disponible:</span>
              </span>

              {selectedCourtSlots.filter((s) => s.isAvailable).length === 0 ? (
                <p className="text-xs text-slate-400 bg-slate-950/70 p-3 rounded-xl border border-slate-800">
                  No quedan horarios libres hoy en esta cancha. Probá otra fecha arriba o cambiá de cancha.
                </p>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 max-h-44 overflow-y-auto pr-0.5">
                  {selectedCourtSlots.map((slot) => {
                    const isPicked = slot.time === resolvedSlotTime && slot.isAvailable
                    return (
                      <button
                        key={slot.time}
                        type="button"
                        disabled={!slot.isAvailable}
                        onClick={() => setSelectedSlotTime(slot.time)}
                        className={`py-2 px-1.5 rounded-xl text-xs font-mono font-bold border transition-all ${
                          !slot.isAvailable
                            ? 'bg-slate-950/50 border-slate-900 text-slate-600 line-through cursor-not-allowed'
                            : isPicked
                            ? 'bg-emerald-500 border-emerald-400 text-slate-950 shadow-md shadow-emerald-950/50 cursor-pointer'
                            : 'bg-slate-950 border-slate-800 text-slate-200 hover:border-emerald-500/50 cursor-pointer'
                        }`}
                      >
                        {slot.time}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Extras opcionales configurados por el club */}
            {activeExtras.length > 0 && (
              <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Package className="w-3 h-3 text-emerald-400" />
                  <span>¿Necesitás sumar algo?</span>
                </span>
                <div className="space-y-1.5">
                  {activeExtras.map((ex) => {
                    const qty = selectedExtras[ex.id] || 0
                    const max = ex.pricingMode === 'FLAT' ? 1 : Math.max(1, ex.maxQty || 4)
                    return (
                      <div key={ex.id} className="flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <span className="font-semibold text-slate-200 block truncate">{ex.name}</span>
                          <span className="text-[10px] text-emerald-400 font-mono">
                            +{formatARS(ex.priceArs)} {ex.pricingMode === 'PER_UNIT' ? 'c/u' : 'fijo'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedExtras((prev) => ({
                                ...prev,
                                [ex.id]: Math.max(0, (prev[ex.id] || 0) - 1),
                              }))
                            }
                            className="w-7 h-7 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 hover:bg-slate-800 flex items-center justify-center cursor-pointer"
                            aria-label={`Restar ${ex.name}`}
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="w-5 text-center font-mono font-bold text-white">{qty}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedExtras((prev) => ({
                                ...prev,
                                [ex.id]: Math.min(max, (prev[ex.id] || 0) + 1),
                              }))
                            }
                            className="w-7 h-7 rounded-lg bg-slate-900 border border-slate-700 text-emerald-400 hover:bg-slate-800 flex items-center justify-center cursor-pointer"
                            aria-label={`Sumar ${ex.name}`}
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Calculadora "Sale $X cada uno" + Flag "Nos faltan jugadores" */}
            <div className="p-3 rounded-xl bg-slate-950/90 border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Users className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-white block">
                      Sale {formatARS(perPlayerArs)} cada uno
                    </span>
                    <span className="text-[10px] text-slate-400">
                      Dividido entre {playersCount} jugadores
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPlayersCount((p) => Math.max(2, p - 1))}
                    className="w-7 h-7 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 hover:bg-slate-800 flex items-center justify-center cursor-pointer"
                    aria-label="Menos jugadores"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="w-6 text-center font-mono text-xs font-bold text-white">{playersCount}</span>
                  <button
                    type="button"
                    onClick={() => setPlayersCount((p) => Math.min(24, p + 1))}
                    className="w-7 h-7 rounded-lg bg-slate-900 border border-slate-700 text-emerald-400 hover:bg-slate-800 flex items-center justify-center cursor-pointer"
                    aria-label="Más jugadores"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={missingPlayersEnabled}
                    onChange={(e) => setMissingPlayersEnabled(e.target.checked)}
                    className="w-4 h-4 accent-emerald-500 rounded cursor-pointer"
                  />
                  <span className="flex items-center gap-1 font-semibold">
                    <UserPlus className="w-3.5 h-3.5 text-sky-400" />
                    Nos faltan jugadores
                  </span>
                </label>

                {missingPlayersEnabled && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setMissingPlayersCount((n) => Math.max(1, n - 1))}
                      className="w-6 h-6 rounded bg-slate-900 border border-slate-700 text-slate-300 flex items-center justify-center cursor-pointer"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="w-5 text-center font-mono text-xs font-bold text-sky-300">
                      {missingPlayersCount}
                    </span>
                    <button
                      type="button"
                      onClick={() => setMissingPlayersCount((n) => Math.min(6, n + 1))}
                      className="w-6 h-6 rounded bg-slate-900 border border-slate-700 text-sky-300 flex items-center justify-center cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* CTA Reservar */}
            {checkoutHref ? (
              <Button
                asChild
                className="w-full h-11 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs shadow-lg shadow-emerald-950/50 gap-1.5"
              >
                <Link href={checkoutHref}>
                  <Sparkles className="w-4 h-4" />
                  <span>
                    Reservar {chosenSlot?.time} hs · Seña {formatARS(baseDepositArs)}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </Button>
            ) : (
              <Button disabled className="w-full h-11 rounded-xl text-xs font-bold">
                Elegí un horario disponible
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
