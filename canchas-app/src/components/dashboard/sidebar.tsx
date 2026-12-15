'use client'

import { useState, useEffect, useMemo, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { 
  CalendarDays, 
  Layers, 
  DollarSign, 
  Wallet, 
  ExternalLink,
  ShieldCheck,
  LogOut,
  Trophy,
  Coffee,
  CreditCard,
  Repeat,
  Zap,
  BarChart3,
  X,
  Landmark,
  Users,
  UserCheck,
  Receipt,
  KeyRound,
  Share2,
  Sparkles,
  MessageSquare,
  Bell,
  SlidersHorizontal,
  ChevronDown,
  Smartphone,
  PanelLeftClose,
  Loader2,
  Plus
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { SAAS_PLANS, type SaaSPlanId, type SaaSFeatureKey } from '@/config/saas-plans'
import { useUserRole, useTenantId } from '@/hooks/use-tenant-id'
import { CustomizeMenuModal } from './customize-menu-modal'
import { getClubSidebarPreferences, type SidebarNavPreferences } from '@/actions/club.actions'
import { clearClientSensitiveStorage } from '@/lib/storage-cleanup'

export type NavSectionKey = 'operaciones' | 'finanzas' | 'configuracion' | 'gestion'

interface NavItem {
  title: string
  href: string
  icon: React.ElementType
  exact?: boolean
  roles: string[]
  requiredFeature?: SaaSFeatureKey   // qué feature del plan habilita este ítem
  staffVisible?: boolean              // si el canchero siempre lo ve (independiente del plan)
  section?: NavSectionKey
}

interface SidebarProps {
  tenantId?: string | null
  tenantName?: string
  tenantSlug?: string
  userRole?: string
  isActive?: boolean
  planId?: SaaSPlanId
  isMobile?: boolean
  onClose?: () => void
  isTrial?: boolean
  trialDaysRemaining?: number
  trialDueDate?: string
  onCollapseToggle?: () => void
  isCollapsed?: boolean
}

function subscribeToSidebarPrefs(callback: () => void) {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener('canchar-sidebar-prefs-changed', callback)
  window.addEventListener('storage', callback)
  return () => {
    window.removeEventListener('canchar-sidebar-prefs-changed', callback)
    window.removeEventListener('storage', callback)
  }
}

function subscribeToCollapsedSections(callback: () => void) {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener('canchar-sidebar-collapsed-changed', callback)
  window.addEventListener('storage', callback)
  return () => {
    window.removeEventListener('canchar-sidebar-collapsed-changed', callback)
    window.removeEventListener('storage', callback)
  }
}

export function Sidebar({ 
  tenantId,
  tenantName = 'Mi Club Deportivo', 
  tenantSlug = 'mi-club',
  userRole = 'ADMIN',
  isActive = true,
  planId,
  isMobile = false,
  onClose,
  isTrial = false,
  trialDaysRemaining,
  trialDueDate,
  onCollapseToggle,
  isCollapsed,
}: SidebarProps) {
  const pathname = usePathname()
  const router = useRouter()

  const navItems: NavItem[] = [
    // --- 1. Operaciones del Día ---
    {
      title: 'Calendario de Turnos',
      href: '/dashboard',
      icon: CalendarDays,
      exact: true,
      roles: ['SUPERADMIN', 'TENANT_ADMIN', 'TENANT_STAFF', 'ADMIN'],
      staffVisible: true,
      section: 'operaciones',
    },
    {
      title: 'Notificaciones',
      href: '/dashboard/notificaciones',
      icon: Bell,
      roles: ['SUPERADMIN', 'TENANT_ADMIN', 'TENANT_STAFF', 'ADMIN'],
      staffVisible: true,
      section: 'operaciones',
    },
    {
      title: 'Turnos Fijos',
      href: '/dashboard/fijos',
      icon: Repeat,
      roles: ['SUPERADMIN', 'TENANT_ADMIN', 'TENANT_STAFF', 'ADMIN'],
      requiredFeature: 'turnos_fijos',
      staffVisible: true,
      section: 'operaciones',
    },
    {
      title: 'Cantina',
      href: '/dashboard/cantina',
      icon: Coffee,
      roles: ['SUPERADMIN', 'TENANT_ADMIN', 'TENANT_STAFF', 'ADMIN'],
      requiredFeature: 'cantina_kiosco',
      staffVisible: true,
      section: 'operaciones',
    },
    {
      title: 'Control de Luces',
      href: '/dashboard/luces',
      icon: Zap,
      roles: ['SUPERADMIN', 'TENANT_ADMIN', 'TENANT_STAFF', 'ADMIN'],
      requiredFeature: 'control_luces',
      staffVisible: true,
      section: 'operaciones',
    },
    {
      title: 'Torneos y Cuadros',
      href: '/dashboard/torneos',
      icon: Trophy,
      roles: ['SUPERADMIN', 'TENANT_ADMIN', 'TENANT_STAFF', 'ADMIN'],
      requiredFeature: 'torneos_expres',
      staffVisible: true,
      section: 'operaciones',
    },
    {
      title: 'Reputación de Jugadores',
      href: '/dashboard/jugadores',
      icon: Users,
      roles: ['SUPERADMIN', 'TENANT_ADMIN', 'TENANT_STAFF', 'ADMIN'],
      staffVisible: true,
      section: 'operaciones',
    },

    // --- 2. Caja & Finanzas ---
    {
      title: 'Caja Diaria',
      href: '/dashboard/caja',
      icon: Wallet,
      roles: ['SUPERADMIN', 'TENANT_ADMIN', 'TENANT_STAFF', 'ADMIN'],
      staffVisible: true,
      section: 'finanzas',
    },
    {
      title: 'Cuentas de Cobro',
      href: '/dashboard/cobros',
      icon: Landmark,
      roles: ['SUPERADMIN', 'TENANT_ADMIN', 'ADMIN'],
      requiredFeature: 'mercadopago_deposits',
      section: 'finanzas',
    },
    {
      title: 'Facturación AFIP / ARCA',
      href: '/dashboard/facturacion',
      icon: Receipt,
      roles: ['SUPERADMIN', 'TENANT_ADMIN', 'ADMIN'],
      requiredFeature: 'facturacion_afip',
      section: 'finanzas',
    },

    // --- 3. Configuración del Club ---
    {
      title: 'Canchas',
      href: '/dashboard/canchas',
      icon: Layers,
      roles: ['SUPERADMIN', 'TENANT_ADMIN', 'ADMIN'],
      section: 'configuracion',
    },
    {
      title: 'Reglas de Precios',
      href: '/dashboard/precios',
      icon: DollarSign,
      roles: ['SUPERADMIN', 'TENANT_ADMIN', 'ADMIN'],
      section: 'configuracion',
    },
    {
      title: 'Bot WhatsApp',
      href: '/dashboard/whatsapp',
      icon: MessageSquare,
      roles: ['SUPERADMIN', 'TENANT_ADMIN', 'ADMIN'],
      section: 'configuracion',
    },
    {
      title: 'Equipo',
      href: '/dashboard/equipo',
      icon: UserCheck,
      roles: ['SUPERADMIN', 'TENANT_ADMIN', 'ADMIN'],
      requiredFeature: 'multiusuario',
      section: 'configuracion',
    },

    // --- 4. Gestión & Plan ---
    {
      title: 'Reportes de Ocupación',
      href: '/dashboard/reportes',
      icon: BarChart3,
      roles: ['SUPERADMIN', 'TENANT_ADMIN', 'ADMIN'],
      requiredFeature: 'reportes_ocupacion',
      section: 'gestion',
    },
    {
      title: 'Mi plan',
      href: '/dashboard/plan',
      icon: CreditCard,
      roles: ['SUPERADMIN', 'TENANT_ADMIN', 'ADMIN'],
      section: 'gestion',
    },
  ]

  const { role: hookRole } = useUserRole()
  const effectiveRole = (userRole && userRole !== 'ADMIN') ? userRole : (hookRole || userRole || 'ADMIN')
  const isStaff = effectiveRole === 'TENANT_STAFF' || userRole === 'TENANT_STAFF' || hookRole === 'TENANT_STAFF'
  const isSuperadmin = effectiveRole === 'SUPERADMIN' || userRole === 'SUPERADMIN'
  const effectivePlanId: SaaSPlanId = planId || 'MEDIANO_2'
  const currentPlan = SAAS_PLANS[effectivePlanId] || SAAS_PLANS.MEDIANO_2
  const planAllowedFeatures = currentPlan.allowedModules

  const filteredNavItems = navItems.filter(item => {
    // Si es encargado (TENANT_STAFF), bajo ninguna circunstancia puede ver "Mi plan"
    if (isStaff && item.href === '/dashboard/plan') return false

    // 1. Filtrar por rol de usuario
    if (!item.roles.includes(effectiveRole)) return false

    // 2. Superadmin tiene acceso a todo
    if (isSuperadmin) return true

    // 3. Verificación estricta del Plan SaaS (Aplica tanto al Dueño como al Encargado)
    // Si el menú requiere una funcionalidad exclusiva y el club no la tiene en su plan, se oculta
    if (item.requiredFeature && !planAllowedFeatures.includes(item.requiredFeature)) {
      return false
    }

    // 4. Si es encargado (TENANT_STAFF), solo ve los ítems marcados como staffVisible
    if (isStaff) {
      return item.staffVisible === true
    }

    return true
  })

  const hookTenantId = useTenantId()
  const effectiveTenantId = tenantId || hookTenantId || null

  const [showCustomizeModal, setShowCustomizeModal] = useState(false)
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const [navigatingHref, setNavigatingHref] = useState<string | null>(null)
  const [currentPath, setCurrentPath] = useState(pathname)
  if (currentPath !== pathname) {
    setCurrentPath(pathname)
    setNavigatingHref(null)
  }
  const prefsKey = `canchar_sidebar_nav_prefs_${effectiveTenantId || 'default'}`

  const rawPrefsJson = useSyncExternalStore(
    subscribeToSidebarPrefs,
    () => {
      try {
        return localStorage.getItem(prefsKey)
      } catch {
        return null
      }
    },
    () => null
  )

  const preferences = useMemo<SidebarNavPreferences>(() => {
    if (!rawPrefsJson) return { order: [], hidden: [] }
    try {
      const parsed = JSON.parse(rawPrefsJson) as { order?: unknown; hidden?: unknown }
      return {
        order: Array.isArray(parsed.order) ? (parsed.order as string[]) : [],
        hidden: Array.isArray(parsed.hidden) ? (parsed.hidden as string[]) : [],
      }
    } catch {
      return { order: [], hidden: [] }
    }
  }, [rawPrefsJson])

  // Sincronizar con el servidor
  useEffect(() => {
    if (!effectiveTenantId) return
    const currentKey = `canchar_sidebar_nav_prefs_${effectiveTenantId}`

    getClubSidebarPreferences(effectiveTenantId).then((serverPrefs) => {
      if (serverPrefs) {
        try {
          localStorage.setItem(currentKey, JSON.stringify(serverPrefs))
          window.dispatchEvent(new CustomEvent('canchar-sidebar-prefs-changed'))
        } catch {}
      }
    }).catch(() => {})
  }, [effectiveTenantId])

  // Estado para colapsar/desplegar secciones (con persistencia en localStorage sin cascades)
  const rawCollapsedJson = useSyncExternalStore(
    subscribeToCollapsedSections,
    () => {
      try {
        return localStorage.getItem('canchar_sidebar_collapsed_sections')
      } catch {
        return null
      }
    },
    () => null
  )

  const collapsedSections = useMemo<Record<string, boolean>>(() => {
    if (!rawCollapsedJson) return {}
    try {
      const parsed = JSON.parse(rawCollapsedJson) as Record<string, boolean>
      return parsed && typeof parsed === 'object' ? parsed : {}
    } catch {
      return {}
    }
  }, [rawCollapsedJson])

  const toggleSectionCollapse = (sectionId: string) => {
    const next = { ...collapsedSections, [sectionId]: !collapsedSections[sectionId] }
    try {
      localStorage.setItem('canchar_sidebar_collapsed_sections', JSON.stringify(next))
      window.dispatchEvent(new CustomEvent('canchar-sidebar-collapsed-changed'))
    } catch {}
  }

  const handleSavePreferences = (newPrefs: SidebarNavPreferences) => {
    try {
      localStorage.setItem(prefsKey, JSON.stringify(newPrefs))
    } catch {}
    window.dispatchEvent(new CustomEvent('canchar-sidebar-prefs-changed'))
  }

  // Ordenar y filtrar ítems según las preferencias del club
  const finalNavItems: NavItem[] = []
  const itemMap = new Map(filteredNavItems.map((item) => [item.href, item]))

  // 1. Agregar según orden guardado (omitiendo los que el dueño haya ocultado)
  for (const href of preferences.order || []) {
    const item = itemMap.get(href)
    if (item) {
      if (!preferences.hidden?.includes(href)) {
        finalNavItems.push(item)
      }
      itemMap.delete(href)
    }
  }

  // 2. Agregar cualquier ítem restante permitido (que no haya sido ordenado todavía y no esté oculto)
  for (const remaining of itemMap.values()) {
    if (!preferences.hidden?.includes(remaining.href)) {
      finalNavItems.push(remaining)
    }
  }

  // Si por alguna razón se ocultaron todos, mantener los permitidos
  const displayedNavItems = finalNavItems.length > 0 ? finalNavItems : filteredNavItems

  const SECTIONS: { id: NavSectionKey; title: string }[] = [
    {
      id: 'operaciones',
      title: isStaff ? 'Operaciones de Encargado' : 'Operaciones',
    },
    {
      id: 'finanzas',
      title: 'Caja & Finanzas',
    },
    {
      id: 'configuracion',
      title: 'Configuración del Club',
    },
    {
      id: 'gestion',
      title: 'Gestión & Plan',
    },
  ]

  const groupedNavSections = SECTIONS.map((section) => ({
    ...section,
    items: displayedNavItems.filter((item) => (item.section || 'operaciones') === section.id),
  })).filter((section) => section.items.length > 0)

  return (
    <aside 
      className={cn(
        "flex flex-col bg-white dark:bg-[#070B14] select-none transition-colors duration-200",
        isMobile ? "w-full h-full" : "w-64 shrink-0 border-r border-slate-200/80 dark:border-white/[0.07]"
      )}
    >
      {/* Brand Header */}
      <div className="h-16 flex items-center justify-between px-4 border-b border-slate-200/80 dark:border-white/[0.07] bg-slate-50/70 dark:bg-[#070B14]">
        <div className="flex items-center gap-3 overflow-hidden">
          <div className="w-9 h-9 shrink-0 rounded-xl bg-linear-to-tr from-emerald-600 via-emerald-500 to-lime-400 flex items-center justify-center shadow-md shadow-emerald-600/20 dark:shadow-[0_0_16px_rgba(16,185,129,0.25)]">
            <Trophy className="w-4.5 h-4.5 text-slate-950" />
          </div>
          <div className="flex flex-col overflow-hidden">
            <span className="font-display font-bold text-sm text-slate-900 dark:text-white truncate tracking-tight">
              {tenantName}
            </span>
            {isStaff ? (
              <span className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                Encargado Operativo
              </span>
            ) : isSuperadmin ? (
              <span className="text-[10px] text-purple-600 dark:text-purple-400 font-semibold flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-purple-500 animate-pulse" />
                Superadmin Plataforma
              </span>
            ) : (
              <span className="text-[10px] text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Plan {currentPlan.courtsLabel}
              </span>
            )}
          </div>
        </div>

        {/* Botón de cerrar drawer móvil */}
        {isMobile && onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0 ml-2"
            aria-label="Cerrar menú"
          >
            <X className="w-5 h-5" />
          </button>
        )}

        {/* Botón para ocultar/colapsar menú lateral en Desktop */}
        {!isMobile && onCollapseToggle && (
          <button
            type="button"
            onClick={onCollapseToggle}
            aria-expanded={!isCollapsed}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer shrink-0 ml-1"
            title="Ocultar menú lateral"
            aria-label="Ocultar menú lateral"
          >
            <PanelLeftClose className="w-4 h-4 text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors" />
          </button>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-3.5 space-y-1 overflow-y-auto custom-scrollbar">
        {isActive && (
          <button
            type="button"
            onClick={() => {
              onClose?.()
              if (pathname !== '/dashboard') {
                router.push('/dashboard')
                setTimeout(() => {
                  window.dispatchEvent(new CustomEvent('open-quick-booking-modal'))
                }, 260)
              } else {
                window.dispatchEvent(new CustomEvent('open-quick-booking-modal'))
              }
            }}
            className="w-full mb-3 flex items-center justify-center gap-2 rounded-xl py-2.5 px-3 text-xs font-black bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-lime-400 dark:hover:bg-lime-300 dark:text-slate-950 shadow-sm dark:shadow-[0_0_20px_rgba(212,255,0,0.16)] transition-all active:scale-[0.98] cursor-pointer"
          >
            <Plus className="w-4 h-4 stroke-[2.75]" />
            <span>Nuevo Turno</span>
          </button>
        )}

        {isTrial && !isStaff && (
          <Link
            href="/dashboard/plan"
            onClick={() => onClose?.()}
            className="block mb-3 p-2.5 rounded-xl bg-linear-to-r from-emerald-50 via-teal-50/70 to-indigo-50 border border-emerald-200 hover:border-emerald-300 dark:from-emerald-500/15 dark:via-teal-500/10 dark:to-indigo-500/15 dark:border-emerald-500/30 dark:hover:border-emerald-500/50 transition-all group cursor-pointer shadow-xs"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-emerald-500/20 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
                  <Sparkles className="w-3.5 h-3.5 animate-pulse" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <span>15 Días Gratis</span>
                    {typeof trialDaysRemaining === 'number' && (
                      <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300 font-mono font-bold">
                        {trialDaysRemaining}d
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    {trialDueDate ? `Vence: ${trialDueDate}` : 'Prueba Bonificada'}
                  </div>
                </div>
              </div>
            </div>
          </Link>
        )}

        {groupedNavSections.map((group, groupIdx) => {
          const isCollapsed = !!collapsedSections[group.id]

          return (
            <div key={group.id} className={cn("space-y-0.5", groupIdx > 0 && "pt-2.5")}>
              <div className="flex items-center justify-between px-2.5 pb-1">
                <button
                  type="button"
                  onClick={() => toggleSectionCollapse(group.id)}
                  className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-300 transition-colors cursor-pointer select-none truncate"
                  title={isCollapsed ? `Desplegar ${group.title}` : `Colapsar ${group.title}`}
                >
                  <ChevronDown
                    className={cn(
                      "w-3 h-3 text-slate-400 transition-transform duration-200 shrink-0",
                      isCollapsed && "-rotate-90 text-slate-500"
                    )}
                  />
                  <span className="truncate">{group.title}</span>
                  {isCollapsed && (
                    <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-slate-200/60 dark:bg-slate-800 text-slate-500 font-mono font-medium">
                      {group.items.length}
                    </span>
                  )}
                </button>

                {groupIdx === 0 && !isStaff && (
                  <button
                    type="button"
                    onClick={() => setShowCustomizeModal(true)}
                    className="text-[10px] text-slate-500 hover:text-emerald-700 dark:text-slate-400 dark:hover:text-emerald-400 flex items-center gap-1 transition-colors px-1.5 py-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-900 border border-transparent hover:border-slate-200 dark:hover:border-slate-800 cursor-pointer font-semibold shrink-0"
                    title="Personalizar orden y visibilidad del menú"
                  >
                    <SlidersHorizontal className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                    <span>Editar</span>
                  </button>
                )}
              </div>

              {!isCollapsed && (
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const isActive_item = item.exact 
                      ? pathname === item.href 
                      : pathname.startsWith(item.href)
                    const isNavigatingThis = navigatingHref === item.href && !isActive_item

                    const Icon = item.icon

                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onMouseEnter={() => {
                          try {
                            router.prefetch(item.href)
                          } catch {}
                        }}
                        onClick={() => {
                          if (pathname !== item.href) {
                            setNavigatingHref(item.href)
                          }
                          onClose?.()
                        }}
                        prefetch={true}
                        className={cn(
                          'relative flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold transition-all duration-150',
                          isActive_item
                            ? 'bg-emerald-500/12 text-emerald-800 dark:bg-white/[0.07] dark:text-white border border-emerald-500/25 dark:border-white/[0.12] shadow-2xs font-bold'
                            : isNavigatingThis
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-lime-300 border border-emerald-500/30 animate-pulse font-bold'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100/80 dark:hover:bg-white/[0.04]'
                        )}
                      >
                        {isActive_item && (
                          <span
                            aria-hidden="true"
                            className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-emerald-600 dark:bg-lime-400"
                          />
                        )}
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Icon className={cn('w-4 h-4 shrink-0', isActive_item || isNavigatingThis ? 'text-emerald-600 dark:text-lime-400' : 'text-slate-500 dark:text-slate-400')} />
                          <span className="truncate">{item.title}</span>
                        </div>
                        {isNavigatingThis && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600 dark:text-lime-400 shrink-0 ml-1.5" />
                        )}
                      </Link>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}

        {!(!isActive && !isSuperadmin) && (
          <>
            <div className="pt-6 px-3 pb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Portal Público
            </div>

            <Link
              href={`/club/${tenantSlug}`}
              target="_blank"
              onClick={() => onClose?.()}
              className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-slate-900/60 transition-colors group"
            >
              <div className="flex items-center gap-3">
                <ExternalLink className="w-4 h-4 text-slate-500 dark:text-slate-400 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors" />
                <span>Ver Portal Jugador</span>
              </div>
              <span className="text-[10px] bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-bold">
                En vivo
              </span>
            </Link>
          </>
        )}

        {isSuperadmin && (
          <>
            <div className="pt-6 px-3 pb-2 text-[10px] font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400">
              SaaS Admin
            </div>
            <Link
              href="/superadmin"
              onClick={() => onClose?.()}
              className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold text-purple-700 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-950/30 border border-purple-200 dark:border-purple-900/30 transition-colors"
            >
              <ShieldCheck className="w-4 h-4 text-purple-600 dark:text-purple-400" />
              <span>Superadmin Panel</span>
            </Link>
          </>
        )}
      </nav>

      {/* Footer Acciones de Usuario (Redes Sociales, Cambiar Contraseña y Cerrar Sesión) */}
      <div className="p-3 border-t border-slate-200/80 dark:border-white/[0.07] bg-slate-50/70 dark:bg-[#060911] space-y-1">
        <button
          type="button"
          onClick={() => {
            onClose?.()
            window.dispatchEvent(new CustomEvent('open-pwa-install-dialog'))
          }}
          className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-400/90 hover:text-emerald-800 dark:hover:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition-colors cursor-pointer group"
          title="Instalar CancharClub en pantalla de inicio"
        >
          <div className="flex items-center gap-3">
            <Smartphone className="w-4 h-4 text-emerald-600 dark:text-emerald-400 group-hover:scale-110 transition-transform" />
            <span>Instalar App Móvil</span>
          </div>
          <span className="px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300 text-[10px] font-bold border border-emerald-200 dark:border-emerald-500/30">
            PWA
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            onClose?.()
            window.dispatchEvent(new CustomEvent('open-social-links-modal'))
          }}
          className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/20 transition-colors cursor-pointer"
        >
          <Share2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400/80" />
          <span>Redes Sociales</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onClose?.()
            window.dispatchEvent(new CustomEvent('open-change-password-modal'))
          }}
          className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-amber-700 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/20 transition-colors cursor-pointer"
        >
          <KeyRound className="w-4 h-4 text-amber-600 dark:text-amber-400/80" />
          <span>Cambiar Contraseña</span>
        </button>

        <form 
          action="/auth/logout" 
          method="post" 
          onSubmit={() => {
            setIsLoggingOut(true)
            clearClientSensitiveStorage()
            onClose?.()
          }}
        >
          <button
            type="submit"
            disabled={isLoggingOut}
            className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/20 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isLoggingOut ? (
              <Loader2 className="w-4 h-4 animate-spin text-rose-600 dark:text-rose-400 shrink-0" />
            ) : (
              <LogOut className="w-4 h-4 shrink-0" />
            )}
            <span>{isLoggingOut ? 'Cerrando sesión...' : 'Cerrar Sesión'}</span>
          </button>
        </form>
      </div>

      {!isStaff && (
        <CustomizeMenuModal
          isOpen={showCustomizeModal}
          onClose={() => setShowCustomizeModal(false)}
          tenantId={effectiveTenantId}
          availableItems={filteredNavItems.map((i) => ({
            href: i.href,
            title: i.title,
            icon: i.icon,
          }))}
          currentPreferences={preferences}
          onSavePreferences={handleSavePreferences}
        />
      )}
    </aside>
  )
}
