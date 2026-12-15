import { describe, it, expect } from 'vitest'
import { computeDashboardKpis } from '@/lib/dashboard-kpis'

const extractTime = (iso?: string | null) => {
  if (!iso) return ''
  const parts = iso.split('T')
  return parts[1] ? parts[1].slice(0, 5) : ''
}

describe('computeDashboardKpis', () => {
  const courts = [
    { id: 'c1', name: 'Cancha 1', is_active: true },
    { id: 'c2', name: 'Cancha 2', is_active: true },
    { id: 'c3', name: 'Inactiva', is_active: false },
  ]

  it('calcula canchas en juego ahora, saldo por cobrar y ocupación prime (18–24)', () => {
    const kpis = computeDashboardKpis({
      courts,
      selectedDate: '2026-12-15',
      todayIso: '2026-12-15',
      currentTimeStr: '20:15',
      formatTimeArg: extractTime,
      bookings: [
        {
          id: 'b1',
          court_id: 'c1',
          starts_at: '2026-12-15T20:00:00',
          ends_at: '2026-12-15T21:00:00',
          status: 'CONFIRMED',
          total_amount_ars: 40000,
          balance_due: 28000,
        },
        {
          id: 'b2',
          court_id: 'c2',
          starts_at: '2026-12-15T21:00:00',
          ends_at: '2026-12-15T22:00:00',
          status: 'FULLY_PAID',
          total_amount_ars: 45000,
          balance_due: 0,
        },
        {
          id: 'b3-abono',
          court_id: 'c2',
          starts_at: '2026-12-15T18:00:00',
          ends_at: '2026-12-15T19:00:00',
          status: 'CONFIRMED',
          total_amount_ars: 35000,
          balance_due: 35000,
          is_abono: true,
        },
        {
          id: 'b4-cancelled',
          court_id: 'c1',
          starts_at: '2026-12-15T22:00:00',
          ends_at: '2026-12-15T23:00:00',
          status: 'CANCELLED',
          total_amount_ars: 50000,
          balance_due: 50000,
        },
      ],
    })

    expect(kpis.totalCourts).toBe(2)
    expect(kpis.isToday).toBe(true)
    expect(kpis.inPlayCount).toBe(1) // solo b1 en 20:00..21:00
    expect(kpis.pendingBalanceArs).toBe(28000) // excluye abono y cancelada
    expect(kpis.pendingBookingsCount).toBe(1)
    expect(kpis.dailyBookingsCount).toBe(3)
    expect(kpis.dailyRevenueArs).toBe(120000)
    // 2 canchas * 12 bloques = 24 bloques prime; ocupados b1(2) + b2(2) + b3(2) = 6 -> 25%
    expect(kpis.primeOccupancyPct).toBe(25)
  })

  it('maneja fecha futura y complejo sin canchas activas sin NaN', () => {
    const futureKpis = computeDashboardKpis({
      courts: [],
      selectedDate: '2026-12-20',
      todayIso: '2026-12-15',
      currentTimeStr: '10:00',
      formatTimeArg: extractTime,
      bookings: [],
    })

    expect(futureKpis.totalCourts).toBe(0)
    expect(futureKpis.isToday).toBe(false)
    expect(futureKpis.inPlayCount).toBe(0)
    expect(futureKpis.primeOccupancyPct).toBe(0)
    expect(futureKpis.dailyOccupancyPct).toBe(0)
    expect(futureKpis.pendingBalanceArs).toBe(0)
  })
})
