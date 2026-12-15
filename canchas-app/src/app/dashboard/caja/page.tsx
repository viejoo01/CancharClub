'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import {
  Banknote,
  ArrowRightLeft,
  CreditCard,
  Calendar as CalendarIcon,
  Printer,
  TrendingUp,
  Download,
  Landmark,
  Loader2,
  Receipt,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Lock,
  BookOpen,
  Search,
  Eye,
  EyeOff,
  User,
  Clock,
  FileText,
  Tag
} from 'lucide-react'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { formatARS, cleanNoteForDisplay, paymentMethodLabel, getArgentinaTodayIso } from '@/lib/utils'
import { getDailyCashReport, saveBlindAuditAction, type DailyCashReport, type DailyCashEntry } from '@/actions/analytics.actions'
import { CajaBusinessAnalytics } from '@/components/dashboard/caja-business-analytics'
import { toast } from 'sonner'
import { useTenantId, useUserRole } from '@/hooks/use-tenant-id'

function methodLabel(method: string): string {
  return paymentMethodLabel(method)
}

function methodIcon(method: string) {
  if (method === 'CASH') return <Banknote className="w-4 h-4 text-emerald-400" />
  if (method === 'TRANSFER') return <ArrowRightLeft className="w-4 h-4 text-sky-400" />
  if (method === 'MERCADOPAGO') return <CreditCard className="w-4 h-4 text-cyan-400" />
  if (method === 'CUENTA_CORRIENTE') return <BookOpen className="w-4 h-4 text-amber-400" />
  return <CreditCard className="w-4 h-4 text-slate-400" />
}

function methodBadgeVariant(method: string): 'default' | 'info' | 'secondary' | 'warning' {
  if (method === 'CASH') return 'default'
  if (method === 'TRANSFER') return 'info'
  if (method === 'CUENTA_CORRIENTE') return 'warning'
  return 'secondary'
}

function formatTime(iso: string): string {
  if (!iso) return ''
  try {
    const d = new Date(iso)
    return d.toLocaleTimeString('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  } catch {
    return iso
  }
}

// Cache en memoria a nivel módulo y persistencia en sessionStorage para apertura instantánea (0ms SWR)
const cachedDailyCash = new Map<string, DailyCashReport>()

function getSnapshotDailyCash(key: string): DailyCashReport | null {
  if (cachedDailyCash.has(key)) return cachedDailyCash.get(key)!
  if (typeof window !== 'undefined') {
    try {
      const stored = sessionStorage.getItem(`canchar_cash_${key}`)
      if (stored) {
        const parsed = JSON.parse(stored) as DailyCashReport
        cachedDailyCash.set(key, parsed)
        return parsed
      }
    } catch {}
  }
  return null
}

function persistSnapshotDailyCash(key: string, data: DailyCashReport) {
  cachedDailyCash.set(key, data)
  if (typeof window !== 'undefined') {
    try {
      sessionStorage.setItem(`canchar_cash_${key}`, JSON.stringify(data))
    } catch {}
  }
}

export default function CajaPage() {
  const tenantId = useTenantId()
  const { isOwner } = useUserRole()
  const today = getArgentinaTodayIso()
  const [selectedDate, setSelectedDate] = useState(today)
  const cacheKey = `${tenantId || ''}_${selectedDate}`
  const [report, setReport] = useState<DailyCashReport | null>(() => {
    return getSnapshotDailyCash(cacheKey)
  })
  const [loading, setLoading] = useState(() => !getSnapshotDailyCash(cacheKey))

  const [prevKey, setPrevKey] = useState(cacheKey)
  if (cacheKey !== prevKey) {
    setPrevKey(cacheKey)
    const cached = getSnapshotDailyCash(cacheKey)
    if (cached) {
      setReport(cached)
      setLoading(false)
    }
  }

  // Filtros de movimientos
  const [searchQuery, setSearchQuery] = useState('')
  const [methodFilter, setMethodFilter] = useState<'ALL' | 'CASH' | 'TRANSFER' | 'MERCADOPAGO' | 'CUENTA_CORRIENTE'>('ALL')

  // Estado de Arqueo Ciego
  const [showBlindAuditModal, setShowBlindAuditModal] = useState(false)
  const [hideCashBalance, setHideCashBalance] = useState(false)
  const [declaredCash, setDeclaredCash] = useState('')
  const [cashierName, setCashierName] = useState('')
  const [savingAudit, setSavingAudit] = useState(false)
  const [auditResult, setAuditResult] = useState<{
    declared: number
    expected: number
    diff: number
    status: 'EXACT' | 'OVER' | 'SHORT'
    timestamp: string
    notes?: string
  } | null>(null)

  useEffect(() => {
    if (!tenantId) return
    let isMounted = true
    const currentKey = `${tenantId}_${selectedDate}`
    const hasCached = Boolean(getSnapshotDailyCash(currentKey))

    getDailyCashReport(tenantId, selectedDate).then((data) => {
      if (isMounted && data) {
        persistSnapshotDailyCash(currentKey, data)
        setReport(data)
        setLoading(false)
      }
    }).catch(() => {
      if (isMounted) {
        if (!hasCached) toast.error('Error al cargar el reporte de caja')
        setLoading(false)
      }
    })

    return () => {
      isMounted = false
    }
  }, [tenantId, selectedDate])

  // Sincronización continua en segundo plano cada 20s y al enfocar la ventana (sin recargar ni parpadear)
  useEffect(() => {
    if (!tenantId) return
    let isMounted = true
    const currentKey = `${tenantId}_${selectedDate}`

    const silentSync = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      getDailyCashReport(tenantId, selectedDate).then((data) => {
        if (isMounted && data) {
          persistSnapshotDailyCash(currentKey, data)
          setReport(data)
        }
      }).catch(() => {})
    }

    const intervalId = setInterval(silentSync, 20000)
    window.addEventListener('focus', silentSync)
    document.addEventListener('visibilitychange', silentSync)

    return () => {
      isMounted = false
      clearInterval(intervalId)
      window.removeEventListener('focus', silentSync)
      document.removeEventListener('visibilitychange', silentSync)
    }
  }, [tenantId, selectedDate])

  const entries: DailyCashEntry[] = [...(report?.entries ?? [])].sort((a, b) =>
    (b.paid_at || '').localeCompare(a.paid_at || '')
  )

  const filteredEntries = entries.filter((e) => {
    if (methodFilter !== 'ALL' && e.payment_method !== methodFilter) return false
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase()
      return (
        (e.customer_name || '').toLowerCase().includes(q) ||
        (e.court_name || '').toLowerCase().includes(q) ||
        (e.notes || '').toLowerCase().includes(q)
      )
    }
    return true
  })

  const handlePrint = () => {
    toast.success('Generando reporte de arqueo para impresion...')
    window.print()
  }

  const handleExportCSV = () => {
    if (!entries.length) {
      toast.error('No hay movimientos para exportar')
      return
    }
    const headers = ['ID', 'Cliente', 'Cancha', 'Tipo', 'Metodo', 'Monto_ARS', 'Hora', 'Notas']
    const rows = entries.map(e => [
      e.id,
      '"' + e.customer_name + '"',
      '"' + e.court_name + '"',
      e.payment_type === 'DEPOSIT' ? 'Seña' : e.payment_type === 'CANTINA' ? 'Cantina' : 'Saldo',
      methodLabel(e.payment_method),
      e.amount_ars,
      formatTime(e.paid_at),
      '"' + cleanNoteForDisplay(e.notes) + '"',
    ])
    const csv = '\uFEFF' + [headers.join(';'), ...rows.map(r => r.join(';'))].join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.setAttribute('download', 'arqueo-caja-' + selectedDate + '.csv')
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    toast.success('CSV descargado')
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-white">Caja Diaria &amp; Arqueo</h2>
            <p className="text-xs text-slate-400">
              Control de ingresos, cobros en mostrador, transferencias y pagos online de Mercado Pago.
            </p>
          </div>
          <div className="flex items-center bg-slate-900 border border-slate-800 rounded-xl px-3 py-1.5 gap-2 h-10 shrink-0">
            <CalendarIcon className="w-4 h-4 text-emerald-400 shrink-0" />
            <input
              type="date"
              value={selectedDate}
              onChange={e => {
                const nextDate = e.target.value
                setSelectedDate(nextDate)
                const nextKey = `${tenantId || ''}_${nextDate}`
                const cached = getSnapshotDailyCash(nextKey)
                if (cached) {
                  setReport(cached)
                  setLoading(false)
                } else {
                  setReport(null)
                  setLoading(true)
                }
              }}
              className="bg-transparent text-xs text-slate-200 focus:outline-none cursor-pointer"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 no-print">
          <div className="flex flex-wrap items-center gap-2">
            <Button 
              onClick={() => {
                setDeclaredCash('')
                setCashierName('')
                setAuditResult(null)
                setHideCashBalance(true)
                setShowBlindAuditModal(true)
              }} 
              variant="outline" 
              size="sm" 
              className="gap-2 border-amber-500/40 bg-amber-950/25 text-amber-300 hover:bg-amber-900/40 text-xs h-10 font-bold"
            >
              <Lock className="w-3.5 h-3.5 text-amber-400" />
              <span>Arqueo Ciego</span>
            </Button>
            <Button onClick={handleExportCSV} variant="outline" size="sm" className="gap-2 border-slate-700 bg-slate-900 text-slate-200 hover:text-white text-xs h-10">
              <Download className="w-3.5 h-3.5 text-emerald-400" />
              <span>Exportar CSV</span>
            </Button>
            <Button onClick={handlePrint} variant="outline" size="sm" className="gap-2 border-slate-700 bg-slate-900 text-slate-200 hover:text-white text-xs h-10">
              <Printer className="w-3.5 h-3.5" />
              <span>Imprimir</span>
            </Button>
          </div>
          {isOwner && (
            <Button asChild variant="ghost" size="sm" className="gap-1.5 border border-slate-800 bg-slate-900/60 text-slate-300 hover:text-white hover:bg-slate-800 text-xs h-10 ml-auto">
              <Link href="/dashboard/cobros">
                <Landmark className="w-3.5 h-3.5 text-emerald-400" />
                <span className="hidden sm:inline">Configurar Cuentas de Cobro</span>
                <span className="sm:hidden">Cuentas</span>
              </Link>
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-emerald-500/30 bg-emerald-950/20 shadow-emerald-950/20">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between text-xs text-emerald-400 font-semibold uppercase">
              <span>Total Recaudado</span>
              <TrendingUp className="w-4 h-4" />
            </div>
            {loading && !report ? (
              <div className="h-8 w-32 bg-emerald-500/20 rounded animate-pulse mt-1" />
            ) : (
              <CardTitle className="text-2xl font-black text-white mt-1">
                {formatARS(report?.totalGeneral ?? 0)}
              </CardTitle>
            )}
          </CardHeader>
          <CardContent className="text-[11px] text-emerald-300/80">
            {loading && !report ? (
              <div className="h-3 w-28 bg-emerald-500/15 rounded animate-pulse" />
            ) : (
              `${entries.length} transacciones registradas`
            )}
          </CardContent>
        </Card>
        <Card className="border-slate-800 bg-slate-900/60">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between text-xs text-slate-400 font-semibold uppercase">
              <div className="flex items-center gap-1.5">
                <span>Efectivo en Caja</span>
                <button
                  type="button"
                  onClick={() => setHideCashBalance(prev => !prev)}
                  title={hideCashBalance ? 'Mostrar saldo en caja' : 'Ocultar saldo para arqueo ciego'}
                  className="p-1 rounded-md text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors inline-flex items-center"
                >
                  {hideCashBalance ? (
                    <EyeOff className="w-3.5 h-3.5 text-amber-400" />
                  ) : (
                    <Eye className="w-3.5 h-3.5 text-slate-400" />
                  )}
                </button>
              </div>
              <Banknote className="w-4 h-4 text-emerald-400" />
            </div>
            {loading && !report ? (
              <div className="h-8 w-28 bg-slate-800/80 rounded animate-pulse mt-1" />
            ) : (
              <CardTitle className="text-2xl font-extrabold text-slate-100 mt-1 tracking-tight">
                {hideCashBalance ? '••••••' : formatARS(report?.totalCash ?? 0)}
              </CardTitle>
            )}
          </CardHeader>
          <CardContent className="text-[11px] text-slate-400 flex items-center justify-between">
            <span>Dinero físico en cajón de mostrador</span>
            {hideCashBalance && (
              <span className="text-[10px] text-amber-400 font-medium">Modo ciego activo</span>
            )}
          </CardContent>
        </Card>
        <Card className="border-slate-800 bg-slate-900/60">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between text-xs text-slate-400 font-semibold uppercase">
              <span>Transferencias</span>
              <ArrowRightLeft className="w-4 h-4 text-sky-400" />
            </div>
            {loading && !report ? (
              <div className="h-8 w-28 bg-slate-800/80 rounded animate-pulse mt-1" />
            ) : (
              <CardTitle className="text-2xl font-extrabold text-slate-100 mt-1">
                {formatARS(report?.totalTransfer ?? 0)}
              </CardTitle>
            )}
          </CardHeader>
          <CardContent className="text-[11px] text-slate-400">Acreditado en cuenta bancaria del club</CardContent>
        </Card>
        <Card className="border-slate-800 bg-slate-900/60">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between text-xs text-slate-400 font-semibold uppercase">
              <span>Mercado Pago / Online</span>
              <CreditCard className="w-4 h-4 text-cyan-400" />
            </div>
            {loading && !report ? (
              <div className="h-8 w-28 bg-slate-800/80 rounded animate-pulse mt-1" />
            ) : (
              <CardTitle className="text-2xl font-extrabold text-slate-100 mt-1">
                {formatARS(report?.totalMP ?? 0)}
              </CardTitle>
            )}
          </CardHeader>
          <CardContent className="text-[11px] text-slate-400">Cobros acreditados vía pasarela digital</CardContent>
        </Card>
      </div>

      {(report?.totalCredit ?? 0) > 0 && (
        <div className="flex items-center justify-between p-3.5 rounded-2xl bg-amber-950/25 border border-amber-500/30 text-amber-300 text-xs">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-4 h-4 text-amber-400 shrink-0" />
            <div>
              <span className="font-bold">Cuentas Corrientes (Fiados anotados hoy): </span>
              <span className="font-mono font-bold text-sm text-amber-200">+{formatARS(report?.totalCredit ?? 0)}</span>
              <span className="text-amber-400/80 text-[11px] ml-2 hidden sm:inline">(Se sumará a caja física cuando el cliente abone su deuda)</span>
            </div>
          </div>
          <Link href="/dashboard/cuentas" className="text-xs font-semibold text-amber-400 hover:text-amber-200 underline shrink-0">
            Ver Cuentas &rarr;
          </Link>
        </div>
      )}

      <Card className="border-slate-800 bg-slate-900/60 overflow-hidden">
        <CardHeader className="border-b border-slate-800/80 pb-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base text-white">Detalle de Cobros del Día</CardTitle>
              <p className="text-xs text-slate-400 mt-0.5">
                {filteredEntries.length} {filteredEntries.length === 1 ? 'movimiento' : 'movimientos'} {searchQuery || methodFilter !== 'ALL' ? '(filtrados)' : ''}
              </p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3 pointer-events-none" />
              <Input
                placeholder="Buscar cliente, cancha o nota..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="bg-slate-950 border-slate-800 text-xs pl-8 h-9 text-slate-200 placeholder:text-slate-500"
              />
            </div>
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
            {[
              { id: 'ALL', label: 'Todos', count: entries.length },
              { id: 'CASH', label: 'Efectivo', count: entries.filter(e => e.payment_method === 'CASH').length },
              { id: 'TRANSFER', label: 'Transferencias', count: entries.filter(e => e.payment_method === 'TRANSFER').length },
              { id: 'MERCADOPAGO', label: 'Mercado Pago', count: entries.filter(e => e.payment_method === 'MERCADOPAGO').length },
              ...(entries.some(e => e.payment_method === 'CUENTA_CORRIENTE')
                ? [{ id: 'CUENTA_CORRIENTE', label: 'Cta Cte', count: entries.filter(e => e.payment_method === 'CUENTA_CORRIENTE').length }]
                : [])
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMethodFilter(tab.id as typeof methodFilter)}
                className={`px-3 py-1 rounded-lg font-medium transition-all flex items-center gap-1.5 whitespace-nowrap ${
                  methodFilter === tab.id
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50 border border-transparent'
                }`}
              >
                <span>{tab.label}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-800/80 text-slate-300">
                  {tab.count}
                </span>
              </button>
            ))}
          </div>
        </CardHeader>
        {loading && !report ? (
          <div className="p-4 space-y-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-14 w-full rounded-xl bg-slate-850/50 border border-slate-800/60 animate-pulse flex items-center justify-between px-4"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-slate-800/80" />
                  <div className="space-y-1.5">
                    <div className="h-3.5 w-32 bg-slate-800/80 rounded" />
                    <div className="h-2.5 w-20 bg-slate-800/50 rounded" />
                  </div>
                </div>
                <div className="h-5 w-24 bg-slate-800/70 rounded" />
              </div>
            ))}
          </div>
        ) : entries.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-slate-500">
            <Receipt className="w-10 h-10 opacity-30" />
            <p className="text-sm">No se registraron cobros el {selectedDate}</p>
            <p className="text-xs text-slate-600">Los pagos aparecen aquí cuando se confirma una seña o saldo de una reserva.</p>
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-12 text-slate-500">
            <p className="text-sm">No se encontraron movimientos con los filtros seleccionados.</p>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearchQuery('')
                setMethodFilter('ALL')
              }}
              className="text-xs text-emerald-400 hover:text-emerald-300"
            >
              Limpiar filtros
            </Button>
          </div>
        ) : (
          <div>
            {/* ─── VISTA MÓVIL: Tarjetas fluidas adaptadas para celular ─── */}
            <div className="block sm:hidden divide-y divide-slate-800/80">
              {filteredEntries.map(e => {
                const cleanNote = e.notes ? cleanNoteForDisplay(e.notes) : null
                const isAbono = e.court_name.includes('Abono')
                const isCtaCte = e.court_name.includes('Cuenta Corriente')

                return (
                  <div
                    key={e.id}
                    className="p-3.5 space-y-2.5 bg-slate-900/40 hover:bg-slate-800/30 active:bg-slate-800/50 transition-colors"
                  >
                    {/* Fila 1: Medio de Pago + Hora + Monto */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-slate-800 border border-slate-700/80 flex items-center justify-center shrink-0 shadow-2xs">
                          {methodIcon(e.payment_method)}
                        </div>
                        <div className="flex flex-col min-w-0">
                          <Badge variant={methodBadgeVariant(e.payment_method)} className="text-[10px] w-fit font-medium">
                            {methodLabel(e.payment_method)}
                          </Badge>
                          <span className="flex items-center gap-1 text-[10px] font-mono text-slate-400 mt-0.5">
                            <Clock className="w-2.5 h-2.5 text-slate-500 shrink-0" />
                            {formatTime(e.paid_at)} hs
                          </span>
                        </div>
                      </div>

                      {/* Monto Acreditado */}
                      <div className="text-right shrink-0">
                        <div className="flex items-center gap-1 justify-end">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span className="text-base font-black text-emerald-400 font-mono tracking-tight">
                            +{formatARS(e.amount_ars)}
                          </span>
                        </div>
                        <span className="text-[9px] text-slate-500 font-medium">
                          {e.origin === 'ONLINE_PORTAL' ? 'Pago Online' : 'Mostrador'}
                        </span>
                      </div>
                    </div>

                    {/* Fila 2: Cliente + Cancha / Concepto */}
                    <div className="pt-1 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="font-bold text-sm text-slate-100 truncate">
                          {e.customer_name}
                        </span>
                      </div>

                      <span className="text-[11px] font-medium text-slate-300 bg-slate-800/80 border border-slate-700/60 px-2 py-0.5 rounded-md truncate max-w-[130px] shrink-0">
                        {e.court_name}
                      </span>
                    </div>

                    {/* Fila 3: Tipo de Cobro / Badges */}
                    <div className="flex items-center gap-1.5 flex-wrap text-xs">
                      {e.payment_type === 'BALANCE' && (
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold border ${
                          isAbono 
                            ? "bg-purple-500/10 text-purple-300 border-purple-500/20"
                            : isCtaCte 
                            ? "bg-cyan-500/10 text-cyan-300 border-cyan-500/20"
                            : "bg-amber-500/10 text-amber-300 border-amber-500/20"
                        }`}>
                          <Tag className="w-2.5 h-2.5 shrink-0 opacity-70" />
                          {isAbono ? 'Abono Mensual' : isCtaCte ? 'Cobro Cta Cte' : 'Saldo Restante'}
                        </span>
                      )}

                      {e.payment_type === 'DEPOSIT' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                          <Tag className="w-2.5 h-2.5 shrink-0 opacity-70" />
                          Seña de Turno
                        </span>
                      )}

                      {e.payment_type === 'CANTINA' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-purple-500/10 text-purple-300 border border-purple-500/20">
                          <Tag className="w-2.5 h-2.5 shrink-0 opacity-70" />
                          Cantina / Kiosco
                        </span>
                      )}
                    </div>

                    {/* Fila 4: Notas / Observaciones si existen */}
                    {cleanNote && (
                      <div className="p-2 rounded-lg bg-slate-950/70 border border-slate-800 text-[11px] text-slate-300 italic flex items-start gap-1.5">
                        <FileText className="w-3 h-3 text-slate-400 shrink-0 mt-0.5" />
                        <span className="break-words">{cleanNote}</span>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            {/* ─── VISTA ESCRITORIO / TABLET: Fila horizontal estructurada ─── */}
            <div className="hidden sm:block divide-y divide-slate-800/60">
              {filteredEntries.map(e => (
                <div key={e.id} className="flex items-center justify-between p-4 hover:bg-slate-800/30 transition-colors">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
                      {methodIcon(e.payment_method)}
                    </div>
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-slate-100 truncate">{e.customer_name}</div>
                      <div className="text-xs text-slate-400 flex items-center gap-2 mt-0.5 flex-wrap">
                        <span className="truncate max-w-28 sm:max-w-none">{e.court_name}</span>
                        <span>•</span>
                        <span>{formatTime(e.paid_at)} hs</span>
                        {e.payment_type === 'BALANCE' && (
                          <>
                            <span>•</span>
                            <span className={e.court_name.includes('Abono') ? "text-purple-400 font-semibold" : e.court_name.includes('Cuenta Corriente') ? "text-cyan-400 font-semibold" : "text-amber-400/80"}>
                              {e.court_name.includes('Abono') ? 'Abono mensual' : e.court_name.includes('Cuenta Corriente') ? 'Cobro Cta Cte' : 'Saldo restante'}
                            </span>
                          </>
                        )}
                        {e.payment_type === 'DEPOSIT' && (
                          <>
                            <span>•</span>
                            <span className="text-emerald-400/80">Seña turno</span>
                          </>
                        )}
                        {e.payment_type === 'CANTINA' && (
                          <>
                            <span>•</span>
                            <span className="text-purple-400 font-semibold">Cantina / Kiosco</span>
                          </>
                        )}
                        {e.notes && cleanNoteForDisplay(e.notes) && (
                          <>
                            <span>•</span>
                            <span className="italic text-slate-400 hidden sm:inline">{cleanNoteForDisplay(e.notes)}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0 ml-4">
                    <div className="flex items-center gap-1.5 justify-end">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-base font-bold text-emerald-400">+{formatARS(e.amount_ars)}</span>
                    </div>
                    <Badge variant={methodBadgeVariant(e.payment_method)} className="text-[10px] mt-1">
                      {methodLabel(e.payment_method)}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Modal de Arqueo Ciego de Turno */}
      <Dialog open={showBlindAuditModal} onOpenChange={setShowBlindAuditModal}>
        <DialogContent className="sm:max-w-md bg-slate-900 border-slate-800 text-slate-100">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg text-white">
              <Lock className="w-5 h-5 text-amber-400" />
              <span>Arqueo Ciego de Caja ({selectedDate})</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-400">
              Contá el dinero físico en mano sin consultar el saldo teórico del sistema. El sistema comparará lo contado contra los cobros en efectivo registrados para detectar cualquier diferencia.
            </DialogDescription>
          </DialogHeader>

          {!auditResult ? (
            <div className="space-y-4 py-2">
              <div className="space-y-1.5">
                <Label htmlFor="cashier" className="text-xs text-slate-300">
                  Encargado / Turno (Opcional)
                </Label>
                <Input
                  id="cashier"
                  placeholder="Ej: Turno Tarde - Martín"
                  value={cashierName}
                  onChange={(e) => setCashierName(e.target.value)}
                  className="bg-slate-950 border-slate-800 text-xs h-10"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="declared" className="text-xs font-bold text-emerald-400">
                  Total de Efectivo en Mano (ARS) *
                </Label>
                <div className="relative">
                  <span className="absolute left-3 top-3 text-slate-400 text-sm font-bold">$</span>
                  <Input
                    id="declared"
                    type="number"
                    inputMode="decimal"
                    pattern="[0-9]*"
                    autoComplete="off"
                    min="0"
                    step="any"
                    placeholder="0"
                    value={declaredCash}
                    onChange={(e) => setDeclaredCash(e.target.value)}
                    className="bg-slate-950 border-emerald-500/40 text-emerald-300 pl-8 text-lg font-bold h-12"
                    autoFocus
                  />
                </div>
                {/* Botones de suma rápida para billetes comunes en mostrador */}
                <div className="flex items-center gap-1.5 flex-wrap pt-1">
                  {[1000, 2000, 5000, 10000, 20000].map((denomination) => (
                    <button
                      key={denomination}
                      type="button"
                      onClick={() => {
                        const current = Number(declaredCash) || 0
                        setDeclaredCash(String(current + denomination))
                      }}
                      className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-[11px] font-semibold text-slate-300 hover:text-emerald-400 hover:border-emerald-500/40 active:scale-95 transition-all"
                    >
                      +${denomination.toLocaleString('es-AR')}
                    </button>
                  ))}
                  {declaredCash && (
                    <button
                      type="button"
                      onClick={() => setDeclaredCash('')}
                      className="px-2 py-1 rounded-lg bg-slate-900/80 border border-slate-800 text-[11px] font-semibold text-rose-400 hover:bg-rose-950/30 active:scale-95 transition-all ml-auto"
                    >
                      Limpiar
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-500">
                  Ingresá la suma de billetes y monedas que tenés físicamente en el cajón.
                </p>
              </div>

              <DialogFooter className="pt-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setShowBlindAuditModal(false)}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  disabled={!declaredCash || isNaN(Number(declaredCash)) || savingAudit}
                  onClick={async () => {
                    const declared = Number(declaredCash)
                    if (isNaN(declared) || declared < 0) {
                      toast.error('Por favor ingresá un monto válido de efectivo')
                      return
                    }
                    setSavingAudit(true)
                    try {
                      const res = await saveBlindAuditAction({
                        date: selectedDate,
                        declaredCash: declared,
                        notes: cashierName.trim() ? `Encargado: ${cashierName.trim()}` : undefined,
                      })

                      if (res.success && res.status) {
                        setAuditResult({
                          declared: res.declaredCash ?? declared,
                          expected: res.expectedCash ?? 0,
                          diff: res.diffCash ?? 0,
                          status: res.status,
                          timestamp: new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }),
                          notes: cashierName.trim() || undefined,
                        })
                        toast.success('¡Arqueo ciego registrado y auditado!')
                      } else {
                        toast.error('Error al registrar arqueo: ' + (res.error || 'Desconocido'))
                      }
                    } catch {
                      toast.error('Error de conexión al guardar el arqueo')
                    } finally {
                      setSavingAudit(false)
                    }
                  }}
                  className="bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs h-10 px-5 shadow-lg shadow-amber-950/40"
                >
                  {savingAudit ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                      <span>Auditando...</span>
                    </>
                  ) : (
                    'Confirmar Arqueo'
                  )}
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <div className="space-y-4 py-2">
              <div className={`p-4 rounded-2xl border text-center space-y-1 ${
                auditResult.status === 'EXACT'
                  ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                  : auditResult.status === 'OVER'
                  ? 'bg-amber-950/40 border-amber-500/40 text-amber-300'
                  : 'bg-rose-950/40 border-rose-500/40 text-rose-300'
              }`}>
                <div className="text-xs uppercase tracking-wider font-bold flex items-center justify-center gap-1.5">
                  {auditResult.status === 'EXACT' && (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      <span>Caja Cuadrada Perfecta</span>
                    </>
                  )}
                  {auditResult.status === 'OVER' && (
                    <>
                      <AlertTriangle className="w-4 h-4 text-amber-400" />
                      <span>Sobrante de Efectivo</span>
                    </>
                  )}
                  {auditResult.status === 'SHORT' && (
                    <>
                      <AlertCircle className="w-4 h-4 text-rose-400" />
                      <span>Faltante de Efectivo</span>
                    </>
                  )}
                </div>
                <div className="text-2xl font-black">
                  {auditResult.diff === 0 ? '$0 de Diferencia' : (auditResult.diff > 0 ? `+${formatARS(auditResult.diff)}` : formatARS(auditResult.diff))}
                </div>
                <div className="text-[11px] opacity-80">
                  Arqueo auditado a las {auditResult.timestamp} hs {auditResult.notes ? `por ${auditResult.notes}` : ''}
                </div>
              </div>

              <div className="space-y-2 text-xs">
                <div className="flex justify-between p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                  <span className="text-slate-400">Efectivo Físico Declarado:</span>
                  <span className="font-bold text-white font-mono">{formatARS(auditResult.declared)}</span>
                </div>
                <div className="flex justify-between p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                  <span className="text-slate-400">Efectivo Teórico Esperado (Servidor):</span>
                  <span className="font-bold text-slate-300 font-mono">{formatARS(auditResult.expected)}</span>
                </div>
                <div className="flex justify-between p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                  <span className="text-slate-400">Total Transferencias del Día:</span>
                  <span className="font-semibold text-sky-400 font-mono">{formatARS(report?.totalTransfer ?? 0)}</span>
                </div>
              </div>

              <DialogFooter className="pt-2 flex flex-col sm:flex-row gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setAuditResult(null)
                    setDeclaredCash('')
                  }}
                  className="text-xs border-slate-700 text-slate-300"
                >
                  Nuevo Arqueo
                </Button>
                <Button
                  type="button"
                  onClick={() => setShowBlindAuditModal(false)}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs h-10 px-5"
                >
                  Aceptar y Cerrar
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Analítica de 14 días, canales, canchas, extras y señas retenidas */}
      <CajaBusinessAnalytics tenantId={tenantId} />
    </div>
  )
}
