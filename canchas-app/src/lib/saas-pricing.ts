// src/lib/saas-pricing.ts
// ==============================================================================
// MOTOR DE CÁLCULO DE PRECIOS SAAS — TARIFA FIJA MENSUAL PROPORCIONAL
// ==============================================================================
// Regla de Negocio:
// La tarifa mensual se calcula en función del turno más caro del club (P_max)
// y la cantidad de canchas activas (N), aplicando un multiplicador de turnos:
//
// Multiplicador (M) = 0.5 * N + 0.5
//
// Ejemplos:
// - 1 Cancha:  M = 0.5(1) + 0.5 = 1.0 turno   (Si el turno vale $30.000 -> $30.000/mes)
// - 2 Canchas: M = 0.5(2) + 0.5 = 1.5 turnos  (Si el turno vale $30.000 -> $45.000/mes)
// - 3 Canchas: M = 0.5(3) + 0.5 = 2.0 turnos  (Si el turno vale $30.000 -> $60.000/mes)
// - 4 Canchas: M = 0.5(4) + 0.5 = 2.5 turnos  (Si el turno vale $30.000 -> $75.000/mes)
// - 6 Canchas: M = 0.5(6) + 0.5 = 3.5 turnos  (Si el turno vale $30.000 -> $105.000/mes)
// ==============================================================================

import { getPlanMultiplier, getPlanByCourtsCount, getPlanCapArs } from '@/config/saas-plans'

export interface ClubSaaSPricing {
  courtsCount: number
  highestSlotPriceArs: number
  multiplier: number
  monthlyFeeArs: number
  formulaDescription: string
  nextDueDate: string
  planId?: string
  planName?: string
  hasPriceConfigured?: boolean
  isTrial?: boolean
  trialDaysRemaining?: number
  trialEndsAt?: string | null
  monthlyCapArs?: number
  isCapApplied?: boolean
  rawMonthlyFeeArs?: number
  annualTotalFeeArs?: number
  annualMonthlyEquivalentArs?: number
  annualSavingsArs?: number
  isAnnual?: boolean
}

/**
 * Calcula el multiplicador de turnos en base al número de canchas activas:
 * - 1 Cancha: 1.0 turno
 * - 2 Canchas: 1.3 turnos
 * - 3 Canchas: 1.5 turnos
 * - 4 Canchas: 2.0 turnos
 * - 5+ Canchas: 2.5 turnos (Tope máximo garantizado)
 */
export function calculateSaaSMultiplier(courtsCount: number): number {
  return getPlanMultiplier(courtsCount)
}

function getArgentinaYmd(date: Date = new Date()): { year: number; month: number; day: number } {
  const safeDate = isNaN(date.getTime()) ? new Date() : date
  const iso = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(safeDate)
  const [yStr, mStr, dStr] = iso.split('-')
  return {
    year: Number(yStr),
    month: Number(mStr),
    day: Number(dStr),
  }
}

/**
 * Calcula la fecha del próximo vencimiento mensual en formato DD/MM/AAAA.
 * Es 100% dinámico con respecto al día exacto en que se registró el club:
 * - Si el club es nuevo (período de prueba de 15 días), vence al cumplirse los 15 días de prueba.
 * - En los meses sucesivos, vence en el mismo día del mes en que finalizó la prueba.
 */
export function computeNextDueDate(
  createdAt?: string | Date | null,
  trialEndsAt?: string | Date | null
): string {
  const now = new Date()
  const regDate = createdAt ? new Date(createdAt) : now

  // Período de prueba bonificado: si se especifica trialEndsAt se respeta, sino 15 días desde la creación
  const trialEnd = trialEndsAt 
    ? new Date(trialEndsAt) 
    : new Date(regDate.getTime() + 15 * 24 * 60 * 60 * 1000)

  const trialYmd = getArgentinaYmd(trialEnd)

  // Si aún está dentro de los días de prueba gratis, el próximo vencimiento es exactamente el fin del trial
  if (now < trialEnd) {
    const dd = String(trialYmd.day).padStart(2, '0')
    const mm = String(trialYmd.month).padStart(2, '0')
    return `${dd}/${mm}/${trialYmd.year}`
  }

  // Helper para construir fecha en fin de día Argentina (23:59:59.999-03:00 = +02:59:59.999 UTC del día siguiente)
  const getClampedEndOfArDay = (year: number, monthIdx: number, day: number) => {
    const maxDays = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate()
    const validDay = Math.min(day, maxDays)
    return {
      date: new Date(Date.UTC(year, monthIdx, validDay, 23, 59, 59, 999) + 3 * 60 * 60 * 1000),
      year,
      month: monthIdx + 1,
      day: validDay,
    }
  }

  const nowYmd = getArgentinaYmd(now)
  const targetDay = trialYmd.day
  let year = nowYmd.year
  let monthIdx = nowYmd.month - 1

  // Candidato para el mes en curso
  let candidate = getClampedEndOfArDay(year, monthIdx, targetDay)

  if (candidate.date <= now) {
    monthIdx += 1
    if (monthIdx > 11) {
      monthIdx = 0
      year += 1
    }
    candidate = getClampedEndOfArDay(year, monthIdx, targetDay)
  }

  // Formatear en DD/MM/AAAA requerido
  const dd = String(candidate.day).padStart(2, '0')
  const mm = String(candidate.month).padStart(2, '0')
  return `${dd}/${mm}/${candidate.year}`
}

/**
 * Calcula la cuota mensual SaaS completa para un club.
 * Regla de negocio blindada y justa:
 * 1. Proporcional al valor del turno: P_max * Multiplicador
 * 2. Tope máximo de mercado (Cap): si el turno es caro, se protege al club aplicando el techo garantizado.
 * 3. Opción Anual: 12 meses al precio de 10 (20% de descuento).
 */
export function calculateClubSaaSFee(
  courtsCount: number,
  highestSlotPriceArs: number,
  createdAt?: string | Date | null,
  trialEndsAt?: string | Date | null,
  hasPriceConfigured?: boolean,
  isAnnual: boolean = false
): ClubSaaSPricing {
  const safeCourts = Math.max(1, courtsCount)
  const isConfigured = hasPriceConfigured !== undefined 
    ? (hasPriceConfigured && highestSlotPriceArs > 0)
    : highestSlotPriceArs > 0
  
  const safePrice = Math.max(0, highestSlotPriceArs)
  const multiplier = calculateSaaSMultiplier(safeCourts)
  const rawMonthlyFeeArs = isConfigured ? Math.round(safePrice * multiplier) : 0
  const monthlyCapArs = getPlanCapArs(safeCourts)
  const isCapApplied = isConfigured && rawMonthlyFeeArs > monthlyCapArs
  const standardMonthlyFeeArs = isCapApplied ? monthlyCapArs : rawMonthlyFeeArs

  // Abono anual: 12 meses al precio de 10 (20% de descuento)
  const annualTotalFeeArs = Math.round(standardMonthlyFeeArs * 10)
  const annualMonthlyEquivalentArs = Math.round(annualTotalFeeArs / 12)
  const annualSavingsArs = Math.round(standardMonthlyFeeArs * 2)

  const plan = getPlanByCourtsCount(safeCourts)
  const nextDueDate = computeNextDueDate(createdAt, trialEndsAt)
  const now = new Date()
  const regDate = createdAt ? new Date(createdAt) : now
  const trialEnd = trialEndsAt 
    ? new Date(trialEndsAt) 
    : new Date(regDate.getTime() + 15 * 24 * 60 * 60 * 1000)
  const isTrial = now < trialEnd
  const msRemaining = trialEnd.getTime() - now.getTime()
  const trialDaysRemaining = isTrial ? Math.max(0, Math.ceil(msRemaining / (1000 * 60 * 60 * 24))) : 0

  let formulaDescription = 'Esperando configuración de precios del club'
  if (isConfigured) {
    if (isAnnual) {
      formulaDescription = `Abono Anual: $${annualTotalFeeArs.toLocaleString('es-AR')} (~$${annualMonthlyEquivalentArs.toLocaleString('es-AR')}/mes con 2 meses bonificados)`
    } else if (isCapApplied) {
      formulaDescription = `Tope garantizado de $${monthlyCapArs.toLocaleString('es-AR')}/mes (${multiplier} turnos darían $${rawMonthlyFeeArs.toLocaleString('es-AR')})`
    } else {
      formulaDescription = `${multiplier} turno${multiplier > 1 ? 's' : ''} de $${safePrice.toLocaleString('es-AR')} (${safeCourts} cancha${safeCourts > 1 ? 's' : ''})`
    }
  }

  return {
    courtsCount: safeCourts,
    highestSlotPriceArs: safePrice,
    multiplier,
    monthlyFeeArs: isAnnual ? annualMonthlyEquivalentArs : standardMonthlyFeeArs,
    formulaDescription,
    nextDueDate,
    planId: plan.id,
    planName: plan.name,
    hasPriceConfigured: isConfigured,
    isTrial,
    trialDaysRemaining,
    trialEndsAt: trialEnd.toISOString(),
    monthlyCapArs,
    isCapApplied,
    rawMonthlyFeeArs,
    annualTotalFeeArs,
    annualMonthlyEquivalentArs,
    annualSavingsArs,
    isAnnual,
  }
}

/**
 * Calcula la cantidad de días restantes hasta la fecha de vencimiento dada (en formato DD/MM/AAAA o ISO).
 * Devuelve un número entero de días (ej: 3, 2, 1, 0).
 */
export function calculateDaysUntilDueDate(dueDateStr?: string | null): number {
  if (!dueDateStr) return 999

  const nowYmd = getArgentinaYmd()
  const todayMidnightUtc = Date.UTC(nowYmd.year, nowYmd.month - 1, nowYmd.day)

  // Formato DD/MM/AAAA
  if (dueDateStr.includes('/')) {
    const parts = dueDateStr.split('/')
    if (parts.length === 3) {
      const day = parseInt(parts[0], 10)
      const month = parseInt(parts[1], 10) - 1
      const year = parseInt(parts[2], 10)
      if (!isNaN(day) && !isNaN(month) && !isNaN(year)) {
        const targetMidnightUtc = Date.UTC(year, month, day)
        return Math.round((targetMidnightUtc - todayMidnightUtc) / 86_400_000)
      }
    }
  }

  // Formato ISO YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(dueDateStr)) {
    const [yStr, mStr, dStr] = dueDateStr.split('T')[0].split('-')
    const y = parseInt(yStr, 10)
    const m = parseInt(mStr, 10) - 1
    const d = parseInt(dStr, 10)
    if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
      const targetMidnightUtc = Date.UTC(y, m, d)
      return Math.round((targetMidnightUtc - todayMidnightUtc) / 86_400_000)
    }
  }

  const parsed = new Date(dueDateStr)
  if (!isNaN(parsed.getTime())) {
    const targetYmd = getArgentinaYmd(parsed)
    const targetMidnightUtc = Date.UTC(targetYmd.year, targetYmd.month - 1, targetYmd.day)
    return Math.round((targetMidnightUtc - todayMidnightUtc) / 86_400_000)
  }

  return 999
}

export interface ReactivationFeeOptions {
  isLinkedCard?: boolean
  toleranceDays?: number
}

export interface ReactivationFeeDetails {
  baseAmount: number
  dueDate: string
  paymentDate: string
  elapsedDays: number
  toleranceDays: number
  daysOverdue: number
  dailyRatePercent: number // 3
  surchargePercent: number // daysOverdue * 3
  surchargeAmount: number // Math.round(baseAmount * (surchargePercent / 100))
  totalAmount: number // baseAmount + surchargeAmount
  formulaDescription: string
  toleranceEndDate: string
  isInTolerancePeriod: boolean
}

/**
 * Calcula el monto de reactivación / cobro de suscripción de un club:
 * - Primer cobro tras 15 días gratis / Sin tarjeta vinculada: 7 días corridos de tolerancia sin recargo (Días 1 a 7).
 *   La mora del 3% diario comienza a devengarse a partir del Día 8 sin pagar (Día 8 = 1 día de mora).
 * - Clubes ya vinculados con tarjeta: El cobro se ejecuta el día del vencimiento (Día 0);
 *   si no se logra, se reintenta al día siguiente (Día 1); si tampoco se logra, la mora comienza el Día 2 (+3% diario).
 */
export function calculateReactivationFee(
  baseAmount: number,
  dueDateStr?: string | null,
  paymentDate: Date = new Date(),
  overrideDays?: number,
  options?: ReactivationFeeOptions
): ReactivationFeeDetails {
  const safeBase = Math.max(0, baseAmount)
  const payYmd = getArgentinaYmd(paymentDate)
  const paymentMidnightUtc = Date.UTC(payYmd.year, payYmd.month - 1, payYmd.day)

  let dueMidnightUtc = paymentMidnightUtc
  let formattedDueDate = `${String(payYmd.day).padStart(2, '0')}/${String(payYmd.month).padStart(2, '0')}/${payYmd.year}`

  if (dueDateStr) {
    if (dueDateStr.includes('/')) {
      const parts = dueDateStr.split('/')
      if (parts.length === 3) {
        const d = parseInt(parts[0], 10)
        const m = parseInt(parts[1], 10) - 1
        const y = parseInt(parts[2], 10)
        if (!isNaN(d) && !isNaN(m) && !isNaN(y)) {
          dueMidnightUtc = Date.UTC(y, m, d)
          formattedDueDate = `${String(d).padStart(2, '0')}/${String(m + 1).padStart(2, '0')}/${y}`
        }
      }
    } else if (dueDateStr.includes('-')) {
      const parts = dueDateStr.split('T')[0].split('-')
      if (parts.length === 3) {
        const y = parseInt(parts[0], 10)
        const m = parseInt(parts[1], 10) - 1
        const d = parseInt(parts[2], 10)
        if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
          dueMidnightUtc = Date.UTC(y, m, d)
          formattedDueDate = `${String(d).padStart(2, '0')}/${String(m + 1).padStart(2, '0')}/${y}`
        }
      }
    } else {
      const parsed = new Date(dueDateStr)
      if (!isNaN(parsed.getTime())) {
        const dueYmd = getArgentinaYmd(parsed)
        dueMidnightUtc = Date.UTC(dueYmd.year, dueYmd.month - 1, dueYmd.day)
        formattedDueDate = `${String(dueYmd.day).padStart(2, '0')}/${String(dueYmd.month).padStart(2, '0')}/${dueYmd.year}`
      }
    }
  }

  // Días corridos transcurridos desde el vencimiento hasta la fecha de pago
  let elapsedDays = 0
  if (paymentMidnightUtc > dueMidnightUtc) {
    const diffMs = paymentMidnightUtc - dueMidnightUtc
    elapsedDays = Math.max(0, Math.floor(diffMs / 86_400_000))
  }

  // Tolerancia según regla de negocio:
  // - Club ya vinculado con tarjeta: 1 día de reintento automático (cobro día 0, reintento día 1, mora desde día 2).
  // - Club ordinario / post-trial: 7 días de período de pago sin recargo (días 1 al 7 abono base, día 8 inicia mora).
  const toleranceDays = typeof options?.toleranceDays === 'number'
    ? options.toleranceDays
    : options?.isLinkedCard
      ? 1
      : 7

  let daysOverdue = 0
  if (typeof overrideDays === 'number') {
    daysOverdue = Math.max(0, overrideDays)
  } else {
    daysOverdue = Math.max(0, elapsedDays - toleranceDays)
  }

  const dailyRatePercent = 3
  const surchargePercent = daysOverdue * dailyRatePercent
  const surchargeAmount = Math.round(safeBase * (surchargePercent / 100))
  const totalAmount = safeBase + surchargeAmount

  const formattedPayDate = `${String(payYmd.day).padStart(2, '0')}/${String(payYmd.month).padStart(2, '0')}/${payYmd.year}`

  const tolDate = new Date(dueMidnightUtc + toleranceDays * 86_400_000)
  const formattedToleranceEndDate = `${String(tolDate.getUTCDate()).padStart(2, '0')}/${String(tolDate.getUTCMonth() + 1).padStart(2, '0')}/${tolDate.getUTCFullYear()}`
  const isInTolerancePeriod = elapsedDays > 0 && elapsedDays <= toleranceDays

  return {
    baseAmount: safeBase,
    dueDate: formattedDueDate,
    paymentDate: formattedPayDate,
    elapsedDays,
    toleranceDays,
    daysOverdue,
    dailyRatePercent,
    surchargePercent,
    surchargeAmount,
    totalAmount,
    toleranceEndDate: formattedToleranceEndDate,
    isInTolerancePeriod,
    formulaDescription: daysOverdue > 0
      ? `$${safeBase.toLocaleString('es-AR')} suscripción + ${daysOverdue} día${daysOverdue > 1 ? 's' : ''} de mora (+3% diario = +${surchargePercent}%)`
      : isInTolerancePeriod
        ? `$${safeBase.toLocaleString('es-AR')} (Período de pago de ${toleranceDays} días sin recargo hasta el ${formattedToleranceEndDate})`
        : `$${safeBase.toLocaleString('es-AR')} (Sin mora acumulada)`,
  }
}


