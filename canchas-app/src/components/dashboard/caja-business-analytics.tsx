'use client'

import { useEffect, useState } from 'react'
import { TrendingUp, BarChart3, Globe, ShieldAlert, Package, Layers } from 'lucide-react'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { formatARS } from '@/lib/utils'
import { getClubBusinessAnalytics, type ClubBusinessAnalytics } from '@/actions/analytics.actions'

interface CajaBusinessAnalyticsProps {
  tenantId: string | null | undefined
}

export function CajaBusinessAnalytics({ tenantId }: CajaBusinessAnalyticsProps) {
  const [analytics, setAnalytics] = useState<ClubBusinessAnalytics | null>(null)

  useEffect(() => {
    if (!tenantId) return
    let active = true
    getClubBusinessAnalytics(tenantId, 14)
      .then((res) => {
        if (active) setAnalytics(res)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [tenantId])

  if (!tenantId || !analytics) return null

  const maxDailyRev = Math.max(1, ...analytics.dailyRevenue.map((d) => d.revenueArs))

  return (
    <div className="space-y-4 pt-4 border-t border-slate-200/80 dark:border-white/[0.08]">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h3 className="font-display text-sm sm:text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-emerald-600 dark:text-lime-400" />
            <span>Inteligencia de Ingresos (Últimos 14 días)</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Ingresos por día, rendimiento por cancha, canales de reserva y protección por señas retenidas.
          </p>
        </div>
        <Badge className="bg-emerald-500/15 text-emerald-800 dark:text-lime-300 border-emerald-500/30 dark:border-lime-400/25 font-mono text-xs tabular-nums">
          14d: {formatARS(analytics.total14DaysArs)} ({analytics.totalBookings14Days} turnos)
        </Badge>
      </div>

      {/* KPIs de Extras + No Vinieron (Señas retenidas sin reembolso automático) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Card className="p-4 rounded-2xl bg-white dark:bg-[#0C1220] border-slate-200/90 dark:border-white/[0.08] shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Extras / Alquiler (14 días)
            </span>
            <Package className="w-4 h-4 text-sky-600 dark:text-sky-400" />
          </div>
          <div className="mt-1.5 text-xl font-black text-sky-700 dark:text-sky-300 font-mono tabular-nums">
            {formatARS(analytics.extrasRevenueArs)}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Paletas, pelotas y pecheras sumadas al reservar online
          </p>
        </Card>

        <Card className="p-4 rounded-2xl bg-amber-50/80 dark:bg-[#141008]/95 border-amber-300/90 dark:border-amber-500/35 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
              No vinieron (últimos 30 días)
            </span>
            <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-black text-slate-900 dark:text-white tabular-nums">{analytics.noShows.count30Days}</span>
            <span className="text-xs font-mono font-bold text-amber-800 dark:text-amber-300 tabular-nums">
              ({formatARS(analytics.noShows.retainedDepositsArs)} retenidos)
            </span>
          </div>
          <p className="text-[11px] text-amber-800/80 dark:text-amber-200/75 mt-0.5">
            En todos los ausentes, la seña quedó a favor del club sin reembolso automático.
          </p>
        </Card>
      </div>

      {/* Gráfico de Ingresos por Día (14 días) */}
      <Card className="bg-white dark:bg-[#0C1220] border-slate-200/90 dark:border-white/[0.08] rounded-2xl shadow-xs">
        <CardHeader className="pb-2">
          <CardTitle className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-lime-400" />
              Ingresos diarios (14 días)
            </span>
            <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
              Verde: L–V · Ámbar: Fin de semana · Celeste: Hoy
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="h-36 flex items-end gap-1.5 pt-4">
            {analytics.dailyRevenue.map((day) => {
              const heightPct = day.revenueArs > 0 ? Math.max(8, Math.round((day.revenueArs / maxDailyRev) * 100)) : 4
              const barColor = day.isToday
                ? 'bg-cyan-400'
                : day.isWeekend
                ? 'bg-amber-400/90'
                : 'bg-emerald-500/85'
              return (
                <div
                  key={day.date}
                  className="flex-1 flex flex-col items-center justify-end h-full min-w-0 group"
                  title={`${day.shortLabel}: ${formatARS(day.revenueArs)} (${day.bookingsCount} turnos)`}
                >
                  <div className="w-full flex items-end justify-center h-28">
                    <div
                      className={`w-full max-w-6 rounded-t-md transition-all ${barColor} ${
                        day.revenueArs === 0 ? 'opacity-25' : 'group-hover:brightness-110'
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                  <span className="text-[9px] font-mono text-slate-400 mt-1 truncate max-w-full">
                    {day.shortLabel.split(' ')[1]}
                  </span>
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>

      {/* Desglose Por Cancha & Cómo Reservan */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card className="bg-white dark:bg-[#0C1220] border-slate-200/90 dark:border-white/[0.08] rounded-2xl shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-600 dark:text-lime-400" />
              Rendimiento por Cancha (14 días)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {analytics.byCourt.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-3">Sin reservas registradas en los últimos 14 días.</p>
            ) : (
              analytics.byCourt.map((c) => (
                <div key={c.courtId} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-800 dark:text-slate-200 truncate">
                      {c.courtName} <span className="text-slate-500 dark:text-slate-400 font-normal">({c.bookingsCount} t.)</span>
                    </span>
                    <span className="font-mono font-bold text-emerald-700 dark:text-lime-300 shrink-0 tabular-nums">
                      {formatARS(c.revenueArs)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-linear-to-r from-emerald-500 to-lime-400"
                      style={{ width: `${Math.max(4, c.sharePct)}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card className="bg-white dark:bg-[#0C1220] border-slate-200/90 dark:border-white/[0.08] rounded-2xl shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Globe className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              Cómo Reservan (Canales 14 días)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {[
              { label: 'Página Web (Online)', data: analytics.byChannel.web, bar: 'bg-emerald-500' },
              { label: 'Mostrador / WhatsApp', data: analytics.byChannel.desk, bar: 'bg-sky-500' },
              { label: 'Turnos Fijos (Abonos)', data: analytics.byChannel.recurring, bar: 'bg-purple-500' },
            ].map((row) => (
              <div key={row.label} className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-200">
                    {row.label} ({row.data.count})
                  </span>
                  <span className="font-mono font-bold text-slate-300">
                    {row.data.pct}% · {formatARS(row.data.revenueArs)}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${row.bar}`}
                    style={{ width: `${Math.max(row.data.count > 0 ? 4 : 0, row.data.pct)}%` }}
                  />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
