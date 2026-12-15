import 'server-only'

import { createServiceClient } from '@/lib/supabase/server'
import {
  validateSelectedExtras,
  type ClubExtraItem,
  type ValidatedExtrasSummary,
} from '@/lib/aerial-map-utils'

export type { ClubExtraItem, ValidatedExtrasSummary }
export { validateSelectedExtras }

export async function readTenantClubExtrasInternal(
  tenantId: string
): Promise<{ extras: ClubExtraItem[]; meta: Record<string, unknown> }> {
  const supabase = await createServiceClient()
  const { data: tenantRow } = await supabase
    .from('tenants')
    .select('description')
    .eq('id', tenantId)
    .maybeSingle()

  let meta: Record<string, unknown> = {}
  if (tenantRow?.description) {
    try {
      const parsed = JSON.parse(tenantRow.description)
      if (parsed && typeof parsed === 'object') {
        meta = parsed as Record<string, unknown>
      }
    } catch {
      meta = {}
    }
  }

  const rawExtras = Array.isArray(meta.club_extras) ? meta.club_extras : []
  const extras: ClubExtraItem[] = rawExtras
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item): ClubExtraItem => ({
      id: String(item.id || crypto.randomUUID()),
      name: String(item.name || '').trim(),
      priceArs: Math.max(0, Math.round(Number(item.priceArs) || 0)),
      maxQty: Math.max(1, Math.min(20, Math.round(Number(item.maxQty) || 4))),
      pricingMode: item.pricingMode === 'FLAT' ? 'FLAT' : 'PER_UNIT',
      isActive: item.isActive !== false,
    }))
    .filter((e) => e.name.length > 0 && e.priceArs > 0)

  return { extras, meta }
}

export async function writeTenantClubExtrasInternal(
  tenantId: string,
  currentMeta: Record<string, unknown>,
  extras: ClubExtraItem[]
): Promise<{ success: boolean; error?: string }> {
  const supabase = await createServiceClient()
  const nextMeta = {
    ...currentMeta,
    club_extras: extras,
  }

  const { error } = await supabase
    .from('tenants')
    .update({ description: JSON.stringify(nextMeta) })
    .eq('id', tenantId)

  if (error) {
    return { success: false, error: error.message }
  }
  return { success: true }
}
