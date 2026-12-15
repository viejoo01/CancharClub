'use client'

import { useMemo } from 'react'
import Link from 'next/link'
import {
  Activity,
  DollarSign,
  Flame,
  CalendarCheck2,
  ArrowUpRight,
  Map as MapIcon,
  CheckCircle2,
} from 'lucide-react'
import { formatARS, getArgentinaTodayIso } from '@/lib/utils'
import { computeDashboardKpis } from '@/lib/dashboard-kpis'
import type { CalendarBooking, CourtItem } from './calendar-grid'

interface DashboardKpiStripProps {
  courts: CourtItem[]
  bookings: CalendarBooking[]
  selectedDate: string
  currentTimeStr: string
  formatTimeArg: (iso?: string | null) => string
  onJumpToLiveMap: () => void
  onQuickNewBooking: () => void
}

export function DashboardKpiStrip({
  courts,
  bookings,
  selectedDate,
  currentTimeStr,
  formatTimeArg,
  onJumpToLiveMap,
  onQuickNewBooking,
}: DashboardKpiStripProps) {
  const todayIso = getArgentinaTodayIso()

  const kpis = useMemo(
    () =>
      computeDashboardKpis({
        courts,
        bookings,
        selectedDate,
        todayIso,
        currentTimeStr,
        formatTimeArg,
      }),
    [courts, bookings, selectedDate, todayIso, currentTimeStr, formatTimeArg]
  )

  const hasPending = kpis.pendingBalanceArs > 0

  return (
    <div
      className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-3 w-full"
      aria-label="Resumen operativo del complejo"
    >
      {/* 1. Canchas en juego ahora */}
      <div className="min-w-0 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] bg-white/95 dark:bg-[#0C1220] p-3 sm:p-3.5 shadow-xs dark:shadow-lg dark:shadow-black/30 flex flex-col justify-between gap-2 relative overflow-hidden">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 dark:bg-lime-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500 dark:bg-lime-400" />
            </span>
            <span className="truncate">{kpis.isToday ? 'En juego ahora' : 'Canchas activas'}</span>
          </span>
          <Activity className="w-3.5 h-3.5 text-emerald-600 dark:text-lime-400 shrink-0" />
        </div>

        <div className="flex items-end justify-between gap-2">
          <div className="min-w-0">
            <div className="font-display text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white tabular-nums leading-none">
              {kpis.inPlayCount}
              <span className="text-sm sm:text-base font-bold text-slate-400 dark:text-slate-500 ml-1">
                / {kpis.totalCourts}
              </span>
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 truncate">
              {kpis.isToday
                ? kpis.inPlayCount > 0
                  ? 'Canchas ocupadas en este momento'
                  : 'Todas libres ahora mismo'
                : `${kpis.dailyBookingsCount} turnos programados`}
            </p>
          </div>

          <button
            type="button"
            onClick={onJumpToLiveMap}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200/80 dark:bg-lime-400/10 dark:text-lime-300 dark:border-lime-400/25 dark:hover:bg-lime-400/20 transition-colors cursor-pointer"
            title="Abrir vista aérea en vivo del complejo"
          >
            <MapIcon className="w-3 h-3" />
            <span className="hidden sm:inline">Ver plano</span>
          </button>
        </div>
      </div>

      {/* 2. Por cobrar en mostrador */}
      <div
        className={`min-w-0 rounded-2xl border p-3 sm:p-3.5 shadow-xs dark:shadow-lg dark:shadow-black/30 flex flex-col justify-between gap-2 transition-colors ${
          hasPending
            ? 'border-amber-300/90 bg-amber-50/75 dark:border-amber-500/35 dark:bg-[#141008]/95'
            : 'border-slate-200/90 dark:border-white/[0.08] bg-white/95 dark:bg-[#0C1220]'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className={`text-[10px] sm:text-[11px] font-bold uppercase tracking-wider truncate ${
              hasPending
                ? 'text-amber-800 dark:text-amber-300'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            Por cobrar en mostrador
          </span>
          <DollarSign
            className={`w-3.5 h-3.5 shrink-0 ${
              hasPending
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          />
        </div>

        <div className="flex items-end justify-between gap-2">
          <div className="min-w-0">
            <div
              className={`font-mono text-lg sm:text-xl font-black tracking-tight tabular-nums leading-none truncate ${
                hasPending
                  ? 'text-amber-900 dark:text-amber-300'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {formatARS(kpis.pendingBalanceArs)}
            </div>
            <p
              className={`text-[10px] mt-1 truncate ${
                hasPending
                  ? 'text-amber-700 dark:text-amber-200/80 font-medium'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {hasPending
                ? `${kpis.pendingBookingsCount} ${kpis.pendingBookingsCount === 1 ? 'turno pendiente' : 'turnos pendientes'}`
                : 'Todo saldado por hoy'}
            </p>
          </div>

          {hasPending ? (
            <button
              type="button"
              onClick={onJumpToLiveMap}
              className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-amber-500 text-white hover:bg-amber-600 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300 transition-colors cursor-pointer"
            >
              <span>Cobrar</span>
              <ArrowUpRight className="w-3 h-3" />
            </button>
          ) : (
            <span className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
              <CheckCircle2 className="w-3 h-3" />
              <span className="hidden sm:inline">Al día</span>
            </span>
          )}
        </div>
      </div>

      {/* 3. Ocupación Prime 18-24 hs */}
      <div className="min-w-0 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] bg-white/95 dark:bg-[#0C1220] p-3 sm:p-3.5 shadow-xs dark:shadow-lg dark:shadow-black/30 flex flex-col justify-between gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
            Ocupación Prime (18–24)
          </span>
          <Flame className="w-3.5 h-3.5 text-orange-500 dark:text-amber-400 shrink-0" />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-display text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white tabular-nums leading-none">
              {kpis.primeOccupancyPct}%
            </span>
            <button
              type="button"
              onClick={onQuickNewBooking}
              className="text-[10px] font-bold text-emerald-700 dark:text-lime-300 hover:underline cursor-pointer shrink-0"
            >
              + Llenar hueco
            </button>
          </div>
          <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-white/[0.07] overflow-hidden">
            <div
              className="h-full rounded-full bg-linear-to-r from-emerald-500 to-lime-400 transition-all duration-500"
              style={{ width: `${Math.max(4, kpis.primeOccupancyPct)}%` }}
            />
          </div>
        </div>
      </div>

      {/* 4. Turnos y Facturación del Día */}
      <div className="min-w-0 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] bg-white/95 dark:bg-[#0C1220] p-3 sm:p-3.5 shadow-xs dark:shadow-lg dark:shadow-black/30 flex flex-col justify-between gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
            Turnos del día ({kpis.dailyBookingsCount})
          </span>
          <CalendarCheck2 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
        </div>

        <div className="flex items-end justify-between gap-2">
          <div className="min-w-0">
            <div className="font-mono text-lg sm:text-xl font-black tracking-tight text-slate-900 dark:text-white tabular-nums leading-none truncate">
              {formatARS(kpis.dailyRevenueArs)}
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 truncate">
              {kpis.dailyOccupancyPct}% ocupación jornada
            </p>
          </div>

          <Link
            href="/dashboard/caja"
            className="shrink-0 inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-[10px] font-bold bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/[0.12] transition-colors"
          >
            <span>Caja</span>
            <ArrowUpRight className="w-3 h-3" />
          </Link>
        </div>
      </div>
    </div>
  )
}
