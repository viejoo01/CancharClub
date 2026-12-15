'use client'

import { useEffect, useState, useCallback } from 'react'
import { Package, Plus, Pencil, Trash2, Power, Loader2, CheckCircle2, XCircle, Sparkles } from 'lucide-react'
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
  getTenantClubExtras,
  saveTenantClubExtra,
  deleteTenantClubExtra,
  type ClubExtraItem,
} from '@/actions/club-extras.actions'

interface ClubExtrasPanelProps {
  tenantId: string | null | undefined
  isOwner: boolean
}

const PRESET_EXTRAS: Array<{ name: string; priceArs: number; maxQty: number; pricingMode: 'PER_UNIT' | 'FLAT' }> = [
  { name: 'Alquiler de paleta', priceArs: 3500, maxQty: 4, pricingMode: 'PER_UNIT' },
  { name: 'Tubo de pelotas nuevas', priceArs: 9000, maxQty: 2, pricingMode: 'PER_UNIT' },
  { name: 'Pecheras y pelota', priceArs: 3000, maxQty: 1, pricingMode: 'FLAT' },
]

export function ClubExtrasPanel({ tenantId, isOwner }: ClubExtrasPanelProps) {
  const [extras, setExtras] = useState<ClubExtraItem[]>([])
  const [loading, setLoading] = useState(false)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editingExtra, setEditingExtra] = useState<ClubExtraItem | null>(null)

  const [name, setName] = useState('')
  const [priceArs, setPriceArs] = useState('3500')
  const [pricingMode, setPricingMode] = useState<'PER_UNIT' | 'FLAT'>('PER_UNIT')
  const [maxQty, setMaxQty] = useState('4')
  const [isActive, setIsActive] = useState(true)

  const reloadExtras = useCallback(async () => {
    if (!tenantId) return
    try {
      const list = await getTenantClubExtras(tenantId)
      setExtras(list || [])
    } catch {
      setExtras([])
    } finally {
      setLoading(false)
    }
  }, [tenantId])

  useEffect(() => {
    if (!tenantId) return
    let active = true
    getTenantClubExtras(tenantId)
      .then((list) => {
        if (active) setExtras(list || [])
      })
      .catch(() => {
        if (active) setExtras([])
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [tenantId])

  const openCreateModal = (preset?: (typeof PRESET_EXTRAS)[number]) => {
    if (!isOwner) {
      toast.error('Solo el dueño del club puede configurar extras.')
      return
    }
    setEditingExtra(null)
    setName(preset?.name || '')
    setPriceArs(String(preset?.priceArs || 3500))
    setPricingMode(preset?.pricingMode || 'PER_UNIT')
    setMaxQty(String(preset?.maxQty || 4))
    setIsActive(true)
    setIsModalOpen(true)
  }

  const openEditModal = (ex: ClubExtraItem) => {
    if (!isOwner) {
      toast.error('Solo el dueño del club puede editar extras.')
      return
    }
    setEditingExtra(ex)
    setName(ex.name)
    setPriceArs(String(ex.priceArs))
    setPricingMode(ex.pricingMode)
    setMaxQty(String(ex.maxQty))
    setIsActive(ex.isActive)
    setIsModalOpen(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!tenantId) return
    setSaving(true)
    try {
      const res = await saveTenantClubExtra(tenantId, {
        id: editingExtra?.id,
        name,
        priceArs: Number(priceArs) || 0,
        pricingMode,
        maxQty: Number(maxQty) || 4,
        isActive,
      })
      if (!res.success) {
        toast.error(res.error || 'Error guardando extra')
        return
      }
      toast.success(editingExtra ? 'Extra actualizado' : 'Extra agregado al checkout')
      setIsModalOpen(false)
      await reloadExtras()
    } catch {
      toast.error('Error guardando extra')
    } finally {
      setSaving(false)
    }
  }

  const handleToggleActive = async (ex: ClubExtraItem) => {
    if (!tenantId || !isOwner) return
    const res = await saveTenantClubExtra(tenantId, {
      ...ex,
      isActive: !ex.isActive,
    })
    if (res.success) {
      toast.success(ex.isActive ? `${ex.name} desactivado` : `${ex.name} activado`)
      await reloadExtras()
    }
  }

  const handleDelete = async (ex: ClubExtraItem) => {
    if (!tenantId || !isOwner) return
    if (!confirm(`¿Eliminar "${ex.name}"?`)) return
    const res = await deleteTenantClubExtra(tenantId, ex.id)
    if (res.success) {
      toast.success(`${ex.name} eliminado`)
      await reloadExtras()
    }
  }

  return (
    <Card className="bg-[#0C1220] border-white/[0.08] rounded-2xl">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4">
        <div className="space-y-1">
          <CardTitle className="font-display text-base font-bold text-white flex items-center gap-2">
            <Package className="w-4 h-4 text-lime-400" />
            <span>Extras y Alquiler de Equipamiento</span>
          </CardTitle>
          <CardDescription className="text-xs text-slate-400">
            Paletas, pelotas o pecheras opcionales que los jugadores pueden sumar al reservar cancha.
          </CardDescription>
        </div>

        {isOwner && (
          <Button
            type="button"
            size="sm"
            onClick={() => openCreateModal()}
            className="bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-lime-400 dark:hover:bg-lime-300 dark:text-slate-950 font-black text-xs rounded-xl gap-1.5 h-9 shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Nuevo Extra</span>
          </Button>
        )}
      </CardHeader>

      <CardContent className="space-y-4">
        {isOwner && (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] text-slate-400 font-semibold flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-emerald-400" />
              Sugerencias rápidas:
            </span>
            {PRESET_EXTRAS.map((preset) => (
              <button
                key={preset.name}
                type="button"
                onClick={() => openCreateModal(preset)}
                className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 hover:border-emerald-500/40 text-[11px] text-slate-300 hover:text-white transition-colors cursor-pointer"
              >
                + {preset.name} ({formatARS(preset.priceArs)})
              </button>
            ))}
          </div>
        )}

        {loading ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
            <span>Cargando extras...</span>
          </div>
        ) : extras.length === 0 ? (
          <div className="py-8 px-4 rounded-xl border border-dashed border-slate-800 text-center space-y-1.5">
            <Package className="w-7 h-7 text-slate-500 mx-auto" />
            <p className="text-xs font-medium text-slate-300">Sin extras de equipamiento configurados</p>
            <p className="text-[11px] text-slate-500">
              Agregá alquiler de paletas, tubos de pelotas o pecheras para aumentar el ticket por turno.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {extras.map((ex) => (
              <div
                key={ex.id}
                className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 ${
                  ex.isActive ? 'bg-[#080D18] border-white/[0.08]' : 'bg-[#080D18]/50 border-white/[0.05] opacity-65'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-sm text-white truncate">{ex.name}</span>
                    <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px] font-mono">
                      +{formatARS(ex.priceArs)} {ex.pricingMode === 'PER_UNIT' ? 'c/u' : 'fijo'}
                    </Badge>
                    {ex.isActive ? (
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
                  <p className="text-[11px] text-slate-400">
                    {ex.pricingMode === 'PER_UNIT' ? `Máximo por reserva: ${ex.maxQty} unidades` : 'Cargo único por turno'}
                  </p>
                </div>

                {isOwner && (
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => handleToggleActive(ex)}
                      className="h-8 w-8 p-0 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg"
                    >
                      <Power className={`w-3.5 h-3.5 ${ex.isActive ? 'text-emerald-400' : 'text-slate-500'}`} />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => openEditModal(ex)}
                      className="h-8 w-8 p-0 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => handleDelete(ex)}
                      className="h-8 w-8 p-0 text-rose-400 hover:text-rose-300 hover:bg-rose-950/40 rounded-lg"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
        <DialogContent className="max-w-md bg-slate-900 border-slate-800 text-slate-100 rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-white flex items-center gap-2">
              <Package className="w-4 h-4 text-emerald-400" />
              <span>{editingExtra ? 'Editar Extra de Cancha' : 'Nuevo Extra de Cancha'}</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-400">
              Se ofrecerá al jugador durante el zoom de cancha y en el checkout.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSave} className="space-y-3.5 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="extra-name" className="text-xs font-semibold text-slate-300">
                Nombre del extra *
              </Label>
              <Input
                id="extra-name"
                required
                placeholder="Ej. Alquiler de paleta"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-10 bg-slate-950 border-slate-800 text-white text-xs rounded-xl"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="extra-price" className="text-xs font-semibold text-slate-300">
                  Precio ($ ARS) *
                </Label>
                <Input
                  id="extra-price"
                  type="number"
                  required
                  min={1}
                  value={priceArs}
                  onChange={(e) => setPriceArs(e.target.value)}
                  className="h-10 bg-slate-950 border-slate-800 text-white text-xs font-mono rounded-xl"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="extra-mode" className="text-xs font-semibold text-slate-300">
                  Modalidad de cobro
                </Label>
                <select
                  id="extra-mode"
                  value={pricingMode}
                  onChange={(e) => setPricingMode(e.target.value === 'FLAT' ? 'FLAT' : 'PER_UNIT')}
                  className="w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
                >
                  <option value="PER_UNIT">Por unidad (x cantidad)</option>
                  <option value="FLAT">Monto fijo por turno</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 items-end">
              {pricingMode === 'PER_UNIT' && (
                <div className="space-y-1.5">
                  <Label htmlFor="extra-max" className="text-xs font-semibold text-slate-300">
                    Cantidad máxima
                  </Label>
                  <Input
                    id="extra-max"
                    type="number"
                    min={1}
                    max={20}
                    value={maxQty}
                    onChange={(e) => setMaxQty(e.target.value)}
                    className="h-10 bg-slate-950 border-slate-800 text-white text-xs font-mono rounded-xl"
                  />
                </div>
              )}

              <label className="flex items-center gap-2 h-10 px-3 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="w-4 h-4 accent-emerald-500 rounded"
                />
                <span>Extra activo</span>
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
                <span>{editingExtra ? 'Guardar Cambios' : 'Agregar Extra'}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
