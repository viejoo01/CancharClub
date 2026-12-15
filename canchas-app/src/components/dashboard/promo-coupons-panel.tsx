'use client'

import { useEffect, useState, useCallback } from 'react'
import { Ticket, Plus, Pencil, Trash2, Power, Loader2, CheckCircle2, XCircle, Calendar, Users } from 'lucide-react'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'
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
import { toast } from 'sonner'
import { formatARS } from '@/lib/utils'
import {
  getTenantCoupons,
  saveTenantCoupon,
  deleteTenantCoupon,
  type PromoCoupon,
} from '@/actions/coupons-and-wallet.actions'

interface PromoCouponsPanelProps {
  tenantId: string | null | undefined
  isOwner: boolean
}

export function PromoCouponsPanel({ tenantId, isOwner }: PromoCouponsPanelProps) {
  const [coupons, setCoupons] = useState<PromoCoupon[]>([])
  const [loading, setLoading] = useState(false)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editingCoupon, setEditingCoupon] = useState<PromoCoupon | null>(null)

  const [code, setCode] = useState('')
  const [discountType, setDiscountType] = useState<'PERCENT' | 'FIXED_ARS'>('PERCENT')
  const [discountValue, setDiscountValue] = useState('15')
  const [minAmountArs, setMinAmountArs] = useState('')
  const [maxUses, setMaxUses] = useState('')
  const [expiresAt, setExpiresAt] = useState('')
  const [isActive, setIsActive] = useState(true)

  const loadCoupons = useCallback(async () => {
    if (!tenantId) return
    try {
      const list = await getTenantCoupons(tenantId)
      setCoupons(list || [])
    } catch {
      setCoupons([])
    } finally {
      setLoading(false)
    }
  }, [tenantId])

  useEffect(() => {
    if (!tenantId) return
    let active = true
    getTenantCoupons(tenantId)
      .then((list) => {
        if (active) setCoupons(list || [])
      })
      .catch(() => {
        if (active) setCoupons([])
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [tenantId])

  const openCreateModal = () => {
    if (!isOwner) {
      toast.error('Solo el dueño del club puede crear cupones promocionales.')
      return
    }
    setEditingCoupon(null)
    setCode('')
    setDiscountType('PERCENT')
    setDiscountValue('15')
    setMinAmountArs('')
    setMaxUses('')
    setExpiresAt('')
    setIsActive(true)
    setIsModalOpen(true)
  }

  const openEditModal = (c: PromoCoupon) => {
    if (!isOwner) {
      toast.error('Solo el dueño del club puede editar cupones promocionales.')
      return
    }
    setEditingCoupon(c)
    setCode(c.code)
    setDiscountType(c.discountType)
    setDiscountValue(String(c.discountValue))
    setMinAmountArs(c.minAmountArs && c.minAmountArs > 0 ? String(c.minAmountArs) : '')
    setMaxUses(c.maxUses && c.maxUses > 0 ? String(c.maxUses) : '')
    setExpiresAt(c.expiresAt ? c.expiresAt.slice(0, 10) : '')
    setIsActive(c.isActive)
    setIsModalOpen(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!tenantId) return
    setSaving(true)
    try {
      const res = await saveTenantCoupon(tenantId, {
        id: editingCoupon?.id,
        code: code.trim().toUpperCase(),
        discountType,
        discountValue: Number(discountValue) || 0,
        minAmountArs: minAmountArs ? Number(minAmountArs) : 0,
        maxUses: maxUses ? Number(maxUses) : null,
        expiresAt: expiresAt ? expiresAt.slice(0, 10) : null,
        isActive,
      })

      if (!res.success || !res.coupon) {
        toast.error(res.error || 'No se pudo guardar el cupón')
        return
      }

      toast.success(editingCoupon ? 'Cupón actualizado correctamente' : 'Cupón creado correctamente')
      setIsModalOpen(false)
      await loadCoupons()
    } catch {
      toast.error('Error al guardar cupón promocional')
    } finally {
      setSaving(false)
    }
  }

  const handleToggleActive = async (c: PromoCoupon) => {
    if (!tenantId || !isOwner) return
    const res = await saveTenantCoupon(tenantId, {
      id: c.id,
      code: c.code,
      discountType: c.discountType,
      discountValue: c.discountValue,
      minAmountArs: c.minAmountArs,
      maxUses: c.maxUses,
      expiresAt: c.expiresAt,
      isActive: !c.isActive,
    })
    if (res.success) {
      toast.success(c.isActive ? `Cupón ${c.code} desactivado` : `Cupón ${c.code} activado`)
      await loadCoupons()
    } else {
      toast.error(res.error || 'Error cambiando estado del cupón')
    }
  }

  const handleDelete = async (c: PromoCoupon) => {
    if (!tenantId || !isOwner) return
    if (!confirm(`¿Eliminar el cupón "${c.code}"?`)) return
    const res = await deleteTenantCoupon(tenantId, c.id)
    if (res.success) {
      toast.success(`Cupón ${c.code} eliminado`)
      await loadCoupons()
    } else {
      toast.error(res.error || 'No se pudo eliminar el cupón')
    }
  }

  return (
    <Card className="bg-[#0C1220] border-white/[0.08] rounded-2xl">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4">
        <div className="space-y-1">
          <CardTitle className="font-display text-base font-bold text-white flex items-center gap-2">
            <Ticket className="w-4 h-4 text-lime-400" />
            <span>Cupones Promocionales</span>
          </CardTitle>
          <CardDescription className="text-xs text-slate-400">
            Códigos de descuento aplicables por jugadores en el checkout online.
          </CardDescription>
        </div>

        {isOwner && (
          <Button
            type="button"
            size="sm"
            onClick={openCreateModal}
            className="bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-lime-400 dark:hover:bg-lime-300 dark:text-slate-950 font-black text-xs rounded-xl gap-1.5 h-9 shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Nuevo Cupón</span>
          </Button>
        )}
      </CardHeader>

      <CardContent>
        {loading ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
            <span>Cargando cupones...</span>
          </div>
        ) : coupons.length === 0 ? (
          <div className="py-8 px-4 rounded-xl border border-dashed border-slate-800 text-center space-y-2">
            <Ticket className="w-7 h-7 text-slate-500 mx-auto" />
            <p className="text-xs font-medium text-slate-300">Todavía no creaste cupones promocionales</p>
            <p className="text-[11px] text-slate-500">
              Creá códigos de porcentaje (%) o monto fijo en ARS para promocionar horarios valle o clientes frecuentes.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {coupons.map((c) => (
              <div
                key={c.id}
                className={`p-3.5 rounded-xl border flex flex-col justify-between gap-3 transition-colors ${
                  c.isActive
                    ? 'bg-[#080D18] border-white/[0.08]'
                    : 'bg-[#080D18]/50 border-white/[0.05] opacity-70'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-black text-sm text-white tracking-wider bg-slate-900 px-2 py-0.5 rounded-lg border border-slate-700">
                        {c.code}
                      </span>
                      <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px] font-bold">
                        {c.discountType === 'PERCENT' ? `${c.discountValue}% OFF` : `-${formatARS(c.discountValue)}`}
                      </Badge>
                      {c.isActive ? (
                        <Badge className="bg-teal-500/15 text-teal-300 border-teal-500/30 text-[10px] gap-1">
                          <CheckCircle2 className="w-2.5 h-2.5" />
                          Activo
                        </Badge>
                      ) : (
                        <Badge className="bg-slate-800 text-slate-400 border-slate-700 text-[10px] gap-1">
                          <XCircle className="w-2.5 h-2.5" />
                          Inactivo
                        </Badge>
                      )}
                    </div>

                    <div className="flex items-center flex-wrap gap-3 text-[11px] text-slate-400 pt-1">
                      <span className="flex items-center gap-1">
                        <Users className="w-3 h-3 text-slate-500" />
                        Usos: <strong className="text-slate-200">{c.usedCount}{c.maxUses ? `/${c.maxUses}` : ''}</strong>
                      </span>
                      {c.minAmountArs && c.minAmountArs > 0 ? (
                        <span>Mínimo: <strong className="text-slate-200">{formatARS(c.minAmountArs)}</strong></span>
                      ) : null}
                      {c.expiresAt ? (
                        <span className="flex items-center gap-1">
                          <Calendar className="w-3 h-3 text-slate-500" />
                          Vence: <strong className="text-slate-200">{c.expiresAt.slice(0, 10)}</strong>
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {isOwner && (
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => handleToggleActive(c)}
                        title={c.isActive ? 'Desactivar cupón' : 'Activar cupón'}
                        className="h-8 w-8 p-0 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg"
                      >
                        <Power className={`w-3.5 h-3.5 ${c.isActive ? 'text-emerald-400' : 'text-slate-500'}`} />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => openEditModal(c)}
                        title="Editar cupón"
                        className="h-8 w-8 p-0 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => handleDelete(c)}
                        title="Eliminar cupón"
                        className="h-8 w-8 p-0 text-rose-400 hover:text-rose-300 hover:bg-rose-950/40 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
        <DialogContent className="max-w-md bg-slate-900 border-slate-800 text-slate-100 rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-white flex items-center gap-2">
              <Ticket className="w-4 h-4 text-emerald-400" />
              <span>{editingCoupon ? 'Editar Cupón Promocional' : 'Nuevo Cupón Promocional'}</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-400">
              Configurá código, descuento y restricciones para reservas online.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSave} className="space-y-3.5 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="coupon-code" className="text-xs font-semibold text-slate-300">
                Código del cupón *
              </Label>
              <Input
                id="coupon-code"
                required
                placeholder="Ej. VERANO20"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
                className="h-10 bg-slate-950 border-slate-800 text-white text-xs font-mono uppercase rounded-xl"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="coupon-type" className="text-xs font-semibold text-slate-300">
                  Tipo de descuento
                </Label>
                <select
                  id="coupon-type"
                  value={discountType}
                  onChange={(e) => setDiscountType(e.target.value === 'FIXED_ARS' ? 'FIXED_ARS' : 'PERCENT')}
                  className="w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
                >
                  <option value="PERCENT">Porcentaje (%)</option>
                  <option value="FIXED_ARS">Monto fijo (ARS)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="coupon-value" className="text-xs font-semibold text-slate-300">
                  {discountType === 'PERCENT' ? 'Descuento (%) *' : 'Descuento ($ ARS) *'}
                </Label>
                <Input
                  id="coupon-value"
                  type="number"
                  required
                  min={1}
                  max={discountType === 'PERCENT' ? 90 : undefined}
                  value={discountValue}
                  onChange={(e) => setDiscountValue(e.target.value)}
                  className="h-10 bg-slate-950 border-slate-800 text-white text-xs font-mono rounded-xl"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="coupon-min" className="text-xs font-semibold text-slate-300">
                  Compra mínima ($ ARS)
                </Label>
                <Input
                  id="coupon-min"
                  type="number"
                  min={0}
                  placeholder="Sin mínimo"
                  value={minAmountArs}
                  onChange={(e) => setMinAmountArs(e.target.value)}
                  className="h-10 bg-slate-950 border-slate-800 text-white text-xs font-mono rounded-xl"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="coupon-max-uses" className="text-xs font-semibold text-slate-300">
                  Usos máximos
                </Label>
                <Input
                  id="coupon-max-uses"
                  type="number"
                  min={1}
                  placeholder="Ilimitado"
                  value={maxUses}
                  onChange={(e) => setMaxUses(e.target.value)}
                  className="h-10 bg-slate-950 border-slate-800 text-white text-xs font-mono rounded-xl"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 items-end">
              <div className="space-y-1.5">
                <Label htmlFor="coupon-expires" className="text-xs font-semibold text-slate-300">
                  Vencimiento (opcional)
                </Label>
                <Input
                  id="coupon-expires"
                  type="date"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  className="h-10 bg-slate-950 border-slate-800 text-white text-xs rounded-xl"
                />
              </div>

              <label className="flex items-center gap-2 h-10 px-3 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="w-4 h-4 accent-emerald-500 rounded"
                />
                <span>Cupón activo</span>
              </label>
            </div>

            <DialogFooter className="gap-2 pt-3 border-t border-slate-800">
              <Button type="button" variant="ghost" onClick={() => setIsModalOpen(false)} className="h-10 text-xs">
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={saving}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold h-10 text-xs"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                <span>{editingCoupon ? 'Guardar Cambios' : 'Crear Cupón'}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
