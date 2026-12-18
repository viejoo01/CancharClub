'use client'

import { useState, useEffect } from 'react'
import NextLink from 'next/link'
import { 
  Building2, 
  ShieldCheck, 
  Save, 
  Loader2,
  CheckCircle2, 
  ShieldAlert,
  Zap,
  Clock,
  CreditCard,
  Link2,
  Unlink,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Info
} from 'lucide-react'
import { Card, CardHeader, CardTitle, CardContent, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { toast } from 'sonner'
import { 
  getTenantPaymentSettings, 
  saveTenantBankSettings,
  saveTenantMpCredentials,
  disconnectTenantMpAccount
} from '@/actions/tenant-payment-settings.actions'
import { getMpOAuthConnectUrl } from '@/actions/mp-marketplace.actions'
import { useTenantId, useUserRole } from '@/hooks/use-tenant-id'
import { setGlobalCachedTenantId } from '@/providers/tenant-provider'

import type { TenantPaymentSettings } from '@/actions/tenant-payment-settings.actions'

const cachedCobrosSettingsMap = new Map<string, TenantPaymentSettings>()

export default function CobrosConfigPage() {
  const tenantId = useTenantId()
  const { role, isOwner } = useUserRole()
  const [, setLoading] = useState(false)
  const [savingBank, setSavingBank] = useState(false)

  const cached = tenantId ? cachedCobrosSettingsMap.get(tenantId) : undefined

  // Datos bancarios
  const [bankName, setBankName] = useState(() => cached?.bankName || '')
  const [accountHolder, setAccountHolder] = useState(() => cached?.accountHolder || '')
  const [cbu, setCbu] = useState(() => cached?.cbu || '')
  const [alias, setAlias] = useState(() => cached?.alias || '')
  const [cuit, setCuit] = useState(() => cached?.cuit || '')
  const [whatsappPhone, setWhatsappPhone] = useState(() => cached?.whatsappPhone || '')
  const [transferConfirmationMode, setTransferConfirmationMode] = useState<'MANUAL' | 'AUTO'>(
    () => cached?.transferConfirmationMode || 'MANUAL'
  )

  // Estado de persistencia y borrador
  const [isSavedInDb, setIsSavedInDb] = useState(() => Boolean(cached?.accountHolder && (cached?.alias || cached?.cbu)))
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)

  // Mercado Pago del Club
  const [mpConnected, setMpConnected] = useState(() => Boolean(cached?.mpConnected))
  const [mpConnectedViaOAuth, setMpConnectedViaOAuth] = useState(() => Boolean(cached?.mpConnectedViaOAuth))
  const [mpCollectorId, setMpCollectorId] = useState<string | null>(() => cached?.mpCollectorId || null)
  const [mpPublicKey, setMpPublicKey] = useState<string | null>(() => cached?.mpPublicKey || null)
  const [mpAccessTokenInput, setMpAccessTokenInput] = useState('')
  const [mpPublicKeyInput, setMpPublicKeyInput] = useState('')
  const [savingMp, setSavingMp] = useState(false)
  const [connectingOAuth, setConnectingOAuth] = useState(false)
  const [showManualMpForm, setShowManualMpForm] = useState(false)
  const [disconnectingMp, setDisconnectingMp] = useState(false)

  // Selector de Sección y Banner (soporta ?tab=mercadopago tras retorno OAuth)
  const [activeCobroTab, setActiveCobroTab] = useState<'BANK' | 'MERCADOPAGO'>(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search)
      if (sp.get('tab') === 'mercadopago' || sp.has('mp_connected') || sp.has('mp_error')) {
        return 'MERCADOPAGO'
      }
    }
    return 'BANK'
  })
  const [showGuaranteeBanner, setShowGuaranteeBanner] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const sp = new URLSearchParams(window.location.search)
    const connected = sp.get('mp_connected')
    const mpErr = sp.get('mp_error')
    if (connected === 'true') {
      toast.success('¡Mercado Pago conectado mediante OAuth oficial!', {
        description: 'Ya podés cobrar señas online con validación automática 100% directo a tu cuenta.',
      })
      sp.delete('mp_connected')
      window.history.replaceState({}, '', `${window.location.pathname}${sp.toString() ? `?${sp.toString()}` : ''}`)
    } else if (mpErr) {
      toast.error('No se pudo vincular Mercado Pago por OAuth', {
        description: `Detalle: ${mpErr}. Volvé a intentarlo o usá configuración avanzada.`,
      })
      sp.delete('mp_error')
      window.history.replaceState({}, '', `${window.location.pathname}${sp.toString() ? `?${sp.toString()}` : ''}`)
    }
  }, [])

  const draftKey = tenantId ? `canchar_draft_bank_settings_${tenantId}` : 'canchar_draft_bank_settings'

  useEffect(() => {
    let isMounted = true
    async function loadSettings(isInitial = false) {
      if (isInitial) setLoading(true)
      try {
        const settings = await getTenantPaymentSettings(tenantId || undefined)
        if (settings && isMounted) {
          if (tenantId) {
            cachedCobrosSettingsMap.set(tenantId, settings)
          }
          if (settings.tenantId) {
            setGlobalCachedTenantId(settings.tenantId)
          }
          const hasDbData = Boolean(settings.accountHolder && (settings.alias || settings.cbu))
          setIsSavedInDb(hasDbData)
          setMpConnected(settings.mpConnected)
          setMpConnectedViaOAuth(Boolean(settings.mpConnectedViaOAuth))
          setMpCollectorId(settings.mpCollectorId || null)
          setMpPublicKey(settings.mpPublicKey || null)

          // Revisar si había borrador en sessionStorage
          let draft: Record<string, string> | null = null
          try {
            const raw = sessionStorage.getItem(draftKey)
            if (raw) draft = JSON.parse(raw)
          } catch {}

          if (!hasUnsavedChanges) {
            if (hasDbData) {
              setBankName(settings.bankName || '')
              setAccountHolder(settings.accountHolder || '')
              setCbu(settings.cbu || '')
              setAlias(settings.alias || '')
              setCuit(settings.cuit || '')
              setWhatsappPhone(settings.whatsappPhone || '')
              setTransferConfirmationMode(settings.transferConfirmationMode || 'MANUAL')
            } else if (draft && (draft.accountHolder || draft.alias || draft.bankName || draft.cbu)) {
              setBankName(draft.bankName || '')
              setAccountHolder(draft.accountHolder || '')
              setCbu(draft.cbu || '')
              setAlias(draft.alias || '')
              setCuit(draft.cuit || '')
              setWhatsappPhone(draft.whatsappPhone || '')
              setTransferConfirmationMode(settings.transferConfirmationMode || 'MANUAL')
              setHasUnsavedChanges(true)
            } else {
              setBankName(settings.bankName || '')
              setAccountHolder(settings.accountHolder || '')
              setCbu(settings.cbu || '')
              setAlias(settings.alias || '')
              setCuit(settings.cuit || '')
              setWhatsappPhone(settings.whatsappPhone || '')
              setTransferConfirmationMode(settings.transferConfirmationMode || 'MANUAL')
            }
          }
        }
      } catch (err) {
        console.error('Error cargando configuración de cobros:', err)
      } finally {
        if (isMounted && isInitial) {
          setLoading(false)
        }
      }
    }

    void loadSettings(true)

    // Sondeo de respaldo cada 60 segundos (cobros no cambian en tiempo real)
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      void loadSettings(false)
    }, 60000)

    const handleSync = () => void loadSettings(false)
    window.addEventListener('focus', handleSync)
    document.addEventListener('visibilitychange', handleSync)

    return () => {
      isMounted = false
      clearInterval(interval)
      window.removeEventListener('focus', handleSync)
      document.removeEventListener('visibilitychange', handleSync)
    }
  }, [tenantId, hasUnsavedChanges, draftKey])

  const handleFieldChange = (fieldKey: string, setter: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value
    setter(val)
    setHasUnsavedChanges(true)
    try {
      const current = {
        bankName: fieldKey === 'bankName' ? val : bankName,
        accountHolder: fieldKey === 'accountHolder' ? val : accountHolder,
        cbu: fieldKey === 'cbu' ? val : cbu,
        alias: fieldKey === 'alias' ? val : alias,
        cuit: fieldKey === 'cuit' ? val : cuit,
        whatsappPhone: fieldKey === 'whatsappPhone' ? val : whatsappPhone,
      }
      sessionStorage.setItem(draftKey, JSON.stringify(current))
    } catch {}
  }

  const handleSaveBank = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!accountHolder.trim() || (!alias.trim() && !cbu.trim())) {
      toast.error('Completá al menos el Titular y el Alias o CBU de tu cuenta')
      return
    }

    setSavingBank(true)
    try {
      const res = await saveTenantBankSettings(tenantId || undefined, {
        bankName,
        accountHolder,
        cbu,
        alias,
        cuit,
        whatsappPhone,
        paymentMethods: ['TRANSFER'],
        transferConfirmationMode,
      })

      if (res.success) {
        try {
          sessionStorage.removeItem(draftKey)
        } catch {}
        setHasUnsavedChanges(false)
        setIsSavedInDb(true)
        if (res.savedData) {
          if (res.savedData.tenantId) {
            setGlobalCachedTenantId(res.savedData.tenantId)
          }
          if (tenantId) {
            const existing = cachedCobrosSettingsMap.get(tenantId)
            if (existing) {
              cachedCobrosSettingsMap.set(tenantId, {
                ...existing,
                ...res.savedData,
              })
            }
          }
          setBankName(res.savedData.bankName ?? bankName)
          setAccountHolder(res.savedData.accountHolder ?? accountHolder)
          setCbu(res.savedData.cbu ?? cbu)
          setAlias(res.savedData.alias ?? alias)
          setCuit(res.savedData.cuit ?? cuit)
          setWhatsappPhone(res.savedData.whatsappPhone ?? whatsappPhone)
          if (res.savedData.transferConfirmationMode) {
            setTransferConfirmationMode(res.savedData.transferConfirmationMode)
          }
        }
        toast.success('¡Datos bancarios guardados en la base de datos!', {
          description: 'Los jugadores verán estos datos para transferir la seña al reservar.',
        })
      } else {
        toast.error(res.error || 'Error al guardar datos bancarios')
      }
    } catch {
      toast.error('Error inesperado al guardar')
    } finally {
      setSavingBank(false)
    }
  }

  if (role === 'TENANT_STAFF' || !isOwner) {
    return (
      <div className="max-w-xl mx-auto py-12 px-4">
        <Card className="border-red-500/30 bg-red-950/20 text-center p-6 shadow-xl">
          <CardHeader className="flex flex-col items-center">
            <div className="w-14 h-14 rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center justify-center mb-3">
              <ShieldAlert className="w-8 h-8 text-red-400" />
            </div>
            <CardTitle className="text-xl font-bold text-white">Acceso Restringido</CardTitle>
            <CardDescription className="text-slate-300 max-w-md mt-2 text-sm leading-relaxed">
              La configuración de cuentas bancarias y recepción de señas está reservada exclusivamente para los administradores y dueños del club.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center pt-2">
            <Button asChild variant="outline" className="border-slate-700 bg-slate-800 text-slate-200 hover:text-white">
              <NextLink href="/dashboard">
                Volver al Panel Principal
              </NextLink>
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="space-y-6 max-w-4xl pb-16">
      {/* Header */}
      <div>
        <div className="flex items-center gap-2">
          <h2 className="text-xl font-bold tracking-tight text-white">
            Cuentas de Cobro & Señas del Club
          </h2>
          <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30 text-[10px]">
            100% Directo a tu Club
          </Badge>
        </div>
        <p className="text-xs text-slate-400 mt-1">
          Configurá la cuenta bancaria o billetera virtual (Mercado Pago, banco, etc.) donde recibirás las transferencias directas de las señas.
        </p>
      </div>

      {/* Botón / Toggle para Banner de Garantía y Transparencia */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setShowGuaranteeBanner(!showGuaranteeBanner)}
          className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 transition-colors cursor-pointer py-0.5"
        >
          <Info className="w-3.5 h-3.5 text-emerald-400" />
          <span>{showGuaranteeBanner ? 'Ocultar información de garantía' : 'Garantía CancharClub: 100% de las señas directo a tu cuenta'}</span>
          {showGuaranteeBanner ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {showGuaranteeBanner && (
        <div className="p-4 rounded-2xl bg-linear-to-r from-emerald-950/50 via-slate-900 to-slate-900 border border-emerald-500/30 flex items-start gap-3.5 shadow-md animate-in fade-in slide-in-from-top-1 duration-200">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/20 flex items-center justify-center text-emerald-400 shrink-0 mt-0.5">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="space-y-1 text-xs">
            <h4 className="font-extrabold text-white text-sm">
              Tus señas van directamente a tu cuenta, sin intermediarios
            </h4>
            <p className="text-slate-300 leading-relaxed">
              <strong>CancharClub nunca retiene ni toca la recaudación de tus canchas.</strong> Cuando un jugador abona una seña por transferencia o Mercado Pago, el dinero se acredita íntegramente en tu cuenta configurada. La plataforma solo te cobra el abono mensual fijo del software.
            </p>
          </div>
        </div>
      )}

      {/* Selector de Medios de Cobro (Pestañas) */}
      <div className="inline-flex rounded-xl bg-slate-900/80 p-1 border border-slate-800 text-xs font-semibold">
        <button
          type="button"
          onClick={() => setActiveCobroTab('BANK')}
          className={`px-3.5 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-2 ${
            activeCobroTab === 'BANK'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Building2 className="w-3.5 h-3.5" />
          <span>Transferencias Bancarias (Alias / CBU)</span>
          {isSavedInDb && (
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-300" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveCobroTab('MERCADOPAGO')}
          className={`px-3.5 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-2 ${
            activeCobroTab === 'MERCADOPAGO'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <CreditCard className="w-3.5 h-3.5" />
          <span>Mercado Pago Online</span>
          {mpConnected && (
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse" />
          )}
        </button>
      </div>

      {/* ─── 1. DATOS BANCARIOS (TRANSFERENCIA DIRECTA CON CBU/ALIAS) ─── */}
      {activeCobroTab === 'BANK' && (
      <Card className="border-slate-800 bg-slate-900/80 rounded-2xl overflow-hidden shadow-lg animate-in fade-in duration-200">
        <CardHeader className="border-b border-slate-800 pb-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-emerald-500/20 flex items-center justify-center text-emerald-400">
                <Building2 className="w-4 h-4" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-white">
                  Cuenta Bancaria o Billetera Virtual (Transferencias)
                </CardTitle>
                <CardDescription className="text-xs text-slate-400">
                  Los jugadores transferirán la seña directamente a este Alias o CBU
                </CardDescription>
              </div>
            </div>
            <div>
              {isSavedInDb && !hasUnsavedChanges ? (
                <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 text-[11px] font-bold flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  Activo en Base de Datos
                </Badge>
              ) : hasUnsavedChanges ? (
                <Badge className="bg-amber-500/20 text-amber-300 border-amber-500/40 text-[11px] font-bold flex items-center gap-1 animate-pulse">
                  Cambios pendientes de guardar
                </Badge>
              ) : (
                <Badge className="bg-emerald-500/10 text-emerald-300 border-emerald-500/30 text-[11px] font-bold">
                  Recomendado
                </Badge>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-5">
          <form onSubmit={handleSaveBank} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="bankName" className="text-xs font-semibold text-slate-300">
                  Banco o Billetera Virtual *
                </Label>
                <Input
                  id="bankName"
                  value={bankName}
                  onChange={handleFieldChange('bankName', setBankName)}
                  placeholder="Ej. Mercado Pago, Banco Galicia, Santander"
                  className="h-10 rounded-xl bg-slate-950 border-slate-800 text-xs focus:border-emerald-500 text-white"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="accountHolder" className="text-xs font-semibold text-slate-300">
                  Titular de la Cuenta *
                </Label>
                <Input
                  id="accountHolder"
                  value={accountHolder}
                  onChange={handleFieldChange('accountHolder', setAccountHolder)}
                  placeholder="Ej. Club Deportivo SRL"
                  className="h-10 rounded-xl bg-slate-950 border-slate-800 text-xs focus:border-emerald-500 text-white"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="alias" className="text-xs font-semibold text-slate-300 flex items-center justify-between">
                  <span>Alias para Transferir *</span>
                  <span className="text-[10px] text-emerald-400 font-normal">Fácil de recordar para el jugador</span>
                </Label>
                <Input
                  id="alias"
                  value={alias}
                  onChange={handleFieldChange('alias', setAlias)}
                  placeholder="Ej. miclub.mp"
                  className="h-10 rounded-xl bg-slate-950 border-slate-800 text-xs font-mono font-bold text-emerald-400 focus:border-emerald-500"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cbu" className="text-xs font-semibold text-slate-300 flex items-center justify-between">
                  <span>CBU o CVU (22 dígitos)</span>
                  {cbu.trim().length > 0 && (
                    <span className={`text-[10px] font-mono ${
                      cbu.replace(/\D/g, '').length === 22
                        ? 'text-emerald-400 font-bold'
                        : 'text-amber-400 font-semibold'
                    }`}>
                      {cbu.replace(/\D/g, '').length === 22
                        ? '✓ 22 dígitos correctos'
                        : `${cbu.replace(/\D/g, '').length}/22 dígitos`}
                    </span>
                  )}
                </Label>
                <Input
                  id="cbu"
                  value={cbu}
                  onChange={(e) => {
                    const clean = e.target.value.replace(/[^0-9]/g, '')
                    setCbu(clean)
                    setHasUnsavedChanges(true)
                  }}
                  maxLength={22}
                  placeholder="0000003100098765432101"
                  className="h-10 rounded-xl bg-slate-950 border-slate-800 text-xs font-mono text-slate-200 focus:border-emerald-500"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cuit" className="text-xs font-semibold text-slate-300">
                  CUIT o CUIL (Opcional)
                </Label>
                <Input
                  id="cuit"
                  value={cuit}
                  onChange={handleFieldChange('cuit', setCuit)}
                  placeholder="Ej. 30-71234567-9"
                  className="h-10 rounded-xl bg-slate-950 border-slate-800 text-xs text-slate-200 focus:border-emerald-500"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="whatsapp" className="text-xs font-semibold text-slate-300 flex items-center justify-between">
                  <span>WhatsApp de Recepción de Comprobantes *</span>
                  <span className="text-[10px] text-slate-400 font-normal">Con código de país (549...)</span>
                </Label>
                <Input
                  id="whatsapp"
                  value={whatsappPhone}
                  onChange={handleFieldChange('whatsappPhone', setWhatsappPhone)}
                  placeholder="Ej. 5493814123456"
                  className="h-10 rounded-xl bg-slate-950 border-slate-800 text-xs text-slate-200 focus:border-emerald-500"
                  required
                />
              </div>
            </div>

            {/* ─── MODO DE CONFIRMACIÓN DE TRANSFERENCIAS ─── */}
            <div className="pt-2 border-t border-slate-800/80 space-y-3">
              <div>
                <Label className="text-xs font-bold text-white flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>Modo de Confirmación de Reservas por Transferencia</span>
                </Label>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Elegí cómo procesa el sistema las reservas cuando un cliente abona la seña mediante transferencia:
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* Opción 1: Confirmar manualmente */}
                <div
                  onClick={() => {
                    setTransferConfirmationMode('MANUAL')
                    setHasUnsavedChanges(true)
                  }}
                  className={`p-3.5 rounded-xl border transition-all cursor-pointer space-y-2 ${
                    transferConfirmationMode === 'MANUAL'
                      ? 'bg-emerald-950/30 border-emerald-500/60 ring-1 ring-emerald-500/40 shadow-md'
                      : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className={`w-7 h-7 rounded-lg flex items-center justify-center ${
                        transferConfirmationMode === 'MANUAL' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-slate-800 text-slate-400'
                      }`}>
                        <Clock className="w-4 h-4" />
                      </div>
                      <span className="text-xs font-bold text-white">
                        Confirmar la reserva manualmente
                      </span>
                    </div>
                    <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 text-[9px]">
                      Recomendado
                    </Badge>
                  </div>
                  <p className="text-[11px] text-slate-300 leading-relaxed pl-9">
                    El turno queda en <strong>&quot;Seña Pendiente&quot;</strong>. El cliente envía el comprobante y el club lo confirma con un clic desde el calendario. Protege los horarios pico de reservas falsas.
                  </p>
                </div>

                {/* Opción 2: Siempre confirmar automáticamente */}
                <div
                  onClick={() => {
                    setTransferConfirmationMode('AUTO')
                    setHasUnsavedChanges(true)
                  }}
                  className={`p-3.5 rounded-xl border transition-all cursor-pointer space-y-2 ${
                    transferConfirmationMode === 'AUTO'
                      ? 'bg-emerald-950/30 border-emerald-500/60 ring-1 ring-emerald-500/40 shadow-md'
                      : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className={`w-7 h-7 rounded-lg flex items-center justify-center ${
                        transferConfirmationMode === 'AUTO' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-slate-800 text-slate-400'
                      }`}>
                        <Zap className="w-4 h-4" />
                      </div>
                      <span className="text-xs font-bold text-white">
                        Siempre confirmar automáticamente
                      </span>
                    </div>
                    <Badge className="bg-blue-500/20 text-blue-300 border-blue-500/40 text-[9px]">
                      Al Instante
                    </Badge>
                  </div>
                  <p className="text-[11px] text-slate-300 leading-relaxed pl-9">
                    El turno queda <strong>&quot;Confirmado&quot;</strong> al instante en el calendario apenas se solicita. Mayor agilidad, pero requiere supervisión de comprobantes en WhatsApp.
                  </p>
                </div>
              </div>
            </div>

            {/* Vista Previa en Vivo de lo que ve el Jugador */}
            {(alias || accountHolder || bankName) && (
              <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    Vista previa de cómo lo ve el jugador al transferir la seña:
                  </span>
                  {isSavedInDb && !hasUnsavedChanges && (
                    <span className="text-[10px] text-emerald-400 font-semibold">
                      ✓ Sincronizado con reservas
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-300 pt-1">
                  <div className="bg-slate-900/90 p-2.5 rounded-lg border border-slate-800/80">
                    <span className="text-[10px] text-slate-400 block">Banco / Billetera:</span>
                    <strong className="text-white">{bankName || 'A definir'}</strong>
                  </div>
                  <div className="bg-slate-900/90 p-2.5 rounded-lg border border-slate-800/80">
                    <span className="text-[10px] text-slate-400 block">Titular de la cuenta:</span>
                    <strong className="text-white">{accountHolder || 'A definir'}</strong>
                  </div>
                  <div className="bg-slate-900/90 p-2.5 rounded-lg border border-slate-800/80">
                    <span className="text-[10px] text-slate-400 block">Alias para transferir:</span>
                    <strong className="text-emerald-400 font-mono text-sm">{alias || 'A definir'}</strong>
                  </div>
                  <div className="bg-slate-900/90 p-2.5 rounded-lg border border-slate-800/80">
                    <span className="text-[10px] text-slate-400 block">CBU / CVU:</span>
                    <strong className="text-slate-200 font-mono text-xs">{cbu || 'Opcional (solo si se ingresa)'}</strong>
                  </div>
                </div>
              </div>
            )}

            <div className="pt-2 flex items-center justify-between">
              <div>
                {hasUnsavedChanges && (
                  <span className="text-xs text-amber-400 font-medium">
                    Hay cambios sin guardar. Presioná &quot;Guardar Datos Bancarios&quot;.
                  </span>
                )}
              </div>
              <Button
                type="submit"
                disabled={savingBank}
                className="h-10 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md shadow-emerald-950/40 gap-1.5 cursor-pointer"
              >
                {savingBank ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                <span>Guardar Datos Bancarios</span>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
      )}

      {/* ─── 2. MERCADO PAGO DEL CLUB (SEÑAS AUTOMÁTICAS 24HS) ─── */}
      {activeCobroTab === 'MERCADOPAGO' && (
      <Card className="border-white/[0.08] bg-[#0C1220] rounded-2xl overflow-hidden shadow-lg animate-in fade-in duration-200">
        <CardHeader className="border-b border-white/[0.08] pb-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-sky-500/20 flex items-center justify-center text-sky-400">
                <CreditCard className="w-4 h-4" />
              </div>
              <div>
                <CardTitle className="font-display text-base font-bold text-white">
                  Cobros Online con Mercado Pago (Señas Automáticas)
                </CardTitle>
                <CardDescription className="text-xs text-slate-400">
                  Permite a tus clientes pagar la seña al instante con tarjeta de crédito, débito o dinero en cuenta
                </CardDescription>
              </div>
            </div>
            <div>
              {mpConnected ? (
                <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 text-[11px] font-bold flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  {mpConnectedViaOAuth ? 'Conectado por OAuth Oficial' : 'Conectado (Token Manual)'}
                </Badge>
              ) : (
                <Badge className="bg-slate-800 text-slate-400 border-slate-700 text-[11px]">
                  No Vinculado
                </Badge>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-5 space-y-4">
          {mpConnected ? (
            <div className="space-y-3">
              <div className="p-4 rounded-xl bg-[#080D18] border border-white/[0.08] space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                      <span className="text-xs font-bold text-white">
                        {mpConnectedViaOAuth
                          ? 'Cuenta Mercado Pago conectada por OAuth Oficial (Auto-renovación 180d)'
                          : 'Cuenta Mercado Pago conectada mediante token manual'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Las señas cobradas por Mercado Pago ingresan 100% directo a tu cuenta (0% comisión de plataforma).
                    </p>
                    {mpCollectorId && (
                      <span className="text-[10px] font-mono text-slate-400 block tabular-nums">
                        Collector ID: <span className="text-slate-300">{mpCollectorId}</span>
                        {mpPublicKey && ` • Public Key: ${mpPublicKey.slice(0, 12)}...`}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 flex-wrap shrink-0">
                    {!mpConnectedViaOAuth && tenantId && (
                      <Button
                        type="button"
                        disabled={connectingOAuth}
                        onClick={async () => {
                          setConnectingOAuth(true)
                          try {
                            const url = await getMpOAuthConnectUrl(tenantId)
                            window.location.href = url
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : 'No se pudo iniciar la conexión OAuth')
                            setConnectingOAuth(false)
                          }
                        }}
                        className="h-9 px-3.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold gap-1.5 cursor-pointer"
                      >
                        {connectingOAuth ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
                        <span>Migrar a OAuth 1-Clic</span>
                      </Button>
                    )}
                    <Button
                      type="button"
                      onClick={async () => {
                        if (!confirm('¿Seguro que deseas desvincular Mercado Pago? Los jugadores solo podrán abonar por transferencia.')) {
                          return
                        }
                        setDisconnectingMp(true)
                        try {
                          const res = await disconnectTenantMpAccount(tenantId)
                          if (res.success) {
                            toast.success('Mercado Pago desvinculado')
                            setMpConnected(false)
                            setMpConnectedViaOAuth(false)
                            setMpCollectorId(null)
                            setMpPublicKey(null)
                          } else {
                            toast.error(res.error || 'Error al desvincular')
                          }
                        } catch {
                          toast.error('Error al desvincular cuenta')
                        } finally {
                          setDisconnectingMp(false)
                        }
                      }}
                      disabled={disconnectingMp}
                      variant="outline"
                      className="h-9 px-4 rounded-xl border-rose-500/30 text-rose-400 hover:bg-rose-950/30 text-xs font-semibold gap-1.5 shrink-0 cursor-pointer"
                    >
                      {disconnectingMp ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Unlink className="w-3.5 h-3.5" />}
                      <span>Desvincular Cuenta</span>
                    </Button>
                  </div>
                </div>
              </div>

              {!mpConnectedViaOAuth && (
                <div className="p-3.5 rounded-xl bg-amber-950/25 border border-amber-500/30 text-xs text-amber-200/90 space-y-1">
                  <p className="font-bold text-amber-300">Recomendación: conectá con OAuth 1-Clic</p>
                  <p className="text-[11px] text-amber-200/75 leading-relaxed">
                    Al usar OAuth oficial de CancharClub tu token se renueva automáticamente cada 180 días y los webhooks de confirmación se validan con firma criptográfica de la plataforma.
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {/* Opción Principal Recomendada: OAuth 1-Clic */}
              <div className="p-4 sm:p-5 rounded-2xl bg-linear-to-br from-sky-950/40 via-[#080D18] to-emerald-950/25 border border-sky-500/35 space-y-3.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-display text-sm font-black text-white">
                        Conectar con Mercado Pago en 1 clic
                      </span>
                      <Badge className="bg-lime-400/15 text-lime-300 border-lime-400/30 text-[10px] font-bold">
                        Recomendado · OAuth Oficial
                      </Badge>
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      Iniciá sesión directamente en tu cuenta de Mercado Pago sin copiar claves técnicas. Las señas se acreditan al instante 100% en tu cuenta (0% comisión) con confirmación automática de turnos.
                    </p>
                  </div>

                  <Button
                    type="button"
                    disabled={connectingOAuth || !tenantId}
                    onClick={async () => {
                      if (!tenantId) {
                        toast.error('Todavía no se identificó el club activo. Reintentá en un instante.')
                        return
                      }
                      setConnectingOAuth(true)
                      try {
                        const oauthUrl = await getMpOAuthConnectUrl(tenantId)
                        window.location.href = oauthUrl
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : 'No se pudo generar el enlace de Mercado Pago')
                        setConnectingOAuth(false)
                      }
                    }}
                    className="h-11 px-5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-xs shadow-lg shadow-sky-950/40 gap-2 shrink-0 cursor-pointer"
                  >
                    {connectingOAuth ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
                    <span>Conectar Mercado Pago</span>
                  </Button>
                </div>

                <div className="flex items-center flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400 pt-1 border-t border-white/[0.06]">
                  <span className="flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    Webhooks con firma verificada
                  </span>
                  <span className="flex items-center gap-1">
                    <Zap className="w-3.5 h-3.5 text-lime-400" />
                    Renovación automática cada 180 días
                  </span>
                </div>
              </div>

              {/* Opción Secundaria Colapsable: Token Manual */}
              <div className="rounded-xl border border-white/[0.08] bg-[#080D18]/70 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowManualMpForm((prev) => !prev)}
                  className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-slate-400 hover:text-white transition-colors cursor-pointer"
                >
                  <span>Configuración avanzada (pegar Access Token manualmente)</span>
                  {showManualMpForm ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>

                {showManualMpForm && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault()
                      if (!mpAccessTokenInput.trim()) {
                        toast.error('Por favor ingresá tu Access Token de Producción')
                        return
                      }
                      setSavingMp(true)
                      try {
                        const res = await saveTenantMpCredentials(tenantId, {
                          accessToken: mpAccessTokenInput.trim(),
                          publicKey: mpPublicKeyInput.trim() || undefined,
                        })
                        if (res.success) {
                          toast.success(`¡Mercado Pago vinculado exitosamente${res.accountName ? ` (${res.accountName})` : ''}!`)
                          setMpConnected(true)
                          setMpConnectedViaOAuth(false)
                          setMpCollectorId(res.collectorId || null)
                          setMpAccessTokenInput('')
                          setMpPublicKeyInput('')
                        } else {
                          toast.error(res.error || 'Error al vincular Mercado Pago')
                        }
                      } catch {
                        toast.error('Error al conectar con Mercado Pago')
                      } finally {
                        setSavingMp(false)
                      }
                    }}
                    className="p-4 pt-2 border-t border-white/[0.06] space-y-4"
                  >
                    <div className="p-3 rounded-xl bg-amber-950/20 border border-amber-500/25 text-[11px] text-amber-200/80 leading-relaxed">
                      Usá este modo solo si necesitás cargar credenciales de una aplicación propia de Mercado Pago Developers. Para la mayoría de los clubes, recomendamos usar <strong>Conectar en 1 clic</strong> arriba.
                    </div>

                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="mpAccessToken" className="text-xs font-semibold text-slate-300 flex items-center justify-between">
                          <span>Access Token de Producción (APP_USR-...) *</span>
                          <a
                            href="https://www.mercadopago.com.ar/developers/panel/app"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[10px] text-sky-400 hover:underline flex items-center gap-0.5"
                          >
                            <span>Obtener en MP Developers</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </Label>
                        <Input
                          id="mpAccessToken"
                          type="password"
                          value={mpAccessTokenInput}
                          onChange={(e) => setMpAccessTokenInput(e.target.value)}
                          placeholder="APP_USR-xxxxxxxxxxxxxxxx-xxxxxx-xxxxxxxxxxxxxxxx-xxxxxxxx"
                          className="h-10 rounded-xl bg-slate-950 border-slate-800 text-xs font-mono text-slate-200 focus:border-sky-500"
                          required
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="mpPublicKey" className="text-xs font-semibold text-slate-300">
                          Public Key de Producción (Opcional)
                        </Label>
                        <Input
                          id="mpPublicKey"
                          value={mpPublicKeyInput}
                          onChange={(e) => setMpPublicKeyInput(e.target.value)}
                          placeholder="APP_USR-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                          className="h-10 rounded-xl bg-slate-950 border-slate-800 text-xs font-mono text-slate-200 focus:border-sky-500"
                        />
                      </div>
                    </div>

                    <div className="pt-1 flex justify-end">
                      <Button
                        type="submit"
                        disabled={savingMp}
                        variant="outline"
                        className="h-9 px-4 rounded-xl border-sky-500/40 text-sky-300 hover:bg-sky-950/30 font-bold text-xs gap-1.5 cursor-pointer"
                      >
                        {savingMp ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
                        <span>Guardar Token Manual</span>
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
      )}
    </div>
  )
}
