'use client'

import { useMemo } from 'react'
import { Plus, CheckCircle2, AlertCircle } from 'lucide-react'
import { formatARS, isAbonoBooking } from '@/lib/utils'
import { timeStrToMins } from '@/lib/aerial-map-utils'
import type { CalendarBooking, CourtItem } from './calendar-grid'

interface MobileHorizontalGridProps {
  courts: CourtItem[]
  bookings: CalendarBooking[]
  timeSlots: string[]
  selectedDate: string
  formatTimeArg: (iso?: string | null) => string
  onSelectBooking: (booking: CalendarBooking) => void
  onSelectEmptySlot: (courtId: string, time: string) => void
}

export function MobileHorizontalGrid({
  courts,
  bookings,
  timeSlots,
  formatTimeArg,
  onSelectBooking,
  onSelectEmptySlot,
}: MobileHorizontalGridProps) {
  // Compact summary strip
  const summary = useMemo(() => {
    const active = bookings.filter((b) => String(b.status) !== 'CANCELLED')
    const totalArs = active.reduce((acc, b) => acc + (b.total_amount_ars || 0), 0)
    const totalSlots = courts.length * Math.max(1, timeSlots.length)
    let occupiedSlots = 0
    for (const b of active) {
      const s = timeStrToMins(formatTimeArg(b.starts_at))
      let e = timeStrToMins(formatTimeArg(b.ends_at))
      if (e <= s) e = s + 60
      occupiedSlots += Math.max(1, Math.round((e - s) / 30))
    }
    const occupancyPct = totalSlots > 0 ? Math.min(100, Math.round((occupiedSlots / totalSlots) * 100)) : 0
    return {
      count: active.length,
      totalArs,
      occupancyPct,
    }
  }, [bookings, courts.length, timeSlots.length, formatTimeArg])

  const cellMap = useMemo(() => {
    const map = new Map<string, CalendarBooking>()
    for (const b of bookings) {
      if (String(b.status) === 'CANCELLED') continue
      const sMins = timeStrToMins(formatTimeArg(b.starts_at))
      let eMins = timeStrToMins(formatTimeArg(b.ends_at))
      if (eMins <= sMins) eMins = sMins + 60
      for (const slot of timeSlots) {
        const slotMins = timeStrToMins(slot)
        if (slotMins >= sMins && slotMins < eMins) {
          map.set(`${b.court_id}_${slot}`, b)
        }
      }
    }
    return map
  }, [bookings, timeSlots, formatTimeArg])

  return (
    <div className="space-y-2.5">
      <div className="px-3.5 py-2.5 rounded-xl bg-white/95 dark:bg-[#0C1220] border border-slate-200/90 dark:border-white/[0.08] flex items-center justify-between gap-2 text-[11px] shadow-xs">
        <span className="font-bold text-slate-800 dark:text-slate-200 tabular-nums">
          {summary.count} {summary.count === 1 ? 'turno' : 'turnos'} · {summary.occupancyPct}% ocupado
        </span>
        <span className="font-mono font-black text-emerald-700 dark:text-lime-300 tabular-nums">
          {formatARS(summary.totalArs)}
        </span>
      </div>

      <p className="text-[11px] text-slate-500 dark:text-slate-400 px-1">
        Tocá un hueco libre para anotar un turno pedido por WhatsApp o teléfono.
      </p>

      <div className="rounded-2xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#080D18] overflow-x-auto custom-scrollbar shadow-xs">
        <table className="border-collapse text-left w-max min-w-full">
          <thead>
            <tr className="border-b border-slate-200/90 dark:border-white/[0.08] bg-slate-100/95 dark:bg-[#0C1220]">
              <th className="sticky left-0 z-20 bg-slate-100 dark:bg-[#0C1220] px-3 py-2.5 text-[11px] font-black text-slate-900 dark:text-white border-r border-slate-200/80 dark:border-white/[0.08] min-w-28">
                Cancha
              </th>
              {timeSlots.map((slot) => (
                <th
                  key={slot}
                  className="px-2 py-2.5 text-center font-mono text-[10px] font-bold text-slate-500 dark:text-slate-400 border-r border-slate-200/70 dark:border-white/[0.06] min-w-22 tabular-nums"
                >
                  {slot}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
            {courts.map((court) => (
              <tr key={court.id}>
                <td className="sticky left-0 z-10 bg-slate-50/95 dark:bg-[#0C1220]/95 px-3 py-2.5 border-r border-slate-200/80 dark:border-white/[0.08] align-middle">
                  <div className="text-xs font-extrabold text-slate-900 dark:text-white truncate max-w-26">{court.name}</div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{court.sport}</div>
                </td>
                {timeSlots.map((slot) => {
                  const booking = cellMap.get(`${court.id}_${slot}`)
                  if (booking) {
                    const isAbono = isAbonoBooking({
                      is_abono: booking.is_abono,
                      recurring_slot_id: booking.recurring_slot_id,
                      internal_notes: booking.internal_notes,
                    })
                    const isPaid = booking.balance_due <= 0 || isAbono
                    return (
                      <td
                        key={slot}
                        className="p-1 border-r border-slate-200/60 dark:border-white/[0.05] align-stretch"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectBooking(booking)}
                          className={`w-full h-12 px-1.5 py-1 rounded-lg border text-left flex flex-col justify-between cursor-pointer ${
                            isAbono
                              ? 'bg-purple-500/15 border-purple-500/35 text-purple-950 dark:bg-purple-500/20 dark:border-purple-500/40 dark:text-purple-100'
                              : isPaid
                              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-950 dark:bg-emerald-500/20 dark:border-emerald-500/40 dark:text-emerald-100'
                              : 'bg-amber-500/15 border-amber-500/40 text-amber-950 dark:bg-amber-500/20 dark:border-amber-500/45 dark:text-amber-100'
                          }`}
                        >
                          <span className="text-[10px] font-bold truncate block">
                            {booking.customer_name.split(' ')[0]}
                          </span>
                          <span className="text-[9px] font-semibold flex items-center gap-0.5 opacity-90">
                            {isPaid ? (
                              <>
                                <CheckCircle2 className="w-2.5 h-2.5 shrink-0" />
                                {isAbono ? 'Fijo' : 'Pago'}
                              </>
                            ) : (
                              <>
                                <AlertCircle className="w-2.5 h-2.5 shrink-0" />
                                Seña
                              </>
                            )}
                          </span>
                        </button>
                      </td>
                    )
                  }

                  return (
                    <td key={slot} className="p-1 border-r border-slate-200/60 dark:border-white/[0.05] align-stretch">
                      <button
                        type="button"
                        onClick={() => onSelectEmptySlot(court.id, slot)}
                        className="w-full h-12 rounded-lg border border-dashed border-slate-300 dark:border-white/[0.08] hover:border-emerald-500/50 dark:hover:border-lime-400/50 hover:bg-emerald-500/10 dark:hover:bg-lime-400/10 flex items-center justify-center text-slate-400 dark:text-slate-500 hover:text-emerald-600 dark:hover:text-lime-300 transition-colors cursor-pointer"
                        title={`Reservar ${court.name} a las ${slot}`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
