'use server'

import { createServiceClient } from '@/lib/supabase/server'
import { getArgentinaTodayIso } from '@/lib/utils'
import { getPhoneSearchVariants } from '@/lib/wallet.server'

export interface PlayerWallet {
  phone: string
  balanceArs: number
  lastUpdated: string
  history: {
    id: string
    date: string
    concept: string
    amountArs: number
    type: 'CREDIT' | 'DEBIT'
  }[]
}

/**
 * Consulta el saldo a favor de un jugador directamente desde la tabla persistente customer_credits
 */
export async function getPlayerWalletBalance(rawPhone: string, tenantId?: string): Promise<PlayerWallet> {
  const { cleanPhone, orCondition } = getPhoneSearchVariants(rawPhone)
  if (cleanPhone.length < 8 || !tenantId || !tenantId.trim()) {
    return {
      phone: cleanPhone || '',
      balanceArs: 0,
      lastUpdated: getArgentinaTodayIso(),
      history: []
    }
  }

  try {
    const supabase = await createServiceClient()
    const cleanTenantId = tenantId.trim()
    const { data: credits, error } = await supabase
      .from('customer_credits')
      .select('id, amount_ars, status, reason, created_at, used_at, expires_at')
      .eq('tenant_id', cleanTenantId)
      .or(orCondition)

    if (error || !credits) {
      return {
        phone: cleanPhone,
        balanceArs: 0,
        lastUpdated: getArgentinaTodayIso(),
        history: []
      }
    }

    const now = new Date()
    const nowIso = now.toISOString()
    const availableCredits = credits.filter(c => {
      const isAvailable = c.status === 'AVAILABLE'
      const notExpired = !c.expires_at || c.expires_at > nowIso
      return isAvailable && notExpired
    })
    const balanceArs = availableCredits.reduce((sum, c) => sum + (Number(c.amount_ars) || 0), 0)

    const history = credits.map(c => {
      const isExpired = c.status === 'AVAILABLE' && Boolean(c.expires_at && c.expires_at <= nowIso)
      return {
        id: c.id,
        date: c.created_at ? getArgentinaTodayIso(new Date(c.created_at)) : getArgentinaTodayIso(),
        concept: isExpired ? `${c.reason || 'Saldo a favor'} (Vencido)` : (c.reason || 'Saldo a favor por cancelación'),
        amountArs: Number(c.amount_ars) || 0,
        type: (c.status === 'USED' ? 'DEBIT' : 'CREDIT') as 'CREDIT' | 'DEBIT'
      }
    })

    return {
      phone: cleanPhone,
      balanceArs,
      lastUpdated: getArgentinaTodayIso(),
      history
    }
  } catch (err) {
    console.error('[getPlayerWalletBalance] Error querying customer_credits:', err)
    return {
      phone: cleanPhone,
      balanceArs: 0,
      lastUpdated: getArgentinaTodayIso(),
      history: []
    }
  }
}
