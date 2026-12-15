import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  computeComplexBlueprint,
  computeZoomTransform,
  computeCourtLiveStatusAtTime,
  getDefaultPlayersCount,
  validateSelectedExtras,
  type ClubExtraItem,
} from '@/lib/aerial-map-utils'

const ROOT_DIR = resolve(__dirname, '..')

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(ROOT_DIR, relativePath), 'utf8')
}

describe('Aerial Complex Blueprint, Zoom, Extras & Owner Control Tower (Phases 1–3)', () => {
  it('arranges mixed Football (F11/F7/F5) and Padel (Double/Single) courts cleanly without overlapping boxes', () => {
    const blueprint = computeComplexBlueprint([
      { id: 'c1', name: 'Cancha F5 Norte', sport: 'FUTBOL5', slotDurationMinutes: 60 },
      { id: 'c2', name: 'Cancha F7 Pro', sport: 'FUTBOL7', slotDurationMinutes: 60 },
      { id: 'c3', name: 'Estadio F11', sport: 'FUTBOL11', slotDurationMinutes: 90 },
      { id: 'c4', name: 'Pádel Blindex 1', sport: 'PADEL', slotDurationMinutes: 90 },
      { id: 'c5', name: 'Pádel Single 1', sport: 'PADEL', specificSport: 'PADEL SINGLE', slotDurationMinutes: 90 },
    ])

    expect(blueprint.boxes).toHaveLength(5)
    expect(blueprint.viewBoxWidth).toBeGreaterThanOrEqual(640)
    expect(blueprint.viewBoxHeight).toBeGreaterThanOrEqual(360)

    const kinds = blueprint.boxes.map((b) => b.visualKind)
    expect(kinds).toEqual(['FUTBOL_5', 'FUTBOL_7', 'FUTBOL_11', 'PADEL_DOUBLE', 'PADEL_SINGLE'])

    // Verify no two boxes overlap on screen
    for (let i = 0; i < blueprint.boxes.length; i++) {
      for (let j = i + 1; j < blueprint.boxes.length; j++) {
        const a = blueprint.boxes[i]
        const b = blueprint.boxes[j]
        const overlapX = a.x < b.x + b.w && a.x + a.w > b.x
        const overlapY = a.y < b.y + b.h && a.y + a.h > b.y
        expect(overlapX && overlapY).toBe(false)
      }
    }
  })

  it('computes bounded camera zoom transforms for both desktop and mobile viewports', () => {
    const blueprint = computeComplexBlueprint([
      { id: 'c1', name: 'Cancha 1', sport: 'PADEL' },
      { id: 'c2', name: 'Cancha 2', sport: 'PADEL' },
      { id: 'c3', name: 'Cancha 3', sport: 'PADEL' },
      { id: 'c4', name: 'Cancha 4', sport: 'PADEL' },
    ])

    const targetBox = blueprint.boxes[1]
    const desktopZoom = computeZoomTransform(
      targetBox,
      blueprint.viewBoxWidth,
      blueprint.viewBoxHeight,
      false
    )
    const mobileZoom = computeZoomTransform(
      targetBox,
      blueprint.viewBoxWidth,
      blueprint.viewBoxHeight,
      true
    )

    expect(desktopZoom.scale).toBeGreaterThanOrEqual(1.25)
    expect(desktopZoom.scale).toBeLessThanOrEqual(2.6)
    expect(mobileZoom.scale).toBeGreaterThanOrEqual(desktopZoom.scale)
    expect(Math.abs(mobileZoom.translateXPct)).toBeLessThanOrEqual(42)
    expect(Math.abs(mobileZoom.translateYPct)).toBeLessThanOrEqual(42)
  })

  it('derives accurate time-aware court statuses ("En juego hasta" / "Libre hasta") and default player counts', () => {
    const playingStatus = computeCourtLiveStatusAtTime({
      inspectTime: '20:00',
      slotDurationMinutes: 60,
      occupiedTimes: ['19:30', '20:00', '20:30'],
      availableTimes: ['18:00', '21:00', '22:00'],
    })
    expect(playingStatus.isOccupied).toBe(true)
    expect(playingStatus.statusText).toBe('En juego hasta 21:00')

    const freeUntilStatus = computeCourtLiveStatusAtTime({
      inspectTime: '18:00',
      slotDurationMinutes: 60,
      occupiedTimes: ['20:00'],
      availableTimes: ['18:00', '19:00', '21:00'],
    })
    expect(freeUntilStatus.isOccupied).toBe(false)
    expect(freeUntilStatus.statusText).toBe('Libre hasta 20:00')

    expect(getDefaultPlayersCount('PADEL')).toBe(4)
    expect(getDefaultPlayersCount('PADEL', 'PADEL SINGLE')).toBe(2)
    expect(getDefaultPlayersCount('FUTBOL5')).toBe(10)
    expect(getDefaultPlayersCount('FUTBOL7')).toBe(14)
    expect(getDefaultPlayersCount('FUTBOL11')).toBe(22)
  })

  it('validates club equipment extras server-side against catalog caps and rejects tampered items', () => {
    const catalog: ClubExtraItem[] = [
      { id: 'ex-paleta', name: 'Alquiler de paleta', priceArs: 3500, maxQty: 4, pricingMode: 'PER_UNIT', isActive: true },
      { id: 'ex-pechera', name: 'Pecheras y pelota', priceArs: 3000, maxQty: 1, pricingMode: 'FLAT', isActive: true },
      { id: 'ex-inactivo', name: 'Extra deshabilitado', priceArs: 9999, maxQty: 4, pricingMode: 'PER_UNIT', isActive: false },
    ]

    const result = validateSelectedExtras(catalog, [
      { id: 'ex-paleta', qty: 10 }, // Should clamp to maxQty=4
      { id: 'ex-pechera', qty: 3 }, // FLAT -> stays single charge 3000
      { id: 'ex-inactivo', qty: 2 }, // Ignored
      { id: 'fake-id-tampered', qty: 1 }, // Ignored
    ])

    expect(result.items).toHaveLength(2)
    expect(result.items[0].qty).toBe(4)
    expect(result.items[0].subtotalArs).toBe(14000)
    expect(result.items[1].subtotalArs).toBe(3000)
    expect(result.totalExtrasArs).toBe(17000)
    expect(result.noteSummary).toContain('[Extras:')
    expect(result.noteSummary).toContain('(+$17000)')
  })

  it('wires all 3 Instagram-inspired phases into public portal, dashboard control tower, checkout, confirmation, and caja', () => {
    const publicClubSrc = readRepoFile('src/app/club/[slug]/page.tsx')
    const calendarGridSrc = readRepoFile('src/components/dashboard/calendar-grid.tsx')
    const preciosSrc = readRepoFile('src/app/dashboard/precios/page.tsx')
    const cajaSrc = readRepoFile('src/app/dashboard/caja/page.tsx')
    const checkoutSrc = readRepoFile('src/app/club/[slug]/checkout/page.tsx')
    const confirmedSrc = readRepoFile('src/app/reserva/[id]/confirmado/page.tsx')

    expect(publicClubSrc).toContain('AerialBookingExperience')
    expect(calendarGridSrc).toContain('LiveComplexPanel')
    expect(calendarGridSrc).toContain('MobileHorizontalGrid')
    expect(preciosSrc).toContain('ClubExtrasPanel')
    expect(cajaSrc).toContain('CajaBusinessAnalytics')
    expect(checkoutSrc).toContain('selected_extras')
    expect(checkoutSrc).toContain('missing_players')
    expect(confirmedSrc).toContain('Mandalo al grupo')

    // Policy check: no automatic player refund promises on cancellation
    expect(checkoutSrc.toLowerCase()).not.toContain('devolvemos la seña')
    expect(confirmedSrc.toLowerCase()).not.toContain('devolvemos la seña')
  })
})
