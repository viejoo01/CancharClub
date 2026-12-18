'use client'

import { use, Suspense, useState, useEffect } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { 
  CheckCircle2, 
  Calendar as CalendarIcon, 
  Clock, 
  MapPin, 
  MessageCircle, 
  Share2, 
  Home,
  Copy,
  Check,
  Download,
  Users,
  ArrowRight,
  Sparkles
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { formatARS, buildWhatsAppLink, getArgentinaTodayIso } from '@/lib/utils'
import { buildGoogleCalendarLink, downloadIcs } from '@/lib/calendar'
import { toast } from 'sonner'
import {
  getBookingPublicReceipt,
  verifyBookingMercadoPagoReturn,
  type PublicBookingReceipt,
} from '@/actions/booking.actions'

function formatFriendlyDate(rawDate?: string | null): string {
  if (!rawDate) return ''
  const trimmed = rawDate.trim()
  if (!trimmed) return ''
  // Si ya viene formateado legiblemente (ej: "Jueves, 8 de octubre de 2026")
  if (trimmed.includes(' de ') && !trimmed.toLowerCase().includes('confirmad')) {
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
  }
  // Si dice "Fecha confirmada", descartar para buscar la fecha real
  if (trimmed.toLowerCase().includes('confirmad')) {
    return ''
  }
  // Si es formato YYYY-MM-DD
  const parts = trimmed.split('-')
  if (parts.length === 3) {
    const y = parseInt(parts[0], 10)
    const m = parseInt(parts[1], 10) - 1
    const d = parseInt(parts[2], 10)
    const dateObj = new Date(y, m, d, 12, 0, 0)
    if (!isNaN(dateObj.getTime())) {
      const f = dateObj.toLocaleDateString('es-AR', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
      })
      if (f) return f.charAt(0).toUpperCase() + f.slice(1)
    }
  }
  // Intentar parsear ISO directo
  try {
    const d = new Date(trimmed)
    if (!isNaN(d.getTime())) {
      const f = d.toLocaleDateString('es-AR', {
        timeZone: 'America/Argentina/Buenos_Aires',
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
      })
      if (f) return f.charAt(0).toUpperCase() + f.slice(1)
    }
  } catch {}

  return trimmed
}

function ConfirmationContent({ bookingId }: { bookingId: string }) {
  const searchParams = useSearchParams()
  const [receipt, setReceipt] = useState<PublicBookingReceipt | null>(null)

  useEffect(() => {
    if (!bookingId) return
    let isMounted = true

    const mpPaymentId = (
      searchParams.get('payment_id') ||
      searchParams.get('collection_id') ||
      ''
    ).trim()
    const mpStatus = (
      searchParams.get('status') ||
      searchParams.get('collection_status') ||
      ''
    )
      .trim()
      .toLowerCase()

    const shouldVerifyMp =
      /^\d{5,30}$/.test(mpPaymentId) &&
      mpStatus !== 'rejected' &&
      mpStatus !== 'failure'

    const syncThenLoadReceipt = async () => {
      if (shouldVerifyMp) {
        try {
          await verifyBookingMercadoPagoReturn(bookingId, mpPaymentId)
        } catch {}
      }
      try {
        const res = await getBookingPublicReceipt(bookingId)
        if (isMounted && res.success && res.data) {
          setReceipt(res.data)
        }
      } catch {}
    }

    void syncThenLoadReceipt()

    return () => {
      isMounted = false
    }
  }, [bookingId, searchParams])

  const clubName = receipt?.clubName || searchParams.get('club') || 'Club Deportivo'
  const courtName = receipt?.courtName || searchParams.get('court') || 'Cancha'
  
  const rawDateParam = searchParams.get('date')
  const dateFromReceipt = formatFriendlyDate(receipt?.dateFormatted)
  const dateFromParam = formatFriendlyDate(rawDateParam)
  const todayFallback = formatFriendlyDate(getArgentinaTodayIso())
  const date = dateFromReceipt || dateFromParam || todayFallback

  const rawTimeParam = searchParams.get('time')
  const time = (receipt?.time && receipt.time !== '19:00')
    ? receipt.time
    : (rawTimeParam || receipt?.time || '19:00')

  const customerName = receipt?.customerName || searchParams.get('name') || 'Jugador'
  const total = receipt?.totalAmount ?? (Number(searchParams.get('total')) || 14000)
  const deposit = receipt?.depositAmount ?? (Number(searchParams.get('deposit')) || 7000)
  const clubSlug = receipt?.clubSlug || searchParams.get('slug') || ''
  const phoneClub = receipt?.clubPhone || searchParams.get('phoneClub') || ''
  const method = receipt?.paymentMethod || searchParams.get('method') || 'TRANSFER'
  const alias = receipt?.bankAlias || searchParams.get('alias') || ''
  const playersCount = Math.max(2, Math.min(24, Number(searchParams.get('players')) || 4))
  const missingPlayersCount = Math.max(0, Math.min(6, Number(searchParams.get('missingPlayers')) || 0))
  const extrasLabel = searchParams.get('extras') || ''
  const perPlayerAmount = Math.round(total / playersCount)

  const rawAddressParam = searchParams.get('address')
  const rawMapsParam = searchParams.get('maps') || searchParams.get('mapsUrl')

  let clubAddress = ''
  if (receipt?.clubAddress && !receipt.clubAddress.includes('Dirección registrada')) {
    clubAddress = receipt.clubAddress
  } else if (rawAddressParam && !rawAddressParam.includes('Dirección registrada')) {
    clubAddress = rawAddressParam
  } else if (clubName && clubName !== 'Club Deportivo') {
    clubAddress = `${clubName}, San Miguel de Tucumán`
  } else {
    clubAddress = 'San Miguel de Tucumán'
  }

  const googleMapsUrl = receipt?.googleMapsUrl || rawMapsParam || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(clubAddress)}`

  const [copiedAlias, setCopiedAlias] = useState(false)
  const shortCode = bookingId.slice(-6).toUpperCase()

  const isTransfer = method === 'TRANSFER'

  const displayDate = date.replace(/\s+de\s+\d{4}$/i, '')
  const displayTime = time.replace(/\s*hs\s*$/i, '').trim()

  const message =
    `Hola *${clubName}*, hice una reserva desde CancharClub:\n\n` +
    `📅 *Fecha:* ${displayDate}\n` +
    `⏰ *Horario:* ${displayTime} hs\n` +
    `🏟️ *Cancha:* ${courtName}\n` +
    `💳 Envio el comprobante de la seña \n\n` +
    `_Comprobante automático emitido por CancharClub._`

  const waUrl = buildWhatsAppLink(phoneClub, message)
  const shareText = `Tengo reserva en ${courtName} para el ${date} a las ${displayTime} hs en ${clubName}`
  const groupShareLines = [
    `Muchachos, ya está reservada la cancha en *${clubName}*`,
    `Cancha: *${courtName}*`,
    `Cuándo: *${displayDate} · ${displayTime} hs*`,
    `Dirección: ${clubAddress}`,
    `Mapa: ${googleMapsUrl}`,
    `Total: *${formatARS(total)}* · Cada uno pone: *${formatARS(perPlayerAmount)}* (${playersCount} jugadores)`,
    deposit > 0 ? `Seña: ${formatARS(deposit)} · Resta en cancha: ${formatARS(Math.max(0, total - deposit))}` : '',
    extrasLabel ? `Extras sumados: ${extrasLabel}` : '',
    missingPlayersCount > 0 ? `Nos faltan ${missingPlayersCount} jugadores — el que se sume que avise!` : '',
    typeof window !== 'undefined' ? `Pagá tu parte acá: ${window.location.origin}/partido/${bookingId}` : '',
  ].filter(Boolean).join('\n')
  const waGroupUrl = `https://wa.me/?text=${encodeURIComponent(groupShareLines)}`

  const handleShare = () => {
    if (navigator.share) {
      navigator.share({
        title: `Reserva en ${clubName}`,
        text: shareText,
        url: window.location.href,
      }).catch(() => {})
    } else {
      navigator.clipboard.writeText(`${shareText}\n${window.location.href}`)
      toast.success('¡Mensaje de reserva copiado al portapapeles!')
    }
  }

  const handleCopyAlias = () => {
    navigator.clipboard.writeText(alias)
    setCopiedAlias(true)
    toast.success(`Alias copiado: ${alias}`)
    setTimeout(() => setCopiedAlias(false), 2000)
  }

  return (
    <div className="w-full max-w-md flex-1 flex flex-col items-center p-5 text-center">
      {/* Icono de Éxito */}
      <div className="w-20 h-20 rounded-full bg-emerald-500/20 border-2 border-emerald-500/40 flex items-center justify-center text-emerald-400 mt-4 mb-3 shadow-xl shadow-emerald-950/50">
        <CheckCircle2 className="w-10 h-10" />
      </div>

      <h1 className="text-2xl font-black text-white tracking-tight">
        {isTransfer ? '¡Turno Reservado!' : '¡Turno Confirmado!'}
      </h1>
      <p className="text-xs text-slate-400 mt-1 max-w-xs">
        {isTransfer 
          ? 'Tu turno quedó bloqueado. Recordá enviar el comprobante de transferencia al club.'
          : 'Tu reserva ha sido registrada y tu seña acreditada con éxito.'}
      </p>

      {/* Voucher Digital Card */}
      <Card className="w-full mt-5 border-slate-800 bg-slate-900/90 text-left shadow-2xl relative overflow-hidden">
        <div className="h-2 bg-linear-to-r from-emerald-500 to-teal-400" />
        
        <CardContent className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                Voucher de Reserva
              </span>
              <h3 className="text-base font-extrabold text-white mt-0.5">
                {courtName}
              </h3>
              <p className="text-xs text-slate-400">{clubName}</p>
            </div>
            <Badge variant="default" className="font-mono text-xs">
              #{shortCode}
            </Badge>
          </div>

          <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800/80 space-y-2 text-xs">
            <div className="flex items-center gap-2 text-slate-300">
              <CalendarIcon className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Fecha: <strong className="text-white">{date}</strong></span>
            </div>
            <div className="flex items-center gap-2 text-slate-300">
              <Clock className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Horario: <strong className="text-white">{time} hs</strong></span>
            </div>
            <a 
              href={googleMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 text-slate-300 hover:text-emerald-400 transition-colors group"
              title="Abrir en Google Maps"
            >
              <MapPin className="w-4 h-4 text-emerald-400 shrink-0 group-hover:scale-110 transition-transform" />
              <span className="truncate underline decoration-dotted decoration-slate-600 group-hover:decoration-emerald-400">{clubAddress}</span>
            </a>
          </div>

          {/* Desglose de Saldos */}
          <div className="border-t border-slate-800 pt-3 space-y-1.5 text-xs">
            <div className="flex justify-between text-slate-400">
              <span>Titular de la reserva:</span>
              <span className="text-slate-200 font-semibold">{customerName}</span>
            </div>
            <div className="flex justify-between text-slate-400">
              <span>Seña requerida ({isTransfer ? 'Transferencia' : 'MP'}):</span>
              <span className="text-emerald-400 font-bold">{formatARS(deposit)}</span>
            </div>
            <div className="flex justify-between text-slate-400">
              <span>Resta pagar en mostrador:</span>
              <span className="text-amber-400 font-bold">{formatARS(Math.max(0, total - deposit))}</span>
            </div>
            <div className="flex justify-between text-slate-400">
              <span>Cada uno pone ({playersCount} jug.):</span>
              <span className="text-emerald-300 font-extrabold font-mono">{formatARS(perPlayerAmount)}</span>
            </div>
            {extrasLabel && (
              <div className="flex justify-between text-slate-400">
                <span>Extras:</span>
                <span className="text-sky-300 font-semibold text-right">{extrasLabel}</span>
              </div>
            )}
          </div>

          {missingPlayersCount > 0 && (
            <div className="p-2.5 rounded-xl bg-sky-950/40 border border-sky-500/30 text-[11px] text-sky-200 flex items-center gap-2">
              <Users className="w-4 h-4 text-sky-400 shrink-0" />
              <span>
                Informamos al club que les faltan <strong>{missingPlayersCount}</strong> jugadores para completar el partido.
              </span>
            </div>
          )}

          {/* Recordatorio de Alias para Transferencia */}
          {isTransfer && alias && (
            <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs">
              <div>
                <span className="text-[10px] text-slate-400 block">Alias para la seña:</span>
                <span className="font-mono font-bold text-emerald-400">{alias}</span>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleCopyAlias}
                className="h-7 px-2 text-[11px] rounded-lg border-emerald-500/40 text-emerald-300 hover:bg-emerald-950/50 gap-1"
              >
                {copiedAlias ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>{copiedAlias ? 'Copiado' : 'Copiar'}</span>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ─── FASE 3: DIVIDIR EL PAGO ENTRE AMIGOS (VIRAL SPLIT) ─── */}
      <div className="w-full mt-4 p-4 rounded-2xl bg-linear-to-r from-emerald-950/60 via-slate-900 to-indigo-950/60 border-2 border-emerald-500/40 text-left shadow-xl space-y-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
            <Sparkles className="w-3 h-3 text-emerald-400" />
            Dividir el Pago
          </span>
          <span className="text-[10px] text-slate-400">¿Juegan 4 o más?</span>
        </div>

        <div>
          <h4 className="text-sm font-extrabold text-white flex items-center gap-1.5">
            <Users className="w-4 h-4 text-emerald-400 shrink-0" />
            Dividí el valor del turno con tu equipo
          </h4>
          <p className="text-xs text-slate-300 mt-1 leading-relaxed">
            Compartiles el enlace para que cada uno pague su parte exacta ({formatARS(Math.round(total / 4))} c/u).
          </p>
        </div>

        <div className="pt-1 flex gap-2">
          <Link href={`/partido/${bookingId}`} className="flex-1">
            <Button
              size="sm"
              className="w-full h-9 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white gap-1.5 shadow-md shadow-emerald-950/40 cursor-pointer"
            >
              <span>Abrir División del Turno</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          </Link>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              if (typeof window !== 'undefined') {
                const url = `${window.location.origin}/partido/${bookingId}`
                navigator.clipboard.writeText(url)
                toast.success('¡Enlace para dividir copiado!')
              }
            }}
            className="h-9 px-3 rounded-xl border-slate-700 bg-slate-950 text-slate-200 hover:text-white text-xs gap-1.5 cursor-pointer shrink-0"
          >
            <Copy className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Copiar</span>
          </Button>
        </div>
      </div>

      {/* Sincronización con Calendario */}
      <div className="w-full mt-4 p-3.5 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-2.5 text-left">
        <div className="flex items-center justify-between text-xs">
          <span className="font-bold text-slate-200 flex items-center gap-1.5">
            <CalendarIcon className="w-3.5 h-3.5 text-emerald-400" />
            Agendar en tu Calendario
          </span>
          <span className="text-[10px] text-slate-400">Recordatorio 1h antes</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <a
            href={buildGoogleCalendarLink({
              title: `Turno ${courtName} - ${clubName}`,
              description: `Reserva #${shortCode}\nCancha: ${courtName}\nClub: ${clubName}\nJugador: ${customerName}`,
              location: clubName,
              date,
              startTime: time,
            })}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-1.5 h-9 text-xs font-semibold rounded-xl bg-slate-950 hover:bg-slate-800 text-slate-200 border border-slate-700/80 transition-colors"
          >
            <span>Google Calendar</span>
          </a>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              downloadIcs({
                title: `Turno ${courtName} - ${clubName}`,
                description: `Reserva #${shortCode}\nCancha: ${courtName}\nClub: ${clubName}\nJugador: ${customerName}`,
                location: clubName,
                date,
                startTime: time,
              }, `reserva-${shortCode}.ics`)
              toast.success('Archivo .ics descargado')
            }}
            className="h-9 text-xs font-semibold border-slate-700/80 bg-slate-950 hover:bg-slate-800 text-slate-200 gap-1.5 rounded-xl"
          >
            <Download className="w-3 h-3 text-slate-400" />
            <span>Apple / Outlook</span>
          </Button>
        </div>
      </div>

      {/* Botones de Acción */}
      <div className="w-full space-y-2.5 mt-4">
        <a
          href={waGroupUrl}
          target="_blank"
          rel="noreferrer"
          className="w-full flex items-center justify-center gap-2 h-12 rounded-xl bg-lime-400 hover:bg-lime-300 text-slate-950 font-black text-sm shadow-lg shadow-lime-950/30 transition-colors"
        >
          <Users className="w-5 h-5 text-slate-950" />
          <span>Mandalo al grupo (WhatsApp)</span>
        </a>

        <a
          href={waUrl}
          target="_blank"
          rel="noreferrer"
          className="w-full flex items-center justify-center gap-2 h-12 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm shadow-lg shadow-emerald-950/40 transition-colors"
        >
          <MessageCircle className="w-5 h-5 text-white" />
          <span>{isTransfer ? 'Enviar Comprobante al Club' : 'Abrir Comprobante con el Club'}</span>
        </a>

        <div className="flex gap-2">
          <Button
            onClick={handleShare}
            variant="outline"
            className="flex-1 border-slate-700 bg-slate-900 text-slate-200 gap-1.5 text-xs h-10"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>Compartir</span>
          </Button>

          <Button
            asChild
            variant="outline"
            className="flex-1 border-slate-700 bg-slate-900 text-slate-200 gap-1.5 text-xs h-10"
          >
            <Link href={`/club/${clubSlug}`}>
              <Home className="w-3.5 h-3.5" />
              <span>Ver Club</span>
            </Link>
          </Button>
        </div>
      </div>
    </div>
  )
}

export default function BookingConfirmedPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = use(params)

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col items-center">
      <Suspense fallback={<div className="p-8 text-center text-slate-400">Cargando voucher...</div>}>
        <ConfirmationContent bookingId={id} />
      </Suspense>
    </div>
  )
}
