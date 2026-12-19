// Pure architectural geometry, camera zoom, and live-status helpers
// for top-down complex views across Football (F5/F7/F11), Padel (Double/Single), Tennis, and Basket.

export interface ClubExtraItem {
  id: string
  name: string
  priceArs: number
  maxQty: number
  pricingMode: 'PER_UNIT' | 'FLAT'
  isActive: boolean
}

export interface ValidatedExtrasSummary {
  totalExtrasArs: number
  items: Array<{
    id: string
    name: string
    qty: number
    unitPriceArs: number
    subtotalArs: number
  }>
  noteSummary: string
}

/**
 * Validates requested extras strictly against the club's authoritative catalog.
 * Ignores unknown/inactive IDs and clamps quantities cleanly.
 */
export function validateSelectedExtras(
  clubExtras: ClubExtraItem[],
  requested: Array<{ id: string; qty: number }>
): ValidatedExtrasSummary {
  if (!Array.isArray(clubExtras) || clubExtras.length === 0 || !Array.isArray(requested) || requested.length === 0) {
    return { totalExtrasArs: 0, items: [], noteSummary: '' }
  }

  const catalogById = new Map<string, ClubExtraItem>()
  for (const item of clubExtras) {
    if (item && item.id && item.isActive !== false && Number(item.priceArs) > 0) {
      catalogById.set(item.id, item)
    }
  }

  const aggregated = new Map<string, number>()
  for (const req of requested) {
    const id = String(req?.id || '').trim()
    const rawQty = Math.floor(Number(req?.qty) || 0)
    if (!id || rawQty <= 0) continue
    aggregated.set(id, (aggregated.get(id) || 0) + rawQty)
  }

  const validatedItems: ValidatedExtrasSummary['items'] = []
  let totalExtrasArs = 0

  for (const [id, rawQty] of aggregated.entries()) {
    const catalogItem = catalogById.get(id)
    if (!catalogItem) continue
    const maxCap = catalogItem.pricingMode === 'FLAT' ? 1 : Math.max(1, Math.min(20, Math.round(catalogItem.maxQty || 4)))
    const qty = Math.max(1, Math.min(maxCap, rawQty))
    const unitPriceArs = Math.max(0, Math.round(Number(catalogItem.priceArs) || 0))
    const subtotalArs = catalogItem.pricingMode === 'FLAT' ? unitPriceArs : unitPriceArs * qty
    totalExtrasArs += subtotalArs
    validatedItems.push({
      id: catalogItem.id,
      name: catalogItem.name,
      qty,
      unitPriceArs,
      subtotalArs,
    })
  }

  const noteSummary =
    validatedItems.length > 0
      ? ` [Extras: ${validatedItems.map((i) => `${i.qty}x ${i.name}`).join(', ')} (+$${totalExtrasArs})]`
      : ''

  return {
    totalExtrasArs,
    items: validatedItems,
    noteSummary,
  }
}

export interface AerialCourtInput {
  id: string
  name: string
  sport: string
  specificSport?: string | null
  surface?: string | null
  isIndoor?: boolean | null
  hasLights?: boolean | null
  isActive?: boolean
  slotDurationMinutes?: number
  features?: string[]
}

export type AerialVisualKind =
  | 'FUTBOL_11'
  | 'FUTBOL_7'
  | 'FUTBOL_5'
  | 'PADEL_DOUBLE'
  | 'PADEL_SINGLE'
  | 'TENIS'
  | 'BASQUET'

export interface AerialCourtLayoutEntry {
  x: number
  y: number
  rotated?: boolean
}

export interface AerialComplexLayout {
  viewBoxWidth?: number
  viewBoxHeight?: number
  courts: Record<string, AerialCourtLayoutEntry>
}

export interface AerialCourtBox {
  court: AerialCourtInput
  x: number
  y: number
  w: number
  h: number
  cx: number
  cy: number
  visualKind: AerialVisualKind
  rotated?: boolean
}

export interface ComplexBlueprint {
  viewBoxWidth: number
  viewBoxHeight: number
  boxes: AerialCourtBox[]
}

/**
 * Validates and normalizes a persisted custom aerial layout JSON object.
 * Returns null if invalid or empty.
 */
export function parseAerialComplexLayout(raw: unknown): AerialComplexLayout | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const obj = raw as Record<string, unknown>
  if (!obj.courts || typeof obj.courts !== 'object' || Array.isArray(obj.courts)) return null

  const cleanCourts: Record<string, AerialCourtLayoutEntry> = {}
  for (const [courtId, entryRaw] of Object.entries(obj.courts as Record<string, unknown>)) {
    const cleanId = courtId.trim()
    if (!cleanId || !entryRaw || typeof entryRaw !== 'object' || Array.isArray(entryRaw)) continue
    const entry = entryRaw as Record<string, unknown>
    const x = Number(entry.x)
    const y = Number(entry.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    cleanCourts[cleanId] = {
      x: Math.round(x),
      y: Math.round(y),
      rotated: Boolean(entry.rotated),
    }
  }

  if (Object.keys(cleanCourts).length === 0) return null

  const rawW = Number(obj.viewBoxWidth)
  const rawH = Number(obj.viewBoxHeight)
  const viewBoxWidth = Number.isFinite(rawW) && rawW >= 400 && rawW <= 2400 ? Math.round(rawW) : undefined
  const viewBoxHeight = Number.isFinite(rawH) && rawH >= 400 && rawH <= 2400 ? Math.round(rawH) : undefined

  return {
    ...(viewBoxWidth ? { viewBoxWidth } : {}),
    ...(viewBoxHeight ? { viewBoxHeight } : {}),
    courts: cleanCourts,
  }
}

/**
 * Snaps a court position to an architectural grid and clamps it strictly inside the canvas.
 */
export function clampCourtPosition(
  x: number,
  y: number,
  w: number,
  h: number,
  viewBoxWidth: number,
  viewBoxHeight: number,
  snapGrid = 8
): { x: number; y: number } {
  const margin = 14
  const snappedX = snapGrid > 1 ? Math.round(x / snapGrid) * snapGrid : Math.round(x)
  const snappedY = snapGrid > 1 ? Math.round(y / snapGrid) * snapGrid : Math.round(y)
  const maxX = Math.max(margin, Math.round(viewBoxWidth - w - margin))
  const maxY = Math.max(margin, Math.round(viewBoxHeight - h - margin))

  return {
    x: Math.max(margin, Math.min(maxX, snappedX)),
    y: Math.max(margin, Math.min(maxY, snappedY)),
  }
}

export function detectAerialVisualKind(court: AerialCourtInput): AerialVisualKind {
  const sp = `${court.specificSport || ''} ${court.sport || ''} ${court.name || ''} ${(court.features || []).join(' ')}`.toUpperCase()

  if (sp.includes('PADEL') || sp.includes('PÁDEL')) {
    if (sp.includes('SINGLE') || sp.includes('INDIVIDUAL')) {
      return 'PADEL_SINGLE'
    }
    return 'PADEL_DOUBLE'
  }
  if (sp.includes('TENIS') || sp.includes('TENNIS')) {
    return 'TENIS'
  }
  if (sp.includes('BASQUET') || sp.includes('BASKET')) {
    return 'BASQUET'
  }
  if (sp.includes('11')) return 'FUTBOL_11'
  if (sp.includes('7') || sp.includes('8') || sp.includes('9')) return 'FUTBOL_7'
  return 'FUTBOL_5'
}

export function getDefaultPlayersCount(sport: string, specificSport?: string | null, courtName?: string): number {
  const sp = `${specificSport || ''} ${sport || ''} ${courtName || ''}`.toUpperCase()
  if (sp.includes('PADEL') || sp.includes('PÁDEL')) {
    if (sp.includes('SINGLE') || sp.includes('INDIVIDUAL')) return 2
    return 4
  }
  if (sp.includes('TENIS') || sp.includes('TENNIS')) return 2
  if (sp.includes('BASQUET') || sp.includes('BASKET')) return 10
  if (sp.includes('11')) return 22
  if (sp.includes('7') || sp.includes('8')) return 14
  if (sp.includes('9')) return 18
  return 10
}

function getCourtBaseDimensions(kind: AerialVisualKind): { w: number; h: number } {
  switch (kind) {
    case 'FUTBOL_11':
      return { w: 300, h: 190 }
    case 'FUTBOL_7':
      return { w: 230, h: 145 }
    case 'FUTBOL_5':
      return { w: 185, h: 120 }
    case 'PADEL_DOUBLE':
      return { w: 135, h: 215 }
    case 'PADEL_SINGLE':
      return { w: 96, h: 190 }
    case 'TENIS':
      return { w: 150, h: 225 }
    case 'BASQUET':
      return { w: 150, h: 220 }
  }
}

/**
 * Arranges 1..N courts deterministically in a balanced architectural blueprint
 * with realistic proportions and walkways.
 */
export function computeComplexBlueprint(
  courts: AerialCourtInput[],
  customLayout?: AerialComplexLayout | null
): ComplexBlueprint {
  const active = courts.filter((c) => c.isActive !== false)
  if (active.length === 0) {
    return { viewBoxWidth: 800, viewBoxHeight: 440, boxes: [] }
  }

  const paddingX = 48
  const paddingY = 44
  const gapX = 36
  const gapY = 38

  const maxCols = active.length <= 2 ? active.length : active.length <= 4 ? 2 : active.length <= 9 ? 3 : 4

  const rows: Array<Array<{ court: AerialCourtInput; kind: AerialVisualKind; w: number; h: number }>> = []
  for (let i = 0; i < active.length; i += maxCols) {
    const slice = active.slice(i, i + maxCols).map((court) => {
      const kind = detectAerialVisualKind(court)
      const dims = getCourtBaseDimensions(kind)
      return { court, kind, ...dims }
    })
    rows.push(slice)
  }

  const rowWidths = rows.map(
    (r) => r.reduce((sum, item) => sum + item.w, 0) + Math.max(0, r.length - 1) * gapX
  )
  const contentWidth = Math.max(...rowWidths)
  const defaultViewBoxWidth = Math.max(640, contentWidth + paddingX * 2)

  let currentY = paddingY
  const defaultBoxes: AerialCourtBox[] = []

  for (const row of rows) {
    const rowW = row.reduce((sum, item) => sum + item.w, 0) + Math.max(0, row.length - 1) * gapX
    const rowMaxH = Math.max(...row.map((item) => item.h))
    let currentX = (defaultViewBoxWidth - rowW) / 2

    for (const item of row) {
      const yOffset = (rowMaxH - item.h) / 2
      const x = Math.round(currentX)
      const y = Math.round(currentY + yOffset)
      defaultBoxes.push({
        court: item.court,
        x,
        y,
        w: item.w,
        h: item.h,
        cx: x + item.w / 2,
        cy: y + item.h / 2,
        visualKind: item.kind,
        rotated: false,
      })
      currentX += item.w + gapX
    }

    currentY += rowMaxH + gapY
  }

  const defaultViewBoxHeight = Math.max(360, currentY - gapY + paddingY)

  if (!customLayout || !customLayout.courts || Object.keys(customLayout.courts).length === 0) {
    return { viewBoxWidth: defaultViewBoxWidth, viewBoxHeight: defaultViewBoxHeight, boxes: defaultBoxes }
  }

  const viewBoxWidth = Math.max(defaultViewBoxWidth, customLayout.viewBoxWidth || 0)
  const viewBoxHeight = Math.max(defaultViewBoxHeight, customLayout.viewBoxHeight || 0)

  const boxes = defaultBoxes.map((box) => {
    const saved = customLayout.courts[box.court.id]
    if (!saved) {
      return box
    }
    const isRotated = Boolean(saved.rotated)
    const baseDims = getCourtBaseDimensions(box.visualKind)
    const w = isRotated ? baseDims.h : baseDims.w
    const h = isRotated ? baseDims.w : baseDims.h
    const clamped = clampCourtPosition(saved.x, saved.y, w, h, viewBoxWidth, viewBoxHeight, 1)
    return {
      ...box,
      x: clamped.x,
      y: clamped.y,
      w,
      h,
      cx: clamped.x + w / 2,
      cy: clamped.y + h / 2,
      rotated: isRotated,
    }
  })

  return { viewBoxWidth, viewBoxHeight, boxes }
}

/**
 * Computes CSS transform percentages (with transformOrigin: 'center center')
 * to zoom smoothly onto the selected court inside its viewport.
 */
export function computeZoomTransform(
  box: AerialCourtBox,
  viewBoxWidth: number,
  viewBoxHeight: number,
  isMobile: boolean
): { scale: number; translateXPct: number; translateYPct: number } {
  if (viewBoxWidth <= 0 || viewBoxHeight <= 0) {
    return { scale: 1, translateXPct: 0, translateYPct: 0 }
  }

  const targetFill = isMobile ? 0.68 : 0.56
  const scaleX = (viewBoxWidth * targetFill) / Math.max(1, box.w)
  const scaleY = (viewBoxHeight * targetFill) / Math.max(1, box.h)
  const rawScale = Math.min(scaleX, scaleY)
  const scale = Number(Math.min(2.6, Math.max(1.25, rawScale)).toFixed(3))

  // Distance from blueprint center to court center in percentage of blueprint size.
  // Because CSS `translate(X%, Y%) scale(S)` translates first or scales depending on order,
  // using `scale(S) translate(X%, Y%)` with origin center translates cleanly in unscaled coords!
  const offsetXPct = ((viewBoxWidth / 2 - box.cx) / viewBoxWidth) * 100
  const offsetYPct = ((viewBoxHeight / 2 - box.cy) / viewBoxHeight) * 100

  const maxShift = 42
  return {
    scale,
    translateXPct: Number(Math.max(-maxShift, Math.min(maxShift, offsetXPct)).toFixed(2)),
    translateYPct: Number(Math.max(-maxShift, Math.min(maxShift, offsetYPct)).toFixed(2)),
  }
}

export function timeStrToMins(timeStr: string): number {
  const [h, m] = (timeStr || '00:00').split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

export function minsToTimeStr(mins: number): string {
  const norm = ((mins % 1440) + 1440) % 1440
  const h = Math.floor(norm / 60)
  const m = norm % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/**
 * Builds time-aware status labels like "En juego hasta 21:00" or "Libre hasta 20:30"
 */
export function computeCourtLiveStatusAtTime(params: {
  inspectTime: string
  slotDurationMinutes?: number
  occupiedTimes: string[]
  availableTimes: string[]
}): { isOccupied: boolean; statusText: string; nextChangeTime: string | null } {
  const duration = params.slotDurationMinutes || 60
  const inspectMins = timeStrToMins(params.inspectTime)

  const sortedOcc = [...params.occupiedTimes].sort((a, b) => a.localeCompare(b))
  const sortedAvail = [...params.availableTimes].sort((a, b) => a.localeCompare(b))

  // Check if inspectTime falls inside an occupied block
  for (const occStart of sortedOcc) {
    const sMins = timeStrToMins(occStart)
    const eMins = sMins + 30
    if (inspectMins >= sMins && inspectMins < eMins) {
      // Walk contiguous occupied 30m increments to find real end time
      let endWalk = eMins
      while (sortedOcc.includes(minsToTimeStr(endWalk))) {
        endWalk += 30
      }
      const nextFree = sortedAvail.find((t) => timeStrToMins(t) >= endWalk) || minsToTimeStr(endWalk)
      return {
        isOccupied: true,
        statusText: `En juego hasta ${nextFree}`,
        nextChangeTime: nextFree,
      }
    }
  }

  // Also check if inspectTime equals an exact occupied slot string
  if (sortedOcc.includes(params.inspectTime)) {
    const endTime = minsToTimeStr(inspectMins + duration)
    return {
      isOccupied: true,
      statusText: `En juego hasta ${endTime}`,
      nextChangeTime: endTime,
    }
  }

  // Court is free at inspectTime -> find next upcoming occupied slot after inspectTime
  const nextOcc = sortedOcc.find((t) => timeStrToMins(t) > inspectMins) || null
  if (nextOcc) {
    return {
      isOccupied: false,
      statusText: `Libre hasta ${nextOcc}`,
      nextChangeTime: nextOcc,
    }
  }

  if (sortedAvail.length > 0) {
    return {
      isOccupied: false,
      statusText: `Libre · ${sortedAvail.length} ${sortedAvail.length === 1 ? 'turno' : 'turnos'}`,
      nextChangeTime: sortedAvail[0],
    }
  }

  return {
    isOccupied: false,
    statusText: 'Libre hoy',
    nextChangeTime: null,
  }
}
