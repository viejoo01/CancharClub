import { getArgentinaTodayIso } from '@/lib/utils'

export interface SurchargeBreakdown {
  baseAmount: number
  daysOverdue: number
  surchargeDays: number
  surchargePercentage: number
  surchargeAmount: number
  totalAmount: number
}

function isoToUtcMidnightMs(isoDate: string): number {
  const [yStr, mStr, dStr] = isoDate.split('T')[0].split('-')
  const y = Number(yStr)
  const m = Number(mStr)
  const d = Number(dStr)
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return NaN
  }
  return Date.UTC(y, m - 1, d)
}

/**
 * Calcula la mora según la regla de CancharClub en zona horaria oficial de Argentina (UTC-3):
 * - Club manual / primer cobro post-trial: Días 1 a 7 sin recargo; Día 8+ devenga 3% diario (Día 8 = 1 día / 3%).
 * - Club con tarjeta vinculada: Intento en Día 0, reintento Día 1 sin recargo; Día 2+ devenga 3% diario (Día 2 = 1 día / 3%).
 */
export function calculateInvoiceSurcharge(
  baseAmount: number,
  dueDate: string | Date,
  options?: { isLinkedCard?: boolean; now?: Date }
): SurchargeBreakdown {
  const safeBase = Math.max(0, Number(baseAmount) || 0)
  const todayIso = getArgentinaTodayIso(options?.now ?? new Date())

  let dueIso = ''
  if (dueDate instanceof Date) {
    if (!isNaN(dueDate.getTime())) {
      dueIso = getArgentinaTodayIso(dueDate)
    }
  } else if (typeof dueDate === 'string') {
    const trimmed = dueDate.trim()
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      dueIso = trimmed.split('T')[0]
    } else {
      const parsed = new Date(trimmed)
      if (!isNaN(parsed.getTime())) {
        dueIso = getArgentinaTodayIso(parsed)
      }
    }
  }

  const todayUtcMs = isoToUtcMidnightMs(todayIso)
  const dueUtcMs = dueIso ? isoToUtcMidnightMs(dueIso) : NaN
  const daysOverdue =
    Number.isFinite(todayUtcMs) && Number.isFinite(dueUtcMs)
      ? Math.max(0, Math.round((todayUtcMs - dueUtcMs) / 86_400_000))
      : 0

  const toleranceDays = options?.isLinkedCard ? 1 : 7
  const surchargeDays = Math.max(0, daysOverdue - toleranceDays)

  const surchargePercentage = surchargeDays * 0.03
  const surchargeAmount = Math.round(safeBase * surchargePercentage)
  const totalAmount = safeBase + surchargeAmount

  return {
    baseAmount: safeBase,
    daysOverdue,
    surchargeDays,
    surchargePercentage: surchargeDays * 3,
    surchargeAmount,
    totalAmount,
  }
}
