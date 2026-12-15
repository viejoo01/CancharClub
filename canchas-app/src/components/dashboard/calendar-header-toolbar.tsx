'use client'

import React, { useMemo } from 'react'
import { 
  ChevronLeft, 
  ChevronRight, 
  Calendar as CalendarIcon, 
  Clock, 
  CloudRain 
} from 'lucide-react'
import { format, addDays, parseISO } from 'date-fns'
import { es } from 'date-fns/locale'
import { Button } from '@/components/ui/button'
import { getArgentinaTodayIso } from '@/lib/utils'

export interface CalendarHeaderToolbarProps {
  formattedDateTitle: string
  selectedDate?: string
  onSelectDate?: (dateIso: string) => void
  onToday: () => void
  onPrevDay: () => void
  onNextDay: () => void
  onScrollToNow: () => void
  sports: string[]
  selectedSport: string
  onSelectSport: (sport: string) => void
  schedule: { opening_time: string; closing_time: string }
  onOpenScheduleModal: () => void
  onOpenRainModal: () => void
  hasCourts: boolean
  gridDensity: 'normal' | 'compact'
  onChangeGridDensity: (density: 'normal' | 'compact') => void
  getSportColorDot: (sport: string) => string
  formatSportName: (sport: string) => string
}

/**
 * Barra de Control Unificada Stadium Nocturno para la Grilla de Turnos,
 * con selector rápido de 7 días estilo Bandeja.
 */
export const CalendarHeaderToolbar = React.memo(function CalendarHeaderToolbar({
  formattedDateTitle,
  selectedDate,
  onSelectDate,
  onToday,
  onPrevDay,
  onNextDay,
  onScrollToNow,
  sports,
  selectedSport,
  onSelectSport,
  schedule,
  onOpenScheduleModal,
  onOpenRainModal,
  hasCourts,
  gridDensity,
  onChangeGridDensity,
  getSportColorDot,
  formatSportName,
}: CalendarHeaderToolbarProps) {
  const quickDays = useMemo(() => {
    if (!selectedDate || !onSelectDate) return []
    const todayIso = getArgentinaTodayIso()
    let baseDate = parseISO(todayIso)
    const targetDate = parseISO(selectedDate)
    const diffDays = Math.round((targetDate.getTime() - baseDate.getTime()) / (1000 * 60 * 60 * 24))
    if (diffDays < 0 || diffDays > 6) {
      baseDate = addDays(targetDate, -2)
    }

    return Array.from({ length: 7 }, (_, idx) => {
      const d = addDays(baseDate, idx)
      const iso = format(d, 'yyyy-MM-dd')
      const isTodayItem = iso === todayIso
      const dayNum = format(d, 'd')
      const weekday = isTodayItem
        ? 'HOY'
        : format(d, 'EEE', { locale: es }).replace('.', '').slice(0, 3).toUpperCase()
      return { iso, dayNum, weekday, isTodayItem }
    })
  }, [selectedDate, onSelectDate])

  return (
    <div className="flex flex-col gap-2 px-3 sm:px-4 py-2.5 rounded-2xl bg-white/95 dark:bg-[#0C1220]/95 border border-slate-200/90 dark:border-white/[0.08] backdrop-blur-xl shadow-xs dark:shadow-lg dark:shadow-black/30 shrink-0">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
        {/* Navegación de Fecha con Segmented Control */}
        <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
          <Button 
            variant="outline" 
            size="sm" 
            onClick={onToday} 
            className="text-xs h-8 px-3 rounded-xl bg-slate-100/90 dark:bg-white/[0.05] border-slate-200/90 dark:border-white/[0.09] text-slate-800 dark:text-slate-100 hover:bg-slate-200/80 dark:hover:bg-white/[0.1] font-bold cursor-pointer transition-all shadow-2xs"
          >
            Hoy
          </Button>
          
          <div className="flex items-center bg-slate-100/80 dark:bg-white/[0.04] rounded-xl border border-slate-200/80 dark:border-white/[0.08] p-0.5 shadow-2xs">
            <button
              type="button"
              onClick={onPrevDay}
              className="p-1.5 hover:bg-white dark:hover:bg-white/[0.08] rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-all cursor-pointer"
              aria-label="Día anterior"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <div className="px-2.5 sm:px-3 py-1 text-xs font-bold text-slate-900 dark:text-white capitalize flex items-center gap-2 select-none">
              <CalendarIcon className="w-3.5 h-3.5 text-emerald-600 dark:text-lime-400 shrink-0" />
              <span className="tracking-tight">{formattedDateTitle}</span>
            </div>
            <button
              type="button"
              onClick={onNextDay}
              className="p-1.5 hover:bg-white dark:hover:bg-white/[0.08] rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-all cursor-pointer"
              aria-label="Día siguiente"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onScrollToNow}
            className="text-xs h-8 px-2.5 rounded-xl text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-lime-300 hover:bg-emerald-500/10 dark:hover:bg-lime-400/10 gap-1.5 cursor-pointer font-semibold transition-colors"
            title="Ir a hora actual"
          >
            <Clock className="w-3.5 h-3.5 text-emerald-600 dark:text-lime-400" />
            <span className="hidden sm:inline">Ahora</span>
          </Button>
        </div>

        {/* Filtros por Deporte - Segmented Pills */}
        <div className="flex items-center gap-1 bg-slate-100/80 dark:bg-white/[0.04] p-1 rounded-xl border border-slate-200/80 dark:border-white/[0.08] overflow-x-auto no-scrollbar max-w-full shadow-2xs">
          <button
            type="button"
            onClick={() => onSelectSport('ALL')}
            className={`px-3 py-1 text-xs rounded-lg transition-all cursor-pointer shrink-0 ${
              selectedSport === 'ALL'
                ? 'bg-emerald-600 text-white dark:bg-lime-400 dark:text-slate-950 shadow-2xs font-black'
                : 'font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/[0.05]'
            }`}
          >
            Todas
          </button>
          {sports.map((sp) => (
            <button
              type="button"
              key={sp}
              onClick={() => onSelectSport(sp)}
              className={`px-3 py-1 text-xs rounded-lg transition-all cursor-pointer shrink-0 inline-flex items-center gap-1.5 ${
                selectedSport === sp
                  ? 'bg-emerald-600 text-white dark:bg-lime-400 dark:text-slate-950 shadow-2xs font-black'
                  : 'font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/[0.05]'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${selectedSport === sp ? 'bg-current' : getSportColorDot(sp)}`} />
              <span>{formatSportName(sp)}</span>
            </button>
          ))}
        </div>

        {/* Acciones Secundarias Limpias */}
        <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
          <Button
            variant="ghost"
            size="sm"
            onClick={onOpenScheduleModal}
            className="text-xs h-8 px-2.5 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/80 dark:bg-white/[0.03] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08] gap-1.5 cursor-pointer font-medium transition-all"
            title="Configurar horario de apertura y cierre"
          >
            <Clock className="w-3 h-3 text-slate-400" />
            <span className="hidden md:inline font-mono text-[11px] tabular-nums">{schedule.opening_time} - {schedule.closing_time} hs</span>
          </Button>

          <Button
            variant="ghost"
            size="sm"
            onClick={onOpenRainModal}
            className="text-xs h-8 px-2.5 rounded-xl border border-sky-200/80 dark:border-sky-500/25 bg-sky-50/70 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-100/80 dark:hover:bg-sky-500/20 gap-1.5 cursor-pointer font-semibold transition-all"
            title="Protocolo Lluvia"
          >
            <CloudRain className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            <span className="hidden md:inline">Lluvia</span>
          </Button>

          {hasCourts && (
            <div className="flex items-center gap-0.5 bg-slate-100/80 dark:bg-white/[0.04] p-0.5 rounded-xl border border-slate-200/80 dark:border-white/[0.08] shadow-2xs">
              <button
                type="button"
                onClick={() => onChangeGridDensity('compact')}
                className={`px-2.5 py-1 rounded-lg text-[10px] transition-all cursor-pointer ${
                  gridDensity === 'compact'
                    ? 'bg-emerald-600 text-white dark:bg-lime-400 dark:text-slate-950 shadow-2xs font-black'
                    : 'font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
                title="Modo Compacto"
              >
                Compacto
              </button>
              <button
                type="button"
                onClick={() => onChangeGridDensity('normal')}
                className={`px-2.5 py-1 rounded-lg text-[10px] transition-all cursor-pointer ${
                  gridDensity === 'normal'
                    ? 'bg-emerald-600 text-white dark:bg-lime-400 dark:text-slate-950 shadow-2xs font-black'
                    : 'font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
                title="Modo Cómodo"
              >
                Cómodo
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Tira rápida de 7 días (acceso directo con 1 toque sin perder el contexto) */}
      {quickDays.length > 0 && onSelectDate && (
        <div className="flex items-center gap-1.5 pt-1.5 border-t border-slate-100 dark:border-white/[0.06] overflow-x-auto no-scrollbar max-w-full">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mr-1 hidden lg:inline shrink-0">
            Semana:
          </span>
          {quickDays.map((day) => {
            const isSelected = day.iso === selectedDate
            return (
              <button
                key={day.iso}
                type="button"
                onClick={() => onSelectDate(day.iso)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] border transition-all cursor-pointer shrink-0 tabular-nums ${
                  isSelected
                    ? 'bg-emerald-600 text-white border-emerald-600 dark:bg-lime-400 dark:text-slate-950 dark:border-lime-300 font-black shadow-2xs'
                    : day.isTodayItem
                    ? 'bg-emerald-50/80 text-emerald-800 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25 font-bold hover:bg-emerald-100 dark:hover:bg-emerald-500/20'
                    : 'bg-slate-50/70 text-slate-600 border-slate-200/80 hover:bg-slate-100 hover:text-slate-900 dark:bg-white/[0.03] dark:text-slate-400 dark:border-white/[0.07] dark:hover:bg-white/[0.07] dark:hover:text-white font-semibold'
                }`}
              >
                <span className="text-[9px] tracking-wider opacity-85">{day.weekday}</span>
                <span className="font-mono font-bold">{day.dayNum}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
})
