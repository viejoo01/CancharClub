'use client'

import { useMemo, useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import {
  ZoomOut,
  Lightbulb,
  Clock,
  Users,
  ChevronRight,
  Sparkles,
  Move,
  RotateCw,
  RotateCcw,
  Check,
  X,
  Loader2,
} from 'lucide-react'
import {
  computeComplexBlueprint,
  computeZoomTransform,
  clampCourtPosition,
  type AerialCourtBox,
  type AerialCourtInput,
  type AerialComplexLayout,
} from '@/lib/aerial-map-utils'

export interface AerialCourtState {
  isOccupied: boolean
  statusText: string
  priceLabel?: string
  freeSlots?: string[]
  activeBookingName?: string
  balanceDueArs?: number
  hasMissingPlayers?: boolean
  surfaceLabel?: string
}

interface AerialComplexMapProps {
  courts: AerialCourtInput[]
  courtStates: Record<string, AerialCourtState>
  selectedCourtId: string | null
  onSelectCourt: (courtId: string | null) => void
  timeScrubberOptions?: string[]
  activeTimeFilter?: string
  onChangeTimeFilter?: (time: string) => void
  mode: 'PUBLIC' | 'OWNER'
  headline?: string
  subtitle?: string
  quickPeekSlotHref?: (courtId: string, time: string) => string
  customLayout?: AerialComplexLayout | null
  canEditLayout?: boolean
  onSaveLayout?: (layout: AerialComplexLayout | null) => Promise<{ success: boolean; error?: string }>
}

function renderCourtGeometry(box: AerialCourtBox, isLit: boolean) {
  if (box.rotated) {
    const origW = box.h
    const origH = box.w
    const origX = box.cx - origW / 2
    const origY = box.cy - origH / 2
    return (
      <g transform={`rotate(90 ${box.cx} ${box.cy})`}>
        {renderUnrotatedCourtGeometry({ ...box, x: origX, y: origY, w: origW, h: origH, rotated: false }, isLit)}
      </g>
    )
  }
  return renderUnrotatedCourtGeometry(box, isLit)
}

function renderUnrotatedCourtGeometry(box: AerialCourtBox, isLit: boolean) {
  const { x, y, w, h, visualKind } = box
  const strokeOpacity = isLit ? 0.92 : 0.45

  if (visualKind === 'PADEL_DOUBLE' || visualKind === 'PADEL_SINGLE') {
    const padX = x + 6
    const padY = y + 6
    const padW = w - 12
    const padH = h - 12
    const netY = padY + padH / 2
    const serviceOffset = Math.round(padH * 0.28)
    const cx = padX + padW / 2

    return (
      <g>
        {/* Padel outer glass cage */}
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          rx={10}
          fill={isLit ? '#0c274d' : '#081529'}
          stroke={isLit ? '#38bdf8' : '#1e3a5f'}
          strokeWidth={1.75}
        />
        {/* Blue Padel Turf */}
        <rect
          x={padX}
          y={padY}
          width={padW}
          height={padH}
          rx={6}
          fill={isLit ? '#1652a8' : '#0d2c5a'}
        />
        {/* Court perimeter & service lines */}
        <rect
          x={padX + 4}
          y={padY + 4}
          width={padW - 8}
          height={padH - 8}
          rx={3}
          fill="none"
          stroke={`rgba(255,255,255,${strokeOpacity})`}
          strokeWidth={1.3}
        />
        <line
          x1={padX + 4}
          y1={padY + serviceOffset}
          x2={padX + padW - 4}
          y2={padY + serviceOffset}
          stroke={`rgba(255,255,255,${strokeOpacity})`}
          strokeWidth={1.1}
        />
        <line
          x1={padX + 4}
          y1={padY + padH - serviceOffset}
          x2={padX + padW - 4}
          y2={padY + padH - serviceOffset}
          stroke={`rgba(255,255,255,${strokeOpacity})`}
          strokeWidth={1.1}
        />
        <line
          x1={cx}
          y1={padY + serviceOffset}
          x2={cx}
          y2={padY + padH - serviceOffset}
          stroke={`rgba(255,255,255,${strokeOpacity})`}
          strokeWidth={1.1}
        />
        {/* Net line */}
        <line
          x1={padX}
          y1={netY}
          x2={padX + padW}
          y2={netY}
          stroke={isLit ? '#e2e8f0' : '#94a3b8'}
          strokeWidth={2.2}
          strokeDasharray="3 2"
        />
      </g>
    )
  }

  if (visualKind === 'TENIS') {
    const padX = x + 6
    const padY = y + 6
    const padW = w - 12
    const padH = h - 12
    const alley = Math.round(padW * 0.13)
    const serviceOffset = Math.round(padH * 0.27)
    return (
      <g>
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          rx={10}
          fill={isLit ? '#5c2817' : '#2d160e'}
          stroke={isLit ? '#f59e0b' : '#573022'}
          strokeWidth={1.5}
        />
        <rect
          x={padX}
          y={padY}
          width={padW}
          height={padH}
          rx={4}
          fill={isLit ? '#9c3f21' : '#4a2113'}
          stroke={`rgba(255,255,255,${strokeOpacity})`}
          strokeWidth={1.3}
        />
        <line x1={padX + alley} y1={padY} x2={padX + alley} y2={padY + padH} stroke={`rgba(255,255,255,${strokeOpacity})`} strokeWidth={1} />
        <line x1={padX + padW - alley} y1={padY} x2={padX + padW - alley} y2={padY + padH} stroke={`rgba(255,255,255,${strokeOpacity})`} strokeWidth={1} />
        <line x1={padX + alley} y1={padY + serviceOffset} x2={padX + padW - alley} y2={padY + serviceOffset} stroke={`rgba(255,255,255,${strokeOpacity})`} strokeWidth={1} />
        <line x1={padX + alley} y1={padY + padH - serviceOffset} x2={padX + padW - alley} y2={padY + padH - serviceOffset} stroke={`rgba(255,255,255,${strokeOpacity})`} strokeWidth={1} />
        <line x1={padX + padW / 2} y1={padY + serviceOffset} x2={padX + padW / 2} y2={padY + padH - serviceOffset} stroke={`rgba(255,255,255,${strokeOpacity})`} strokeWidth={1} />
        <line x1={padX - 2} y1={padY + padH / 2} x2={padX + padW + 2} y2={padY + padH / 2} stroke="#e2e8f0" strokeWidth={2.2} strokeDasharray="3 2" />
      </g>
    )
  }

  if (visualKind === 'BASQUET') {
    const padX = x + 6
    const padY = y + 6
    const padW = w - 12
    const padH = h - 12
    return (
      <g>
        <rect x={x} y={y} width={w} height={h} rx={10} fill={isLit ? '#7c3f18' : '#351c0c'} stroke={isLit ? '#fb923c' : '#573318'} strokeWidth={1.5} />
        <rect x={padX} y={padY} width={padW} height={padH} rx={4} fill={isLit ? '#b45d22' : '#4a2710'} stroke={`rgba(255,255,255,${strokeOpacity})`} strokeWidth={1.3} />
        <line x1={padX} y1={padY + padH / 2} x2={padX + padW} y2={padY + padH / 2} stroke={`rgba(255,255,255,${strokeOpacity})`} strokeWidth={1.2} />
        <circle cx={padX + padW / 2} cy={padY + padH / 2} r={Math.min(padW, padH) * 0.14} fill="none" stroke={`rgba(255,255,255,${strokeOpacity})`} strokeWidth={1.2} />
      </g>
    )
  }

  // Football 5 / 7 / 11 top-down turf pitch with mowed stripes, penalty boxes, center circle & goal frames
  const padX = x + 7
  const padY = y + 7
  const padW = w - 14
  const padH = h - 14
  const stripeW = padW / 6
  const boxW = Math.round(padW * 0.16)
  const boxH = Math.round(padH * 0.44)
  const goalH = Math.round(padH * 0.24)
  const cx = padX + padW / 2
  const cy = padY + padH / 2
  const r = Math.max(12, Math.round(Math.min(padW, padH) * 0.17))

  return (
    <g>
      {/* Surrounding synthetic apron */}
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={12}
        fill={isLit ? '#072a1c' : '#071711'}
        stroke={isLit ? '#10b981' : '#1b3529'}
        strokeWidth={1.6}
      />
      {/* Base Turf */}
      <rect x={padX} y={padY} width={padW} height={padH} rx={6} fill={isLit ? '#0d6840' : '#0a2d1d'} />
      {/* Mowed grass stripes */}
      {[1, 3, 5].map((idx) => (
        <rect
          key={idx}
          x={padX + idx * stripeW}
          y={padY}
          width={stripeW}
          height={padH}
          fill={isLit ? 'rgba(16,185,129,0.14)' : 'rgba(16,185,129,0.04)'}
        />
      ))}
      {/* Pitch lines */}
      <rect
        x={padX + 2}
        y={padY + 2}
        width={padW - 4}
        height={padH - 4}
        rx={4}
        fill="none"
        stroke={`rgba(255,255,255,${strokeOpacity})`}
        strokeWidth={1.4}
      />
      <line x1={cx} y1={padY + 2} x2={cx} y2={padY + padH - 2} stroke={`rgba(255,255,255,${strokeOpacity})`} strokeWidth={1.3} />
      <circle cx={cx} cy={cy} r={r} fill="none" stroke={`rgba(255,255,255,${strokeOpacity})`} strokeWidth={1.3} />
      <circle cx={cx} cy={cy} r={2.2} fill={`rgba(255,255,255,${strokeOpacity})`} />
      {/* Left penalty box & goal */}
      <rect
        x={padX + 2}
        y={cy - boxH / 2}
        width={boxW}
        height={boxH}
        fill="none"
        stroke={`rgba(255,255,255,${strokeOpacity})`}
        strokeWidth={1.2}
      />
      <rect x={padX - 4} y={cy - goalH / 2} width={6} height={goalH} rx={1} fill="none" stroke={`rgba(226,232,240,${strokeOpacity})`} strokeWidth={1.5} />
      {/* Right penalty box & goal */}
      <rect
        x={padX + padW - 2 - boxW}
        y={cy - boxH / 2}
        width={boxW}
        height={boxH}
        fill="none"
        stroke={`rgba(255,255,255,${strokeOpacity})`}
        strokeWidth={1.2}
      />
      <rect x={padX + padW - 2} y={cy - goalH / 2} width={6} height={goalH} rx={1} fill="none" stroke={`rgba(226,232,240,${strokeOpacity})`} strokeWidth={1.5} />
    </g>
  )
}

export function AerialComplexMap({
  courts,
  courtStates,
  selectedCourtId,
  onSelectCourt,
  timeScrubberOptions,
  activeTimeFilter = 'Ahora',
  onChangeTimeFilter,
  mode,
  headline,
  subtitle,
  quickPeekSlotHref,
  customLayout = null,
  canEditLayout = false,
  onSaveLayout,
}: AerialComplexMapProps) {
  const [hoveredCourtId, setHoveredCourtId] = useState<string | null>(null)
  const [isMobileViewport, setIsMobileViewport] = useState(false)
  const [isEditingLayout, setIsEditingLayout] = useState(false)
  const [draftLayout, setDraftLayout] = useState<AerialComplexLayout | null>(null)
  const [activeEditCourtId, setActiveEditCourtId] = useState<string | null>(null)
  const [draggingCourtId, setDraggingCourtId] = useState<string | null>(null)
  const [isSavingLayout, setIsSavingLayout] = useState(false)

  const svgRef = useRef<SVGSVGElement | null>(null)
  const dragStateRef = useRef<{
    courtId: string
    pointerId: number
    offsetX: number
    offsetY: number
    w: number
    h: number
  } | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const checkViewport = () => {
      setIsMobileViewport(window.innerWidth < 768)
    }
    const frameId = window.requestAnimationFrame(checkViewport)
    window.addEventListener('resize', checkViewport)
    return () => {
      window.cancelAnimationFrame(frameId)
      window.removeEventListener('resize', checkViewport)
    }
  }, [])

  const effectiveLayout = isEditingLayout ? draftLayout : customLayout

  const blueprint = useMemo(
    () => computeComplexBlueprint(courts, effectiveLayout),
    [courts, effectiveLayout]
  )

  const canShowEditButton = mode === 'OWNER' && canEditLayout && Boolean(onSaveLayout) && courts.length > 0

  const convertClientToSvgPoint = (clientX: number, clientY: number): { x: number; y: number } => {
    const svg = svgRef.current
    if (!svg) return { x: 0, y: 0 }
    try {
      const ctm = svg.getScreenCTM()
      if (ctm) {
        const pt = svg.createSVGPoint()
        pt.x = clientX
        pt.y = clientY
        const transformed = pt.matrixTransform(ctm.inverse())
        return { x: transformed.x, y: transformed.y }
      }
    } catch {
      // Fallback via bounding rect
    }
    const rect = svg.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 }
    return {
      x: ((clientX - rect.left) / rect.width) * blueprint.viewBoxWidth,
      y: ((clientY - rect.top) / rect.height) * blueprint.viewBoxHeight,
    }
  }

  const handleEnterEditMode = () => {
    const currentBlueprint = computeComplexBlueprint(courts, customLayout)
    const editW = Math.max(currentBlueprint.viewBoxWidth, 760)
    const editH = Math.max(currentBlueprint.viewBoxHeight, 480)
    const draftCourts: AerialComplexLayout['courts'] = {}
    for (const b of currentBlueprint.boxes) {
      draftCourts[b.court.id] = {
        x: b.x,
        y: b.y,
        rotated: Boolean(b.rotated),
      }
    }
    onSelectCourt(null)
    setHoveredCourtId(null)
    setDraftLayout({
      viewBoxWidth: editW,
      viewBoxHeight: editH,
      courts: draftCourts,
    })
    setActiveEditCourtId(currentBlueprint.boxes[0]?.court.id || null)
    setIsEditingLayout(true)
  }

  const handleCancelEdit = () => {
    dragStateRef.current = null
    setDraggingCourtId(null)
    setActiveEditCourtId(null)
    setDraftLayout(null)
    setIsEditingLayout(false)
  }

  const handleRotateCourt = (courtId: string) => {
    const targetBox = blueprint.boxes.find((b) => b.court.id === courtId)
    if (!targetBox) return
    const nextRotated = !targetBox.rotated
    const nextW = targetBox.h
    const nextH = targetBox.w
    const centeredX = targetBox.cx - nextW / 2
    const centeredY = targetBox.cy - nextH / 2
    const clamped = clampCourtPosition(
      centeredX,
      centeredY,
      nextW,
      nextH,
      blueprint.viewBoxWidth,
      blueprint.viewBoxHeight,
      8
    )

    setDraftLayout((prev) => {
      const baseCourts: AerialComplexLayout['courts'] = prev?.courts ? { ...prev.courts } : {}
      baseCourts[courtId] = {
        x: clamped.x,
        y: clamped.y,
        rotated: nextRotated,
      }
      return {
        viewBoxWidth: prev?.viewBoxWidth || Math.max(blueprint.viewBoxWidth, 760),
        viewBoxHeight: prev?.viewBoxHeight || Math.max(blueprint.viewBoxHeight, 480),
        courts: baseCourts,
      }
    })
    setActiveEditCourtId(courtId)
  }

  const handleResetLayout = async () => {
    if (!onSaveLayout) return
    setIsSavingLayout(true)
    try {
      const res = await onSaveLayout(null)
      if (res.success) {
        dragStateRef.current = null
        setDraggingCourtId(null)
        setActiveEditCourtId(null)
        setDraftLayout(null)
        setIsEditingLayout(false)
      }
    } finally {
      setIsSavingLayout(false)
    }
  }

  const handleSaveEdit = async () => {
    if (!onSaveLayout || !draftLayout) return
    setIsSavingLayout(true)
    try {
      const res = await onSaveLayout(draftLayout)
      if (res.success) {
        dragStateRef.current = null
        setDraggingCourtId(null)
        setActiveEditCourtId(null)
        setDraftLayout(null)
        setIsEditingLayout(false)
      }
    } finally {
      setIsSavingLayout(false)
    }
  }

  const handleCourtPointerDown = (e: React.PointerEvent<SVGGElement>, box: AerialCourtBox) => {
    if (!isEditingLayout) return
    e.preventDefault()
    e.stopPropagation()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Ignore environments without pointer capture support
    }
    const svgPt = convertClientToSvgPoint(e.clientX, e.clientY)
    dragStateRef.current = {
      courtId: box.court.id,
      pointerId: e.pointerId,
      offsetX: svgPt.x - box.x,
      offsetY: svgPt.y - box.y,
      w: box.w,
      h: box.h,
    }
    setActiveEditCourtId(box.court.id)
    setDraggingCourtId(box.court.id)
  }

  const handleCourtPointerMove = (e: React.PointerEvent<SVGGElement>) => {
    const drag = dragStateRef.current
    if (!isEditingLayout || !drag || drag.pointerId !== e.pointerId) return
    e.preventDefault()
    const svgPt = convertClientToSvgPoint(e.clientX, e.clientY)
    const clamped = clampCourtPosition(
      svgPt.x - drag.offsetX,
      svgPt.y - drag.offsetY,
      drag.w,
      drag.h,
      blueprint.viewBoxWidth,
      blueprint.viewBoxHeight,
      8
    )

    setDraftLayout((prev) => {
      const prevCourts = prev?.courts || {}
      const existing = prevCourts[drag.courtId]
      if (existing && existing.x === clamped.x && existing.y === clamped.y) {
        return prev
      }
      return {
        viewBoxWidth: prev?.viewBoxWidth || blueprint.viewBoxWidth,
        viewBoxHeight: prev?.viewBoxHeight || blueprint.viewBoxHeight,
        courts: {
          ...prevCourts,
          [drag.courtId]: {
            x: clamped.x,
            y: clamped.y,
            rotated: Boolean(existing?.rotated),
          },
        },
      }
    })
  }

  const handleCourtPointerUp = (e: React.PointerEvent<SVGGElement>) => {
    const drag = dragStateRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // Ignore release errors
    }
    dragStateRef.current = null
    setDraggingCourtId(null)
  }

  const selectedBox = useMemo(
    () => (selectedCourtId && !isEditingLayout ? blueprint.boxes.find((b) => b.court.id === selectedCourtId) || null : null),
    [blueprint.boxes, selectedCourtId, isEditingLayout]
  )

  const hoveredBox = useMemo(
    () => (hoveredCourtId && !isEditingLayout ? blueprint.boxes.find((b) => b.court.id === hoveredCourtId) || null : null),
    [blueprint.boxes, hoveredCourtId, isEditingLayout]
  )

  const zoomTransform = useMemo(() => {
    if (!selectedBox || isEditingLayout) return { scale: 1, translateXPct: 0, translateYPct: 0 }
    return computeZoomTransform(
      selectedBox,
      blueprint.viewBoxWidth,
      blueprint.viewBoxHeight,
      isMobileViewport
    )
  }, [selectedBox, isEditingLayout, blueprint.viewBoxWidth, blueprint.viewBoxHeight, isMobileViewport])

  const orderedBoxes = useMemo(() => {
    if (!isEditingLayout || !activeEditCourtId) return blueprint.boxes
    const others = blueprint.boxes.filter((b) => b.court.id !== activeEditCourtId)
    const active = blueprint.boxes.find((b) => b.court.id === activeEditCourtId)
    return active ? [...others, active] : blueprint.boxes
  }, [blueprint.boxes, isEditingLayout, activeEditCourtId])

  const occupiedCount = courts.filter((c) => courtStates[c.id]?.isOccupied).length
  const freeCount = Math.max(0, courts.length - occupiedCount)

  return (
    <div className="rounded-2xl border border-slate-800/90 bg-[#070B14] overflow-hidden shadow-2xl select-none">
      {/* Header del Mapa Cenital */}
      <div className="px-3.5 sm:px-4 py-3 border-b border-slate-800/80 bg-slate-950/90 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 shrink-0">
              <Lightbulb className="w-3.5 h-3.5" />
            </span>
            <h3 className="text-xs sm:text-sm font-black text-white tracking-tight truncate">
              {headline || 'Vista Aérea del Complejo en Vivo'}
            </h3>
          </div>
          {subtitle && (
            <p className="text-[11px] text-slate-400 mt-0.5 truncate">
              {subtitle}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Leyenda de reflectores */}
          <div className="hidden sm:flex items-center gap-2.5 text-[10px] font-semibold bg-slate-900/90 px-2.5 py-1 rounded-lg border border-slate-800">
            <span className="flex items-center gap-1 text-amber-300">
              <span className="w-2 h-2 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]" />
              En juego ({occupiedCount})
            </span>
            <span className="text-slate-600">·</span>
            <span className="flex items-center gap-1 text-emerald-300">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              Libres ({freeCount})
            </span>
          </div>

          {!isEditingLayout && selectedCourtId && (
            <button
              type="button"
              onClick={() => onSelectCourt(null)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-[11px] font-bold border border-slate-700 transition-colors cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5 text-emerald-400" />
              <span>Ver complejo</span>
            </button>
          )}

          {canShowEditButton && !isEditingLayout && (
            <button
              type="button"
              onClick={handleEnterEditMode}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-200 hover:text-white text-[11px] font-bold border border-slate-700 transition-colors cursor-pointer"
            >
              <Move className="w-3.5 h-3.5 text-lime-400" />
              <span>Editar vista</span>
            </button>
          )}
        </div>
      </div>

      {/* Barra de Edición de Distribución Real */}
      {isEditingLayout && (
        <div className="px-3.5 sm:px-4 py-2.5 border-b border-lime-400/25 bg-slate-900/95 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11px] text-lime-200 min-w-0">
            <Move className="w-3.5 h-3.5 text-lime-400 shrink-0" />
            <span className="truncate font-semibold">
              Mantené apretada una cancha y arrastrala dentro del cuadro
            </span>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              disabled={!activeEditCourtId || isSavingLayout}
              onClick={() => activeEditCourtId && handleRotateCourt(activeEditCourtId)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white text-[11px] font-bold border border-slate-700 cursor-pointer transition-colors"
            >
              <RotateCw className="w-3.5 h-3.5 text-sky-400" />
              <span>Rotar 90°</span>
            </button>
            <button
              type="button"
              disabled={isSavingLayout}
              onClick={() => void handleResetLayout()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 disabled:opacity-40 text-slate-300 hover:text-white text-[11px] font-bold border border-slate-700 cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5 text-slate-400" />
              <span>Restablecer</span>
            </button>
            <button
              type="button"
              disabled={isSavingLayout}
              onClick={handleCancelEdit}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-950 hover:bg-rose-950/70 disabled:opacity-40 text-slate-300 hover:text-rose-200 text-[11px] font-bold border border-slate-700 cursor-pointer transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancelar</span>
            </button>
            <button
              type="button"
              disabled={isSavingLayout}
              onClick={() => void handleSaveEdit()}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-[11px] font-black cursor-pointer transition-colors"
            >
              {isSavingLayout ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>{isSavingLayout ? 'Guardando...' : 'Guardar vista'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Lienzo SVG Cenital con Cámara de Zoom */}
      <div className="relative w-full overflow-hidden bg-[radial-gradient(circle_at_50%_40%,#0f1c2e_0%,#060a12_100%)]">
        <div
          className="w-full"
          style={{
            transform: `scale(${zoomTransform.scale}) translate(${zoomTransform.translateXPct}%, ${zoomTransform.translateYPct}%)`,
            transformOrigin: 'center center',
            transition: isEditingLayout ? 'none' : 'transform 520ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          <svg
            ref={svgRef}
            viewBox={`0 0 ${blueprint.viewBoxWidth} ${blueprint.viewBoxHeight}`}
            className={`w-full h-auto block max-h-[420px] sm:max-h-[480px] ${isEditingLayout ? 'touch-none' : ''}`}
            role="img"
            aria-label="Mapa interactivo de canchas del club"
          >
            <defs>
              <radialGradient id="floodlight-occupied" cx="50%" cy="50%" r="65%">
                <stop offset="0%" stopColor="rgba(250, 204, 21, 0.34)" />
                <stop offset="65%" stopColor="rgba(16, 185, 129, 0.14)" />
                <stop offset="100%" stopColor="rgba(0, 0, 0, 0)" />
              </radialGradient>
              <radialGradient id="floodlight-selected" cx="50%" cy="50%" r="65%">
                <stop offset="0%" stopColor="rgba(52, 211, 153, 0.38)" />
                <stop offset="70%" stopColor="rgba(16, 185, 129, 0.16)" />
                <stop offset="100%" stopColor="rgba(0, 0, 0, 0)" />
              </radialGradient>
              <pattern id="aerial-edit-grid" width="24" height="24" patternUnits="userSpaceOnUse">
                <circle cx="1" cy="1" r="1" fill="rgba(148, 163, 184, 0.22)" />
              </pattern>
            </defs>

            {/* Walkways subtle architectural grid background */}
            <rect
              x={0}
              y={0}
              width={blueprint.viewBoxWidth}
              height={blueprint.viewBoxHeight}
              fill={isEditingLayout ? 'url(#aerial-edit-grid)' : 'transparent'}
            />

            {orderedBoxes.map((box) => {
              const st = courtStates[box.court.id] || {
                isOccupied: false,
                statusText: 'Libre hoy',
              }
              const isActiveEdit = isEditingLayout && activeEditCourtId === box.court.id
              const isDraggingThis = isEditingLayout && draggingCourtId === box.court.id
              const isSelected = !isEditingLayout && selectedCourtId === box.court.id
              const isHovered = !isEditingLayout && hoveredCourtId === box.court.id
              const isLit = isEditingLayout || st.isOccupied || isSelected || isHovered
              const shouldDimOther = !isEditingLayout && Boolean(selectedCourtId && !isSelected)

              const shortLabel = box.court.name.length > 14
                ? `${box.court.name.slice(0, 12)}…`
                : box.court.name

              const pillWidth = Math.min(box.w - 10, Math.max(92, shortLabel.length * 7 + 40))

              return (
                <g
                  key={box.court.id}
                  onClick={() => {
                    if (isEditingLayout) {
                      setActiveEditCourtId(box.court.id)
                      return
                    }
                    onSelectCourt(isSelected ? null : box.court.id)
                  }}
                  onPointerDown={(e) => handleCourtPointerDown(e, box)}
                  onPointerMove={handleCourtPointerMove}
                  onPointerUp={handleCourtPointerUp}
                  onPointerCancel={handleCourtPointerUp}
                  onMouseEnter={() => {
                    if (!isEditingLayout) setHoveredCourtId(box.court.id)
                  }}
                  onMouseLeave={() => {
                    if (!isEditingLayout) setHoveredCourtId((prev) => (prev === box.court.id ? null : prev))
                  }}
                  className={
                    isEditingLayout
                      ? isDraggingThis
                        ? 'cursor-grabbing'
                        : 'cursor-grab'
                      : 'cursor-pointer transition-opacity duration-300'
                  }
                  style={{ opacity: shouldDimOther ? 0.32 : isDraggingThis ? 0.94 : 1 }}
                >
                  {/* Floodlight halo when lit */}
                  {isLit && !isEditingLayout && (
                    <rect
                      x={box.x - 16}
                      y={box.y - 16}
                      width={box.w + 32}
                      height={box.h + 32}
                      rx={20}
                      fill={isSelected ? 'url(#floodlight-selected)' : 'url(#floodlight-occupied)'}
                      className="pointer-events-none"
                    />
                  )}

                  {/* Court turf / padel lines */}
                  {renderCourtGeometry(box, isLit)}

                  {/* 4 Corner Floodlight Towers */}
                  {[
                    [box.x + 3, box.y + 3],
                    [box.x + box.w - 3, box.y + 3],
                    [box.x + 3, box.y + box.h - 3],
                    [box.x + box.w - 3, box.y + box.h - 3],
                  ].map(([lx, ly], idx) => (
                    <circle
                      key={idx}
                      cx={lx}
                      cy={ly}
                      r={isLit ? 4 : 2.5}
                      fill={
                        isSelected || isActiveEdit
                          ? '#34d399'
                          : st.isOccupied
                          ? '#facc15'
                          : isHovered
                          ? '#a3e635'
                          : '#334155'
                      }
                    />
                  ))}

                  {/* Selection / Hover / Edit Neon Perimeter */}
                  {(isSelected || isHovered || isActiveEdit || isEditingLayout) && (
                    <rect
                      x={box.x - 2}
                      y={box.y - 2}
                      width={box.w + 4}
                      height={box.h + 4}
                      rx={13}
                      fill="none"
                      stroke={
                        isDraggingThis
                          ? '#bef264'
                          : isSelected || isActiveEdit
                          ? '#34d399'
                          : isEditingLayout
                          ? 'rgba(163, 230, 53, 0.45)'
                          : '#bef264'
                      }
                      strokeDasharray={isEditingLayout && !isActiveEdit ? '5 4' : undefined}
                      strokeWidth={isSelected || isDraggingThis ? 3 : isActiveEdit ? 2.5 : 1.5}
                      className="pointer-events-none"
                    />
                  )}

                  {/* Botón rápido táctil de rotación 90° en esquina de la cancha activa */}
                  {isActiveEdit && (
                    <g
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation()
                        handleRotateCourt(box.court.id)
                      }}
                      className="cursor-pointer"
                    >
                      <circle
                        cx={box.x + box.w - 2}
                        cy={box.y + 2}
                        r={12}
                        fill="#0f172a"
                        stroke="#38bdf8"
                        strokeWidth={1.6}
                      />
                      <g
                        transform={`translate(${box.x + box.w - 8}, ${box.y - 4}) scale(0.5)`}
                        stroke="#38bdf8"
                        strokeWidth={2.5}
                        fill="none"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                        <path d="M21 3v5h-5" />
                      </g>
                    </g>
                  )}

                  {/* Center Frosted Glass Badge */}
                  <g className="pointer-events-none">
                    <rect
                      x={box.cx - pillWidth / 2}
                      y={box.cy - 20}
                      width={pillWidth}
                      height={40}
                      rx={10}
                      fill="rgba(7, 11, 20, 0.86)"
                      stroke={
                        isDraggingThis
                          ? 'rgba(190, 242, 100, 0.9)'
                          : isSelected || isActiveEdit
                          ? 'rgba(52, 211, 153, 0.8)'
                          : st.isOccupied
                          ? 'rgba(250, 204, 21, 0.6)'
                          : 'rgba(148, 163, 184, 0.35)'
                      }
                      strokeWidth={1}
                    />
                    <text
                      x={box.cx}
                      y={box.cy - 3}
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize={11}
                      fontWeight={800}
                    >
                      {shortLabel}
                    </text>
                    <text
                      x={box.cx}
                      y={box.cy + 12}
                      textAnchor="middle"
                      fill={isEditingLayout ? '#bef264' : st.isOccupied ? '#fde047' : '#34d399'}
                      fontSize={9}
                      fontWeight={700}
                    >
                      {isEditingLayout
                        ? isDraggingThis
                          ? 'Moviendo…'
                          : 'Arrastrar'
                        : st.isOccupied
                        ? '● En juego'
                        : '● Libre'}
                    </text>
                  </g>
                </g>
              )
            })}
          </svg>
        </div>

        {/* Hover Quick-Peek Floating Card (Desktop only, Public mode when zoomed out) */}
        {mode === 'PUBLIC' && !selectedCourtId && hoveredBox && !isMobileViewport && (() => {
          const st = courtStates[hoveredBox.court.id]
          if (!st) return null
          const freeSlots = (st.freeSlots || []).slice(0, 3)
          const leftPct = Math.min(72, Math.max(8, (hoveredBox.cx / blueprint.viewBoxWidth) * 100))
          const topPct = Math.min(68, Math.max(10, (hoveredBox.cy / blueprint.viewBoxHeight) * 100))

          return (
            <div
              className="hidden md:block absolute z-20 w-56 rounded-xl bg-slate-950/95 border border-emerald-400/50 p-3 shadow-2xl backdrop-blur-md pointer-events-auto"
              style={{
                left: `${leftPct}%`,
                top: `${topPct}%`,
                transform: 'translate(-50%, -105%)',
              }}
              onMouseEnter={() => setHoveredCourtId(hoveredBox.court.id)}
              onMouseLeave={() => setHoveredCourtId(null)}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-white truncate">{hoveredBox.court.name}</span>
                {st.priceLabel && (
                  <span className="text-[11px] font-mono font-bold text-emerald-400 shrink-0">
                    {st.priceLabel}
                  </span>
                )}
              </div>
              <p className={`text-[10px] font-semibold mt-0.5 ${st.isOccupied ? 'text-amber-300' : 'text-emerald-300'}`}>
                {st.statusText}
              </p>

              {freeSlots.length > 0 && (
                <div className="mt-2 pt-2 border-t border-slate-800 space-y-1.5">
                  <span className="text-[10px] text-slate-400 block">Horarios libres hoy:</span>
                  <div className="flex flex-wrap gap-1">
                    {freeSlots.map((slot) =>
                      quickPeekSlotHref ? (
                        <Link
                          key={slot}
                          href={quickPeekSlotHref(hoveredBox.court.id, slot)}
                          className="px-2 py-0.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-mono font-bold text-[10px] transition-colors"
                        >
                          {slot}
                        </Link>
                      ) : (
                        <button
                          key={slot}
                          type="button"
                          onClick={() => onSelectCourt(hoveredBox.court.id)}
                          className="px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-mono font-bold text-[10px]"
                        >
                          {slot}
                        </button>
                      )
                    )}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => onSelectCourt(hoveredBox.court.id)}
                className="mt-2 w-full py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] font-bold text-white flex items-center justify-center gap-1 cursor-pointer"
              >
                <Sparkles className="w-3 h-3 text-emerald-400" />
                <span>Hacer zoom y ver turnos</span>
              </button>
            </div>
          )
        })()}
      </div>

      {/* Barra de Selector Horario ("Ver a las:") */}
      {timeScrubberOptions && timeScrubberOptions.length > 0 && onChangeTimeFilter && (
        <div className="px-3.5 py-2.5 border-t border-slate-800/80 bg-slate-950/80 flex items-center gap-2 overflow-x-auto no-scrollbar">
          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 shrink-0">
            <Clock className="w-3 h-3 text-emerald-400" />
            <span>Ver a las:</span>
          </span>
          {timeScrubberOptions.map((opt) => {
            const isActive = activeTimeFilter === opt
            return (
              <button
                key={opt}
                type="button"
                onClick={() => onChangeTimeFilter(opt)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 transition-all cursor-pointer ${
                  isActive
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'bg-slate-900 border border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
                }`}
              >
                {opt}
              </button>
            )
          })}
        </div>
      )}

      {/* Dock Sincronizado de Canchas (táctil en mobile + acceso rápido en desktop) */}
      <div className="px-3.5 py-2.5 border-t border-slate-800/80 bg-slate-900/50 flex items-center gap-2 overflow-x-auto no-scrollbar">
        {courts.map((court) => {
          const st = courtStates[court.id] || { isOccupied: false, statusText: 'Libre hoy' }
          const isSelected = selectedCourtId === court.id
          return (
            <button
              key={court.id}
              type="button"
              onClick={() => onSelectCourt(isSelected ? null : court.id)}
              className={`min-w-29 max-w-44 px-3 py-2 rounded-xl border text-left transition-all shrink-0 cursor-pointer ${
                isSelected
                  ? 'bg-emerald-500/20 border-emerald-400 ring-1 ring-emerald-400/40'
                  : 'bg-slate-950/90 border-slate-800 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-extrabold text-white truncate">{court.name}</span>
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    st.isOccupied
                      ? 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.85)]'
                      : 'bg-emerald-400'
                  }`}
                />
              </div>
              <div className="flex items-center justify-between gap-1 mt-0.5">
                <span
                  className={`text-[10px] font-semibold truncate ${
                    st.isOccupied ? 'text-amber-300' : 'text-emerald-300'
                  }`}
                >
                  {st.statusText}
                </span>
                {mode === 'OWNER' && st.balanceDueArs && st.balanceDueArs > 0 ? (
                  <span className="text-[9px] font-mono font-bold text-amber-300 shrink-0">
                    ${Math.round(st.balanceDueArs / 1000)}k
                  </span>
                ) : st.hasMissingPlayers ? (
                  <Users className="w-3 h-3 text-sky-400 shrink-0" />
                ) : (
                  <ChevronRight className="w-3 h-3 text-slate-500 shrink-0" />
                )}
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}
