'use server'

import { revalidatePath } from 'next/cache'
import { assertTenantAdmin, assertTenantMember } from '@/lib/auth-security'
import {
  readTenantClubExtrasInternal,
  writeTenantClubExtrasInternal,
  type ClubExtraItem,
} from '@/lib/club-extras.server'

export type { ClubExtraItem }

export async function getTenantClubExtras(tenantId: string): Promise<ClubExtraItem[]> {
  try {
    const cleanTenantId = (tenantId || '').trim()
    if (!cleanTenantId) return []

    const auth = await assertTenantMember(cleanTenantId)
    if (!auth.authorized) return []

    const { extras } = await readTenantClubExtrasInternal(cleanTenantId)
    return extras
  } catch (err) {
    console.error('[getTenantClubExtras] Error:', err)
    return []
  }
}

export async function saveTenantClubExtra(
  tenantId: string,
  input: {
    id?: string
    name: string
    priceArs: number
    maxQty?: number
    pricingMode?: 'PER_UNIT' | 'FLAT'
    isActive?: boolean
  }
): Promise<{ success: boolean; extra?: ClubExtraItem; error?: string }> {
  try {
    const cleanTenantId = (tenantId || '').trim()
    if (!cleanTenantId) return { success: false, error: 'Club no especificado.' }

    const auth = await assertTenantAdmin(cleanTenantId)
    if (!auth.authorized) return { success: false, error: auth.error || 'No autorizado.' }

    const name = (input.name || '').trim()
    if (name.length < 2 || name.length > 60) {
      return { success: false, error: 'El nombre del extra debe tener entre 2 y 60 caracteres.' }
    }

    const priceArs = Math.round(Number(input.priceArs) || 0)
    if (priceArs <= 0) {
      return { success: false, error: 'El precio del extra debe ser mayor a $0.' }
    }

    const { extras, meta } = await readTenantClubExtrasInternal(cleanTenantId)
    const existing = input.id ? extras.find((e) => e.id === input.id) : undefined

    const nextExtra: ClubExtraItem = {
      id: existing?.id || crypto.randomUUID(),
      name,
      priceArs,
      maxQty:
        input.pricingMode === 'FLAT'
          ? 1
          : Math.max(1, Math.min(20, Math.round(Number(input.maxQty) || 4))),
      pricingMode: input.pricingMode === 'FLAT' ? 'FLAT' : 'PER_UNIT',
      isActive: input.isActive !== undefined ? input.isActive : true,
    }

    const nextExtras = existing
      ? extras.map((e) => (e.id === existing.id ? nextExtra : e))
      : [nextExtra, ...extras]

    const writeRes = await writeTenantClubExtrasInternal(cleanTenantId, meta, nextExtras)
    if (!writeRes.success) {
      return { success: false, error: writeRes.error || 'Error guardando extra del club.' }
    }

    revalidatePath('/dashboard/precios')
    revalidatePath('/club/[slug]', 'page')
    return { success: true, extra: nextExtra }
  } catch (err) {
    console.error('[saveTenantClubExtra] Error:', err)
    return { success: false, error: 'Error al guardar extra del club.' }
  }
}

export async function deleteTenantClubExtra(
  tenantId: string,
  extraId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const cleanTenantId = (tenantId || '').trim()
    if (!cleanTenantId || !extraId) return { success: false, error: 'Parámetros inválidos.' }

    const auth = await assertTenantAdmin(cleanTenantId)
    if (!auth.authorized) return { success: false, error: auth.error || 'No autorizado.' }

    const { extras, meta } = await readTenantClubExtrasInternal(cleanTenantId)
    const nextExtras = extras.filter((e) => e.id !== extraId)
    const writeRes = await writeTenantClubExtrasInternal(cleanTenantId, meta, nextExtras)
    if (!writeRes.success) {
      return { success: false, error: writeRes.error || 'No se pudo eliminar el extra.' }
    }

    revalidatePath('/dashboard/precios')
    revalidatePath('/club/[slug]', 'page')
    return { success: true }
  } catch (err) {
    console.error('[deleteTenantClubExtra] Error:', err)
    return { success: false, error: 'Error eliminando extra del club.' }
  }
}
