'use client'

import { useState, useEffect, useMemo } from 'react'
import {
  FolderOpen,
  BellRing,
  Building2,
  LogIn,
  ShieldAlert,
  CreditCard,
  Search,
  RefreshCw,
  CheckCheck,
  Check,
  Clock,
  Mail,
  Globe,
  Filter,
} from 'lucide-react'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import {
  getSuperadminAlertsAction,
  markSuperadminAlertsReadAction,
  type SuperadminAlertRecord,
} from '@/actions/superadmin.actions'

type AlertFolderFilter = 'ALL' | 'NEW_CLUB_REGISTRATION' | 'CLUB_LOGIN' | 'ACCESS_DENIED' | 'BILLING'

interface SuperadminAlertsFolderProps {
  onUnreadCountChange?: (count: number) => void
}

const BILLING_EVENTS = new Set([
  'REVOCATION_REQUESTED',
  'REVOCATION_UNDONE',
  'SUBSCRIPTION_PAYMENT_RECORDED',
  'CARD_MANDATE_LINKED',
  'WITHDRAWAL_REQUEST',
])

function formatArgentinaDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  } catch {
    return iso
  }
}

function getAlertVisual(event: string, priority: string) {
  if (event === 'NEW_CLUB_REGISTRATION') {
    return {
      icon: Building2,
      label: 'Nuevo Club',
      accent: 'border-l-emerald-500',
      badge: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
      iconWrap: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    }
  }
  if (event === 'CLUB_LOGIN') {
    return {
      icon: LogIn,
      label: 'Ingreso al Club',
      accent: 'border-l-cyan-500',
      badge: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
      iconWrap: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30',
    }
  }
  if (event === 'ACCESS_DENIED') {
    return {
      icon: ShieldAlert,
      label: 'Acceso Denegado',
      accent: 'border-l-rose-500',
      badge: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
      iconWrap: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
    }
  }
  return {
    icon: priority === 'URGENT' ? BellRing : CreditCard,
    label: event.replace(/_/g, ' '),
    accent: priority === 'URGENT' ? 'border-l-amber-500' : 'border-l-indigo-500',
    badge:
      priority === 'URGENT'
        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
        : 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40',
    iconWrap:
      priority === 'URGENT'
        ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
        : 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30',
  }
}

export function SuperadminAlertsFolder({ onUnreadCountChange }: SuperadminAlertsFolderProps) {
  const [alerts, setAlerts] = useState<SuperadminAlertRecord[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [folderFilter, setFolderFilter] = useState<AlertFolderFilter>('ALL')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [markingAll, setMarkingAll] = useState(false)

  useEffect(() => {
    let active = true

    async function loadInitial() {
      try {
        const res = await getSuperadminAlertsAction({ limit: 150 })
        if (!active) return
        if (res.success) {
          setAlerts(res.alerts)
          onUnreadCountChange?.(res.unreadCount)
        }
      } catch (err) {
        console.warn('[SuperadminAlertsFolder] Load error:', err)
      } finally {
        if (active) setIsLoading(false)
      }
    }

    void loadInitial()
    return () => {
      active = false
    }
  }, [onUnreadCountChange])

  const handleRefresh = async () => {
    setIsRefreshing(true)
    try {
      const res = await getSuperadminAlertsAction({ limit: 150 })
      if (res.success) {
        setAlerts(res.alerts)
        onUnreadCountChange?.(res.unreadCount)
        toast.success('Carpeta de alertas actualizada')
      } else {
        toast.error(res.error || 'No se pudieron actualizar las alertas')
      }
    } catch {
      toast.error('Error al actualizar alertas')
    } finally {
      setIsRefreshing(false)
    }
  }

  const handleMarkRead = async (alertIds: string[] | 'ALL') => {
    if (alertIds === 'ALL') setMarkingAll(true)
    try {
      const res = await markSuperadminAlertsReadAction(alertIds)
      if (!res.success) {
        toast.error(res.error || 'No se pudo actualizar el estado de lectura')
        return
      }
      setAlerts((prev) => {
        const next = prev.map((a) => {
          if (alertIds === 'ALL' || alertIds.includes(a.id)) {
            return { ...a, isRead: true }
          }
          return a
        })
        const nextUnread = next.filter((a) => !a.isRead).length
        onUnreadCountChange?.(nextUnread)
        return next
      })
      if (alertIds === 'ALL') {
        toast.success('Todas las alertas marcadas como leídas')
      }
    } catch {
      toast.error('Error al marcar alertas como leídas')
    } finally {
      if (alertIds === 'ALL') setMarkingAll(false)
    }
  }

  const counts = useMemo(() => {
    return {
      all: alerts.length,
      unread: alerts.filter((a) => !a.isRead).length,
      registrations: alerts.filter((a) => a.event === 'NEW_CLUB_REGISTRATION').length,
      logins: alerts.filter((a) => a.event === 'CLUB_LOGIN').length,
      denied: alerts.filter((a) => a.event === 'ACCESS_DENIED').length,
      billing: alerts.filter((a) => BILLING_EVENTS.has(a.event)).length,
    }
  }, [alerts])

  const filteredAlerts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return alerts.filter((a) => {
      if (unreadOnly && a.isRead) return false
      if (folderFilter === 'NEW_CLUB_REGISTRATION' && a.event !== 'NEW_CLUB_REGISTRATION') return false
      if (folderFilter === 'CLUB_LOGIN' && a.event !== 'CLUB_LOGIN') return false
      if (folderFilter === 'ACCESS_DENIED' && a.event !== 'ACCESS_DENIED') return false
      if (folderFilter === 'BILLING' && !BILLING_EVENTS.has(a.event)) return false
      if (q) {
        const haystack = [
          a.title,
          a.clubName,
          a.clubSlug || '',
          a.actorEmail || '',
          a.ipAddress || '',
          a.event,
          JSON.stringify(a.details || {}),
        ]
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(q)) return false
      }
      return true
    })
  }, [alerts, folderFilter, unreadOnly, searchQuery])

  return (
    <Card className="bg-slate-900/60 border-slate-800/80 rounded-2xl backdrop-blur-md overflow-hidden">
      <CardHeader className="border-b border-slate-800/80 p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
              <FolderOpen className="w-5 h-5" />
            </div>
            <div>
              <CardTitle className="text-base font-bold text-white flex items-center gap-2 flex-wrap">
                <span>Carpeta de Alertas / Notificaciones</span>
                {counts.unread > 0 && (
                  <Badge className="bg-amber-500/20 text-amber-300 border-amber-500/40 text-[11px] font-bold">
                    {counts.unread} sin leer
                  </Badge>
                )}
              </CardTitle>
              <p className="text-xs text-slate-400 mt-0.5">
                Registro persistente en tiempo real de cada nuevo club registrado, ingreso administrativo y acceso rechazado.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setUnreadOnly((v) => !v)}
              className={cn(
                'h-9 text-xs rounded-xl border gap-1.5 cursor-pointer',
                unreadOnly
                  ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                  : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
              )}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Solo sin leer</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleRefresh}
              disabled={isRefreshing}
              className="h-9 text-xs rounded-xl border-slate-800 bg-slate-950 text-slate-300 hover:text-white gap-1.5 cursor-pointer"
            >
              <RefreshCw className={cn('w-3.5 h-3.5', isRefreshing && 'animate-spin text-emerald-400')} />
              <span>Actualizar</span>
            </Button>

            {counts.unread > 0 && (
              <Button
                type="button"
                size="sm"
                onClick={() => void handleMarkRead('ALL')}
                disabled={markingAll}
                className="h-9 text-xs rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold gap-1.5 cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>{markingAll ? 'Marcando...' : 'Marcar todo leído'}</span>
              </Button>
            )}
          </div>
        </div>

        {/* Subcarpetas y buscador */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
            {[
              { id: 'ALL' as const, label: 'Todas', count: counts.all },
              { id: 'NEW_CLUB_REGISTRATION' as const, label: 'Nuevos Registros', count: counts.registrations },
              { id: 'CLUB_LOGIN' as const, label: 'Ingresos a Clubes', count: counts.logins },
              { id: 'ACCESS_DENIED' as const, label: 'Accesos Denegados', count: counts.denied },
              { id: 'BILLING' as const, label: 'Facturación y Bajas', count: counts.billing },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFolderFilter(tab.id)}
                className={cn(
                  'px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer flex items-center gap-1.5 border',
                  folderFilter === tab.id
                    ? 'bg-indigo-600/90 text-white border-indigo-500/60 shadow-sm'
                    : 'bg-slate-950/70 text-slate-400 border-slate-800 hover:text-white'
                )}
              >
                <span>{tab.label}</span>
                <span
                  className={cn(
                    'text-[10px] px-1.5 py-0 rounded font-bold',
                    folderFilter === tab.id ? 'bg-white/20 text-white' : 'bg-slate-800 text-slate-300'
                  )}
                >
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-72 shrink-0">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar club, email o IP..."
              className="pl-8 h-9 bg-slate-950 border-slate-800 text-xs text-slate-200 placeholder:text-slate-500 rounded-xl"
            />
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-4 sm:p-5 space-y-3">
        {isLoading ? (
          <div className="space-y-3">
            {[1, 2, 3, 4].map((item) => (
              <div
                key={item}
                className="h-20 rounded-xl bg-slate-950/70 border border-slate-800/80 animate-pulse"
              />
            ))}
          </div>
        ) : filteredAlerts.length === 0 ? (
          <div className="py-12 px-4 text-center rounded-2xl border border-dashed border-slate-800 bg-slate-950/40 space-y-2">
            <FolderOpen className="w-8 h-8 text-slate-600 mx-auto" />
            <p className="text-sm font-semibold text-slate-300">
              No hay alertas en esta carpeta
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Cada registro de club, ingreso de dueños/encargados o intento rechazado aparecerá registrado aquí automáticamente.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredAlerts.map((alert) => {
              const visual = getAlertVisual(alert.event, alert.priority)
              const Icon = visual.icon
              const detailEntries = Object.entries(alert.details || {}).filter(
                ([, val]) => val !== null && val !== undefined && String(val).trim() !== ''
              )

              return (
                <div
                  key={alert.id}
                  className={cn(
                    'rounded-xl border border-slate-800/80 border-l-4 p-4 transition-colors flex flex-col sm:flex-row sm:items-start justify-between gap-3',
                    visual.accent,
                    alert.isRead ? 'bg-slate-950/50 opacity-85' : 'bg-slate-950/95 ring-1 ring-white/5'
                  )}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className={cn('w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5', visual.iconWrap)}>
                      <Icon className="w-4 h-4" />
                    </div>

                    <div className="min-w-0 space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge className={cn('text-[10px] font-bold border px-2 py-0', visual.badge)}>
                          {visual.label}
                        </Badge>
                        {!alert.isRead && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-300">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                            Nuevo
                          </span>
                        )}
                        <span className="text-xs font-bold text-white truncate">
                          {alert.title}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300">
                        <span className="font-semibold text-emerald-400">{alert.clubName}</span>
                        {alert.clubSlug && (
                          <code className="text-[11px] px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">
                            /{alert.clubSlug}
                          </code>
                        )}
                        {alert.actorEmail && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                            <Mail className="w-3 h-3 text-slate-500" />
                            {alert.actorEmail}
                          </span>
                        )}
                        {alert.ipAddress && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-400">
                            <Globe className="w-3 h-3 text-slate-500" />
                            {alert.ipAddress}
                          </span>
                        )}
                      </div>

                      {detailEntries.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {detailEntries.map(([k, v]) => (
                            <span
                              key={k}
                              className="text-[11px] px-2 py-0.5 rounded-lg bg-slate-900/90 border border-slate-800 text-slate-300"
                            >
                              <strong className="text-slate-400 font-medium">{k}:</strong> {String(v)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-400">
                      <Clock className="w-3 h-3 text-slate-500" />
                      {formatArgentinaDateTime(alert.createdAt)} hs
                    </span>

                    {!alert.isRead && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleMarkRead([alert.id])}
                        className="h-7 px-2.5 text-[11px] text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/10 rounded-lg gap-1 cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                        <span>Marcar leída</span>
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
