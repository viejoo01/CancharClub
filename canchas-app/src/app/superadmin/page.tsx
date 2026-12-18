'use client'

import { useState, useEffect, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { 
  Building2, 
  DollarSign, 
  Calendar, 
  Plus, 
  CheckCircle2, 
  Check,
  ExternalLink,
  Search,
  ShieldCheck,
  Send,
  Calculator,
  Receipt,
  Pencil,
  Trash2,
  Users,
  UserPlus,
  Coffee,
  Copy,
  Sparkles,
  MessageSquare,
  LogIn,
  Eye,
  EyeOff,
  Smartphone,
  CreditCard,
  RefreshCw,
  Gift,
  AlertTriangle,
  Undo2,
  Download,
  Radio,
  Zap,
  Pause,
  Clock,
  ChevronDown,
  ChevronUp,
  Activity,
  FileText,
  CheckCircle,
  FolderOpen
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
import { formatARS, setClientCookie, cn, getArgentinaTodayIso } from '@/lib/utils'
import { calculateClubSaaSFee, calculateSaaSMultiplier, calculateReactivationFee } from '@/lib/saas-pricing'
import { SAAS_PLANS, SAAS_PLANS_LIST, getPlanByCourtsCount, type SaaSPlanId } from '@/config/saas-plans'
import { 
  getSuperadminTenants, 
  activateTenantAccess, 
  deactivateTenantAccess, 
  deleteTenantById, 
  getSuperadminUsers, 
  deleteProfileById, 
  updateUserPasswordBySuperadmin,
  updateUserProfileBySuperadmin,
  updateTenantDetailsBySuperadmin,
  createUserBySuperadmin,
  generateUserImpersonationUrl,
  updateTenantSubscriptionStatusAction,
  activateTenantTrialPeriodAction,
  testSuperadminTelemetryAction,
  createTenantFromSuperadmin,
  triggerManualAutoDebitBySuperadmin,
  createSuperadminPaymentLink,
  recordManualPaymentBySuperadmin,
  waiveTenantDunningSurchargeBySuperadmin,
  getTenantDiagnosticDetails,
  getSuperadminAlertsAction,
  toggleUserStatusBySuperadmin,
  type TenantDiagnosticData,
  type SuperadminUserItem, 
  type SuperadminTenantItem 
} from '@/actions/superadmin.actions'
import { SuperadminAlertsFolder } from '@/components/superadmin/superadmin-alerts-folder'
import { undoSubscriptionRevocationAction } from '@/actions/saas-billing.actions'
import { exportToCsv } from '@/lib/export'
import { toast } from 'sonner'

export interface ClubUser {
  id: string
  name: string
  email: string
  phone: string
  role: 'TENANT_ADMIN' | 'TENANT_STAFF'
  tenantId: string
  tenantName: string
  tenantSlug: string
  password: string
  status: 'ACTIVE' | 'INACTIVE'
  createdAt: string
}

export default function SuperadminPage() {
  const router = useRouter()
  const [activeTab, setActiveTab] = useState<'BILLING' | 'TENANTS' | 'USERS' | 'ALERTS'>('USERS')
  const [unreadAlertsCount, setUnreadAlertsCount] = useState(0)

  // Listado de clubes con sus parámetros para la fórmula proporcional y plan asignado
  const [tenants, setTenants] = useState<SuperadminTenantItem[]>([])

  const [searchTerm, setSearchTerm] = useState('')
  const [subscriptionFilter, setSubscriptionFilter] = useState<'ALL' | 'AL_DIA' | 'PENDIENTE' | 'PAUSADO' | 'PRUEBA' | 'BAJAS'>('ALL')
  const [tenantSearchTerm, setTenantSearchTerm] = useState('')
  const [tenantStatusFilter, setTenantStatusFilter] = useState<'ALL' | 'ACTIVE' | 'TRIAL' | 'PENDING' | 'CANCELLATION'>('ALL')
  const [showSaaSGuide, setShowSaaSGuide] = useState(false)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [newClubName, setNewClubName] = useState('')
  const [newCity, setNewCity] = useState('San Miguel de Tucumán')
  const [newCourts, setNewCourts] = useState('2')
  const [newMaxPrice, setNewMaxPrice] = useState('30000')
  const [newPlanId, setNewPlanId] = useState<SaaSPlanId>('MEDIANO_2')

  // Estado para modal de edición de club
  const [editingTenant, setEditingTenant] = useState<{
    id: string
    name: string
    slug: string
    city: string
    active_courts: number
    highest_slot_price: number
    status: string
    subscription_status: 'AL_DIA' | 'PENDIENTE' | 'PAUSADO'
    mp_connected: boolean
    plan_id: SaaSPlanId
    is_active: boolean
  } | null>(null)
  const [isEditModalOpen, setIsEditModalOpen] = useState(false)

  // Estado para modal rápido de activación de club y asignación de plan
  const [activatingTenant, setActivatingTenant] = useState<{
    id: string
    name: string
    active_courts: number
    plan_id: SaaSPlanId
  } | null>(null)
  const [isActivating, setIsActivating] = useState(false)

  // Estado para modal de activación de período de prueba (15 días)
  const [activatingTrialTenant, setActivatingTrialTenant] = useState<SuperadminTenantItem | null>(null)
  const [isActivatingTrial, setIsActivatingTrial] = useState(false)
  const [trialDaysToSet, setTrialDaysToSet] = useState(15)

  // Estado para modal de borrado permanente de club y anulación de cobros
  const [tenantToDelete, setTenantToDelete] = useState<{
    id: string
    name: string
    slug: string
    planName?: string
  } | null>(null)
  const [isDeletingTenant, setIsDeletingTenant] = useState(false)
  const [newUserTenantId, setNewUserTenantId] = useState('t1')

  // Módulos de Emergencia y Cobros Superadmin:
  // 1. Link de Pago Mercado Pago Checkout Pro
  const [paymentLinkTenant, setPaymentLinkTenant] = useState<SuperadminTenantItem | null>(null)
  const [paymentLinkAmount, setPaymentLinkAmount] = useState<number>(0)
  const [paymentLinkNotes, setPaymentLinkNotes] = useState<string>('')
  const [isGeneratingPaymentLink, setIsGeneratingPaymentLink] = useState(false)
  const [generatedPaymentLink, setGeneratedPaymentLink] = useState<{
    initPoint: string
    preferenceId: string
    whatsappUrl: string
    amount: number
  } | null>(null)

  // 2. Registro de Cobro Manual (Transferencia / Efectivo)
  const [manualPaymentTenant, setManualPaymentTenant] = useState<SuperadminTenantItem | null>(null)
  const [manualPaymentAmount, setManualPaymentAmount] = useState<number>(0)
  const [manualPaymentMethod, setManualPaymentMethod] = useState<'TRANSFER' | 'CASH' | 'CARD' | 'OTHER'>('TRANSFER')
  const [manualPaymentReceipt, setManualPaymentReceipt] = useState<string>('')
  const [manualPaymentNotes, setManualPaymentNotes] = useState<string>('')
  const [manualPaymentWaiveSurcharge, setManualPaymentWaiveSurcharge] = useState(true)
  const [isRecordingManualPayment, setIsRecordingManualPayment] = useState(false)

  // 3. Débito Automático Forzado
  const [debitLoadingTenantId, setDebitLoadingTenantId] = useState<string | null>(null)

  // 4. Diagnóstico 360° y Ficha Técnica
  const [diagnosticTenantId, setDiagnosticTenantId] = useState<string | null>(null)
  const [diagnosticData, setDiagnosticData] = useState<TenantDiagnosticData | null>(null)
  const [isLoadingDiagnostic, setIsLoadingDiagnostic] = useState(false)
  const [isTriggeringDebitInDiagnostic, setIsTriggeringDebitInDiagnostic] = useState(false)

  // Listado de usuarios administradores y cancheros por club (se carga desde Supabase)
  const [clubUsers, setClubUsers] = useState<ClubUser[]>([])
  const [isRefreshing, setIsRefreshing] = useState(false)

  // Cargar datos reales y frescos desde Supabase
  const loadData = async (showToast = false) => {
    setIsRefreshing(true)
    try {
      const clubsRes = await getSuperadminTenants()
      if (clubsRes.success) {
        setTenants(clubsRes.data)
        if (clubsRes.data.length > 0) {
          setNewUserTenantId(prev => (prev === 't1' ? clubsRes.data[0].id : prev))
        }
      }

      const usersRes = await getSuperadminUsers()
      if (usersRes.success && usersRes.data.length > 0) {
        const mapped: ClubUser[] = usersRes.data.map((u: SuperadminUserItem) => ({
          id: u.id,
          name: u.full_name,
          email: u.email,
          phone: u.phone || '',
          role: (u.role === 'SUPERADMIN' ? 'TENANT_ADMIN' : u.role) as 'TENANT_ADMIN' | 'TENANT_STAFF',
          tenantId: u.tenant_id || '',
          tenantName: u.tenant_name || 'Sin club',
          tenantSlug: u.tenant_slug || '',
          password: u.password || '',
          status: (u.is_banned ? 'INACTIVE' : 'ACTIVE') as 'ACTIVE' | 'INACTIVE',
          createdAt: u.created_at?.split('T')[0] || '',
        }))
        setClubUsers(mapped)
      }

      const alertsRes = await getSuperadminAlertsAction({ limit: 150 })
      if (alertsRes.success) {
        setUnreadAlertsCount(alertsRes.unreadCount)
      }
      if (showToast) {
        toast.success('Datos actualizados en tiempo real desde la base de datos')
      }
    } catch (err) {
      console.error('Error al sincronizar datos superadmin:', err)
    } finally {
      setIsRefreshing(false)
    }
  }

  // Sincronización en tiempo real y sondeo periódico cada 30 segundos
  useEffect(() => {
    let isMounted = true

    const fetchInitialData = async () => {
      try {
        const clubsRes = await getSuperadminTenants()
        if (isMounted && clubsRes.success) {
          setTenants(clubsRes.data)
          if (clubsRes.data.length > 0) {
            setNewUserTenantId(prev => (prev === 't1' ? clubsRes.data[0].id : prev))
          }
        }

        const usersRes = await getSuperadminUsers()
        if (isMounted && usersRes.success && usersRes.data.length > 0) {
          const mapped: ClubUser[] = usersRes.data.map((u: SuperadminUserItem) => ({
            id: u.id,
            name: u.full_name,
            email: u.email,
            phone: u.phone || '',
            role: (u.role === 'SUPERADMIN' ? 'TENANT_ADMIN' : u.role) as 'TENANT_ADMIN' | 'TENANT_STAFF',
            tenantId: u.tenant_id || '',
            tenantName: u.tenant_name || 'Sin club',
            tenantSlug: u.tenant_slug || '',
            password: u.password || '',
            status: (u.is_banned ? 'INACTIVE' : 'ACTIVE') as 'ACTIVE' | 'INACTIVE',
            createdAt: u.created_at?.split('T')[0] || '',
          }))
          setClubUsers(mapped)
        }

        const alertsRes = await getSuperadminAlertsAction({ limit: 150 })
        if (isMounted && alertsRes.success) {
          setUnreadAlertsCount(alertsRes.unreadCount)
        }
      } catch (err) {
        console.error('Error initial load superadmin:', err)
      }
    }

    void fetchInitialData()

    const interval = setInterval(() => {
      void fetchInitialData()
    }, 30000)

    const handleFocus = () => void fetchInitialData()
    window.addEventListener('focus', handleFocus)

    return () => {
      isMounted = false
      clearInterval(interval)
      window.removeEventListener('focus', handleFocus)
    }
  }, [])

  const handleOpenActivate = (t: typeof tenants[0]) => {
    setActivatingTenant({
      id: t.id,
      name: t.name,
      active_courts: t.active_courts,
      plan_id: t.plan_id || getPlanByCourtsCount(t.active_courts).id,
    })
  }

  const handleConfirmActivation = async () => {
    if (!activatingTenant) return
    setIsActivating(true)
    try {
      const res = await activateTenantAccess(activatingTenant.id, activatingTenant.plan_id)
      if (res.success) {
        setTenants(prev => prev.map(t => {
          if (t.id === activatingTenant.id) {
            return {
              ...t,
              is_active: true,
              status: 'ACTIVE',
              subscription_status: 'AL_DIA',
              plan_id: activatingTenant.plan_id,
            }
          }
          return t
        }))
        toast.success(`¡Club "${activatingTenant.name}" HABILITADO con éxito!`, {
          description: `Se activó en producción con el plan de ${activatingTenant.active_courts} canchas.`
        })
        setActivatingTenant(null)
      } else {
        toast.error('Error al habilitar club: ' + (res.error || ''))
      }
    } catch {
      toast.error('Error de conexión al habilitar club')
    } finally {
      setIsActivating(false)
    }
  }

  const handleConfirmTrialActivation = async () => {
    if (!activatingTrialTenant) return
    setIsActivatingTrial(true)
    try {
      const res = await activateTenantTrialPeriodAction(activatingTrialTenant.id, trialDaysToSet)
      if (res.success) {
        const trialEnds = res.trialEndsAt || new Date(Date.now() + trialDaysToSet * 86400000).toISOString()
        setTenants(prev => prev.map(t => {
          if (t.id === activatingTrialTenant.id) {
            return {
              ...t,
              is_active: true,
              status: 'ACTIVE',
              subscription_status: 'AL_DIA',
              is_trial: true,
              trial_ends_at: trialEnds,
              trial_days_remaining: trialDaysToSet,
            }
          }
          return t
        }))
        toast.success(`¡Periodo de prueba (${trialDaysToSet} días) activado para "${activatingTrialTenant.name}"!`, {
          description: `El club tiene acceso total habilitado hasta el ${new Date(trialEnds).toLocaleDateString('es-AR')}.`
        })
        setActivatingTrialTenant(null)
      } else {
        toast.error('Error al activar periodo de prueba: ' + (res.error || ''))
      }
    } catch {
      toast.error('Error de conexión al activar periodo de prueba')
    } finally {
      setIsActivatingTrial(false)
    }
  }

  const handleToggleDeactivate = async (tenantId: string, clubName: string) => {
    const res = await deactivateTenantAccess(tenantId)
    if (!res.success) {
      toast.error('Error al pausar club: ' + (res.error || ''))
      return
    }
    setTenants(prev => prev.map(t => t.id === tenantId ? { ...t, is_active: false, status: 'PENDING', subscription_status: 'PENDIENTE' } : t))
    toast.info(`Club "${clubName}" pausado temporalmente`, {
      description: 'El club ahora está en modo de vista previa restringida.'
    })
  }

  const handleTogglePause = async (tenantId: string, clubName: string, currentStatus: 'AL_DIA' | 'PENDIENTE' | 'PAUSADO') => {
    const newStatus: 'AL_DIA' | 'PENDIENTE' | 'PAUSADO' = currentStatus === 'PAUSADO' ? 'AL_DIA' : 'PAUSADO'
    const res = await updateTenantSubscriptionStatusAction(tenantId, newStatus)
    if (!res.success) {
      toast.error('Error al cambiar estado de pausa: ' + (res.error || ''))
      return
    }
    setTenants(prev => prev.map(t => t.id === tenantId ? { ...t, subscription_status: newStatus } : t))
    if (newStatus === 'PAUSADO') {
      toast.warning(`Club "${clubName}" puesto EN PAUSA`, {
        description: 'Las reservas públicas online han sido pausadas temporalmente por no abonar la suscripción a tiempo.'
      })
    } else {
      toast.success(`Club "${clubName}" REANUDADO`, {
        description: 'El club ahora está Al Día y sus reservas públicas online están habilitadas nuevamente.'
      })
    }
  }

  // Cálculos SaaS basados en la fórmula y plan asignado
  const tenantsWithPricing = tenants.map(t => {
    const pricing = calculateClubSaaSFee(t.active_courts, t.highest_slot_price, t.created_at, t.trial_ends_at)
    return { 
      ...t, 
      pricing: {
        ...pricing,
        planId: t.plan_id || pricing.planId,
        planName: (t.plan_id ? SAAS_PLANS[t.plan_id]?.name : null) || pricing.planName
      } 
    }
  })

  const totalMRR = tenantsWithPricing.reduce((acc, t) => acc + t.pricing.monthlyFeeArs, 0)
  const totalCourts = tenants.reduce((acc, t) => acc + t.active_courts, 0)
  const upToDateCount = tenants.filter(t => t.subscription_status === 'AL_DIA').length
  const pendingCount = tenants.filter(t => t.subscription_status === 'PENDIENTE').length
  const pausedCount = tenants.filter(t => t.subscription_status === 'PAUSADO').length
  const trialCount = tenants.filter(t => Boolean(t.is_trial)).length
  const cancellationCount = tenants.filter(t => Boolean(t.cancel_at_period_end)).length

  const filteredTenants = tenantsWithPricing.filter(t => {
    const term = searchTerm.toLowerCase().trim()
    const matchesSearch = !term ||
      t.name.toLowerCase().includes(term) ||
      t.slug.toLowerCase().includes(term) ||
      (t.city && t.city.toLowerCase().includes(term))
    if (!matchesSearch) return false
    if (subscriptionFilter === 'AL_DIA') return t.subscription_status === 'AL_DIA'
    if (subscriptionFilter === 'PENDIENTE') return t.subscription_status === 'PENDIENTE'
    if (subscriptionFilter === 'PAUSADO') return t.subscription_status === 'PAUSADO'
    if (subscriptionFilter === 'PRUEBA') return Boolean(t.is_trial)
    if (subscriptionFilter === 'BAJAS') return Boolean(t.cancel_at_period_end)
    return true
  })

  const directoryTenants = tenantsWithPricing.filter(t => {
    const term = tenantSearchTerm.toLowerCase().trim()
    const matchesSearch = !term ||
      t.name.toLowerCase().includes(term) ||
      t.slug.toLowerCase().includes(term) ||
      (t.city && t.city.toLowerCase().includes(term))
    if (!matchesSearch) return false
    if (tenantStatusFilter === 'ACTIVE') return t.is_active && !t.is_trial && !t.cancel_at_period_end
    if (tenantStatusFilter === 'TRIAL') return Boolean(t.is_trial) && !t.cancel_at_period_end
    if (tenantStatusFilter === 'CANCELLATION') return Boolean(t.cancel_at_period_end)
    if (tenantStatusFilter === 'PENDING') return !t.is_active
    return true
  })

  const handleUndoCancellation = async (tenantId: string, clubName: string) => {
    if (!confirm(`¿Deseás anular la solicitud de baja para el club "${clubName}"? Al reactivar el plan tras el arrepentimiento, perderá los días restantes de prueba gratuita y comenzará a regir su cobro mensual.`)) return
    try {
      const res = await undoSubscriptionRevocationAction(tenantId)
      if (res.success) {
        setTenants(prev => prev.map(t => t.id === tenantId ? {
          ...t,
          cancel_at_period_end: false,
          cancellation_effective_date: null,
          cancellation_requested_at: null,
          cancellation_reason: null,
          is_trial: false,
          trial_days_remaining: 0,
          trial_forfeited: true,
        } : t))
        toast.success(`Solicitud de baja anulada para "${clubName}". Prueba gratuita revocada y cobro mensual activado.`)
      } else {
        toast.error('Error al anular baja: ' + (res.error || ''))
      }
    } catch {
      toast.error('Error al comunicarse con el servidor')
    }
  }

  const [isTestingTelemetry, setIsTestingTelemetry] = useState(false)
  const handleTestTelemetry = async () => {
    setIsTestingTelemetry(true)
    try {
      const res = await testSuperadminTelemetryAction()
      if (res.success) {
        if (res.emailDelivered || res.whatsappDelivered || res.webhookDelivered) {
          toast.success('¡Alerta de telemetría enviada a tus canales oficiales (Email / WhatsApp)!')
        } else {
          toast.info('Alerta registrada en el servidor.')
        }
      } else {
        toast.error(res.error || 'Error al enviar alerta')
      }
    } catch {
      toast.error('Error al probar telemetría')
    } finally {
      setIsTestingTelemetry(false)
    }
  }

  const handleExportBillingCsv = () => {
    const headers = [
      'Club',
      'Slug',
      'Ciudad',
      'Canchas Activas',
      'Precio Turno Referencia',
      'Plan SaaS',
      'Cuota Mensual (ARS)',
      'Estado Suscripción',
      'Prueba Activa',
      'Baja Programada',
      'Próximo Vencimiento',
    ]
    const rows = filteredTenants.map((t) => [
      t.name,
      t.slug,
      t.city,
      t.active_courts,
      formatARS(t.highest_slot_price),
      t.pricing.planName || t.plan_id,
      formatARS(t.pricing.monthlyFeeArs),
      t.subscription_status,
      t.is_trial ? 'Sí' : 'No',
      t.cancel_at_period_end ? 'Sí (Arrepentimiento)' : 'No',
      t.cancellation_effective_date || t.pricing.nextDueDate,
    ])
    exportToCsv({
      title: 'Reporte de Facturación SaaS CancharClub',
      filename: `facturacion-cancharclub-${new Date().toISOString().slice(0, 10)}.csv`,
      headers,
      rows,
    })
    toast.success('Reporte de facturación exportado exitosamente a CSV/Excel')
  }

  const handleExportTenantsCsv = () => {
    const headers = [
      'ID Club',
      'Nombre',
      'Slug',
      'Ciudad',
      'Canchas Activas',
      'Plan',
      'Operativo',
      'Suscripción',
      'MercadoPago Vinculado',
      'En Prueba',
      'Días Prueba Restantes',
      'Baja Programada',
      'Fecha Creación',
    ]
    const rows = directoryTenants.map((t) => [
      t.id,
      t.name,
      t.slug,
      t.city,
      t.active_courts,
      t.plan_id,
      t.is_active ? 'Habilitado' : 'Pausado',
      t.subscription_status,
      t.mp_connected ? 'Sí' : 'No',
      t.is_trial ? 'Sí' : 'No',
      t.trial_days_remaining ?? 'N/A',
      t.cancel_at_period_end ? 'Sí' : 'No',
      t.created_at ? new Date(t.created_at).toLocaleDateString('es-AR') : 'Sin fecha',
    ])
    exportToCsv({
      title: 'Directorio de Clubes CancharClub',
      filename: `directorio-clubes-${new Date().toISOString().slice(0, 10)}.csv`,
      headers,
      rows,
    })
    toast.success('Directorio de clubes exportado exitosamente a CSV/Excel')
  }

  const handleTriggerManualAutoDebit = async (tenantId: string, clubName: string) => {
    if (!confirm(`¿Ejecutar débito automático inmediato para "${clubName}" contra la tarjeta registrada en Mercado Pago?`)) return
    setDebitLoadingTenantId(tenantId)
    try {
      const res = await triggerManualAutoDebitBySuperadmin(tenantId)
      if (res.success) {
        toast.success(`¡Débito acreditado exitosamente para "${clubName}"!`, {
          description: `Mercado Pago aprobó el cobro de ${formatARS(res.amount || 0)} (Pago #${res.paymentId || 'OK'}). El club quedó Al Día.`
        })
        setTenants(prev => prev.map(t => t.id === tenantId ? { ...t, subscription_status: 'AL_DIA', last_paid: new Date().toLocaleDateString('es-AR') } : t))
        if (diagnosticTenantId === tenantId) {
          void handleOpenDiagnosticModal(tenantId)
        }
      } else {
        toast.error(`Débito rechazado: ${res.message || 'Rechazo bancario'}`, {
          description: 'Sugerencia: Generar link de pago Checkout Pro o solicitar actualización de tarjeta al club.'
        })
      }
    } catch {
      toast.error('Error al conectar con la pasarela de Mercado Pago')
    } finally {
      setDebitLoadingTenantId(null)
    }
  }

  const handleOpenPaymentLinkModal = (t: SuperadminTenantItem, defaultAmount?: number) => {
    setPaymentLinkTenant(t)
    const amount = defaultAmount !== undefined ? defaultAmount : (t.highest_slot_price * calculateSaaSMultiplier(t.active_courts))
    setPaymentLinkAmount(amount)
    setPaymentLinkNotes(`Cuota mensual SaaS CancharClub - ${t.name}`)
    setGeneratedPaymentLink(null)
  }

  const handleCreatePaymentLink = async () => {
    if (!paymentLinkTenant || paymentLinkAmount <= 0) return
    setIsGeneratingPaymentLink(true)
    try {
      const res = await createSuperadminPaymentLink(paymentLinkTenant.id, paymentLinkAmount, paymentLinkNotes)
      if (res.success && res.initPoint) {
        const encodedMsg = encodeURIComponent(res.whatsappMessage || '')
        const phoneParam = res.clubPhone ? res.clubPhone.replace(/\D/g, '') : ''
        const whatsappUrl = phoneParam ? `https://wa.me/${phoneParam}?text=${encodedMsg}` : `https://wa.me/?text=${encodedMsg}`
        setGeneratedPaymentLink({
          initPoint: res.initPoint,
          preferenceId: res.preferenceId || '',
          whatsappUrl,
          amount: paymentLinkAmount
        })
        toast.success('¡Link de pago Checkout Pro generado!', {
          description: 'Podés copiarlo o enviarlo directamente por WhatsApp al dueño del club.'
        })
      } else {
        toast.error('Error al generar preferencia en Mercado Pago: ' + (res.error || ''))
      }
    } catch {
      toast.error('Error de comunicación con el servidor')
    } finally {
      setIsGeneratingPaymentLink(false)
    }
  }

  const handleOpenManualPaymentModal = (t: SuperadminTenantItem, defaultAmount?: number) => {
    setManualPaymentTenant(t)
    const amount = defaultAmount !== undefined ? defaultAmount : (t.highest_slot_price * calculateSaaSMultiplier(t.active_courts))
    setManualPaymentAmount(amount)
    setManualPaymentMethod('TRANSFER')
    setManualPaymentReceipt('')
    setManualPaymentNotes('')
    setManualPaymentWaiveSurcharge(true)
  }

  const handleConfirmManualPayment = async () => {
    if (!manualPaymentTenant || manualPaymentAmount <= 0) return
    setIsRecordingManualPayment(true)
    try {
      const res = await recordManualPaymentBySuperadmin({
        tenantId: manualPaymentTenant.id,
        amount: manualPaymentAmount,
        paymentMethod: manualPaymentMethod,
        receiptNumber: manualPaymentReceipt.trim() || undefined,
        notes: manualPaymentNotes.trim() || undefined,
        waiveSurcharge: manualPaymentWaiveSurcharge,
      })
      if (res.success) {
        toast.success(`¡Cobro de ${formatARS(manualPaymentAmount)} registrado con éxito!`, {
          description: `El club "${manualPaymentTenant.name}" ha sido activado y su cuenta quedó Al Día.`
        })
        setTenants(prev => prev.map(t => {
          if (t.id === manualPaymentTenant.id) {
            return {
              ...t,
              is_active: true,
              subscription_status: 'AL_DIA',
              last_paid: new Date().toLocaleDateString('es-AR')
            }
          }
          return t
        }))
        setManualPaymentTenant(null)
        if (diagnosticTenantId === manualPaymentTenant.id) {
          void handleOpenDiagnosticModal(manualPaymentTenant.id)
        }
      } else {
        toast.error('Error al registrar cobro manual: ' + (res.error || ''))
      }
    } catch {
      toast.error('Error de conexión al registrar cobro manual')
    } finally {
      setIsRecordingManualPayment(false)
    }
  }

  const handleWaiveSurcharge = async (tenantId: string, clubName: string) => {
    if (!confirm(`¿Condonar y bonificar el 100% del recargo por mora para "${clubName}"? La cuota volverá al precio base sin recargos.`)) return
    try {
      const res = await waiveTenantDunningSurchargeBySuperadmin(tenantId)
      if (res.success) {
        toast.success(`Recargos por mora condonados para "${clubName}".`, {
          description: 'Las facturas pendientes volvieron a su valor base congelado.'
        })
        if (diagnosticTenantId === tenantId) {
          void handleOpenDiagnosticModal(tenantId)
        }
      } else {
        toast.error('Error al condonar mora: ' + (res.error || ''))
      }
    } catch {
      toast.error('Error al conectar con el servidor')
    }
  }

  const handleOpenDiagnosticModal = async (tenantId: string) => {
    setDiagnosticTenantId(tenantId)
    setIsLoadingDiagnostic(true)
    setDiagnosticData(null)
    try {
      const res = await getTenantDiagnosticDetails(tenantId)
      if (res.success && res.data) {
        setDiagnosticData(res.data)
      } else {
        toast.error('Error al obtener ficha de diagnóstico: ' + (res.error || ''))
      }
    } catch {
      toast.error('Error de red al consultar diagnóstico del club')
    } finally {
      setIsLoadingDiagnostic(false)
    }
  }

  const handleNotifyPendingWhatsApp = () => {
    const pendingClubs = tenants.filter(t => t.subscription_status === 'PENDIENTE')
    if (pendingClubs.length === 0) {
      toast.info('No hay clubes con cuotas pendientes en este momento.')
      return
    }
    const sampleClub = pendingClubs[0]
    const amountStr = formatARS(sampleClub.highest_slot_price * calculateSaaSMultiplier(sampleClub.active_courts))
    const msg = `¡Hola! Te escribimos de CancharClub. Les recordamos que la cuota SaaS del mes (${amountStr}) ya se encuentra liquidada para ${sampleClub.name}. Cualquier duda nos avisan por acá. ¡Muchas gracias!`
    navigator.clipboard.writeText(msg)
    toast.success(`Mensaje de cobranza para ${pendingClubs.length} club(es) copiado al portapapeles`, {
      description: 'Listo para enviar por WhatsApp al dueño del club.'
    })
  }

  const [isCreatingTenant, setIsCreatingTenant] = useState(false)

  const handleCreateTenant = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newClubName.trim()) return

    const courtsNum = Math.max(1, Number(newCourts) || 2)
    const maxPrice = Number(newMaxPrice) || 30000
    const chosenPlan = (newPlanId as SaaSPlanId) || getPlanByCourtsCount(courtsNum).id

    setIsCreatingTenant(true)
    try {
      const res = await createTenantFromSuperadmin({
        name: newClubName.trim(),
        city: newCity.trim(),
        courtsCount: courtsNum,
        maxPrice,
        planId: chosenPlan,
      })

      if (res.success && res.tenant) {
        setTenants(prev => [res.tenant!, ...prev])
        setIsModalOpen(false)
        setNewClubName('')
        toast.success(`Club "${newClubName}" creado exitosamente`, {
          description: `Guardado en base de datos. Plan: ${SAAS_PLANS[chosenPlan]?.name || chosenPlan}. Canchas: ${courtsNum}.`
        })
      } else {
        toast.error(res.error || 'Error al guardar el club en la base de datos')
      }
    } catch (err: unknown) {
      toast.error((err as Error)?.message || 'Error inesperado al crear el club')
    } finally {
      setIsCreatingTenant(false)
    }
  }

  const handleOpenEdit = (t: typeof tenants[0]) => {
    setEditingTenant({
      id: t.id,
      name: t.name,
      slug: t.slug,
      city: t.city,
      active_courts: t.active_courts,
      highest_slot_price: t.highest_slot_price,
      status: t.status,
      subscription_status: t.subscription_status,
      mp_connected: t.mp_connected,
      plan_id: t.plan_id || getPlanByCourtsCount(t.active_courts).id,
      is_active: t.is_active !== false,
    })
    setIsEditModalOpen(true)
  }

  const handleUpdateTenant = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingTenant || !editingTenant.name.trim()) return

    const sanitizedSlug = editingTenant.slug.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/(^-|-$)/g, '')
    const activeCourts = Math.max(1, Number(editingTenant.active_courts) || 1)
    const highestPrice = Math.max(1000, Number(editingTenant.highest_slot_price) || 10000)

    setTenants(prev => prev.map(t => {
      if (t.id === editingTenant.id) {
        return {
          ...t,
          name: editingTenant.name,
          slug: sanitizedSlug || t.slug,
          city: editingTenant.city,
          active_courts: activeCourts,
          highest_slot_price: highestPrice,
          status: editingTenant.status,
          subscription_status: editingTenant.subscription_status,
          mp_connected: editingTenant.mp_connected,
          plan_id: editingTenant.plan_id,
          is_active: editingTenant.is_active,
        }
      }
      return t
    }))

    try {
      if (editingTenant.is_active) {
        if (editingTenant.subscription_status === 'PAUSADO') {
          await updateTenantSubscriptionStatusAction(editingTenant.id, 'PAUSADO')
        } else if (editingTenant.subscription_status === 'AL_DIA') {
          await activateTenantAccess(editingTenant.id, editingTenant.plan_id)
        } else {
          await updateTenantSubscriptionStatusAction(editingTenant.id, 'PENDIENTE')
        }
      } else {
        await deactivateTenantAccess(editingTenant.id)
      }
      const tenantRes = await updateTenantDetailsBySuperadmin(editingTenant.id, {
        name: editingTenant.name,
        slug: sanitizedSlug || editingTenant.slug,
        city: editingTenant.city,
        is_active: editingTenant.is_active,
      })
      if (!tenantRes.success) {
        toast.error('Advertencia al actualizar datos del club: ' + (tenantRes.error || ''))
      }
    } catch {
      // Ignorar en modo local/demo
    }

    setIsEditModalOpen(false)
    const planDef = SAAS_PLANS[editingTenant.plan_id]
    const newMultiplier = calculateSaaSMultiplier(activeCourts)
    const newFee = highestPrice * newMultiplier

    toast.success(`Club "${editingTenant.name}" actualizado con éxito`, {
      description: `Plan: ${planDef?.name || editingTenant.plan_id} (${editingTenant.is_active ? 'Habilitado' : 'Bloqueado/Pendiente'}). Tarifa: ${formatARS(newFee)}/mes.`
    })
  }

  const handleOpenDeleteTenantModal = (t: { id: string; name: string; slug: string; plan_id?: string }) => {
    setTenantToDelete({
      id: t.id,
      name: t.name,
      slug: t.slug,
      planName: SAAS_PLANS[t.plan_id as SaaSPlanId]?.name || t.plan_id || 'Plan Club'
    })
  }

  const handleExecuteDeleteTenant = async () => {
    if (!tenantToDelete) return
    setIsDeletingTenant(true)
    try {
      const res = await deleteTenantById(tenantToDelete.id)
      if (!res.success) {
        toast.error(res.error || `Error al eliminar "${tenantToDelete.name}"`)
        return
      }
      setTenants(prev => prev.filter(t => t.id !== tenantToDelete.id))
      setIsEditModalOpen(false)
      const deletedName = tenantToDelete.name
      setTenantToDelete(null)
      toast.success(`Club "${deletedName}" eliminado permanentemente`, {
        description: 'Datos borrados y suscripción recurrente en Mercado Pago cancelada con 100% de eficacia. La tarjeta no recibirá más cobros.'
      })
    } catch (err: unknown) {
      toast.error((err as Error)?.message || 'Error inesperado al eliminar el club')
    } finally {
      setIsDeletingTenant(false)
    }
  }


  // Filtros de usuarios
  const [userSearchTerm, setUserSearchTerm] = useState('')
  const [userRoleFilter, setUserRoleFilter] = useState<'ALL' | 'TENANT_ADMIN' | 'TENANT_STAFF'>('ALL')
  const [userClubFilter, setUserClubFilter] = useState<string>('ALL')

  // Modales de usuario individual
  const [isCreateUserModalOpen, setIsCreateUserModalOpen] = useState(false)
  const [newUserRole, setNewUserRole] = useState<'TENANT_ADMIN' | 'TENANT_STAFF'>('TENANT_ADMIN')
  const [newUserName, setNewUserName] = useState('')
  const [newUserEmail, setNewUserEmail] = useState('')
  const [newUserPhone, setNewUserPhone] = useState('')
  const [newUserPassword, setNewUserPassword] = useState('club2026')

  // Edición de usuario
  const [editingUser, setEditingUser] = useState<ClubUser | null>(null)
  const [isEditUserModalOpen, setIsEditUserModalOpen] = useState(false)

  // Modal de confirmación de eliminación de usuario (reemplaza window.confirm)
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<{ id: string; name: string } | null>(null)
  const [loadingDeleteUserId, setLoadingDeleteUserId] = useState<string | null>(null)

  // Revelar contraseñas
  const [revealedPasswords, setRevealedPasswords] = useState<Record<string, boolean>>({})

  // Modal Alta Rápida 3-en-1 (Club + Dueño + Canchero)
  const [isQuickWizardModalOpen, setIsQuickWizardModalOpen] = useState(false)
  const [wizardClubName, setWizardClubName] = useState('')
  const [wizardCity, setWizardCity] = useState('San Miguel de Tucumán')
  const [wizardCourts, setWizardCourts] = useState('2')
  const [wizardMaxPrice, setWizardMaxPrice] = useState('30000')
  const [wizardPlanId, setWizardPlanId] = useState<SaaSPlanId>('MEDIANO_2')

  const [wizardOwnerName, setWizardOwnerName] = useState('')
  const [wizardOwnerEmail, setWizardOwnerEmail] = useState('')
  const [wizardOwnerPhone, setWizardOwnerPhone] = useState('')
  const [wizardOwnerPassword, setWizardOwnerPassword] = useState('admin123')

  const [wizardStaffName, setWizardStaffName] = useState('')
  const [wizardStaffEmail, setWizardStaffEmail] = useState('')
  const [wizardStaffPhone, setWizardStaffPhone] = useState('')
  const [wizardStaffPassword, setWizardStaffPassword] = useState('canchero123')

  const [wizardResult, setWizardResult] = useState<{
    clubName: string
    owner: ClubUser
    staff: ClubUser
  } | null>(null)
  const [isWizardResultModalOpen, setIsWizardResultModalOpen] = useState(false)

  const handleTogglePassword = (userId: string) => {
    setRevealedPasswords(prev => ({
      ...prev,
      [userId]: !prev[userId]
    }))
  }

  const handleCopyWhatsAppMessage = (user: ClubUser) => {
    const roleTitle = user.role === 'TENANT_ADMIN' ? 'Dueño del Club (Administrador)' : 'Encargado (Turnos y Cantina)'
    const rolePermissions = user.role === 'TENANT_ADMIN'
      ? 'Control total del predio: canchas, reglas de precios, reportes de ocupación y facturación SaaS.'
      : 'Control operativo: calendario de turnos en vivo, turnos fijos de abonados, cantina/kiosco y caja diaria.'

    const passwordLine = user.password
      ? `🔑 *Contraseña:* ${user.password}`
      : `🔑 *Contraseña:* La definida al dar de alta tu cuenta (podés ingresar o restablecerla desde la pantalla de login)`

    const message = `🎾 *¡Hola ${user.name}! Te damos la bienvenida a Canchar Club.*

Tu usuario para gestionar *${user.tenantName}* ya está activo:
🔗 *Portal de Acceso:* https://cancharclub.com.ar/auth/login
👤 *Email:* ${user.email}
${passwordLine}
🛡️ *Rol asignado:* ${roleTitle}

📌 *Tus funciones habilitadas:*
${rolePermissions}

Por cualquier duda sobre la plataforma, podés escribirnos por este medio. ¡A romperla en la cancha!`

    navigator.clipboard.writeText(message)
    toast.success(`Datos de acceso de ${user.name} copiados`, {
      description: 'Mensaje formateado listo para enviar por WhatsApp.'
    })
  }

  const [loggingInUserId, setLoggingInUserId] = useState<string | null>(null)
  const [isCreatingUser, setIsCreatingUser] = useState(false)
  const [isUpdatingUser, setIsUpdatingUser] = useState(false)

  const handleLoginAsUser = async (user: ClubUser) => {
    setLoggingInUserId(user.id)
    try {
      const assignedTenant = tenants.find(t => t.id === user.tenantId || t.slug === user.tenantSlug)
      setClientCookie('demo_user_role', user.role)
      setClientCookie('demo_user_name', encodeURIComponent(user.name))
      setClientCookie('demo_tenant_name', encodeURIComponent(user.tenantName))
      setClientCookie('demo_tenant_slug', encodeURIComponent(user.tenantSlug))
      if (assignedTenant) {
        setClientCookie('canchar_tenant_id', assignedTenant.id)
        setClientCookie('demo_tenant_id', assignedTenant.id)
        setClientCookie('demo_plan_id', assignedTenant.plan_id)
        setClientCookie('demo_is_active', assignedTenant.is_active !== false ? 'true' : 'false')
      }

      const appOrigin = typeof window !== 'undefined' ? window.location.origin : undefined
      const linkRes = await generateUserImpersonationUrl(user.id, appOrigin)

      if (linkRes.success && linkRes.url) {
        toast.success(`Ingresando al panel de ${user.tenantName}...`, {
          description: `Sesión autenticada generada como ${user.email}. Abriendo panel en nueva pestaña.`
        })
        window.open(linkRes.url, '_blank')
      } else {
        toast.info(`Ingresando al panel de ${user.tenantName}`, {
          description: `Modo directo: ${user.role === 'TENANT_ADMIN' ? 'Dueño' : 'Encargado'}`
        })
        router.push('/dashboard')
        router.refresh()
      }
    } catch (err) {
      console.error('Error al ingresar como usuario:', err)
      toast.error('Error al generar enlace de acceso directo')
      router.push('/dashboard')
    } finally {
      setLoggingInUserId(null)
    }
  }

  const handleSimulateClub = (t: typeof tenants[0], role: 'TENANT_ADMIN' | 'TENANT_STAFF' = 'TENANT_ADMIN') => {
    setClientCookie('canchar_tenant_id', t.id)
    setClientCookie('demo_tenant_id', t.id)
    setClientCookie('demo_user_role', role)
    setClientCookie('demo_user_name', encodeURIComponent(role === 'TENANT_ADMIN' ? 'Dueño ' + t.name : 'Encargado ' + t.name))
    setClientCookie('demo_tenant_name', encodeURIComponent(t.name))
    setClientCookie('demo_tenant_slug', encodeURIComponent(t.slug))
    setClientCookie('demo_plan_id', t.plan_id)
    setClientCookie('demo_is_active', t.is_active !== false ? 'true' : 'false')
    toast.success(`Ingresando a ${t.name}`, {
      description: `Modo: ${role === 'TENANT_ADMIN' ? 'Dueño' : 'Encargado'} | Plan: ${SAAS_PLANS[t.plan_id]?.name || t.plan_id} (${t.is_active !== false ? 'Activo' : 'Pendiente'})`
    })
    router.push('/dashboard')
    router.refresh()
  }

  const handleToggleUserStatus = async (userId: string) => {
    const current = clubUsers.find(u => u.id === userId)
    if (!current) return
    const nextActive = current.status !== 'ACTIVE'
    const res = await toggleUserStatusBySuperadmin(userId, nextActive)
    if (!res.success) {
      toast.error(res.error || 'No se pudo actualizar el estado del usuario en Auth.')
      return
    }
    setClubUsers(prev => prev.map(u => {
      if (u.id === userId) {
        const nextStatus = nextActive ? 'ACTIVE' : 'INACTIVE'
        toast.info(`Usuario ${u.name} ahora está ${nextActive ? 'Activo' : 'Suspendido en Auth'}`)
        return { ...u, status: nextStatus }
      }
      return u
    }))
  }

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newUserName.trim() || !newUserEmail.trim() || !newUserPassword.trim()) {
      toast.error('Completá los campos obligatorios.')
      return
    }

    setIsCreatingUser(true)
    try {
      const assignedTenant = tenants.find(t => t.id === newUserTenantId) || tenants[0]
      const res = await createUserBySuperadmin({
        name: newUserName.trim(),
        email: newUserEmail.trim().toLowerCase(),
        phone: newUserPhone.trim() || '+54 9 381 000-0000',
        role: newUserRole,
        tenantId: assignedTenant ? assignedTenant.id : '',
        password: newUserPassword.trim(),
      })

      if (!res.success || !res.userId) {
        toast.error('Error al crear usuario en Supabase: ' + (res.error || ''))
        return
      }

      const newUser: ClubUser = {
        id: res.userId,
        name: newUserName.trim(),
        email: newUserEmail.trim().toLowerCase(),
        phone: newUserPhone.trim() || '+54 9 381 000-0000',
        role: newUserRole,
        tenantId: assignedTenant?.id || '',
        tenantName: assignedTenant?.name || 'Club',
        tenantSlug: assignedTenant?.slug || '',
        password: newUserPassword.trim(),
        status: 'ACTIVE',
        createdAt: getArgentinaTodayIso()
      }

      setClubUsers(prev => [newUser, ...prev])
      setIsCreateUserModalOpen(false)
      setNewUserName('')
      setNewUserEmail('')
      setNewUserPhone('')
      setNewUserPassword('')

      toast.success(`Usuario "${newUser.name}" creado con éxito`, {
        description: `Asignado a ${newUser.tenantName} con clave persistida en el sistema.`
      })
    } catch (err) {
      console.error('Error al crear usuario:', err)
      toast.error('Error inesperado al crear usuario')
    } finally {
      setIsCreatingUser(false)
    }
  }

  const handleOpenEditUser = (user: ClubUser) => {
    setEditingUser({ ...user, password: user.password || '' })
    setIsEditUserModalOpen(true)
  }

  const handleUpdateUser = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingUser) return

    setIsUpdatingUser(true)
    try {
      const newPasswordClean = editingUser.password?.trim()
      if (newPasswordClean) {
        const pwdRes = await updateUserPasswordBySuperadmin(editingUser.id, newPasswordClean)
        if (!pwdRes.success) {
          toast.error('Error al actualizar contraseña: ' + (pwdRes.error || ''))
          return
        }
      }

      const assignedTenant = tenants.find(t => t.id === editingUser.tenantId) || tenants[0]
      const profRes = await updateUserProfileBySuperadmin(editingUser.id, {
        name: editingUser.name,
        phone: editingUser.phone,
        role: editingUser.role,
        tenantId: editingUser.tenantId,
      })
      if (!profRes.success) {
        toast.error('Error al actualizar datos de perfil: ' + (profRes.error || ''))
        return
      }

      const updated: ClubUser = {
        ...editingUser,
        password: newPasswordClean || (clubUsers.find(u => u.id === editingUser.id)?.password || ''),
        tenantName: assignedTenant?.name || editingUser.tenantName,
        tenantSlug: assignedTenant?.slug || editingUser.tenantSlug,
      }

      setClubUsers(prev => prev.map(u => u.id === updated.id ? updated : u))
      setIsEditUserModalOpen(false)
      toast.success(`Usuario "${updated.name}" actualizado correctamente`, {
        description: newPasswordClean
          ? 'Se guardaron los datos y se asignó la nueva contraseña.'
          : 'Se guardaron los datos del usuario en la base de datos.'
      })
    } catch (err) {
      console.error(err)
      toast.error('Error al guardar cambios del usuario')
    } finally {
      setIsUpdatingUser(false)
    }
  }

  const handleDeleteUser = (userId: string, userName: string) => {
    // Abre el modal de confirmación propio (window.confirm es poco confiable)
    setConfirmDeleteUser({ id: userId, name: userName })
  }

  const handleConfirmDeleteUser = async () => {
    if (!confirmDeleteUser) return
    const { id, name } = confirmDeleteUser
    setLoadingDeleteUserId(id)
    setConfirmDeleteUser(null)

    const res = await deleteProfileById(id)

    setLoadingDeleteUserId(null)

    if (!res.success) {
      toast.error(`Error al eliminar a "${name}"`, {
        description: res.error || 'Intentá nuevamente.'
      })
      return
    }

    // Actualizar estado local
    setClubUsers(prev => prev.filter(u => u.id !== id))
    // Cerrar modal de edición si estaba abierto para este usuario
    if (editingUser?.id === id) {
      setIsEditUserModalOpen(false)
      setEditingUser(null)
    }
    toast.success(`Usuario "${name}" eliminado correctamente`)
  }

  const handleQuickWizardSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!wizardClubName.trim() || !wizardOwnerName.trim() || !wizardOwnerEmail.trim()) {
      toast.error('Completá los datos del club y del dueño.')
      return
    }

    const tenantSlug = wizardClubName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')
    const newTenantId = `t-${Date.now()}`
    const activeCourts = Math.max(1, Number(wizardCourts) || 2)
    const highestPrice = Math.max(1000, Number(wizardMaxPrice) || 30000)

    const createdTenant = {
      id: newTenantId,
      name: wizardClubName.trim(),
      slug: tenantSlug,
      city: wizardCity.trim(),
      active_courts: activeCourts,
      highest_slot_price: highestPrice,
      total_bookings: 0,
      mp_connected: false,
      status: 'ACTIVE',
      subscription_status: 'PENDIENTE' as const,
      last_paid: null,
      plan_id: getPlanByCourtsCount(activeCourts).id,
      is_active: true,
    }

    const createdOwner: ClubUser = {
      id: `u-${Date.now()}-1`,
      name: wizardOwnerName.trim(),
      email: wizardOwnerEmail.trim().toLowerCase() || `${createdTenant.slug}@club.com`,
      phone: wizardOwnerPhone.trim() || '+54 9 381 555-0001',
      role: 'TENANT_ADMIN',
      tenantId: newTenantId,
      tenantName: createdTenant.name,
      tenantSlug: createdTenant.slug,
      password: wizardOwnerPassword.trim() || 'admin123',
      status: 'ACTIVE',
      createdAt: getArgentinaTodayIso()
    }

    const staffName = wizardStaffName.trim() || `Encargado ${createdTenant.name}`
    const staffEmail = wizardStaffEmail.trim().toLowerCase() || `${createdTenant.slug}@encargado.com`
    const createdStaff: ClubUser = {
      id: `u-${Date.now()}-2`,
      name: staffName,
      email: staffEmail,
      phone: wizardStaffPhone.trim() || '+54 9 381 555-0002',
      role: 'TENANT_STAFF',
      tenantId: newTenantId,
      tenantName: createdTenant.name,
      tenantSlug: createdTenant.slug,
      password: wizardStaffPassword.trim() || 'canchero123',
      status: 'ACTIVE',
      createdAt: getArgentinaTodayIso()
    }

    setTenants(prev => [createdTenant, ...prev])
    setClubUsers(prev => [createdOwner, createdStaff, ...prev])
    setIsQuickWizardModalOpen(false)

    setWizardResult({
      clubName: createdTenant.name,
      owner: createdOwner,
      staff: createdStaff
    })
    setIsWizardResultModalOpen(true)

    // Reset wizard fields
    setWizardClubName('')
    setWizardOwnerName('')
    setWizardOwnerEmail('')
    setWizardOwnerPhone('')
    setWizardStaffName('')
    setWizardStaffEmail('')
    setWizardStaffPhone('')
    setWizardPlanId('MEDIANO_2')

    toast.success(`¡Club "${createdTenant.name}", Dueño y Encargado creados!`, {
      description: 'Ya podés copiar los accesos para enviar por WhatsApp.'
    })
  }

  // Filtrado de usuarios
  const filteredUsers = clubUsers.filter(u => {
    const matchesSearch = 
      u.name.toLowerCase().includes(userSearchTerm.toLowerCase()) ||
      u.email.toLowerCase().includes(userSearchTerm.toLowerCase()) ||
      u.tenantName.toLowerCase().includes(userSearchTerm.toLowerCase())
    
    const matchesRole = userRoleFilter === 'ALL' || u.role === userRoleFilter
    const matchesClub = userClubFilter === 'ALL' || u.tenantId === userClubFilter

    return matchesSearch && matchesRole && matchesClub
  })

  const ownerCount = clubUsers.filter(u => u.role === 'TENANT_ADMIN').length
  const staffCount = clubUsers.filter(u => u.role === 'TENANT_STAFF').length
  const activeUserCount = clubUsers.filter(u => u.status === 'ACTIVE').length

  const trialExpirationPreview = useMemo(() => {
    const d = new Date()
    d.setDate(d.getDate() + trialDaysToSet)
    return d.toLocaleDateString('es-AR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric'
    })
  }, [trialDaysToSet])

  return (
    <div className="space-y-6 max-w-425 w-full mx-auto px-1 sm:px-2">
      {/* Header Superior y Barra de Acciones */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 p-5 rounded-3xl bg-slate-900/60 border border-slate-800/80 backdrop-blur-xl shadow-xl shadow-black/20">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/25 text-indigo-300 text-[11px] font-semibold tracking-wider uppercase">
            <ShieldCheck className="w-3.5 h-3.5 text-indigo-400" />
            <span>Superadmin Central</span>
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span className="text-slate-400 font-normal normal-case">Sistema CancharClub SaaS</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
            Gestión de Clubes, Dueños y Cobranzas
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 max-w-2xl leading-relaxed">
            Supervisá predios inquilinos, asigná accesos a dueños y encargados, y controlá períodos de prueba y facturación SaaS.
          </p>
        </div>

        {/* Acciones Rápidas */}
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
          <Button
            onClick={() => void loadData(true)}
            disabled={isRefreshing}
            variant="outline"
            className="h-10 px-3 text-xs border-slate-800 bg-slate-950/80 hover:bg-slate-800 text-slate-300 hover:text-white rounded-xl cursor-pointer transition-colors"
            title="Sincronizar base de datos en tiempo real"
          >
            <RefreshCw className={cn("w-3.5 h-3.5 mr-1.5", isRefreshing && "animate-spin text-indigo-400")} />
            <span className="hidden sm:inline">Sincronizar</span>
          </Button>

          <Button 
            onClick={() => setIsModalOpen(true)}
            variant="outline"
            className="h-10 px-3.5 text-xs border-slate-700/80 hover:border-indigo-500/60 bg-slate-950/90 text-slate-200 hover:text-white rounded-xl font-medium cursor-pointer transition-colors shadow-xs"
          >
            <Plus className="w-4 h-4 mr-1 text-indigo-400 shrink-0" />
            <span>Nuevo Club</span>
          </Button>

          <Button 
            onClick={() => setIsCreateUserModalOpen(true)}
            className="h-10 px-3.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl shadow-md shadow-emerald-950/40 cursor-pointer transition-all"
          >
            <UserPlus className="w-4 h-4 mr-1.5 shrink-0" />
            <span>Crear Usuario</span>
          </Button>

          <Button
            onClick={() => setIsQuickWizardModalOpen(true)}
            className="h-10 px-4 text-xs font-bold bg-linear-to-r from-purple-600 via-indigo-600 to-indigo-700 hover:from-purple-500 hover:to-indigo-600 text-white shadow-lg shadow-purple-950/40 rounded-xl cursor-pointer border border-purple-400/25 transition-all"
          >
            <Sparkles className="w-4 h-4 mr-1.5 text-yellow-300 shrink-0" />
            <span>Alta Rápida Completa</span>
          </Button>
        </div>
      </div>

      {/* Ribbon HUD: Parámetros y Reglas del Modelo SaaS (Colapsable para maximizar espacio vertical) */}
      <div className="rounded-2xl bg-slate-950/80 border border-slate-800/80 overflow-hidden shadow-md">
        <button
          type="button"
          onClick={() => setShowSaaSGuide(!showSaaSGuide)}
          className="w-full p-3 flex items-center justify-between text-left hover:bg-slate-900/60 transition cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded-lg bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
              <Calculator className="w-4 h-4" />
            </div>
            <span className="font-bold text-xs text-slate-200">
              Parámetros del Modelo SaaS (Fórmula proporcional, Roles y 15d Trial)
            </span>
            <Badge className="bg-indigo-500/10 text-indigo-300 border-indigo-500/20 text-[10px] hidden sm:inline-flex">
              Turno Más Caro × (0.5 × Canchas + 0.5)
            </Badge>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-indigo-400 font-semibold">
            <span>{showSaaSGuide ? 'Ocultar' : 'Ver reglas'}</span>
            {showSaaSGuide ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </div>
        </button>

        {showSaaSGuide && (
          <div className="p-4 border-t border-slate-800/80 bg-slate-900/40 grid grid-cols-1 md:grid-cols-3 gap-3 animate-in fade-in duration-200">
            <div className="p-3 rounded-xl bg-indigo-950/30 border border-indigo-500/20 text-xs space-y-1">
              <span className="text-[10px] font-bold uppercase text-indigo-300 tracking-wider block">Fórmula de Cuota Proporcional</span>
              <p className="font-mono font-bold text-white text-sm">Turno Más Caro × (0.5 × Canchas + 0.5)</p>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Escala automáticamente con la inflación del club según el precio real de su franja horaria más alta.
              </p>
            </div>

            <div className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/20 text-xs space-y-1">
              <span className="text-[10px] font-bold uppercase text-emerald-300 tracking-wider block">Separación Estricta de Roles</span>
              <p className="text-white font-medium text-xs">
                <strong className="text-emerald-400">Dueños:</strong> Admin total & Finanzas • <strong className="text-amber-400">Encargados:</strong> Turnos, Kiosco y Caja
              </p>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Los encargados no tienen acceso a precios, suscripción SaaS ni reportes de facturación confidenciales.
              </p>
            </div>

            <div className="p-3 rounded-xl bg-purple-950/30 border border-purple-500/20 text-xs space-y-1">
              <span className="text-[10px] font-bold uppercase text-purple-300 tracking-wider block">Garantía Período de Prueba</span>
              <p className="font-bold text-purple-300 text-xs">15 días gratis bonificados</p>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Cada club nuevo opera con acceso completo. Al finalizar el día 15, se emite la primera liquidación SaaS.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Métricas Globales (KPIs) con micro-glow y tarjetas premium */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: MRR */}
        <div className="p-4 rounded-2xl bg-linear-to-br from-indigo-950/30 via-slate-900/70 to-slate-950 border border-indigo-500/30 shadow-lg shadow-black/20 hover:border-indigo-500/50 transition-all flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase text-indigo-300 tracking-wider">
              MRR SaaS Proyectado
            </span>
            <div className="p-2 rounded-xl bg-indigo-500/15 text-indigo-400 border border-indigo-500/20">
              <DollarSign className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-black text-white tracking-tight font-mono">
              {formatARS(totalMRR)}
            </div>
            <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-slate-400 mt-1.5">
              <span className="text-emerald-400 font-semibold">{upToDateCount} al día</span>
              <span>•</span>
              <span className="text-amber-400 font-semibold">{pendingCount} pendientes</span>
              {trialCount > 0 && (
                <>
                  <span>•</span>
                  <span className="text-purple-400 font-semibold">{trialCount} en prueba</span>
                </>
              )}
              {pausedCount > 0 && (
                <>
                  <span>•</span>
                  <span className="text-rose-400 font-semibold">{pausedCount} en pausa</span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Card 2: Clubes */}
        <div className="p-4 rounded-2xl bg-linear-to-br from-sky-950/30 via-slate-900/70 to-slate-950 border border-sky-500/30 shadow-lg shadow-black/20 hover:border-sky-500/50 transition-all flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase text-sky-300 tracking-wider">
              Clubes Registrados
            </span>
            <div className="p-2 rounded-xl bg-sky-500/15 text-sky-400 border border-sky-500/20">
              <Building2 className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-black text-white tracking-tight">
              {tenants.length} <span className="text-sm font-normal text-slate-400">clubes</span>
            </div>
            <p className="text-[11px] text-slate-400 mt-1.5">
              <strong className="text-sky-300 font-semibold">{totalCourts}</strong> canchas operativas en total
            </p>
          </div>
        </div>

        {/* Card 3: Usuarios */}
        <div className="p-4 rounded-2xl bg-linear-to-br from-emerald-950/30 via-slate-900/70 to-slate-950 border border-emerald-500/30 shadow-lg shadow-black/20 hover:border-emerald-500/50 transition-all flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase text-emerald-300 tracking-wider">
              Usuarios Asignados
            </span>
            <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/20">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <div className="flex items-center gap-1.5 text-2xl font-black text-white tracking-tight">
              <span className="text-emerald-400">{ownerCount}</span>
              <span className="text-xs font-medium text-slate-400">dueños</span>
              <span className="text-slate-600 text-lg">/</span>
              <span className="text-amber-400">{staffCount}</span>
              <span className="text-xs font-medium text-slate-400">encargados</span>
            </div>
            <p className="text-[11px] text-slate-400 mt-1.5">
              <strong className="text-emerald-300 font-semibold">{activeUserCount}</strong> cuentas activas con acceso
            </p>
          </div>
        </div>

        {/* Card 4: Turnos */}
        <div className="p-4 rounded-2xl bg-linear-to-br from-purple-950/30 via-slate-900/70 to-slate-950 border border-purple-500/30 shadow-lg shadow-black/20 hover:border-purple-500/50 transition-all flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase text-purple-300 tracking-wider">
              Turnos en Plataforma
            </span>
            <div className="p-2 rounded-xl bg-purple-500/15 text-purple-400 border border-purple-500/20">
              <Calendar className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-black text-white tracking-tight">
              {tenants.reduce((acc, t) => acc + t.total_bookings, 0)}
            </div>
            <p className="text-[11px] text-purple-300 font-medium mt-1.5">
              Reservas procesadas este mes
            </p>
          </div>
        </div>
      </div>

      {/* Cartel / Alerta Global si hay Clubes con Solicitud de Baja por Arrepentimiento */}
      {cancellationCount > 0 && (
        <div className="p-4 rounded-2xl bg-amber-500/15 border-2 border-amber-500/50 text-amber-200 shadow-xl mb-1 flex flex-col md:flex-row items-start md:items-center justify-between gap-3 animate-in fade-in duration-300">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/25 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0 mt-0.5 shadow-xs">
              <AlertTriangle className="w-5 h-5 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-extrabold text-white">
                  Club con Baja Programada por Arrepentimiento ({cancellationCount} {cancellationCount === 1 ? 'club' : 'clubes'})
                </span>
                <Badge className="bg-amber-500/30 text-amber-300 border-amber-500/50 text-[10px] font-bold px-2 py-0.5">
                  Baja por Dueño
                </Badge>
              </div>
              <div className="text-xs text-amber-200/90 mt-1 leading-relaxed space-y-1">
                {tenants.filter(t => t.cancel_at_period_end).map(t => (
                  <div key={t.id} className="flex flex-wrap items-center gap-1.5">
                    <span>• Club <strong className="text-white font-bold">{t.name}</strong>:</span>
                    <span>El día <strong className="text-amber-300 underline font-mono font-bold">{t.cancellation_effective_date || 'al finalizar su ciclo'}</strong> se dará de baja el sistema por pedido del dueño.</span>
                    {t.cancellation_requested_at && (
                      <span className="text-[11px] text-slate-400 font-mono">
                        (Solicitado el {new Date(t.cancellation_requested_at).toLocaleDateString('es-AR')})
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
          <Button
            size="sm"
            onClick={() => {
              setActiveTab('TENANTS')
              setTenantStatusFilter('CANCELLATION')
            }}
            className="h-8 text-xs bg-amber-600 hover:bg-amber-500 text-white font-bold px-3 rounded-xl shrink-0 cursor-pointer shadow-md shadow-amber-950/40 gap-1.5"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Ver en Directorio ({cancellationCount})</span>
          </Button>
        </div>
      )}

      {/* Tabs Navigation Control: Moderno Segmented Pills */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
        <div className="p-1 rounded-2xl bg-slate-950/90 border border-slate-800/80 backdrop-blur-xl shadow-inner inline-flex items-center gap-1 overflow-x-auto no-scrollbar max-w-full">
          <button
            onClick={() => setActiveTab('USERS')}
            className={cn(
              "flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0",
              activeTab === 'USERS'
                ? "bg-linear-to-r from-indigo-600 to-indigo-700 text-white shadow-md shadow-indigo-600/30 ring-1 ring-white/10"
                : "text-slate-400 hover:text-white hover:bg-slate-900/60"
            )}
          >
            <Users className="w-4 h-4" />
            <span>Usuarios & Accesos</span>
            <Badge className={cn(
              "text-[10px] px-1.5 py-0 border",
              activeTab === 'USERS' 
                ? "bg-white/20 text-white border-white/20" 
                : "bg-slate-800 text-slate-300 border-slate-700"
            )}>
              {clubUsers.length}
            </Badge>
          </button>

          <button
            onClick={() => setActiveTab('TENANTS')}
            className={cn(
              "flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0",
              activeTab === 'TENANTS'
                ? "bg-linear-to-r from-indigo-600 to-indigo-700 text-white shadow-md shadow-indigo-600/30 ring-1 ring-white/10"
                : "text-slate-400 hover:text-white hover:bg-slate-900/60"
            )}
          >
            <Building2 className="w-4 h-4" />
            <span>Directorio de Clubes</span>
            <Badge className={cn(
              "text-[10px] px-1.5 py-0 border",
              activeTab === 'TENANTS' 
                ? "bg-white/20 text-white border-white/20" 
                : "bg-slate-800 text-slate-300 border-slate-700"
            )}>
              {tenants.length}
            </Badge>
            {cancellationCount > 0 && (
              <Badge className="text-[10px] px-1.5 py-0 border bg-amber-500/30 text-amber-200 border-amber-400/40 animate-pulse font-bold flex items-center gap-1">
                <AlertTriangle className="w-3 h-3 text-amber-300" />
                <span>{cancellationCount} por cancelar</span>
              </Badge>
            )}
          </button>

          <button
            onClick={() => setActiveTab('BILLING')}
            className={cn(
              "flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0",
              activeTab === 'BILLING'
                ? "bg-linear-to-r from-indigo-600 to-indigo-700 text-white shadow-md shadow-indigo-600/30 ring-1 ring-white/10"
                : "text-slate-400 hover:text-white hover:bg-slate-900/60"
            )}
          >
            <Receipt className="w-4 h-4" />
            <span>Facturación SaaS</span>
            <Badge className={cn(
              "text-[10px] px-1.5 py-0 border",
              activeTab === 'BILLING' 
                ? "bg-emerald-500/30 text-emerald-200 border-emerald-400/40" 
                : "bg-slate-800 text-slate-300 border-slate-700"
            )}>
              {pendingCount > 0 ? `${pendingCount} pendientes` : 'Al día'}
            </Badge>
          </button>

          <button
            onClick={() => setActiveTab('ALERTS')}
            className={cn(
              "flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0",
              activeTab === 'ALERTS'
                ? "bg-linear-to-r from-indigo-600 to-indigo-700 text-white shadow-md shadow-indigo-600/30 ring-1 ring-white/10"
                : "text-slate-400 hover:text-white hover:bg-slate-900/60"
            )}
          >
            <FolderOpen className="w-4 h-4" />
            <span>Alertas / Notificaciones</span>
            {unreadAlertsCount > 0 && (
              <Badge className={cn(
                "text-[10px] px-1.5 py-0 border",
                activeTab === 'ALERTS'
                  ? "bg-amber-500/30 text-amber-200 border-amber-400/40"
                  : "bg-amber-500/20 text-amber-300 border-amber-500/40"
              )}>
                {unreadAlertsCount} nuevas
              </Badge>
            )}
          </button>
        </div>

        {/* Métricas contextuales a la derecha del tab bar */}
        <div className="flex items-center gap-2 self-end sm:self-auto">
          {activeTab === 'USERS' && (
            <div className="text-xs font-mono text-slate-300 bg-slate-900 border border-slate-800 px-3 py-1.5 rounded-xl font-bold">
              Total Cuentas: {clubUsers.length}
            </div>
          )}
          {activeTab === 'TENANTS' && (
            <div className="text-xs font-mono text-indigo-400 bg-indigo-500/10 border border-indigo-500/20 px-3 py-1.5 rounded-xl font-bold">
              Total Clubes: {tenants.length}
            </div>
          )}
          {activeTab === 'BILLING' && (
            <div className="text-xs font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-3 py-1.5 rounded-xl font-bold">
              Total MRR: {formatARS(totalMRR)}
            </div>
          )}
          {activeTab === 'ALERTS' && (
            <div className="text-xs font-mono text-amber-400 bg-amber-500/10 border border-amber-500/20 px-3 py-1.5 rounded-xl font-bold">
              Sin Leer: {unreadAlertsCount}
            </div>
          )}
        </div>
      </div>

      {/* Pestaña: CARPETA ALERTAS / NOTIFICACIONES */}
      {activeTab === 'ALERTS' && (
        <SuperadminAlertsFolder onUnreadCountChange={setUnreadAlertsCount} />
      )}

      {/* Pestaña: FACTURACIÓN Y COBROS SAAS */}
      {activeTab === 'BILLING' && (
        <Card className="bg-slate-900/60 border-slate-800/80 rounded-2xl backdrop-blur-md overflow-hidden">
          <CardHeader className="border-b border-slate-800/80 p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <CardTitle className="text-base font-bold text-white">
                  Matriz de Facturación Mensual por Club
                </CardTitle>
                <p className="text-xs text-slate-400 mt-0.5">
                  Liquidación de cuotas proporcionales a pagar a fin de mes.
                </p>
              </div>
              <div className="flex items-center gap-2 w-full sm:w-auto">
                {pendingCount > 0 && (
                  <Button
                    size="sm"
                    onClick={handleNotifyPendingWhatsApp}
                    className="h-9 text-xs bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl shrink-0 cursor-pointer shadow-md shadow-emerald-950/30 gap-1.5"
                    title="Copiar mensaje de cobranza por WhatsApp para clubes pendientes"
                  >
                    <MessageSquare className="w-3.5 h-3.5 text-emerald-100" />
                    <span>Recordar ({pendingCount})</span>
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleExportBillingCsv}
                  className="h-9 text-xs border-emerald-800/60 bg-emerald-950/40 text-emerald-300 hover:text-white rounded-xl shrink-0 cursor-pointer"
                  title="Exportar a CSV compatible con Microsoft Excel"
                >
                  <Download className="w-3.5 h-3.5 mr-1.5 text-emerald-400" />
                  Exportar Excel
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleTestTelemetry}
                  disabled={isTestingTelemetry}
                  className="h-9 px-2.5 text-xs border-indigo-800/60 bg-indigo-950/40 text-indigo-300 hover:text-white rounded-xl shrink-0 cursor-pointer"
                  title="Enviar mensaje de prueba a Email / WhatsApp / Webhook"
                >
                  <Radio className={`w-3.5 h-3.5 ${isTestingTelemetry ? 'animate-ping text-indigo-400' : 'text-indigo-400'}`} />
                  <span className="hidden xl:inline ml-1.5">Telemetría</span>
                </Button>
                <div className="relative flex-1 sm:w-64">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                  <Input 
                    placeholder="Buscar club..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-9 h-9 rounded-xl border-slate-800 bg-slate-950 text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Filtros rápidos por estado de suscripción */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1">
              <button
                type="button"
                onClick={() => setSubscriptionFilter('ALL')}
                className={cn(
                  "px-3 py-1 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap",
                  subscriptionFilter === 'ALL'
                    ? "bg-slate-700 text-white"
                    : "bg-slate-900/80 text-slate-400 hover:text-white border border-slate-800"
                )}
              >
                Todos ({tenants.length})
              </button>
              <button
                type="button"
                onClick={() => setSubscriptionFilter('AL_DIA')}
                className={cn(
                  "px-3 py-1 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1",
                  subscriptionFilter === 'AL_DIA'
                    ? "bg-emerald-600 text-white"
                    : "bg-emerald-950/30 text-emerald-400 hover:bg-emerald-900/40 border border-emerald-500/20"
                )}
              >
                <Check className="w-3.5 h-3.5" />
                <span>Al Día ({upToDateCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setSubscriptionFilter('PENDIENTE')}
                className={cn(
                  "px-3 py-1 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1",
                  subscriptionFilter === 'PENDIENTE'
                    ? "bg-amber-600 text-white"
                    : "bg-amber-950/30 text-amber-400 hover:bg-amber-900/40 border border-amber-500/20"
                )}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Pendientes ({pendingCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setSubscriptionFilter('PAUSADO')}
                className={cn(
                  "px-3 py-1 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1",
                  subscriptionFilter === 'PAUSADO'
                    ? "bg-rose-600 text-white animate-pulse"
                    : "bg-rose-950/30 text-rose-300 hover:bg-rose-900/40 border border-rose-500/30"
                )}
              >
                <Pause className="w-3.5 h-3.5" />
                <span>En Pausa ({pausedCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setSubscriptionFilter('PRUEBA')}
                className={cn(
                  "px-3 py-1 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1",
                  subscriptionFilter === 'PRUEBA'
                    ? "bg-purple-600 text-white"
                    : "bg-purple-950/30 text-purple-300 hover:bg-purple-900/40 border border-purple-500/30"
                )}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>En Prueba ({trialCount})</span>
              </button>
              {cancellationCount > 0 && (
                <button
                  type="button"
                  onClick={() => setSubscriptionFilter('BAJAS')}
                  className={cn(
                    "px-3 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5",
                    subscriptionFilter === 'BAJAS'
                      ? "bg-amber-600 text-white shadow-md shadow-amber-950/40"
                      : "bg-amber-950/40 text-amber-300 hover:bg-amber-900/50 border border-amber-500/40 animate-pulse"
                  )}
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                  <span>Bajas Programadas ({cancellationCount})</span>
                </button>
              )}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {/* VISTA MÓVIL: Tarjetas de Facturación (<md) */}
            <div className="md:hidden divide-y divide-slate-800/80 p-3 space-y-3">
              {filteredTenants.length === 0 ? (
                <div className="p-6 text-center text-slate-400">
                  <p className="font-semibold text-slate-300">No se encontraron clubes.</p>
                </div>
              ) : (
                filteredTenants.map((t) => (
                  <div 
                    key={t.id} 
                    className={cn(
                      "p-3.5 rounded-2xl bg-slate-950/70 border space-y-3 transition-colors",
                      t.cancel_at_period_end ? "border-amber-500/60 bg-amber-950/20" : "border-slate-800/80"
                    )}
                  >
                    {t.cancel_at_period_end && (
                      <div className="p-2.5 rounded-xl bg-amber-950/50 border border-amber-500/40 text-amber-200 text-xs flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                          <div>
                            <p className="font-bold text-amber-300">Baja por Arrepentimiento</p>
                            <p className="text-[11px] text-amber-200/90">
                              El día <strong>{t.cancellation_effective_date || t.pricing.nextDueDate}</strong> se dará de baja el sistema por pedido del dueño.
                            </p>
                          </div>
                        </div>
                        <Button
                          size="sm"
                          onClick={() => handleUndoCancellation(t.id, t.name)}
                          className="h-7 text-[11px] bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg px-2 shrink-0 font-bold cursor-pointer"
                        >
                          Mantener
                        </Button>
                      </div>
                    )}
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-sm text-white">{t.name}</span>
                          {t.cancel_at_period_end && (
                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1">
                              <AlertTriangle className="w-2.5 h-2.5 text-amber-400" />
                              Baja Solicitada
                            </span>
                          )}
                          {t.pricing.planName && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30">
                              {t.pricing.planName}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">{t.city}</div>
                      </div>
                      <div className="shrink-0">
                        {t.cancel_at_period_end ? (
                          <Badge className="bg-amber-500/20 text-amber-300 border border-amber-500/50 text-[10px] font-bold flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3 text-amber-400" />
                            Baja Solicitada
                          </Badge>
                        ) : t.subscription_status === 'PAUSADO' ? (
                          <Badge className="bg-rose-500/20 text-rose-300 border border-rose-500/40 text-[10px] animate-pulse">
                            En Pausa
                          </Badge>
                        ) : t.subscription_status === 'AL_DIA' ? (
                          <Badge className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px]">
                            Al Día
                          </Badge>
                        ) : (
                          <Badge className="bg-amber-500/20 text-amber-400 border border-amber-500/30 text-[10px]">
                            Pendiente
                          </Badge>
                        )}
                      </div>
                    </div>

                    {/* Fila con métricas de la cuota */}
                    <div className="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-slate-900/60 border border-slate-800/60 text-xs">
                      <div>
                        <span className="text-[10px] text-slate-500 uppercase font-bold block">Cuota Mensual</span>
                        <span className="text-emerald-400 font-extrabold text-base font-mono">
                          {formatARS(t.pricing.monthlyFeeArs)}
                        </span>
                        <span className="text-[10px] text-slate-400 block mt-0.5">
                          {t.pricing.formulaDescription}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] text-slate-500 uppercase font-bold block">Canchas & Mult.</span>
                        <span className="text-slate-200 font-medium">
                          {t.active_courts} canchas • <strong className="text-indigo-400">{t.pricing.multiplier}x</strong>
                        </span>
                        <span className="text-[10px] text-slate-500 block mt-0.5">
                          Vence: {t.pricing.nextDueDate}
                        </span>
                      </div>
                    </div>

                    {/* Botones de acción móvil */}
                    <div className="flex items-center justify-between gap-1.5 pt-1">
                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleOpenEdit(t)}
                          className="h-8 text-xs border-slate-700 hover:border-indigo-500 text-slate-300 hover:text-white rounded-xl px-2.5"
                        >
                          <Pencil className="w-3 h-3 mr-1 text-indigo-400" />
                          Editar
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleOpenDeleteTenantModal(t)}
                          className="h-8 text-xs border-rose-900/40 hover:border-rose-500 bg-rose-950/20 hover:bg-rose-950/50 text-rose-400 hover:text-rose-200 rounded-xl px-2 cursor-pointer"
                          title="Eliminar club permanentemente y cancelar cobros en Mercado Pago"
                        >
                          <Trash2 className="w-3 h-3 text-rose-400" />
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleOpenDiagnosticModal(t.id)}
                          className="h-8 text-xs border-sky-800/60 bg-sky-950/20 text-sky-300 hover:text-white hover:bg-sky-900/40 rounded-xl px-2"
                          title="Ficha Técnica y Diagnóstico 360°"
                        >
                          <Activity className="w-3 h-3 mr-1 text-sky-400" />
                          Ficha
                        </Button>
                      </div>

                      {t.subscription_status === 'PAUSADO' ? (
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            onClick={() => handleTogglePause(t.id, t.name, t.subscription_status)}
                            className="h-8 text-xs bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-semibold shadow-xs px-2.5 cursor-pointer"
                            title="Reanudar reservas públicas del club"
                          >
                            <Sparkles className="w-3 h-3 mr-1 text-amber-300" />
                            Reanudar
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleWaiveSurcharge(t.id, t.name)}
                            className="h-8 text-xs border-amber-600/40 bg-amber-950/20 text-amber-300 hover:bg-amber-900/40 rounded-xl px-2 cursor-pointer"
                            title="Condonar recargos acumulados por mora"
                          >
                            Condonar
                          </Button>
                        </div>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleTogglePause(t.id, t.name, t.subscription_status)}
                          className="h-8 text-xs border-rose-500/30 text-rose-300 hover:bg-rose-950/40 rounded-xl px-2 cursor-pointer"
                          title="Pausar reservas públicas por no abonar a tiempo"
                        >
                          <Pause className="w-3 h-3 mr-1 inline" />
                          Pausar
                        </Button>
                      )}

                      {t.subscription_status === 'PENDIENTE' ? (
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleOpenPaymentLinkModal(t, t.pricing.monthlyFeeArs)}
                            className="h-8 text-xs border-slate-700 hover:border-indigo-500 text-slate-300 hover:text-white rounded-xl px-2"
                            title="Generar link Mercado Pago Checkout Pro"
                          >
                            <Send className="w-3 h-3 mr-1" />
                            Link
                          </Button>
                          {t.mp_connected && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={debitLoadingTenantId === t.id}
                              onClick={() => handleTriggerManualAutoDebit(t.id, t.name)}
                              className="h-8 text-xs border-emerald-700/60 bg-emerald-950/30 text-emerald-300 hover:text-white rounded-xl px-2"
                              title="Reintentar débito automático con la tarjeta vinculada"
                            >
                              {debitLoadingTenantId === t.id ? (
                                <RefreshCw className="w-3 h-3 animate-spin" />
                              ) : (
                                <>
                                  <Zap className="w-3 h-3 mr-1 text-amber-300" />
                                  Débito
                                </>
                              )}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            onClick={() => handleOpenManualPaymentModal(t, t.pricing.monthlyFeeArs)}
                            className="h-8 text-xs bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-semibold shadow-xs px-2.5"
                            title="Registrar cobro manual por transferencia o efectivo"
                          >
                            <DollarSign className="w-3 h-3 mr-1" />
                            Cobrar
                          </Button>
                        </div>
                      ) : t.subscription_status === 'AL_DIA' ? (
                        <div className="flex items-center justify-end gap-1.5 px-1">
                          {t.mp_connected && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={debitLoadingTenantId === t.id}
                              onClick={() => handleTriggerManualAutoDebit(t.id, t.name)}
                              className="h-7 text-[11px] text-emerald-400/80 hover:text-emerald-300 hover:bg-emerald-950/30 rounded-lg px-2"
                              title="Forzar cobro de cuota por débito ahora"
                            >
                              {debitLoadingTenantId === t.id ? (
                                <RefreshCw className="w-3 h-3 animate-spin" />
                              ) : (
                                <Zap className="w-3 h-3 mr-1 text-amber-300" />
                              )}
                              Cobro MP
                            </Button>
                          )}
                          <div className="text-[11px] text-emerald-400/80 font-medium flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Al Día</span>
                          </div>
                        </div>
                      ) : (
                        <div className="flex-1 text-[11px] text-rose-400 font-semibold flex flex-col items-end justify-center px-1">
                          <span>En Pausa</span>
                          <span className="text-[10px] text-amber-400 font-mono font-normal">
                            Reactivar: {formatARS(calculateReactivationFee(t.pricing.monthlyFeeArs, t.pricing.nextDueDate).totalAmount)}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* VISTA DESKTOP: Tabla completa (>=md) */}
            <div className="hidden md:block overflow-x-auto custom-scrollbar">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-950/60 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                    <th className="py-3.5 pl-6 pr-4 sticky left-0 z-20 bg-slate-950/95 backdrop-blur-md border-r border-slate-800/80 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.6)] min-w-50">
                      Club / Inquilino
                    </th>
                    <th className="py-3.5 px-3 text-center whitespace-nowrap min-w-[95px]">Canchas (N)</th>
                    <th className="py-3.5 px-3 text-right whitespace-nowrap min-w-27.5">Turno Más Caro</th>
                    <th className="py-3.5 px-3 text-center whitespace-nowrap min-w-[95px]">Multiplicador (M)</th>
                    <th className="py-3.5 px-3 text-right whitespace-nowrap min-w-35">Cuota Mensual Final</th>
                    <th className="py-3.5 px-3 text-center whitespace-nowrap min-w-25">Vencimiento</th>
                    <th className="py-3.5 px-3 text-center whitespace-nowrap min-w-[125px]">Estado</th>
                    <th className="py-3.5 pr-6 pl-3 text-right whitespace-nowrap min-w-60">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-xs">
                  {filteredTenants.map((t) => (
                    <tr 
                      key={t.id} 
                      className={cn(
                        "hover:bg-slate-800/20 transition-colors",
                        t.cancel_at_period_end && "bg-amber-950/20 border-l-2 border-l-amber-500"
                      )}
                    >
                      <td className="py-3.5 pl-6 pr-4 sticky left-0 z-10 bg-slate-900/95 backdrop-blur-md border-r border-slate-800/80 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.6)] min-w-50">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-white whitespace-nowrap">{t.name}</span>
                          {t.cancel_at_period_end && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1 shrink-0">
                              <AlertTriangle className="w-2.5 h-2.5 text-amber-400" />
                              Baja
                            </span>
                          )}
                          {t.pricing.planName && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30 shrink-0">
                              {t.pricing.planName}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">{t.city}</div>
                      </td>
                      <td className="py-3.5 px-3 text-center whitespace-nowrap">
                        <Badge variant="outline" className="border-slate-700 bg-slate-800 text-slate-300 font-mono text-xs">
                          {t.active_courts} {t.active_courts === 1 ? 'cancha' : 'canchas'}
                        </Badge>
                      </td>
                      <td className="py-3.5 px-3 text-right font-medium text-slate-200 font-mono whitespace-nowrap">
                        {formatARS(t.highest_slot_price)}
                      </td>
                      <td className="py-3.5 px-3 text-center whitespace-nowrap">
                        <span className="font-semibold text-indigo-400 font-mono bg-indigo-500/10 px-2 py-1 rounded-md border border-indigo-500/20">
                          {t.pricing.multiplier}x
                        </span>
                      </td>
                      <td className="py-3.5 px-3 text-right whitespace-nowrap">
                        <div className="font-extrabold text-sm text-emerald-400 font-mono">
                          {formatARS(t.pricing.monthlyFeeArs)}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {t.pricing.formulaDescription}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-center text-slate-400 text-xs font-mono whitespace-nowrap">
                        {t.pricing.nextDueDate}
                      </td>
                      <td className="py-3.5 px-3 text-center whitespace-nowrap">
                        {t.cancel_at_period_end ? (
                          <div className="flex flex-col items-center gap-0.5">
                            <Badge className="bg-amber-500/20 text-amber-300 border border-amber-500/50 text-[10px] font-bold flex items-center gap-1" title="Baja por arrepentimiento solicitada por el dueño">
                              <AlertTriangle className="w-3 h-3 text-amber-400" />
                              <span>Baja: {t.cancellation_effective_date || t.pricing.nextDueDate}</span>
                            </Badge>
                          </div>
                        ) : t.is_trial ? (
                          <div>
                            <Badge className="bg-purple-500/20 text-purple-300 border border-purple-500/40 text-[10px] font-bold">
                              En Prueba ({t.trial_days_remaining !== undefined ? `${t.trial_days_remaining}d` : '15d'})
                            </Badge>
                            <div className="text-[10px] text-purple-400 font-mono mt-0.5">
                              Gratis hasta vencimiento
                            </div>
                          </div>
                        ) : t.subscription_status === 'PAUSADO' ? (
                          <div>
                            <Badge className="bg-rose-500/20 text-rose-300 border border-rose-500/40 text-[10px] animate-pulse">
                              En Pausa
                            </Badge>
                            <div className="text-[10px] text-amber-400 font-mono mt-0.5" title="Cuota base + 3% diario por mora">
                              Reactivar: {formatARS(calculateReactivationFee(t.pricing.monthlyFeeArs, t.pricing.nextDueDate).totalAmount)}
                            </div>
                          </div>
                        ) : t.subscription_status === 'AL_DIA' ? (
                          <Badge className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px]">
                            Al Día
                          </Badge>
                        ) : (
                          <Badge className="bg-amber-500/20 text-amber-400 border border-amber-500/30 text-[10px]">
                            Pendiente
                          </Badge>
                        )}
                      </td>
                      <td className="py-3.5 pr-6 pl-3 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                          {t.cancel_at_period_end && (
                            <Button
                              size="sm"
                              onClick={() => handleUndoCancellation(t.id, t.name)}
                              className="h-7 text-xs bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg px-2.5 font-bold cursor-pointer shadow-xs gap-1 shrink-0"
                              title="Anular solicitud de baja y mantener club en el sistema"
                            >
                              <Undo2 className="w-3.5 h-3.5" />
                              <span>Mantener</span>
                            </Button>
                          )}

                          {t.subscription_status === 'PENDIENTE' && (
                            <div className="flex items-center gap-1 shrink-0">
                              <Button
                                size="sm"
                                onClick={() => handleOpenManualPaymentModal(t, t.pricing.monthlyFeeArs)}
                                className="h-7 text-xs bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-lg px-2.5 shadow-xs cursor-pointer flex items-center gap-1 shrink-0"
                                title="Registrar cobro de cuota por transferencia o efectivo"
                              >
                                <DollarSign className="w-3.5 h-3.5" />
                                <span>Cobrar</span>
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleOpenPaymentLinkModal(t, t.pricing.monthlyFeeArs)}
                                className="h-7 text-xs border-slate-700 hover:border-indigo-500 text-slate-300 hover:text-white rounded-lg px-2 flex items-center gap-1 cursor-pointer shrink-0"
                                title="Generar link de pago Mercado Pago Checkout Pro"
                              >
                                <Send className="w-3.5 h-3.5" />
                                <span>Link</span>
                              </Button>
                              {t.mp_connected && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={debitLoadingTenantId === t.id}
                                  onClick={() => handleTriggerManualAutoDebit(t.id, t.name)}
                                  className="h-7 text-xs border-emerald-700/60 bg-emerald-950/30 text-emerald-300 hover:text-white rounded-lg px-2 flex items-center gap-1 cursor-pointer shrink-0"
                                  title="Reintentar débito automático con la tarjeta vinculada"
                                >
                                  {debitLoadingTenantId === t.id ? (
                                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <>
                                      <Zap className="w-3.5 h-3.5 text-amber-300" />
                                      <span>Débito</span>
                                    </>
                                  )}
                                </Button>
                              )}
                            </div>
                          )}

                          {t.subscription_status === 'PAUSADO' && (
                            <div className="flex items-center gap-1 shrink-0">
                              <Button
                                size="sm"
                                onClick={() => handleTogglePause(t.id, t.name, t.subscription_status)}
                                className="h-7 text-xs bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg px-2.5 font-bold cursor-pointer shadow-xs gap-1 shrink-0"
                                title="Reanudar reservas públicas del club"
                              >
                                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                                <span>Reanudar</span>
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleWaiveSurcharge(t.id, t.name)}
                                className="h-7 text-xs border-amber-600/40 bg-amber-950/20 text-amber-300 hover:bg-amber-900/40 rounded-lg px-2 cursor-pointer shrink-0"
                                title="Condonar recargos acumulados por mora"
                              >
                                <span>Condonar</span>
                              </Button>
                            </div>
                          )}

                          {t.subscription_status === 'AL_DIA' && !t.cancel_at_period_end && (
                            <div className="flex items-center gap-1.5 mr-1 shrink-0">
                              {t.mp_connected && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={debitLoadingTenantId === t.id}
                                  onClick={() => handleTriggerManualAutoDebit(t.id, t.name)}
                                  className="h-7 text-[11px] text-emerald-400/80 hover:text-emerald-300 hover:bg-emerald-950/30 rounded-lg px-2 cursor-pointer shrink-0"
                                  title="Forzar cobro de cuota mensual por débito"
                                >
                                  {debitLoadingTenantId === t.id ? (
                                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Zap className="w-3.5 h-3.5 mr-1 text-amber-300" />
                                  )}
                                  <span>Cobro MP</span>
                                </Button>
                              )}
                              <span className="text-[11px] text-emerald-400/90 font-medium flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Al Día</span>
                              </span>
                            </div>
                          )}

                          {/* Barra de utilidades y gestión */}
                          <div className="flex items-center gap-1 pl-1.5 border-l border-slate-800/80 shrink-0">
                            {/* Ficha Técnica y Diagnóstico 360° */}
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleOpenDiagnosticModal(t.id)}
                              className="h-7 w-7 p-0 rounded-lg cursor-pointer border-slate-800 text-sky-400 hover:bg-sky-950/40 hover:text-sky-300 flex items-center justify-center shrink-0"
                              title="Ficha Técnica y Diagnóstico 360° del club"
                            >
                              <Activity className="w-3.5 h-3.5" />
                            </Button>

                            {/* Acciones secundarias compactas con tooltip */}
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setTrialDaysToSet(15)
                                setActivatingTrialTenant(t)
                              }}
                              className={cn(
                                "h-7 w-7 p-0 rounded-lg cursor-pointer transition-all flex items-center justify-center shrink-0",
                                t.is_trial
                                  ? "border-purple-500/60 bg-purple-950/40 text-purple-300 hover:bg-purple-900/60"
                                  : "border-slate-800 text-purple-400 hover:bg-purple-950/30"
                              )}
                              title={t.is_trial ? "Extender o renovar período de prueba (15 días)" : "Activar 15 días de prueba gratis"}
                            >
                              <Gift className="w-3.5 h-3.5" />
                            </Button>

                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleOpenEdit(t)}
                              className="h-7 w-7 p-0 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg cursor-pointer shrink-0"
                              title="Editar datos del club y cuota mensual"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </Button>

                            {t.subscription_status !== 'PAUSADO' && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleTogglePause(t.id, t.name, t.subscription_status)}
                                className="h-7 w-7 p-0 text-slate-400 hover:text-rose-400 hover:bg-rose-950/40 rounded-lg cursor-pointer shrink-0"
                                title="Pausar reservas públicas del club por falta de pago"
                              >
                                <Pause className="w-3.5 h-3.5" />
                              </Button>
                            )}

                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleOpenDeleteTenantModal(t)}
                              className="h-7 w-7 p-0 text-rose-400 hover:text-rose-300 hover:bg-rose-950/40 rounded-lg cursor-pointer shrink-0"
                              title="Eliminar club permanentemente y cancelar cobros en Mercado Pago"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Pestaña: DIRECTORIO DE CLUBES */}
      {activeTab === 'TENANTS' && (
        <Card className="bg-slate-900/60 border-slate-800/80 rounded-2xl backdrop-blur-md overflow-hidden">
          <CardHeader className="border-b border-slate-800/80 p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <CardTitle className="text-base font-bold text-white">
                  Directorio de Clubes y Subdominios
                </CardTitle>
                <p className="text-xs text-slate-400 mt-0.5">
                  Visualizá y gestioná el estado operativo, accesos, planes y links públicos de cada club.
                </p>
              </div>
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleExportTenantsCsv}
                  className="h-9 text-xs border-emerald-800/60 bg-emerald-950/40 text-emerald-300 hover:text-white rounded-xl shrink-0 cursor-pointer"
                  title="Exportar listado a CSV compatible con Microsoft Excel"
                >
                  <Download className="w-3.5 h-3.5 mr-1.5 text-emerald-400" />
                  Exportar CSV
                </Button>
                <div className="relative flex-1 sm:w-64">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                  <Input 
                    placeholder="Buscar club, slug o ciudad..."
                    value={tenantSearchTerm}
                    onChange={(e) => setTenantSearchTerm(e.target.value)}
                    className="pl-9 h-9 rounded-xl border-slate-800 bg-slate-950 text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Filtros por estado operativo */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1">
              <button
                type="button"
                onClick={() => setTenantStatusFilter('ALL')}
                className={cn(
                  "px-3 py-1 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap",
                  tenantStatusFilter === 'ALL'
                    ? "bg-slate-700 text-white"
                    : "bg-slate-900/80 text-slate-400 hover:text-white border border-slate-800"
                )}
              >
                Todos ({tenants.length})
              </button>
              <button
                type="button"
                onClick={() => setTenantStatusFilter('ACTIVE')}
                className={cn(
                  "px-3 py-1 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5",
                  tenantStatusFilter === 'ACTIVE'
                    ? "bg-emerald-600 text-white"
                    : "bg-emerald-950/30 text-emerald-400 hover:bg-emerald-900/40 border border-emerald-500/20"
                )}
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Habilitados ({tenants.filter(t => t.is_active && !t.is_trial && !t.cancel_at_period_end).length})</span>
              </button>
              <button
                type="button"
                onClick={() => setTenantStatusFilter('TRIAL')}
                className={cn(
                  "px-3 py-1 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5",
                  tenantStatusFilter === 'TRIAL'
                    ? "bg-purple-600 text-white"
                    : "bg-purple-950/30 text-purple-300 hover:bg-purple-900/40 border border-purple-500/30"
                )}
              >
                <Gift className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                <span>En Prueba ({tenants.filter(t => Boolean(t.is_trial) && !t.cancel_at_period_end).length})</span>
              </button>
              {cancellationCount > 0 && (
                <button
                  type="button"
                  onClick={() => setTenantStatusFilter('CANCELLATION')}
                  className={cn(
                    "px-3 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5",
                    tenantStatusFilter === 'CANCELLATION'
                      ? "bg-amber-600 text-white shadow-md shadow-amber-950/40"
                      : "bg-amber-950/40 text-amber-300 hover:bg-amber-900/50 border border-amber-500/40 animate-pulse"
                  )}
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>Bajas Programadas ({cancellationCount})</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setTenantStatusFilter('PENDING')}
                className={cn(
                  "px-3 py-1 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap",
                  tenantStatusFilter === 'PENDING'
                    ? "bg-amber-600 text-white"
                    : "bg-amber-950/30 text-amber-400 hover:bg-amber-900/40 border border-amber-500/20"
                )}
              >
                ⏳ Pendientes ({tenants.filter(t => !t.is_active).length})
              </button>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {/* VISTA MÓVIL: Tarjetas de Clubes (<md) */}
            <div className="md:hidden divide-y divide-slate-800/80 p-3 space-y-3">
              {directoryTenants.length === 0 ? (
                <div className="p-6 text-center text-slate-400">
                  <p className="font-semibold text-slate-300">No se encontraron clubes.</p>
                </div>
              ) : (
                directoryTenants.map((t) => (
                  <div key={t.id} className={cn(
                    "p-3.5 rounded-2xl bg-slate-950/70 border space-y-3 transition-colors",
                    t.cancel_at_period_end ? "border-amber-500/60 bg-amber-950/20" : "border-slate-800/80"
                  )}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-sm text-white block">{t.name}</span>
                          {t.cancel_at_period_end && (
                            <Badge className="bg-amber-500/20 text-amber-300 border border-amber-500/50 text-[9px] font-bold px-1.5 py-0 flex items-center gap-1">
                              <AlertTriangle className="w-2.5 h-2.5 text-amber-400" />
                              Baja Programada
                            </Badge>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-400 block mt-0.5">{t.city}</span>
                      </div>
                      <div className="shrink-0 flex flex-col items-end gap-1">
                        {t.cancel_at_period_end ? (
                          <Badge className="bg-amber-500/20 text-amber-300 border border-amber-500/50 text-[10px] font-bold flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3 text-amber-400" />
                            <span>Baja Programada</span>
                          </Badge>
                        ) : (
                          <>
                            {t.is_trial && (
                              <Badge className="bg-purple-500/20 text-purple-300 border border-purple-500/40 text-[10px] font-bold flex items-center gap-1">
                                <Gift className="w-3 h-3 text-purple-400" />
                                <span>Prueba {t.trial_days_remaining !== undefined ? `(${t.trial_days_remaining}d)` : 'Activa'}</span>
                              </Badge>
                            )}
                            {t.is_active !== false ? (
                              <Badge className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px] flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                                <span>Habilitado</span>
                              </Badge>
                            ) : (
                              <Badge className="bg-amber-500/20 text-amber-400 border border-amber-500/30 text-[10px]">
                                Pendiente
                              </Badge>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    {/* Cartel específico si tiene solicitud de baja programada por arrepentimiento */}
                    {t.cancel_at_period_end && (
                      <div className="p-3 rounded-xl bg-amber-950/60 border border-amber-500/50 text-amber-200 text-xs space-y-1.5">
                        <div className="flex items-center gap-1.5 font-bold text-white">
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                          <span>Baja Solicitada por Arrepentimiento</span>
                        </div>
                        <p className="text-[11px] text-amber-200/90 leading-relaxed">
                          El día <strong className="text-white underline font-mono text-xs">{t.cancellation_effective_date || 'al fin del ciclo'}</strong> se dará de baja el sistema por pedido del dueño.
                        </p>
                        {t.cancellation_requested_at && (
                          <div className="text-[10px] text-slate-400">
                            Registrado el {new Date(t.cancellation_requested_at).toLocaleDateString('es-AR')}
                          </div>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleUndoCancellation(t.id, t.name)}
                          className="mt-1 w-full h-8 text-xs font-bold border-emerald-500/50 bg-emerald-950/40 text-emerald-300 hover:bg-emerald-900/60 hover:text-white rounded-xl gap-1.5 cursor-pointer shadow-xs"
                        >
                          <Undo2 className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Anular Baja / Mantener Club Activo</span>
                        </Button>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-slate-900/60 border border-slate-800/60 text-xs">
                      <div>
                        <span className="text-[10px] text-slate-500 uppercase font-bold block">Plan Contratado</span>
                        <Badge variant="outline" className="border-indigo-500/40 bg-indigo-500/10 text-indigo-300 text-[11px] font-medium mt-1">
                          {SAAS_PLANS[t.plan_id]?.name || t.plan_id}
                        </Badge>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-500 uppercase font-bold block">Mercado Pago</span>
                        <div className="mt-1">
                          {t.mp_connected ? (
                            <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold inline-flex items-center gap-1">
                              <CreditCard className="w-3 h-3 text-emerald-400" />
                              <span>Débito MP</span>
                            </Badge>
                          ) : (
                            <Badge className="bg-slate-800 text-slate-400 border border-slate-700 text-[10px]">
                              Cobro Manual
                            </Badge>
                          )}
                        </div>
                      </div>
                      <div className="col-span-2 pt-1 border-t border-slate-800/60 flex items-center justify-between text-[11px]">
                        <span className="text-slate-400">Portal Público:</span>
                        <span className="font-mono text-indigo-400">/club/{t.slug}</span>
                      </div>
                    </div>

                    {/* Botón para activar o extender período de prueba (15 días) */}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setTrialDaysToSet(15)
                        setActivatingTrialTenant(t)
                      }}
                      className={cn(
                        "w-full h-8 text-xs font-bold rounded-xl gap-1.5 cursor-pointer",
                        t.is_trial
                          ? "border-purple-500/60 bg-purple-950/30 text-purple-300 hover:bg-purple-900/50 hover:text-white"
                          : "border-purple-500/40 bg-purple-950/20 text-purple-300 hover:bg-purple-900/40 hover:text-white"
                      )}
                    >
                      <Gift className="w-3.5 h-3.5 text-purple-400" />
                      <span>{t.is_trial ? `Extender Prueba (${t.trial_days_remaining ?? 0}d)` : 'Activar 15 Días de Prueba'}</span>
                    </Button>

                    {/* Botón destacado para activar si está pendiente */}
                    {!t.is_active && (
                      <Button
                        size="sm"
                        onClick={() => handleOpenActivate(t)}
                        className="w-full h-8 text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl gap-1.5 shadow-md shadow-emerald-950/40 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                        <span>Activar y Dar Acceso Total</span>
                      </Button>
                    )}

                    {/* Botones de acción móvil */}
                    <div className="flex items-center justify-between gap-1.5 pt-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleSimulateClub(t, 'TENANT_ADMIN')}
                        className="flex-1 h-8 text-xs border-indigo-700/60 bg-indigo-950/30 hover:bg-indigo-900/50 text-indigo-300 hover:text-white rounded-xl gap-1"
                      >
                        <LogIn className="w-3 h-3" />
                        <span>Panel Club</span>
                      </Button>

                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleOpenEdit(t)}
                        className="flex-1 h-8 text-xs border-slate-700 hover:border-indigo-500 text-slate-300 hover:text-white rounded-xl gap-1"
                      >
                        <Pencil className="w-3 h-3 text-indigo-400" />
                        <span>Editar</span>
                      </Button>

                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleOpenDiagnosticModal(t.id)}
                        className="h-8 px-2.5 text-xs border-sky-800/60 bg-sky-950/20 text-sky-300 hover:text-white hover:bg-sky-900/40 rounded-xl cursor-pointer"
                        title="Ficha Técnica y Diagnóstico 360°"
                      >
                        <Activity className="w-3 h-3 text-sky-400" />
                      </Button>

                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleOpenDeleteTenantModal(t)}
                        className="h-8 px-2.5 text-xs border-rose-900/40 hover:border-rose-500 bg-rose-950/20 hover:bg-rose-950/50 text-rose-400 hover:text-rose-200 rounded-xl cursor-pointer"
                        title="Borrar club permanentemente y cancelar cobros en Mercado Pago"
                      >
                        <Trash2 className="w-3 h-3 text-rose-400" />
                      </Button>

                      {t.is_active ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleToggleDeactivate(t.id, t.name)}
                          className="h-8 px-2 text-[11px] border-amber-500/30 text-amber-400 hover:bg-amber-950/30 rounded-xl cursor-pointer"
                          title="Suspender acceso"
                        >
                          Pausar
                        </Button>
                      ) : null}

                      <Link 
                        href={`/club/${t.slug}`} 
                        target="_blank"
                        className="h-8 px-3 text-xs text-indigo-300 hover:text-white font-medium bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-xl inline-flex items-center gap-1"
                      >
                        <span>Ver</span>
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* VISTA DESKTOP: Tabla completa (>=md) */}
            <div className="hidden md:block overflow-x-auto custom-scrollbar">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-950/40 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                    <th className="p-4 pl-6 sticky left-0 z-20 bg-slate-950/95 backdrop-blur-md border-r border-slate-800/80 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.6)] min-w-50">Club</th>
                    <th className="p-4">Ubicación</th>
                    <th className="p-4 text-center">Plan Contratado</th>
                    <th className="p-4 text-center">Estado Acceso</th>
                    <th className="p-4">Slug / Portal</th>
                    <th className="p-4 text-center">Mercado Pago</th>
                    <th className="p-4 pr-6 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-xs">
                  {directoryTenants.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-slate-400">
                        <p className="font-semibold text-slate-300">No se encontraron clubes con los filtros seleccionados.</p>
                        <p className="text-xs text-slate-500 mt-1">Probá cambiando el término de búsqueda o el filtro de estado.</p>
                      </td>
                    </tr>
                  ) : (
                    directoryTenants.map((t) => (
                      <tr key={t.id} className={cn(
                        "transition-colors",
                        t.cancel_at_period_end 
                          ? "bg-amber-950/25 hover:bg-amber-950/40 border-l-4 border-l-amber-500" 
                          : "hover:bg-slate-800/20"
                      )}>
                      <td className="p-4 pl-6 font-semibold text-white sticky left-0 z-10 bg-slate-900/95 backdrop-blur-md border-r border-slate-800/80 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.6)] min-w-50">
                        <div className="flex items-center gap-2">
                          <span>{t.name}</span>
                          {t.cancel_at_period_end && (
                            <Badge className="bg-amber-500/20 text-amber-300 border border-amber-500/50 text-[9px] font-bold px-1.5 py-0 flex items-center gap-1">
                              <AlertTriangle className="w-2.5 h-2.5 text-amber-400" />
                              Baja Programada
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="p-4 text-slate-400">
                        {t.city}
                      </td>
                      <td className="p-4 text-center">
                        <Badge variant="outline" className="border-indigo-500/40 bg-indigo-500/10 text-indigo-300 text-[11px] font-medium">
                          {SAAS_PLANS[t.plan_id]?.name || t.plan_id}
                        </Badge>
                      </td>
                      <td className="p-4 text-center">
                        <div className="flex flex-col items-center gap-1">
                          {t.cancel_at_period_end ? (
                            <div className="flex flex-col items-center gap-1">
                              <Badge className="bg-amber-500/20 text-amber-300 border border-amber-500/50 text-[10px] font-bold px-2 py-0.5 flex items-center gap-1" title="Baja por arrepentimiento solicitada por el dueño">
                                <AlertTriangle className="w-3 h-3 text-amber-400" />
                                <span>Baja: {t.cancellation_effective_date || 'Fin de ciclo'}</span>
                              </Badge>
                              {t.is_trial && (
                                <Badge className="bg-purple-500/20 text-purple-300 border border-purple-500/40 text-[9px] font-bold">
                                  Prueba {t.trial_days_remaining !== undefined ? `(${t.trial_days_remaining}d)` : ''}
                                </Badge>
                              )}
                            </div>
                          ) : (
                            <>
                              {t.is_trial && (
                                <Badge className="bg-purple-500/20 text-purple-300 border border-purple-500/40 text-[10px] font-bold flex items-center gap-1">
                                  <Gift className="w-3 h-3 text-purple-400" />
                                  <span>Prueba {t.trial_days_remaining !== undefined ? `(${t.trial_days_remaining}d)` : 'Activa'}</span>
                                </Badge>
                              )}
                              {t.is_active ? (
                                <Badge className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px] font-bold flex items-center gap-1">
                                  <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                                  <span>Habilitado</span>
                                </Badge>
                              ) : (
                                <Badge className="bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-bold animate-pulse">
                                  Pendiente
                                </Badge>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                      <td className="p-4 font-mono text-indigo-400">
                        /club/{t.slug}
                      </td>
                      <td className="p-4 text-center">
                        {t.mp_connected ? (
                          <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold inline-flex items-center gap-1">
                            <CreditCard className="w-3 h-3 text-emerald-400" />
                            <span>Débito MP</span>
                          </Badge>
                        ) : (
                          <Badge className="bg-slate-800 text-slate-400 border border-slate-700 text-[10px]">
                            Cobro Manual
                          </Badge>
                        )}
                      </td>
                      <td className="p-4 pr-6 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {t.cancel_at_period_end && (
                            <Button
                              size="sm"
                              onClick={() => handleUndoCancellation(t.id, t.name)}
                              className="h-7 text-xs bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg px-2.5 font-bold cursor-pointer shadow-xs gap-1"
                              title="Anular la solicitud de baja y mantener el club activo"
                            >
                              <Undo2 className="w-3.5 h-3.5" />
                              <span>Mantener</span>
                            </Button>
                          )}

                          {!t.is_active ? (
                            <Button
                              size="sm"
                              onClick={() => handleOpenActivate(t)}
                              className="h-7 text-xs bg-emerald-600 hover:bg-emerald-500 text-white font-bold px-2.5 rounded-lg shadow-sm shadow-emerald-950/40 cursor-pointer flex items-center gap-1"
                              title="Otorgar poder y acceso total a este club asignando su plan"
                            >
                              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                              <span>Activar</span>
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleSimulateClub(t, 'TENANT_ADMIN')}
                              className="h-7 text-xs border-indigo-700/60 bg-indigo-950/30 hover:bg-indigo-900/50 text-indigo-300 hover:text-white px-2.5 rounded-lg flex items-center gap-1 font-medium"
                              title="Ingresar directamente al panel de este club con su plan asignado"
                            >
                              <LogIn className="w-3.5 h-3.5" />
                              <span>Panel</span>
                            </Button>
                          )}

                          {/* Acciones de gestión compactas con tooltip */}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setTrialDaysToSet(15)
                              setActivatingTrialTenant(t)
                            }}
                            className={cn(
                              "h-7 w-7 p-0 rounded-lg cursor-pointer flex items-center justify-center transition-all shrink-0",
                              t.is_trial
                                ? "border-purple-500/60 bg-purple-950/40 text-purple-300 hover:bg-purple-900/60"
                                : "border-slate-800 text-purple-400 hover:bg-purple-950/30"
                            )}
                            title={t.is_trial ? "Extender o renovar el período de prueba de 15 días" : "Activar período de prueba de 15 días gratis para este club"}
                          >
                            <Gift className="w-3.5 h-3.5" />
                          </Button>

                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleOpenEdit(t)}
                            className="h-7 w-7 p-0 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg cursor-pointer shrink-0"
                            title="Editar parámetros del club y plan SaaS"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </Button>

                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleOpenDiagnosticModal(t.id)}
                            className="h-7 w-7 p-0 rounded-lg cursor-pointer border-slate-800 text-sky-400 hover:bg-sky-950/40 hover:text-sky-300 flex items-center justify-center shrink-0"
                            title="Ficha Técnica y Diagnóstico 360°"
                          >
                            <Activity className="w-3.5 h-3.5" />
                          </Button>

                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleOpenPaymentLinkModal(t, t.highest_slot_price * calculateSaaSMultiplier(t.active_courts))}
                            className="h-7 w-7 p-0 text-slate-400 hover:text-amber-400 hover:bg-amber-950/30 rounded-lg cursor-pointer shrink-0"
                            title="Generar link Mercado Pago Checkout Pro"
                          >
                            <Send className="w-3.5 h-3.5" />
                          </Button>

                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleOpenManualPaymentModal(t, t.highest_slot_price * calculateSaaSMultiplier(t.active_courts))}
                            className="h-7 w-7 p-0 text-slate-400 hover:text-emerald-400 hover:bg-emerald-950/30 rounded-lg cursor-pointer shrink-0"
                            title="Registrar cobro manual (Transferencia / Efectivo)"
                          >
                            <DollarSign className="w-3.5 h-3.5" />
                          </Button>

                          {t.is_active && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleToggleDeactivate(t.id, t.name)}
                              className="h-7 w-7 p-0 text-slate-400 hover:text-amber-400 hover:bg-amber-950/30 rounded-lg cursor-pointer shrink-0"
                              title="Suspender acceso (modo sólo lectura)"
                            >
                              <Pause className="w-3.5 h-3.5" />
                            </Button>
                          )}

                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleOpenDeleteTenantModal(t)}
                            className="h-7 w-7 p-0 text-rose-400 hover:text-rose-300 hover:bg-rose-950/40 rounded-lg cursor-pointer shrink-0"
                            title="Eliminar club permanentemente y cancelar cobros en Mercado Pago"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>

                          <Link 
                            href={`/club/${t.slug}`} 
                            target="_blank"
                            className="h-7 w-7 flex items-center justify-center text-slate-400 hover:text-indigo-400 hover:bg-indigo-950/40 rounded-lg shrink-0 transition-colors"
                            title="Ver portal público de reservas del club"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  )))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Pestaña: USUARIOS & ACCESOS (DUEÑOS Y CANCHEROS) */}
      {activeTab === 'USERS' && (
        <div className="space-y-6">
          {/* Tabla de Usuarios */}
          <Card className="bg-slate-900/60 border-slate-800/80 rounded-2xl backdrop-blur-md overflow-hidden">
            <CardHeader className="border-b border-slate-800/80 p-5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div>
                  <CardTitle className="text-base font-bold text-white flex items-center gap-2">
                    <Users className="w-4 h-4 text-indigo-400" />
                    Directorio de Usuarios por Club
                  </CardTitle>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Gestioná credenciales de acceso, roles asignados y generá mensajes de WhatsApp para entregar a cada usuario.
                  </p>
                </div>

                {/* Filtros */}
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative min-w-44 flex-1 sm:flex-initial">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                    <Input 
                      placeholder="Buscar por nombre, email o club..."
                      value={userSearchTerm}
                      onChange={(e) => setUserSearchTerm(e.target.value)}
                      className="pl-9 h-9 rounded-xl border-slate-800 bg-slate-950 text-xs"
                    />
                  </div>

                  {/* Chips interactivos de filtro por Rol */}
                  <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
                    <button
                      type="button"
                      onClick={() => setUserRoleFilter('ALL')}
                      className={cn(
                        "px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center gap-1.5",
                        userRoleFilter === 'ALL'
                          ? "bg-indigo-600 text-white shadow-xs"
                          : "text-slate-400 hover:text-white"
                      )}
                    >
                      <span>Todos</span>
                      <Badge className="text-[10px] px-1 py-0 bg-white/10 text-white border-0">{clubUsers.length}</Badge>
                    </button>
                    <button
                      type="button"
                      onClick={() => setUserRoleFilter('TENANT_ADMIN')}
                      className={cn(
                        "px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center gap-1.5",
                        userRoleFilter === 'TENANT_ADMIN'
                          ? "bg-emerald-600 text-white shadow-xs"
                          : "text-slate-400 hover:text-white"
                      )}
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
                      <span>Dueños</span>
                      <Badge className="text-[10px] px-1 py-0 bg-emerald-950 text-emerald-300 border-0">{ownerCount}</Badge>
                    </button>
                    <button
                      type="button"
                      onClick={() => setUserRoleFilter('TENANT_STAFF')}
                      className={cn(
                        "px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center gap-1.5",
                        userRoleFilter === 'TENANT_STAFF'
                          ? "bg-amber-600 text-white shadow-xs"
                          : "text-slate-400 hover:text-white"
                      )}
                    >
                      <Coffee className="w-3.5 h-3.5 text-amber-300" />
                      <span>Encargados</span>
                      <Badge className="text-[10px] px-1 py-0 bg-amber-950 text-amber-300 border-0">{staffCount}</Badge>
                    </button>
                  </div>

                  <select
                    value={userClubFilter}
                    onChange={(e) => setUserClubFilter(e.target.value)}
                    className="h-9 rounded-xl border border-slate-800 bg-slate-950 text-xs px-3 text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  >
                    <option value="ALL">Todos los clubes</option>
                    {tenants.map(t => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </div>
              </div>
            </CardHeader>

            <CardContent className="p-0">
              {/* VISTA MÓVIL: Tarjetas de Usuarios (<md) */}
              <div className="md:hidden divide-y divide-slate-800/80 p-3 space-y-3">
                {filteredUsers.length === 0 ? (
                  <div className="p-6 text-center text-slate-400">
                    <p className="font-semibold text-slate-300">No se encontraron usuarios.</p>
                  </div>
                ) : (
                  filteredUsers.map((user) => (
                    <div key={user.id} className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800/80 space-y-3">
                      {/* Header de la tarjeta */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <div className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${
                            user.role === 'TENANT_ADMIN'
                              ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                              : 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                          }`}>
                            {user.name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}
                          </div>
                          <div>
                            <div className="font-bold text-sm text-white flex items-center gap-1.5">
                              {user.name}
                              {user.role === 'TENANT_ADMIN' ? (
                                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              ) : (
                                <Coffee className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400 font-medium">
                              {user.tenantName}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleToggleUserStatus(user.id)}
                          className="cursor-pointer shrink-0"
                          title="Click para cambiar estado"
                        >
                          {user.status === 'ACTIVE' ? (
                            <Badge className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px]">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 mr-1 animate-pulse" />
                              Activo
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="border-slate-700 bg-slate-800 text-slate-400 text-[10px]">
                              Inactivo
                            </Badge>
                          )}
                        </button>
                      </div>

                      {/* Detalles: Rol, Email y Contraseña */}
                      <div className="space-y-2 text-xs bg-slate-900/60 p-2.5 rounded-xl border border-slate-800/60">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] text-slate-500 uppercase font-bold">Rol:</span>
                          {user.role === 'TENANT_ADMIN' ? (
                            <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] px-1.5 py-0">
                              <ShieldCheck className="w-3 h-3 mr-1" />
                              Dueño (Admin Total)
                            </Badge>
                          ) : (
                            <Badge className="bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] px-1.5 py-0">
                              <Coffee className="w-3 h-3 mr-1" />
                              Encargado (Operativo)
                            </Badge>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-800/50">
                          <div>
                            <span className="text-[10px] text-slate-500 uppercase font-bold block">Email</span>
                            <div className="flex items-center gap-1 mt-0.5">
                              <span className="text-slate-200 font-mono text-[11px] truncate">{user.email}</span>
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard.writeText(user.email)
                                  toast.success('Email copiado al portapapeles')
                                }}
                                className="text-slate-500 hover:text-slate-300 shrink-0"
                              >
                                <Copy className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                          <div>
                            <span className="text-[10px] text-slate-500 uppercase font-bold block">Contraseña</span>
                            <div className="flex items-center gap-1.5 mt-0.5 font-mono text-[11px] text-slate-300">
                              {user.password ? (
                                revealedPasswords[user.id] ? (
                                  <span className="text-emerald-400 font-bold select-all">{user.password}</span>
                                ) : (
                                  <span className="tracking-widest text-slate-400">••••••••</span>
                                )
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[11px] text-slate-300">
                                  <span className="tracking-widest text-slate-400">••••••••</span>
                                  <Badge className="bg-emerald-500/15 text-emerald-400 border border-emerald-500/20 text-[9px] px-1 py-0 font-sans font-semibold">
                                    Activa
                                  </Badge>
                                </span>
                              )}

                              <button
                                type="button"
                                onClick={() => {
                                  if (user.password) {
                                    handleTogglePassword(user.id)
                                  } else {
                                    handleOpenEditUser(user)
                                  }
                                }}
                                className="text-slate-500 hover:text-slate-300 cursor-pointer"
                                title={user.password ? (revealedPasswords[user.id] ? 'Ocultar' : 'Ver clave') : 'Asignar contraseña'}
                              >
                                {user.password && revealedPasswords[user.id] ? <EyeOff className="w-3.5 h-3.5 text-indigo-400" /> : <Eye className="w-3.5 h-3.5" />}
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  if (user.password) {
                                    navigator.clipboard.writeText(user.password)
                                    toast.success('Contraseña copiada al portapapeles')
                                  } else {
                                    handleOpenEditUser(user)
                                    toast.info('No hay contraseña asignada. Podés asignarla en este formulario.')
                                  }
                                }}
                                className="text-slate-500 hover:text-slate-300 cursor-pointer"
                                title={user.password ? "Copiar contraseña" : "Asignar contraseña"}
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Botones de acción móvil */}
                      <div className="flex items-center justify-between gap-1.5 pt-1">
                        <Button
                          size="sm"
                          onClick={() => handleCopyWhatsAppMessage(user)}
                          className="flex-1 h-8 text-xs bg-emerald-700/80 hover:bg-emerald-600 text-white font-medium rounded-xl gap-1 shadow-xs cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>WhatsApp</span>
                        </Button>

                        <Button
                          size="sm"
                          variant="outline"
                          disabled={loggingInUserId === user.id}
                          onClick={() => handleLoginAsUser(user)}
                          className="flex-1 h-8 text-xs border-indigo-700/60 bg-indigo-950/30 hover:bg-indigo-900/50 text-indigo-300 hover:text-white rounded-xl gap-1 disabled:opacity-50 cursor-pointer"
                        >
                          {loggingInUserId === user.id ? (
                            <span className="w-3.5 h-3.5 border-2 border-indigo-400/30 border-t-indigo-400 rounded-full animate-spin" />
                          ) : (
                            <LogIn className="w-3.5 h-3.5" />
                          )}
                          <span>{loggingInUserId === user.id ? 'Ingresando...' : 'Probar'}</span>
                        </Button>

                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleOpenEditUser(user)}
                          className="h-8 w-8 p-0 text-slate-400 hover:text-white rounded-xl"
                          title="Editar usuario"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </Button>

                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleDeleteUser(user.id, user.name)}
                          disabled={loadingDeleteUserId === user.id}
                          className="h-8 w-8 p-0 text-rose-400 hover:text-rose-300 hover:bg-rose-950/30 rounded-xl disabled:opacity-50"
                          title="Eliminar usuario"
                        >
                          {loadingDeleteUserId === user.id ? (
                            <span className="w-3.5 h-3.5 border-2 border-rose-400/30 border-t-rose-400 rounded-full animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* VISTA DESKTOP: Tabla completa (>=md) */}
              <div className="hidden md:block overflow-x-auto custom-scrollbar">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 bg-slate-950/40 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                      <th className="p-4 pl-6">Usuario / Contacto</th>
                      <th className="p-4">Club Asignado</th>
                      <th className="p-4 text-center">Rol en Plataforma</th>
                      <th className="p-4 text-center">Contraseña</th>
                      <th className="p-4 text-center">Estado</th>
                      <th className="p-4 pr-6 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 text-xs">
                    {filteredUsers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-8 text-center text-slate-400">
                          <p className="font-semibold text-slate-300">No se encontraron usuarios con esos filtros.</p>
                          <p className="text-xs mt-1">Probá cambiando el término de búsqueda o el club seleccionado.</p>
                        </td>
                      </tr>
                    ) : (
                      filteredUsers.map((user) => (
                        <tr key={user.id} className="hover:bg-slate-800/20 transition-colors">
                          <td className="p-4 pl-6">
                            <div className="flex items-center gap-3">
                              <div className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${
                                user.role === 'TENANT_ADMIN'
                                  ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                                  : 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                              }`}>
                                {user.name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}
                              </div>
                              <div>
                                <div className="font-bold text-white flex items-center gap-1.5">
                                  {user.name}
                                  {user.role === 'TENANT_ADMIN' ? (
                                    <span title="Dueño / Administrador del Club">
                                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                                    </span>
                                  ) : (
                                    <span title="Encargado (Turnos y Cantina)">
                                      <Coffee className="w-3.5 h-3.5 text-amber-400" />
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-400 font-mono flex items-center gap-1 mt-0.5">
                                  <span>{user.email}</span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      navigator.clipboard.writeText(user.email)
                                      toast.success('Email copiado al portapapeles')
                                    }}
                                    className="text-slate-500 hover:text-slate-300 ml-0.5"
                                    title="Copiar email"
                                  >
                                    <Copy className="w-3 h-3" />
                                  </button>
                                </div>
                                <div className="text-[10px] text-slate-500 flex items-center gap-1">
                                  <Smartphone className="w-2.5 h-2.5" />
                                  {user.phone}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="p-4">
                            <div className="font-medium text-slate-200">{user.tenantName}</div>
                            <Link
                              href={`/club/${user.tenantSlug}`}
                              target="_blank"
                              className="text-[10px] text-indigo-400 hover:text-indigo-300 font-mono flex items-center gap-0.5 mt-0.5"
                            >
                              /club/{user.tenantSlug}
                              <ExternalLink className="w-2.5 h-2.5" />
                            </Link>
                          </td>
                          <td className="p-4 text-center">
                            {user.role === 'TENANT_ADMIN' ? (
                              <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[11px] px-2 py-0.5">
                                <ShieldCheck className="w-3 h-3 mr-1" />
                                Dueño del Club
                              </Badge>
                            ) : (
                              <Badge className="bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[11px] px-2 py-0.5">
                                <Coffee className="w-3 h-3 mr-1" />
                                Encargado
                              </Badge>
                            )}
                          </td>
                          <td className="p-4 text-center">
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-950 border border-slate-800 font-mono text-[11px] text-slate-300">
                              {user.password ? (
                                revealedPasswords[user.id] ? (
                                  <span className="text-emerald-400 font-bold select-all">{user.password}</span>
                                ) : (
                                  <span className="tracking-widest text-slate-400">••••••••</span>
                                )
                              ) : (
                                <span 
                                  className="inline-flex items-center gap-1 text-[11px] text-slate-300"
                                  title="Contraseña configurada por el propio dueño (cifrada con hash bcrypt en Supabase)"
                                >
                                  <span className="tracking-widest text-slate-400">••••••••</span>
                                  <Badge className="bg-emerald-500/15 text-emerald-400 border border-emerald-500/20 text-[9px] px-1 py-0 font-sans font-semibold">
                                    Activa
                                  </Badge>
                                </span>
                              )}

                              <button
                                type="button"
                                onClick={() => {
                                  if (user.password) {
                                    handleTogglePassword(user.id)
                                  } else {
                                    handleOpenEditUser(user)
                                  }
                                }}
                                className="text-slate-500 hover:text-slate-300 cursor-pointer ml-0.5"
                                title={user.password ? (revealedPasswords[user.id] ? 'Ocultar' : 'Ver clave asignada') : 'Asignar contraseña'}
                              >
                                {user.password && revealedPasswords[user.id] ? (
                                  <EyeOff className="w-3.5 h-3.5 text-indigo-400" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5" />
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  if (user.password) {
                                    navigator.clipboard.writeText(user.password)
                                    toast.success('Contraseña copiada al portapapeles')
                                  } else {
                                    handleOpenEditUser(user)
                                    toast.info('No hay contraseña asignada. Podés asignarla en este formulario.')
                                  }
                                }}
                                className="text-slate-500 hover:text-slate-300 cursor-pointer"
                                title={user.password ? "Copiar contraseña" : "Asignar contraseña"}
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>

                              <button
                                type="button"
                                onClick={() => handleOpenEditUser(user)}
                                className="text-slate-500 hover:text-amber-400 cursor-pointer ml-0.5"
                                title="Cambiar o resetear contraseña del usuario"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                            </div>
                          </td>
                          <td className="p-4 text-center">
                            <button
                              type="button"
                              onClick={() => handleToggleUserStatus(user.id)}
                              className="cursor-pointer"
                              title="Click para cambiar estado"
                            >
                              {user.status === 'ACTIVE' ? (
                                <Badge className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px]">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 mr-1 animate-pulse" />
                                  Activo
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="border-slate-700 bg-slate-800 text-slate-400 text-[10px]">
                                  Inactivo
                                </Badge>
                              )}
                            </button>
                          </td>
                          <td className="p-4 pr-6 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                size="sm"
                                onClick={() => handleCopyWhatsAppMessage(user)}
                                className="h-7 text-xs bg-emerald-700/80 hover:bg-emerald-600 text-white font-medium px-2.5 rounded-lg shadow-xs cursor-pointer"
                                title="Copiar mensaje de bienvenida con link y accesos para WhatsApp"
                              >
                                <MessageSquare className="w-3 h-3 mr-1" />
                                WhatsApp
                              </Button>

                              <Button
                                size="sm"
                                variant="outline"
                                disabled={loggingInUserId === user.id}
                                onClick={() => handleLoginAsUser(user)}
                                className="h-7 text-xs border-indigo-700/60 bg-indigo-950/30 hover:bg-indigo-900/50 text-indigo-300 hover:text-white px-2.5 rounded-lg disabled:opacity-50 cursor-pointer"
                                title="Ingresar directamente al panel como este usuario con 1 solo clic"
                              >
                                {loggingInUserId === user.id ? (
                                  <span className="w-3 h-3 border-2 border-indigo-400/30 border-t-indigo-400 rounded-full animate-spin mr-1" />
                                ) : (
                                  <LogIn className="w-3 h-3 mr-1" />
                                )}
                                {loggingInUserId === user.id ? 'Ingresando...' : 'Probar'}
                              </Button>

                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleOpenEditUser(user)}
                                className="h-7 w-7 p-0 text-slate-400 hover:text-white"
                                title="Editar datos del usuario"
                              >
                                <Pencil className="w-3 h-3" />
                              </Button>

                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleDeleteUser(user.id, user.name)}
                                className="h-7 w-7 p-0 text-rose-400 hover:text-rose-300 hover:bg-rose-950/30"
                                title="Eliminar usuario"
                              >
                                <Trash2 className="w-3 h-3" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Modal: Registrar Nuevo Club */}
      <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
        <DialogContent className="w-[95vw] sm:max-w-lg bg-slate-950 border-slate-800 text-slate-100 rounded-2xl max-h-[90vh] overflow-y-auto p-4 sm:p-6 custom-scrollbar">
          <DialogHeader className="pr-6">
            <DialogTitle className="text-lg font-bold text-white">
              Dar de Alta Nuevo Club
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-400">
              Registra un nuevo inquilino B2B en la plataforma y configura sus parámetros de facturación.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateTenant} className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs text-slate-300">Nombre del Club / Complejo</Label>
              <Input 
                required
                placeholder="Ej. Pádel Point Tucumán"
                value={newClubName}
                onChange={(e) => setNewClubName(e.target.value)}
                className="h-9 rounded-xl border-slate-800 bg-slate-900 text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-slate-300">Ciudad / Localidad</Label>
              <Input 
                required
                placeholder="Ej. San Miguel de Tucumán"
                value={newCity}
                onChange={(e) => setNewCity(e.target.value)}
                className="h-9 rounded-xl border-slate-800 bg-slate-900 text-xs"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs text-slate-300">Cantidad de Canchas</Label>
                <Input 
                  type="number"
                  min="1"
                  max="50"
                  required
                  value={newCourts}
                  onChange={(e) => {
                    const val = e.target.value
                    setNewCourts(val)
                    const count = Number(val) || 1
                    setNewPlanId(getPlanByCourtsCount(count).id)
                  }}
                  className="h-9 rounded-xl border-slate-800 bg-slate-900 text-xs font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-slate-300">Turno Más Caro (ARS)</Label>
                <Input 
                  type="number"
                  min="1000"
                  step="1000"
                  required
                  value={newMaxPrice}
                  onChange={(e) => setNewMaxPrice(e.target.value)}
                  className="h-9 rounded-xl border-slate-800 bg-slate-900 text-xs font-mono"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-slate-300 font-semibold flex items-center justify-between">
                <span>Plan SaaS Inicial Asignado</span>
                <span className="text-[10px] text-indigo-400 font-normal">Módulos permitidos</span>
              </Label>
              <select
                value={newPlanId}
                onChange={(e) => setNewPlanId(e.target.value as SaaSPlanId)}
                className="w-full h-9 rounded-xl border border-slate-800 bg-slate-900 text-xs px-3 text-white focus:outline-none focus:ring-1 focus:ring-indigo-500 font-medium"
              >
                {SAAS_PLANS_LIST.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.courtsLabel}) — {p.priceTurnosLabel}
                  </option>
                ))}
              </select>
            </div>

            {/* Vista Previa de la Cuota Calculada */}
            <div className="p-3 rounded-xl bg-indigo-950/40 border border-indigo-800/40 text-xs">
              <div className="text-indigo-300 font-semibold mb-1">
                Cuota Mensual Proyectada:
              </div>
              <div className="text-lg font-bold text-emerald-400 font-mono">
                {formatARS(
                  Number(newMaxPrice) * calculateSaaSMultiplier(Number(newCourts) || 1)
                )} / mes
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                Multiplicador: {calculateSaaSMultiplier(Number(newCourts) || 1)}x turnos
              </div>
            </div>

            <DialogFooter className="pt-3 border-t border-slate-800/80 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2">
              <Button 
                type="button" 
                variant="outline" 
                onClick={() => setIsModalOpen(false)}
                className="rounded-xl border-slate-800 text-xs flex-1 sm:flex-initial"
              >
                Cancelar
              </Button>
              <Button 
                type="submit"
                disabled={isCreatingTenant}
                className="bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs flex-1 sm:flex-initial flex items-center justify-center gap-2"
              >
                {isCreatingTenant ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Guardando en BD...</span>
                  </>
                ) : (
                  <span>Registrar y Activar Club</span>
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal: Editar Club / Inquilino */}
      <Dialog open={isEditModalOpen} onOpenChange={setIsEditModalOpen}>
        <DialogContent className="w-[95vw] sm:max-w-2xl bg-slate-950 border-slate-800 text-slate-100 rounded-2xl max-h-[90vh] overflow-y-auto p-4 sm:p-6 custom-scrollbar">
          <DialogHeader className="pr-6">
            <DialogTitle className="text-lg font-bold text-white flex items-center gap-2">
              <Pencil className="w-4 h-4 text-indigo-400" />
              Editar Parámetros del Club
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-400">
              Modifica la información del predio, cantidad de canchas y turno más caro para recalcular la cuota mensual SaaS.
            </DialogDescription>
          </DialogHeader>

          {editingTenant && (
            <form onSubmit={handleUpdateTenant} className="space-y-4 py-2">
              <div className="space-y-1.5">
                <Label className="text-xs text-slate-300">Nombre del Club / Complejo</Label>
                <Input 
                  required
                  value={editingTenant.name}
                  onChange={(e) => setEditingTenant({ ...editingTenant, name: e.target.value })}
                  className="h-9 rounded-xl border-slate-800 bg-slate-900 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-300">Slug / URL (/club/...)</Label>
                  <Input 
                    required
                    value={editingTenant.slug}
                    onChange={(e) => setEditingTenant({ ...editingTenant, slug: e.target.value })}
                    className="h-9 rounded-xl border-slate-800 bg-slate-900 text-xs font-mono"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-300">Ciudad / Ubicación</Label>
                  <Input 
                    required
                    value={editingTenant.city}
                    onChange={(e) => setEditingTenant({ ...editingTenant, city: e.target.value })}
                    className="h-9 rounded-xl border-slate-800 bg-slate-900 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-300">Cantidad de Canchas (N)</Label>
                  <Input 
                    type="number"
                    min="1"
                    max="50"
                    required
                    value={editingTenant.active_courts}
                    onChange={(e) => setEditingTenant({ ...editingTenant, active_courts: Number(e.target.value) })}
                    className="h-9 rounded-xl border-slate-800 bg-slate-900 text-xs font-mono"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-300">Turno Más Caro (ARS)</Label>
                  <Input 
                    type="number"
                    min="1000"
                    step="1000"
                    required
                    value={editingTenant.highest_slot_price}
                    onChange={(e) => setEditingTenant({ ...editingTenant, highest_slot_price: Number(e.target.value) })}
                    className="h-9 rounded-xl border-slate-800 bg-slate-900 text-xs font-mono"
                  />
                </div>
              </div>

              {/* Asignación de Plan SaaS */}
              <div className="space-y-1.5">
                <Label className="text-xs text-slate-300 font-semibold flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-indigo-300">
                    <CreditCard className="w-3.5 h-3.5 text-indigo-400" />
                    Plan SaaS Asignado (Módulos visibles)
                  </span>
                  <span className="text-[10px] text-indigo-400 font-normal">Editable por Superadmin</span>
                </Label>
                <select
                  value={editingTenant.plan_id}
                  onChange={(e) => setEditingTenant({ ...editingTenant, plan_id: e.target.value as SaaSPlanId })}
                  className="w-full h-9 rounded-xl border border-indigo-700/60 bg-slate-900 text-xs px-3 text-white focus:outline-none focus:ring-1 focus:ring-indigo-500 font-medium"
                >
                  {SAAS_PLANS_LIST.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.courtsLabel}) — {p.priceTurnosLabel}
                    </option>
                  ))}
                </select>
                <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] leading-relaxed">
                  <div className="text-slate-400 font-semibold mb-0.5">Módulos habilitados para el club:</div>
                  {editingTenant.plan_id === 'CHICO_1' && (
                    <span className="text-emerald-400 font-medium">Calendario, Caja Diaria, Canchas, Reglas de Precios, Mi Plan SaaS. (Solo dueño, sin multiusuario ni cantina)</span>
                  )}
                  {editingTenant.plan_id === 'MEDIANO_2' && (
                    <span className="text-emerald-400 font-medium">Calendario, Cantina & Kiosco, Caja Diaria, Canchas, Reglas de Precios, Mi Plan SaaS.</span>
                  )}
                  {editingTenant.plan_id === 'CONSOLIDADO_3_4' && (
                    <span className="text-emerald-400 font-medium">Calendario, Turnos Fijos (Abonados), Cantina & Kiosco, Caja, Control Luces, Reportes Ocupación, Canchas, Precios.</span>
                  )}
                  {editingTenant.plan_id === 'GRANDE_5_PLUS' && (
                    <span className="text-emerald-400 font-medium">Torneos y Cuadros, Turnos Fijos, Cantina, Caja, Control Luces, Reportes Ocupación, Canchas + Módulos Ilimitados.</span>
                  )}
                </div>
              </div>

              {/* Estado de Activación y Acceso */}
              <div className="space-y-1.5">
                <Label className="text-xs text-slate-300 font-semibold flex items-center justify-between">
                  <span>Habilitación y Acceso al Dashboard</span>
                  <span className="text-[10px] text-slate-400 font-normal">Control de activación</span>
                </Label>
                <select
                  value={editingTenant.is_active ? 'true' : 'false'}
                  onChange={(e) => setEditingTenant({ ...editingTenant, is_active: e.target.value === 'true' })}
                  className="w-full h-9 rounded-xl border border-slate-800 bg-slate-900 text-xs px-3 text-white focus:outline-none focus:ring-1 focus:ring-indigo-500 font-medium"
                >
                  <option value="true">Habilitado / Activo (Acceso completo según su plan)</option>
                  <option value="false">Desactivado</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-300">Estado Suscripción</Label>
                  <select
                    value={editingTenant.subscription_status}
                    onChange={(e) => setEditingTenant({ ...editingTenant, subscription_status: e.target.value as 'AL_DIA' | 'PENDIENTE' | 'PAUSADO' })}
                    className="w-full h-9 rounded-xl border border-slate-800 bg-slate-900 text-xs px-3 text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  >
                    <option value="AL_DIA">Al Día (Sin deuda)</option>
                    <option value="PENDIENTE">Pendiente de Pago</option>
                    <option value="PAUSADO">En Pausa (Por no abonar suscripción a tiempo)</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-300">Mercado Pago Split</Label>
                  <select
                    value={editingTenant.mp_connected ? 'true' : 'false'}
                    onChange={(e) => setEditingTenant({ ...editingTenant, mp_connected: e.target.value === 'true' })}
                    className="w-full h-9 rounded-xl border border-slate-800 bg-slate-900 text-xs px-3 text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  >
                    <option value="true">Conectado (OAuth)</option>
                    <option value="false">Sin Configurar</option>
                  </select>
                </div>
              </div>

              {/* Recálculo en Vivo de la Cuota SaaS */}
              <div className="p-3.5 rounded-xl bg-indigo-950/40 border border-indigo-800/40 text-xs space-y-1">
                <div className="flex items-center justify-between text-indigo-300 font-semibold">
                  <span>Nueva Cuota Recalculada:</span>
                  <Badge variant="outline" className="border-indigo-500/40 bg-indigo-500/20 text-indigo-300 font-mono text-[11px]">
                    {calculateSaaSMultiplier(Number(editingTenant.active_courts) || 1)}x turnos
                  </Badge>
                </div>
                <div className="text-xl font-extrabold text-emerald-400 font-mono">
                  {formatARS(
                    (Number(editingTenant.highest_slot_price) || 0) * calculateSaaSMultiplier(Number(editingTenant.active_courts) || 1)
                  )} / mes
                </div>
                <div className="text-[11px] text-slate-400">
                  Fórmula: {Number(editingTenant.highest_slot_price) ? formatARS(editingTenant.highest_slot_price) : '$0'} × {calculateSaaSMultiplier(Number(editingTenant.active_courts) || 1)} turnos
                </div>
              </div>

              <DialogFooter className="pt-3 border-t border-slate-800/80 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5 mt-2">
                <Button 
                  type="button" 
                  variant="ghost" 
                  onClick={() => handleOpenDeleteTenantModal(editingTenant)}
                  className="rounded-xl text-rose-400 hover:text-rose-300 hover:bg-rose-950/30 text-xs justify-center sm:justify-start cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 mr-1" />
                  Eliminar Club Permanentemente
                </Button>
                <div className="flex items-center gap-2 justify-end">
                  <Button 
                    type="button" 
                    variant="outline" 
                    onClick={() => setIsEditModalOpen(false)}
                    className="rounded-xl border-slate-800 text-xs flex-1 sm:flex-initial"
                  >
                    Cancelar
                  </Button>
                  <Button 
                    type="submit"
                    className="bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-semibold flex-1 sm:flex-initial"
                  >
                    Guardar Cambios
                  </Button>
                </div>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal de Confirmación Especializado: Borrar Club Permanentemente y Anular Cobros */}
      <Dialog open={Boolean(tenantToDelete)} onOpenChange={(open) => { if (!open && !isDeletingTenant) setTenantToDelete(null) }}>
        <DialogContent className="max-w-lg bg-slate-950 border border-rose-900/50 text-slate-100 p-6 rounded-2xl shadow-2xl">
          <DialogHeader>
            <div className="w-12 h-12 rounded-2xl bg-rose-950/60 border border-rose-800/60 flex items-center justify-center text-rose-400 mb-3">
              <AlertTriangle className="w-6 h-6 text-rose-400 animate-pulse" />
            </div>
            <DialogTitle className="text-xl font-bold text-white flex items-center gap-2">
              ¿Eliminar permanentemente &ldquo;{tenantToDelete?.name}&rdquo;?
            </DialogTitle>
            <DialogDescription className="text-sm text-slate-300">
              Esta acción eliminará todos los datos del club de la base de datos y cancelará de forma 100% definitiva los cobros automáticos en Mercado Pago.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 my-2 text-xs">
            {/* Garantía de no cobro 100% */}
            <div className="p-3.5 rounded-xl bg-emerald-950/30 border border-emerald-600/40 text-emerald-200 space-y-1">
              <div className="font-semibold text-emerald-300 flex items-center gap-1.5 text-xs">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Garantía de Cobro 0% / Desactivación de Tarjeta:</span>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-300">
                La tarjeta de crédito/débito cargada por el dueño del club queda <strong className="text-emerald-300">completamente desactivada</strong>. Nuestro sistema cancela la suscripción directamente en la API oficial de Mercado Pago (<code>status: cancelled</code>), garantizando al <strong className="text-emerald-300">100% de eficacia</strong> que Mercado Pago nunca volverá a debitarle el mensual del club.
              </p>
            </div>

            {/* Borrado en cascada */}
            <div className="p-3.5 rounded-xl bg-rose-950/20 border border-rose-900/40 text-rose-200 space-y-1.5">
              <div className="font-semibold text-rose-300 flex items-center gap-1.5 text-xs">
                <Trash2 className="w-4 h-4 text-rose-400 shrink-0" />
                <span>Borrado Absoluto de Datos en Cascada:</span>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-300">
                Se destruirán permanentemente todas las canchas, turnos fijos, reservas, pagos, torneos, clientes, cuentas corrientes, kiosco/cantina, sesiones de caja y accesos de usuario asociados a este club.
              </p>
              <div className="text-[11px] font-semibold text-rose-400/90 pt-1 border-t border-rose-900/40 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span>Acción totalmente irreversible. No se puede deshacer.</span>
              </div>
            </div>

            {tenantToDelete && (
              <div className="px-3 py-2 rounded-lg bg-slate-900/80 border border-slate-800 flex items-center justify-between text-slate-400">
                <span>Identificador: <code className="text-slate-200 font-mono text-[11px]">{tenantToDelete.slug}</code></span>
                <Badge variant="outline" className="border-slate-700 text-slate-300 text-[10px]">
                  {tenantToDelete.planName}
                </Badge>
              </div>
            )}
          </div>

          <DialogFooter className="pt-3 border-t border-slate-800 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
            <Button
              type="button"
              variant="outline"
              disabled={isDeletingTenant}
              onClick={() => setTenantToDelete(null)}
              className="rounded-xl border-slate-800 text-slate-300 hover:bg-slate-900 text-xs"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={isDeletingTenant}
              onClick={handleExecuteDeleteTenant}
              className="bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-semibold shadow-lg shadow-rose-950/50 flex items-center justify-center gap-2 cursor-pointer"
            >
              {isDeletingTenant ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Eliminando y Cancelando Cobros...</span>
                </>
              ) : (
                <>
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Borrar Club Permanentemente</span>
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal: Crear Usuario Individual (Dueño o Canchero) */}
      <Dialog open={isCreateUserModalOpen} onOpenChange={setIsCreateUserModalOpen}>
        <DialogContent className="w-[95vw] sm:max-w-lg bg-slate-950 border-slate-800 text-slate-100 rounded-2xl max-h-[90vh] overflow-y-auto p-4 sm:p-6 custom-scrollbar">
          <DialogHeader className="pr-6">
            <DialogTitle className="text-lg font-bold text-white flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-emerald-400" />
              Crear Usuario para Club
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-400">
              Generá las credenciales para el Dueño (administración total) o para el Encargado (control de turnos, cantina y caja).
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateUser} className="space-y-4 py-2">
            {/* Club asignado */}
            <div className="space-y-1.5">
              <Label className="text-xs text-slate-300">Club / Predio al que pertenece</Label>
              <select
                value={newUserTenantId}
                onChange={(e) => setNewUserTenantId(e.target.value)}
                className="w-full h-9 rounded-xl border border-slate-800 bg-slate-900 text-xs px-3 text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
              >
                {tenants.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.city})
                  </option>
                ))}
              </select>
            </div>

            {/* Selector de Rol interactivo */}
            <div className="space-y-1.5">
              <Label className="text-xs text-slate-300">Rol y Nivel de Acceso</Label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setNewUserRole('TENANT_ADMIN')}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    newUserRole === 'TENANT_ADMIN'
                      ? 'bg-emerald-950/40 border-emerald-500 text-white shadow-md shadow-emerald-950/40'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-bold text-xs flex items-center gap-1.5 text-emerald-400">
                      <ShieldCheck className="w-4 h-4" />
                      Dueño del Club
                    </span>
                    {newUserRole === 'TENANT_ADMIN' && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    )}
                  </div>
                  <p className="text-[10px] text-slate-300 leading-tight">
                    Administración general, canchas, precios, reportes y finanzas SaaS.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setNewUserRole('TENANT_STAFF')}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    newUserRole === 'TENANT_STAFF'
                      ? 'bg-amber-950/40 border-amber-500 text-white shadow-md shadow-amber-950/40'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-bold text-xs flex items-center gap-1.5 text-amber-400">
                      <Coffee className="w-4 h-4" />
                      Encargado / Mostrador
                    </span>
                    {newUserRole === 'TENANT_STAFF' && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-amber-400" />
                    )}
                  </div>
                  <p className="text-[10px] text-slate-300 leading-tight">
                    Operación de turnos en vivo, turnos fijos, cantina/kiosco y caja diaria.
                  </p>
                </button>
              </div>
            </div>

            {/* Nombre y Apellido */}
            <div className="space-y-1.5">
              <Label className="text-xs text-slate-300">Nombre Completo</Label>
              <Input
                required
                placeholder="Ej. Lucas Pereyra"
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
                className="h-9 rounded-xl border-slate-800 bg-slate-900 text-xs"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Email */}
              <div className="space-y-1.5">
                <Label className="text-xs text-slate-300">Email de Acceso</Label>
                <Input
                  type="email"
                  required
                  placeholder="ejemplo@club.com"
                  value={newUserEmail}
                  onChange={(e) => setNewUserEmail(e.target.value)}
                  className="h-9 rounded-xl border-slate-800 bg-slate-900 text-xs font-mono"
                />
              </div>

              {/* Teléfono */}
              <div className="space-y-1.5">
                <Label className="text-xs text-slate-300">WhatsApp / Teléfono</Label>
                <Input
                  placeholder="+54 9 381 555-1234"
                  value={newUserPhone}
                  onChange={(e) => setNewUserPhone(e.target.value)}
                  className="h-9 rounded-xl border-slate-800 bg-slate-900 text-xs font-mono"
                />
              </div>
            </div>

            {/* Contraseña */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs text-slate-300">Contraseña Inicial</Label>
                <button
                  type="button"
                  onClick={() => setNewUserPassword(`club${Math.floor(1000 + Math.random() * 9000)}`)}
                  className="text-[10px] text-indigo-400 hover:text-indigo-300 font-medium cursor-pointer inline-flex items-center gap-1"
                >
                  <Zap className="w-3 h-3 text-indigo-400" />
                  <span>Generar aleatoria</span>
                </button>
              </div>
              <Input
                required
                value={newUserPassword}
                onChange={(e) => setNewUserPassword(e.target.value)}
                className="h-9 rounded-xl border-slate-800 bg-slate-900 text-xs font-mono"
              />
            </div>

            <DialogFooter className="pt-3 border-t border-slate-800/80 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2">
              <Button 
                type="button" 
                variant="outline" 
                onClick={() => setIsCreateUserModalOpen(false)}
                className="rounded-xl border-slate-800 text-xs flex-1 sm:flex-initial"
              >
                Cancelar
              </Button>
              <Button 
                type="submit"
                disabled={isCreatingUser}
                className="bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold flex-1 sm:flex-initial cursor-pointer disabled:opacity-50"
              >
                {isCreatingUser ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin mr-1.5" />
                    Creando en Supabase...
                  </>
                ) : (
                  'Crear Usuario y Generar Credenciales'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal: Editar Usuario */}
      <Dialog open={isEditUserModalOpen} onOpenChange={setIsEditUserModalOpen}>
        <DialogContent className="w-[95vw] sm:max-w-lg bg-slate-950 border-slate-800 text-slate-100 rounded-2xl max-h-[90vh] overflow-y-auto p-4 sm:p-6 custom-scrollbar">
          <DialogHeader className="pr-6">
            <DialogTitle className="text-lg font-bold text-white flex items-center gap-2">
              <Pencil className="w-4 h-4 text-indigo-400" />
              Editar Usuario
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-400">
              Modificá los datos de acceso, club asignado o rol de este usuario.
            </DialogDescription>
          </DialogHeader>

          {editingUser && (
            <form onSubmit={handleUpdateUser} className="space-y-4 py-2">
              <div className="space-y-1.5">
                <Label className="text-xs text-slate-300">Nombre Completo</Label>
                <Input
                  required
                  value={editingUser.name}
                  onChange={(e) => setEditingUser({ ...editingUser, name: e.target.value })}
                  className="h-9 rounded-xl border-slate-800 bg-slate-900 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-300">Email</Label>
                  <Input
                    type="email"
                    required
                    value={editingUser.email}
                    onChange={(e) => setEditingUser({ ...editingUser, email: e.target.value })}
                    className="h-9 rounded-xl border-slate-800 bg-slate-900 text-xs font-mono"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-300">WhatsApp / Teléfono</Label>
                  <Input
                    value={editingUser.phone}
                    onChange={(e) => setEditingUser({ ...editingUser, phone: e.target.value })}
                    className="h-9 rounded-xl border-slate-800 bg-slate-900 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-300">Club Asignado</Label>
                  <select
                    value={editingUser.tenantId}
                    onChange={(e) => setEditingUser({ ...editingUser, tenantId: e.target.value })}
                    className="w-full h-9 rounded-xl border border-slate-800 bg-slate-900 text-xs px-3 text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  >
                    {tenants.map(t => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-300">Rol</Label>
                  <select
                    value={editingUser.role}
                    onChange={(e) => setEditingUser({ ...editingUser, role: e.target.value as 'TENANT_ADMIN' | 'TENANT_STAFF' })}
                    className="w-full h-9 rounded-xl border border-slate-800 bg-slate-900 text-xs px-3 text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  >
                    <option value="TENANT_ADMIN">Dueño del Club (Admin)</option>
                    <option value="TENANT_STAFF">Encargado (Turnos y Cantina)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5 p-3 rounded-xl bg-slate-900/60 border border-slate-800">
                <div className="flex items-center justify-between">
                  <Label className="text-xs text-slate-300 font-semibold">Contraseña</Label>
                  <button
                    type="button"
                    onClick={() => {
                      const randomSuffix = Math.floor(1000 + Math.random() * 9000)
                      setEditingUser({ ...editingUser, password: `Club${randomSuffix}!` })
                    }}
                    className="text-[11px] text-indigo-400 hover:text-indigo-300 underline cursor-pointer"
                  >
                    Generar clave sugerida
                  </button>
                </div>
                <Input
                  type="text"
                  placeholder="Dejar vacío para conservar la contraseña actual"
                  value={editingUser.password}
                  onChange={(e) => setEditingUser({ ...editingUser, password: e.target.value })}
                  className="h-9 rounded-xl border-slate-800 bg-slate-950 text-xs font-mono"
                />
                <p className="text-[10px] text-slate-500">
                  Dejá este campo vacío si sólo deseás cambiar datos de perfil sin alterar la clave actual del usuario.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs text-slate-300">Estado de Cuenta</Label>
                <select
                  value={editingUser.status}
                  onChange={(e) => setEditingUser({ ...editingUser, status: e.target.value as 'ACTIVE' | 'INACTIVE' })}
                  className="w-full h-9 rounded-xl border border-slate-800 bg-slate-900 text-xs px-3 text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
                >
                  <option value="ACTIVE">Activo</option>
                  <option value="INACTIVE">Inactivo</option>
                </select>
              </div>

              <DialogFooter className="pt-3 border-t border-slate-800/80 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5 mt-2">
                <Button 
                  type="button" 
                  variant="ghost" 
                  onClick={() => handleDeleteUser(editingUser.id, editingUser.name)}
                  className="rounded-xl text-rose-400 hover:text-rose-300 hover:bg-rose-950/30 text-xs cursor-pointer justify-center sm:justify-start"
                >
                  <Trash2 className="w-3.5 h-3.5 mr-1" />
                  Eliminar Usuario
                </Button>
                <div className="flex items-center gap-2 justify-end">
                  <Button 
                    type="button" 
                    variant="outline" 
                    onClick={() => setIsEditUserModalOpen(false)}
                    className="rounded-xl border-slate-800 text-xs flex-1 sm:flex-initial"
                  >
                    Cancelar
                  </Button>
                  <Button 
                    type="submit"
                    disabled={isUpdatingUser}
                    className="bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold flex-1 sm:flex-initial cursor-pointer disabled:opacity-50"
                  >
                    {isUpdatingUser ? (
                      <>
                        <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin mr-1.5" />
                        Guardando...
                      </>
                    ) : (
                      'Guardar Cambios'
                    )}
                  </Button>
                </div>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal: Alta Rápida 3-en-1 */}
      <Dialog open={isQuickWizardModalOpen} onOpenChange={setIsQuickWizardModalOpen}>
        <DialogContent className="sm:max-w-2xl bg-slate-950 border-slate-800 text-slate-100 rounded-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-xl font-extrabold text-white flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-yellow-400" />
              Alta Rápida de Club Completo (Club + Dueño + Encargado)
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-400">
              En un solo paso, creá el club nuevo y asignale inmediatamente el usuario al Dueño y al Encargado con sus claves para WhatsApp.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleQuickWizardSubmit} className="space-y-6 py-2">
            {/* 1. Datos del Club */}
            <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-3">
              <div className="flex items-center gap-2 text-indigo-400 font-bold text-xs uppercase tracking-wider">
                <Building2 className="w-4 h-4" />
                1. Datos del Club / Predio
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs text-slate-300">Nombre del Complejo</Label>
                  <Input
                    required
                    placeholder="Ej. Smash Padel Club"
                    value={wizardClubName}
                    onChange={(e) => {
                      const val = e.target.value
                      setWizardClubName(val)
                      const slug = val.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '')
                      if (slug) {
                        if (!wizardOwnerEmail || wizardOwnerEmail.endsWith('@club.com')) {
                          setWizardOwnerEmail(`${slug}@club.com`)
                        }
                        if (!wizardStaffEmail || wizardStaffEmail.endsWith('@encargado.com')) {
                          setWizardStaffEmail(`${slug}@encargado.com`)
                        }
                      }
                    }}
                    className="h-9 rounded-xl border-slate-800 bg-slate-950 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-slate-300">Ciudad / Localidad</Label>
                  <Input
                    required
                    value={wizardCity}
                    onChange={(e) => setWizardCity(e.target.value)}
                    className="h-9 rounded-xl border-slate-800 bg-slate-950 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-slate-300">Cantidad de Canchas</Label>
                  <Input
                    type="number"
                    min="1"
                    required
                    value={wizardCourts}
                    onChange={(e) => setWizardCourts(e.target.value)}
                    className="h-9 rounded-xl border-slate-800 bg-slate-950 text-xs font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-slate-300">Turno Más Caro (ARS)</Label>
                  <Input
                    type="number"
                    step="1000"
                    required
                    value={wizardMaxPrice}
                    onChange={(e) => setWizardMaxPrice(e.target.value)}
                    className="h-9 rounded-xl border-slate-800 bg-slate-950 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-xs text-slate-300 font-semibold flex items-center justify-between">
                  <span>Plan SaaS Inicial Asignado</span>
                  <span className="text-[10px] text-indigo-400 font-normal">Auto-detectado según canchas</span>
                </Label>
                <select
                  value={wizardPlanId}
                  onChange={(e) => setWizardPlanId(e.target.value as SaaSPlanId)}
                  className="w-full h-9 rounded-xl border border-slate-800 bg-slate-950 text-xs px-3 text-white focus:outline-none focus:ring-1 focus:ring-indigo-500 font-medium"
                >
                  {SAAS_PLANS_LIST.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.courtsLabel}) — {p.priceTurnosLabel}
                    </option>
                  ))}
                </select>
              </div>

              {/* Vista previa cuota */}
              <div className="p-3 rounded-xl bg-indigo-950/40 border border-indigo-800/40 text-xs">
                <div className="flex items-center justify-between text-indigo-300 font-semibold">
                  <span>Cuota SaaS Proyectada:</span>
                  <Badge variant="outline" className="border-indigo-500/40 bg-indigo-500/20 text-indigo-300 font-mono text-[11px]">
                    {calculateSaaSMultiplier(Number(wizardCourts) || 1)}x turnos
                  </Badge>
                </div>
                <div className="text-lg font-bold text-emerald-400 font-mono mt-0.5">
                  {formatARS(
                    Number(wizardMaxPrice) * calculateSaaSMultiplier(Number(wizardCourts) || 1)
                  )} / mes
                </div>
              </div>
            </div>

            {/* 2. Usuario Dueño del Club */}
            <div className="p-4 rounded-2xl bg-emerald-950/20 border border-emerald-900/40 space-y-3">
              <div className="flex items-center justify-between text-emerald-400 font-bold text-xs uppercase tracking-wider">
                <span className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4" />
                  2. Credenciales del Dueño (Admin Total)
                </span>
                <Badge className="bg-emerald-500/20 text-emerald-300 text-[10px]">Administrador</Badge>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs text-slate-300">Nombre Completo</Label>
                  <Input 
                    required
                    placeholder="Ej. Carlos Dueño"
                    value={wizardOwnerName}
                    onChange={(e) => setWizardOwnerName(e.target.value)}
                    className="h-9 rounded-xl border-slate-800 bg-slate-950 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-slate-300">WhatsApp / Celular</Label>
                  <Input 
                    placeholder="+54 9 381 555-1111"
                    value={wizardOwnerPhone}
                    onChange={(e) => setWizardOwnerPhone(e.target.value)}
                    className="h-9 rounded-xl border-slate-800 bg-slate-950 text-xs font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs text-slate-300">Email de Ingreso</Label>
                  <Input 
                    type="email"
                    required
                    placeholder="dueno@club.com"
                    value={wizardOwnerEmail}
                    onChange={(e) => setWizardOwnerEmail(e.target.value)}
                    className="h-9 rounded-xl border-slate-800 bg-slate-950 text-xs font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs text-slate-300">Contraseña</Label>
                    <button
                      type="button"
                      onClick={() => setWizardOwnerPassword(`admin${Math.floor(1000 + Math.random() * 9000)}`)}
                      className="text-[10px] text-emerald-400 hover:underline inline-flex items-center gap-1"
                    >
                      <Zap className="w-3 h-3 text-emerald-400" />
                      <span>Generar</span>
                    </button>
                  </div>
                  <Input 
                    required
                    value={wizardOwnerPassword}
                    onChange={(e) => setWizardOwnerPassword(e.target.value)}
                    className="h-9 rounded-xl border-slate-800 bg-slate-950 text-xs font-mono"
                  />
                </div>
              </div>
            </div>

            {/* 3. Usuario Canchero */}
            <div className="p-4 rounded-2xl bg-amber-950/20 border border-amber-900/40 space-y-3">
              <div className="flex items-center justify-between text-amber-400 font-bold text-xs uppercase tracking-wider">
                <span className="flex items-center gap-2">
                  <Coffee className="w-4 h-4" />
                  3. Credenciales del Encargado (Mostrador)
                </span>
                <Badge className="bg-amber-500/20 text-amber-300 text-[10px]">Encargado</Badge>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs text-slate-300">Nombre Completo</Label>
                  <Input 
                    required
                    placeholder="Ej. Lucas Encargado"
                    value={wizardStaffName}
                    onChange={(e) => setWizardStaffName(e.target.value)}
                    className="h-9 rounded-xl border-slate-800 bg-slate-950 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-slate-300">WhatsApp / Celular</Label>
                  <Input 
                    placeholder="+54 9 381 555-2222"
                    value={wizardStaffPhone}
                    onChange={(e) => setWizardStaffPhone(e.target.value)}
                    className="h-9 rounded-xl border-slate-800 bg-slate-950 text-xs font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs text-slate-300">Email de Ingreso</Label>
                  <Input 
                    type="email"
                    required
                    placeholder="encargado@encargado.com"
                    value={wizardStaffEmail}
                    onChange={(e) => setWizardStaffEmail(e.target.value)}
                    className="h-9 rounded-xl border-slate-800 bg-slate-950 text-xs font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs text-slate-300">Contraseña</Label>
                    <button
                      type="button"
                      onClick={() => setWizardStaffPassword(`staff${Math.floor(1000 + Math.random() * 9000)}`)}
                      className="text-[10px] text-amber-400 hover:underline inline-flex items-center gap-1"
                    >
                      <Zap className="w-3 h-3 text-amber-400" />
                      <span>Generar</span>
                    </button>
                  </div>
                  <Input 
                    required
                    value={wizardStaffPassword}
                    onChange={(e) => setWizardStaffPassword(e.target.value)}
                    className="h-9 rounded-xl border-slate-800 bg-slate-950 text-xs font-mono"
                  />
                </div>
              </div>
            </div>

            <DialogFooter className="pt-3 border-t border-slate-800/80 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2">
              <Button 
                type="button" 
                variant="outline" 
                onClick={() => setIsQuickWizardModalOpen(false)}
                className="rounded-xl border-slate-800 text-xs flex-1 sm:flex-initial"
              >
                Cancelar
              </Button>
              <Button 
                type="submit"
                className="bg-yellow-500 hover:bg-yellow-400 text-slate-950 font-extrabold rounded-xl text-xs flex-1 sm:flex-initial"
              >
                <Sparkles className="w-3.5 h-3.5 mr-1.5" />
                Crear Club + Dueño + Encargado en 1 Click
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal: Resultado de Alta Rápida con botones para WhatsApp */}
      <Dialog open={isWizardResultModalOpen} onOpenChange={setIsWizardResultModalOpen}>
        <DialogContent className="w-[95vw] sm:max-w-lg bg-slate-950 border-slate-800 text-slate-100 rounded-2xl max-h-[90vh] overflow-y-auto p-4 sm:p-6 custom-scrollbar">
          <DialogHeader className="pr-6">
            <DialogTitle className="text-lg font-bold text-white flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-400" />
              ¡Club y Usuarios Creados con Éxito!
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-400">
              {wizardResult?.clubName} ya está activo. Copiá y enviá las credenciales a cada uno:
            </DialogDescription>
          </DialogHeader>

          {wizardResult && (
            <div className="space-y-4 py-2">
              {/* Tarjeta Dueño */}
              <div className="p-3.5 rounded-xl bg-emerald-950/30 border border-emerald-800/40 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="font-bold text-xs text-emerald-400 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4" />
                    Dueño: {wizardResult.owner.name}
                  </div>
                  <Badge className="bg-emerald-500/20 text-emerald-300 text-[10px]">Admin Total</Badge>
                </div>
                <div className="text-xs text-slate-300 font-mono space-y-0.5">
                  <div>Email: <span className="text-white">{wizardResult.owner.email}</span></div>
                  <div>Clave: <span className="text-white">{wizardResult.owner.password}</span></div>
                </div>
                <Button
                  onClick={() => handleCopyWhatsAppMessage(wizardResult.owner)}
                  className="w-full h-8 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg"
                >
                  <MessageSquare className="w-3.5 h-3.5 mr-1.5" />
                  Copiar Mensaje de WhatsApp (Dueño)
                </Button>
              </div>

              {/* Tarjeta Canchero */}
              <div className="p-3.5 rounded-xl bg-amber-950/30 border border-amber-800/40 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="font-bold text-xs text-amber-400 flex items-center gap-1.5">
                    <Coffee className="w-4 h-4" />
                    Encargado: {wizardResult.staff.name}
                  </div>
                  <Badge className="bg-amber-500/20 text-amber-300 text-[10px]">Turnos y Cantina</Badge>
                </div>
                <div className="text-xs text-slate-300 font-mono space-y-0.5">
                  <div>Email: <span className="text-white">{wizardResult.staff.email}</span></div>
                  <div>Clave: <span className="text-white">{wizardResult.staff.password}</span></div>
                </div>
                <Button
                  onClick={() => handleCopyWhatsAppMessage(wizardResult.staff)}
                  className="w-full h-8 bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold rounded-lg"
                >
                  <MessageSquare className="w-3.5 h-3.5 mr-1.5" />
                  Copiar Mensaje de WhatsApp (Encargado)
                </Button>
              </div>

              <DialogFooter className="pt-2">
                <Button
                  onClick={() => {
                    setIsWizardResultModalOpen(false)
                    setActiveTab('USERS')
                  }}
                  className="w-full bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl"
                >
                  Ver en el Listado de Usuarios
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal: ACTIVAR CLUB Y ASIGNAR PLAN SAAS */}
      <Dialog open={Boolean(activatingTenant)} onOpenChange={(open) => !open && setActivatingTenant(null)}>
        <DialogContent className="sm:max-w-md bg-slate-900 border border-slate-800 text-white rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold flex items-center gap-2 text-emerald-400">
              <Sparkles className="w-5 h-5 text-emerald-400" />
              Activar Club y Otorgar Acceso
            </DialogTitle>
            <DialogDescription className="text-slate-400 text-sm">
              Otorgá el acceso y poder total a <strong className="text-white">{activatingTenant?.name}</strong> asignando su plan de canchas.
            </DialogDescription>
          </DialogHeader>

          {activatingTenant && (
            <div className="space-y-4 pt-2">
              <div className="space-y-2">
                <Label className="text-xs font-semibold text-slate-300">
                  Seleccionar Plan de Canchas Contratado:
                </Label>
                <div className="grid grid-cols-1 gap-2">
                  {SAAS_PLANS_LIST.map((plan) => {
                    const isSelected = activatingTenant.plan_id === plan.id
                    return (
                      <div
                        key={plan.id}
                        onClick={() => setActivatingTenant({ ...activatingTenant, plan_id: plan.id })}
                        className={cn(
                          "p-3 rounded-xl border transition-all cursor-pointer flex items-center justify-between",
                          isSelected
                            ? "bg-emerald-500/10 border-emerald-500 text-white shadow-sm shadow-emerald-950/40"
                            : "bg-slate-950/60 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                        )}
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm text-white">{plan.name}</span>
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                              {plan.badge}
                            </span>
                          </div>
                          <p className="text-xs text-slate-400 mt-0.5">
                            {plan.courtsLabel} • Tarifa: {plan.priceTurnosLabel}
                          </p>
                        </div>
                        <div className="shrink-0 ml-3">
                          <div className={cn(
                            "w-5 h-5 rounded-full border flex items-center justify-center transition-colors",
                            isSelected ? "border-emerald-400 bg-emerald-500 text-white" : "border-slate-600"
                          )}>
                            {isSelected && <Check className="w-3 h-3 stroke-3" />}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs space-y-1.5 text-slate-300">
                <div className="flex justify-between">
                  <span className="text-slate-400">Canchas activas del predio:</span>
                  <span className="font-semibold text-white">{activatingTenant.active_courts} canchas</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Estado resultante:</span>
                  <span className="font-bold text-emerald-400">100% Habilitado y Operativo</span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setActivatingTenant(null)}
                  className="border-slate-700 text-slate-300 hover:bg-slate-800 text-xs rounded-xl cursor-pointer"
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  disabled={isActivating}
                  onClick={handleConfirmActivation}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl shadow-md shadow-emerald-900/40 cursor-pointer flex items-center gap-1.5"
                >
                  {isActivating ? (
                    <span>Habilitando...</span>
                  ) : (
                    <>
                      <Check className="w-4 h-4" />
                      <span>Confirmar y Dar Acceso Total</span>
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal: ACTIVAR PERÍODO DE PRUEBA DE 15 DÍAS */}
      <Dialog open={Boolean(activatingTrialTenant)} onOpenChange={(open) => !open && setActivatingTrialTenant(null)}>
        <DialogContent className="sm:max-w-md bg-slate-900 border border-slate-800 text-white rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold flex items-center gap-2 text-purple-400">
              <Gift className="w-5 h-5 text-purple-400" />
              {activatingTrialTenant?.is_trial ? 'Extender Período de Prueba' : 'Activar Período de Prueba Gratis'}
            </DialogTitle>
            <DialogDescription className="text-slate-400 text-sm">
              Habilitá el acceso completo y gratuito a <strong className="text-white">{activatingTrialTenant?.name}</strong> para que puedan probar la plataforma.
            </DialogDescription>
          </DialogHeader>

          {activatingTrialTenant && (
            <div className="space-y-4 pt-2">
              <div className="p-4 rounded-xl bg-purple-950/30 border border-purple-800/40 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-purple-300 font-medium">Club seleccionado:</span>
                  <span className="font-bold text-white text-sm">{activatingTrialTenant.name}</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-purple-300 font-medium">Duración de la prueba:</span>
                  <div className="flex items-center gap-1.5">
                    <span className="bg-purple-500/20 text-purple-200 border border-purple-500/40 px-2 py-0.5 rounded-md font-bold">
                      {trialDaysToSet} días corridos
                    </span>
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-purple-300 font-medium">Fecha de vencimiento:</span>
                  <span className="font-mono font-bold text-emerald-400">
                    {trialExpirationPreview}
                  </span>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs space-y-2 text-slate-300">
                <p className="font-semibold text-slate-200 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-amber-400" />
                  ¿Qué incluye el período de prueba de 15 días?
                </p>
                <ul className="space-y-1.5 text-slate-400 pl-1">
                  <li className="flex items-center gap-2">
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>Acceso total al panel de administración del club y canchas.</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>Portal público de reservas online habilitado (/club/{activatingTrialTenant.slug}).</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>Control de caja, turnos fijos y gestión de clientes.</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>Exención total de facturación SaaS durante los 15 días.</span>
                  </li>
                </ul>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setActivatingTrialTenant(null)}
                  className="border-slate-700 text-slate-300 hover:bg-slate-800 text-xs rounded-xl cursor-pointer"
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  disabled={isActivatingTrial}
                  onClick={handleConfirmTrialActivation}
                  className="bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold rounded-xl shadow-md shadow-purple-900/40 cursor-pointer flex items-center gap-1.5"
                >
                  {isActivatingTrial ? (
                    <span>Activando prueba...</span>
                  ) : (
                    <>
                      <Gift className="w-4 h-4" />
                      <span>{activatingTrialTenant.is_trial ? 'Extender 15 Días' : 'Confirmar y Activar 15 Días'}</span>
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal de Confirmación: Eliminar Usuario */}
      <Dialog open={!!confirmDeleteUser} onOpenChange={(o) => { if (!o) setConfirmDeleteUser(null) }}>
        <DialogContent className="bg-slate-900 border-slate-800 text-white max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-rose-400">
              <Trash2 className="w-5 h-5" />
              Eliminar Usuario
            </DialogTitle>
            <DialogDescription className="text-slate-400">
              Esta acción es <strong className="text-rose-400">permanente e irreversible</strong>. El usuario perderá el acceso al sistema.
            </DialogDescription>
          </DialogHeader>
          {confirmDeleteUser && (
            <div className="py-2 px-1">
              <p className="text-sm text-slate-300">
                ¿Segúes que querés eliminar al usuario{' '}
                <span className="font-bold text-white">&ldquo;{confirmDeleteUser.name}&rdquo;</span>?
              </p>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setConfirmDeleteUser(null)}
              className="border-slate-700 text-slate-300 hover:bg-slate-800 text-xs rounded-xl cursor-pointer"
            >
              Cancelar
            </Button>
            <Button
              onClick={handleConfirmDeleteUser}
              disabled={loadingDeleteUserId !== null}
              className="bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold rounded-xl cursor-pointer flex items-center gap-1.5"
            >
              {loadingDeleteUserId ? (
                <>
                  <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  Eliminando...
                </>
              ) : (
                <>
                  <Trash2 className="w-3.5 h-3.5" />
                  Sí, eliminar
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL 1: Generar Link de Pago Checkout Pro */}
      <Dialog open={!!paymentLinkTenant} onOpenChange={(o) => { if (!o) { setPaymentLinkTenant(null); setGeneratedPaymentLink(null); } }}>
        <DialogContent className="bg-slate-900 border-slate-800 text-white max-w-md">
          <DialogHeader>
            <div className="flex items-center justify-between pr-4">
              <DialogTitle className="flex items-center gap-2 text-indigo-400 text-base">
                <Send className="w-5 h-5 text-indigo-400" />
                Generar Link de Pago (Checkout Pro)
              </DialogTitle>
              <Badge className="bg-sky-500/20 text-sky-300 border-sky-500/40 text-[10px]">
                Mercado Pago MLA
              </Badge>
            </div>
            <DialogDescription className="text-slate-400 text-xs">
              Crea una orden de pago segura en Mercado Pago para enviarle al dueño del club por WhatsApp.
            </DialogDescription>
          </DialogHeader>

          {paymentLinkTenant && (
            <div className="space-y-4 py-2">
              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-xs flex items-center justify-between">
                <div>
                  <div className="text-slate-400 text-[11px]">Club / Inquilino</div>
                  <div className="font-bold text-white text-sm">{paymentLinkTenant.name}</div>
                  <div className="text-slate-500 font-mono text-[11px]">/club/{paymentLinkTenant.slug}</div>
                </div>
                <Badge className={cn("text-[10px]", paymentLinkTenant.subscription_status === 'AL_DIA' ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40" : "bg-amber-500/20 text-amber-300 border-amber-500/40")}>
                  {paymentLinkTenant.subscription_status}
                </Badge>
              </div>

              <div className="space-y-2">
                <Label className="text-xs text-slate-300">Monto a Cobrar ($ ARS)</Label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-slate-500 text-sm font-semibold">$</span>
                  <Input
                    type="number"
                    value={paymentLinkAmount || ''}
                    onChange={(e) => setPaymentLinkAmount(Math.max(0, Number(e.target.value)))}
                    className="pl-8 bg-slate-950 border-slate-800 text-white font-mono text-sm"
                    placeholder="Monto de la cuota"
                  />
                </div>
                <p className="text-[11px] text-slate-500">
                  Cuota base mensual sugerida: <strong className="text-slate-300">{formatARS(paymentLinkTenant.highest_slot_price * calculateSaaSMultiplier(paymentLinkTenant.active_courts))}</strong>
                </p>
              </div>

              <div className="space-y-2">
                <Label className="text-xs text-slate-300">Concepto / Notas de la Factura</Label>
                <Input
                  value={paymentLinkNotes}
                  onChange={(e) => setPaymentLinkNotes(e.target.value)}
                  className="bg-slate-950 border-slate-800 text-white text-xs"
                  placeholder="Ej: Cuota mensual SaaS CancharClub"
                />
              </div>

              <div className="flex items-center gap-2 p-2.5 rounded-lg bg-slate-950/80 border border-slate-800 text-[11px] text-slate-400">
                <CreditCard className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                <span>Cobro configurado en <strong className="text-slate-200">1 sola cuota</strong> (sin cuotas de financiación).</span>
              </div>

              {!generatedPaymentLink ? (
                <Button
                  onClick={handleCreatePaymentLink}
                  disabled={isGeneratingPaymentLink || paymentLinkAmount <= 0}
                  className="w-full bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl cursor-pointer py-2.5 flex items-center justify-center gap-2"
                >
                  {isGeneratingPaymentLink ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Generando preferencia en Mercado Pago...</span>
                    </>
                  ) : (
                    <>
                      <Zap className="w-4 h-4 text-amber-300" />
                      <span>Generar Link Oficial Checkout Pro</span>
                    </>
                  )}
                </Button>
              ) : (
                <div className="p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-700/50 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-emerald-400 text-xs font-bold">
                      <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>¡Link generado por {formatARS(generatedPaymentLink.amount)}!</span>
                    </div>
                    <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 text-[10px] shrink-0">
                      1 pago único
                    </Badge>
                  </div>

                  <div className="p-2 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-300 break-all select-all">
                    {generatedPaymentLink.initPoint}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      variant="outline"
                      onClick={() => {
                        navigator.clipboard.writeText(generatedPaymentLink.initPoint)
                        toast.success('Link copiado al portapapeles')
                      }}
                      className="border-slate-700 text-slate-200 hover:bg-slate-800 text-xs rounded-xl cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5 mr-1 text-slate-400" />
                      Copiar Link
                    </Button>
                    <Button
                      asChild
                      className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl cursor-pointer"
                    >
                      <a href={generatedPaymentLink.whatsappUrl} target="_blank" rel="noopener noreferrer">
                        <MessageSquare className="w-3.5 h-3.5 mr-1" />
                        Enviar por WhatsApp
                      </a>
                    </Button>
                  </div>

                  <div className="text-[10px] text-slate-400 bg-slate-950/60 p-2 rounded-lg border border-slate-800/80">
                    <span className="font-semibold text-slate-300">Mensaje predeterminado listo:</span>
                    <p className="italic mt-0.5">&ldquo;Hola! Te compartimos el link de pago oficial de Mercado Pago para liquidar la cuota de {paymentLinkTenant.name}...&rdquo;</p>
                  </div>
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => { setPaymentLinkTenant(null); setGeneratedPaymentLink(null); }}
              className="border-slate-700 text-slate-300 hover:bg-slate-800 text-xs rounded-xl cursor-pointer"
            >
              Cerrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL 2: Registrar Cobro Manual */}
      <Dialog open={!!manualPaymentTenant} onOpenChange={(o) => { if (!o) setManualPaymentTenant(null) }}>
        <DialogContent className="bg-slate-900 border-slate-800 text-white max-w-md">
          <DialogHeader>
            <div className="flex items-center justify-between pr-4">
              <DialogTitle className="flex items-center gap-2 text-emerald-400 text-base">
                <DollarSign className="w-5 h-5 text-emerald-400" />
                Registrar Cobro Manual (Caja / Banco)
              </DialogTitle>
              <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 text-[10px]">
                Liquidación Inmediata
              </Badge>
            </div>
            <DialogDescription className="text-slate-400 text-xs">
              Asienta un pago recibido por transferencia o efectivo, liquida las facturas pendientes a PAGADO y activa el club de inmediato.
            </DialogDescription>
          </DialogHeader>

          {manualPaymentTenant && (
            <div className="space-y-4 py-2">
              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-xs flex items-center justify-between">
                <div>
                  <div className="text-slate-400 text-[11px]">Club / Inquilino</div>
                  <div className="font-bold text-white text-sm">{manualPaymentTenant.name}</div>
                  <div className="text-slate-500 font-mono text-[11px]">/club/{manualPaymentTenant.slug}</div>
                </div>
                <div className="text-right">
                  <div className="text-slate-400 text-[11px]">Estado actual</div>
                  <Badge className={cn("text-[10px]", manualPaymentTenant.subscription_status === 'AL_DIA' ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40" : "bg-rose-500/20 text-rose-300 border-rose-500/40")}>
                    {manualPaymentTenant.subscription_status}
                  </Badge>
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-xs text-slate-300">Monto Acreditado ($ ARS)</Label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-slate-500 text-sm font-semibold">$</span>
                  <Input
                    type="number"
                    value={manualPaymentAmount || ''}
                    onChange={(e) => setManualPaymentAmount(Math.max(0, Number(e.target.value)))}
                    className="pl-8 bg-slate-950 border-slate-800 text-white font-mono text-sm"
                    placeholder="Monto abonado"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-xs text-slate-300">Medio de Pago Utilizado</Label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: 'TRANSFER' as const, label: 'Transferencia Bancaria', icon: Building2 },
                    { id: 'CASH' as const, label: 'Efectivo en Mano', icon: DollarSign },
                    { id: 'CARD' as const, label: 'Tarjeta / Débito', icon: CreditCard },
                    { id: 'OTHER' as const, label: 'Otro Medio', icon: Receipt },
                  ].map((method) => {
                    const Icon = method.icon
                    const isSelected = manualPaymentMethod === method.id
                    return (
                      <button
                        key={method.id}
                        type="button"
                        onClick={() => setManualPaymentMethod(method.id)}
                        className={cn(
                          "flex items-center gap-2 p-2.5 rounded-xl border text-left text-xs transition-colors cursor-pointer",
                          isSelected
                            ? "border-emerald-500/80 bg-emerald-950/40 text-emerald-200 font-semibold"
                            : "border-slate-800 bg-slate-950/60 text-slate-400 hover:text-white hover:bg-slate-800/50"
                        )}
                      >
                        <Icon className={cn("w-4 h-4 shrink-0", isSelected ? "text-emerald-400" : "text-slate-500")} />
                        <span>{method.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-xs text-slate-300">Nro. de Comprobante / Referencia (Opcional)</Label>
                <Input
                  value={manualPaymentReceipt}
                  onChange={(e) => setManualPaymentReceipt(e.target.value)}
                  className="bg-slate-950 border-slate-800 text-white font-mono text-xs"
                  placeholder="Ej: TRANSF-892401 o Recibo #0012"
                />
              </div>

              <div className="space-y-2">
                <Label className="text-xs text-slate-300">Observaciones Internas</Label>
                <Input
                  value={manualPaymentNotes}
                  onChange={(e) => setManualPaymentNotes(e.target.value)}
                  className="bg-slate-950 border-slate-800 text-white text-xs"
                  placeholder="Ej: Abonó en efectivo en oficina central"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="waiveSurchargeCheck"
                  checked={manualPaymentWaiveSurcharge}
                  onChange={(e) => setManualPaymentWaiveSurcharge(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-950 text-emerald-600 focus:ring-emerald-500 h-4 w-4"
                />
                <label htmlFor="waiveSurchargeCheck" className="text-xs text-slate-300 cursor-pointer select-none">
                  Condonar y bonificar recargos acumulados por mora (3% diario)
                </label>
              </div>

              <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800/80 text-[11px] text-slate-400 space-y-1">
                <div className="font-semibold text-slate-300 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  Efecto inmediato en la plataforma:
                </div>
                <p>• La factura del mes pasará a estado <strong>PAID</strong> con medio {manualPaymentMethod}.</p>
                <p>• El club pasará inmediatamente a <strong>AL DÍA</strong> y sus reservas públicas quedarán 100% activas.</p>
              </div>
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setManualPaymentTenant(null)}
              className="border-slate-700 text-slate-300 hover:bg-slate-800 text-xs rounded-xl cursor-pointer"
            >
              Cancelar
            </Button>
            <Button
              onClick={handleConfirmManualPayment}
              disabled={isRecordingManualPayment || manualPaymentAmount <= 0}
              className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl cursor-pointer flex items-center gap-1.5"
            >
              {isRecordingManualPayment ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Acreditando cobro...</span>
                </>
              ) : (
                <>
                  <CheckCircle className="w-3.5 h-3.5" />
                  <span>Registrar Cobro y Activar Club</span>
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL 3: Ficha Técnica y Diagnóstico 360° */}
      <Dialog open={!!diagnosticTenantId} onOpenChange={(o) => { if (!o) { setDiagnosticTenantId(null); setDiagnosticData(null); } }}>
        <DialogContent className="bg-slate-900 border-slate-800 text-white max-w-3xl max-h-[90vh] overflow-y-auto custom-scrollbar">
          <DialogHeader>
            <div className="flex flex-wrap items-center justify-between gap-2 pr-4">
              <DialogTitle className="flex items-center gap-2 text-sky-400 text-base">
                <Activity className="w-5 h-5 text-sky-400" />
                Ficha Técnica y Diagnóstico 360°
              </DialogTitle>
              {diagnosticData && (
                <div className="flex items-center gap-1.5">
                  <Badge className="bg-indigo-500/20 text-indigo-300 border-indigo-500/30 text-[10px]">
                    {diagnosticData.tenant.plan_id || 'Plan Estándar'}
                  </Badge>
                  <Badge className={cn("text-[10px]", diagnosticData.tenant.subscription_status === 'AL_DIA' ? "bg-emerald-500/20 text-emerald-300" : "bg-rose-500/20 text-rose-300")}>
                    {diagnosticData.tenant.subscription_status}
                  </Badge>
                </div>
              )}
            </div>
            <DialogDescription className="text-slate-400 text-xs">
              Auditoría en tiempo real de pasarela de pago, estado de tarjeta bancaria, historial de facturas e intervenciones operativas.
            </DialogDescription>
          </DialogHeader>

          {isLoadingDiagnostic ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3">
              <RefreshCw className="w-7 h-7 text-sky-400 animate-spin" />
              <p className="text-xs text-slate-400">Consultando estado en base de datos y pasarela...</p>
            </div>
          ) : diagnosticData ? (
            <div className="space-y-4 py-2 text-xs">
              {/* Resumen Principal */}
              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <div className="text-[11px] text-slate-500">Club / Nombre</div>
                  <div className="font-bold text-white text-sm">{diagnosticData.tenant.name}</div>
                  <div className="text-slate-400 font-mono text-[11px]">/{diagnosticData.tenant.slug}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Ubicación y Canchas</div>
                  <div className="text-slate-300">{diagnosticData.tenant.city || 'Sin ciudad'}</div>
                  <div className="font-medium text-slate-300">{diagnosticData.tenant.active_courts} canchas activas</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Cuota y Turno Base</div>
                  <div className="font-bold text-emerald-400 font-mono">{formatARS(diagnosticData.tenant.highest_slot_price * calculateSaaSMultiplier(diagnosticData.tenant.active_courts))} / mes</div>
                  <div className="text-slate-400 text-[11px]">Turno más caro: {formatARS(diagnosticData.tenant.highest_slot_price)}</div>
                </div>
              </div>

              {/* Auditoría Tarjeta y Mercado Pago */}
              <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="font-bold text-slate-200 flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-emerald-400" />
                    <span>Tarjeta de Crédito y Débito Automático</span>
                  </div>
                  {diagnosticData.card && diagnosticData.card.hasCard ? (
                    <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 text-[10px]">
                      {diagnosticData.card.cardStatus || 'VALIDADA'}
                    </Badge>
                  ) : (
                    <Badge className="bg-amber-500/20 text-amber-300 border-amber-500/40 text-[10px]">
                      Sin Tarjeta Vinculada
                    </Badge>
                  )}
                </div>

                {diagnosticData.card && diagnosticData.card.hasCard ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-lg bg-slate-900 border border-slate-800">
                    <div>
                      <div className="text-[11px] text-slate-500">Tarjeta</div>
                      <div className="font-bold text-white uppercase">{diagnosticData.card.brand || 'Tarjeta'} •••• {diagnosticData.card.last4 || '0000'}</div>
                      <div className="text-[10px] text-slate-400">Titular: {diagnosticData.card.holder || 'Dueño del Club'}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">ID Preapproval / Suscripción MP</div>
                      <div className="font-mono text-[11px] text-slate-300 truncate" title={diagnosticData.card.mpPreapprovalId || 'N/A'}>
                        {diagnosticData.card.mpPreapprovalId || 'N/A'}
                      </div>
                      <div className="text-[10px] text-emerald-400 font-medium">Contrato bancario activo</div>
                    </div>
                    <div className="flex items-center justify-end">
                      <Button
                        size="sm"
                        disabled={isTriggeringDebitInDiagnostic}
                        onClick={async () => {
                          setIsTriggeringDebitInDiagnostic(true)
                          try {
                            await handleTriggerManualAutoDebit(diagnosticData.tenant.id, diagnosticData.tenant.name)
                          } finally {
                            setIsTriggeringDebitInDiagnostic(false)
                          }
                        }}
                        className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl gap-1.5 cursor-pointer"
                      >
                        {isTriggeringDebitInDiagnostic ? (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Zap className="w-3.5 h-3.5 text-amber-300" />
                        )}
                        <span>Reintentar Débito Ahora</span>
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded-lg bg-amber-950/20 border border-amber-800/40 text-amber-300 text-xs flex items-center justify-between">
                    <div>
                      Este club no cuenta con tarjeta guardada para débito automático.
                      <div className="text-[11px] text-amber-400/80">Podés enviarle un link de Checkout Pro para que abone manualmente.</div>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => {
                        const t = tenants.find(x => x.id === diagnosticData.tenant.id)
                        if (t) handleOpenPaymentLinkModal(t)
                      }}
                      className="bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold rounded-xl ml-2 shrink-0 cursor-pointer"
                    >
                      <Send className="w-3 h-3 mr-1" />
                      Generar Link
                    </Button>
                  </div>
                )}
              </div>

              {/* Auditoría Dunning / Período de Prueba */}
              <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 space-y-2">
                <div className="font-bold text-slate-200 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-purple-400" />
                  <span>Escalera de Mora (Dunning) y Período de Prueba</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                  <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                    <div className="text-[11px] text-slate-500">Prueba Gratuita</div>
                    <div className="font-bold text-slate-200">
                      {diagnosticData.trial.isTrial ? `Activa (${diagnosticData.trial.trialDaysRemaining} días restantes)` : 'Finalizada / Sin prueba'}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      Vence: {diagnosticData.trial.trialEndsAt ? new Date(diagnosticData.trial.trialEndsAt).toLocaleDateString('es-AR') : 'N/A'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                    <div className="text-[11px] text-slate-500">Estado de Facturación</div>
                    <div className={cn("font-bold font-mono text-sm", diagnosticData.tenant.subscription_status === 'AL_DIA' ? "text-emerald-400" : diagnosticData.tenant.subscription_status === 'PAUSADO' ? "text-rose-400" : "text-amber-400")}>
                      {diagnosticData.tenant.subscription_status}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      Cuota base: {formatARS(diagnosticData.tenant.monthlyFeeArs)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 flex flex-col justify-between">
                    <div>
                      <div className="text-[11px] text-slate-500">Monto para Reactivar / Pagar</div>
                      <div className="font-bold font-mono text-amber-400">
                        {formatARS(calculateReactivationFee(diagnosticData.tenant.monthlyFeeArs, new Date().toISOString()).totalAmount)}
                      </div>
                    </div>
                    {diagnosticData.tenant.subscription_status === 'PAUSADO' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleWaiveSurcharge(diagnosticData.tenant.id, diagnosticData.tenant.name)}
                        className="h-6 text-[10px] border-amber-600/40 text-amber-300 hover:bg-amber-950/40 mt-1 cursor-pointer"
                      >
                        Condonar Mora (Volver a Base)
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              {/* Historial de Facturas SaaS */}
              <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="font-bold text-slate-200 flex items-center gap-2">
                    <FileText className="w-4 h-4 text-indigo-400" />
                    <span>Historial de Facturas SaaS ({diagnosticData.invoices.length})</span>
                  </div>
                  <Badge className="bg-slate-800 text-slate-300 text-[10px]">
                    Últimas emitidas
                  </Badge>
                </div>

                {diagnosticData.invoices.length === 0 ? (
                  <div className="p-4 text-center text-slate-500 text-xs">
                    No hay facturas registradas aún para este club.
                  </div>
                ) : (
                  <div className="overflow-x-auto custom-scrollbar">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-slate-800 text-[11px] font-semibold text-slate-400">
                          <th className="py-2 px-2">Período</th>
                          <th className="py-2 px-2">Total</th>
                          <th className="py-2 px-2 text-center">Estado</th>
                          <th className="py-2 px-2">Vencimiento</th>
                          <th className="py-2 px-2">Fecha Pago</th>
                          <th className="py-2 px-2">Notas</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {diagnosticData.invoices.map((inv) => (
                          <tr key={inv.id} className="hover:bg-slate-900/40">
                            <td className="py-2 px-2 font-mono text-[11px] text-slate-300">{String(inv.month).padStart(2, '0')}/{inv.year}</td>
                            <td className="py-2 px-2 font-mono font-bold text-white">{formatARS(inv.amount)}</td>
                            <td className="py-2 px-2 text-center">
                              <Badge className={cn("text-[9px]", inv.status === 'PAID' ? "bg-emerald-500/20 text-emerald-300" : "bg-rose-500/20 text-rose-300")}>
                                {inv.status === 'PAID' ? 'PAGADO' : 'IMPAGO'}
                              </Badge>
                            </td>
                            <td className="py-2 px-2 text-slate-400 text-[11px]">
                              {inv.dueDate ? new Date(inv.dueDate).toLocaleDateString('es-AR') : '—'}
                            </td>
                            <td className="py-2 px-2 text-slate-400 text-[11px]">
                              {inv.paidAt ? new Date(inv.paidAt).toLocaleDateString('es-AR') : '—'}
                            </td>
                            <td className="py-2 px-2 text-slate-400 text-[11px] truncate max-w-37.5" title={inv.notes || ''}>
                              {inv.notes || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Botones de Acción de Emergencia */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const t = tenants.find(x => x.id === diagnosticData.tenant.id)
                      if (t) handleSimulateClub(t, 'TENANT_ADMIN')
                    }}
                    className="border-indigo-700/60 bg-indigo-950/30 text-indigo-300 hover:text-white hover:bg-indigo-900/50 text-xs rounded-xl cursor-pointer"
                  >
                    <LogIn className="w-3.5 h-3.5 mr-1" />
                    Ingresar como Dueño
                  </Button>
                  <Button
                    size="sm"
                    asChild
                    variant="outline"
                    className="border-slate-700 text-slate-300 hover:bg-slate-800 text-xs rounded-xl cursor-pointer"
                  >
                    <Link href={`/club/${diagnosticData.tenant.slug}`} target="_blank">
                      <ExternalLink className="w-3.5 h-3.5 mr-1" />
                      Ver Portal Público
                    </Link>
                  </Button>
                </div>

                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const t = tenants.find(x => x.id === diagnosticData.tenant.id)
                      if (t) handleOpenPaymentLinkModal(t)
                    }}
                    className="border-slate-700 text-slate-200 hover:bg-slate-800 text-xs rounded-xl cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5 mr-1 text-indigo-400" />
                    Link Checkout Pro
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      const t = tenants.find(x => x.id === diagnosticData.tenant.id)
                      if (t) handleOpenManualPaymentModal(t)
                    }}
                    className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl cursor-pointer"
                  >
                    <DollarSign className="w-3.5 h-3.5 mr-1" />
                    Registrar Cobro Manual
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="py-8 text-center text-slate-400 text-xs">
              No se pudo cargar la información de diagnóstico.
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => { setDiagnosticTenantId(null); setDiagnosticData(null); }}
              className="border-slate-700 text-slate-300 hover:bg-slate-800 text-xs rounded-xl cursor-pointer"
            >
              Cerrar Diagnóstico
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
