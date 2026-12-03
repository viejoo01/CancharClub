'use client'

import { useState } from 'react'
import {
  CheckCircle2,
  Loader2,
  ShieldAlert,
  Send,
  Copy,
  Check,
} from 'lucide-react'
import {
  submitWithdrawalRequestAction,
  type WithdrawalRequestInput,
} from '@/actions/legal.actions'

export function WithdrawalForm() {
  const [requestType, setRequestType] =
    useState<WithdrawalRequestInput['requestType']>('BAJA_SUSCRIPCION')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [reference, setReference] = useState('')
  const [reason, setReason] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [receiptCode, setReceiptCode] = useState<string | null>(null)
  const [copiedReceipt, setCopiedReceipt] = useState(false)

  const handleCopyReceipt = async () => {
    if (!receiptCode) return
    try {
      await navigator.clipboard.writeText(receiptCode)
      setCopiedReceipt(true)
      setTimeout(() => setCopiedReceipt(false), 2000)
    } catch {}
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMessage(null)
    setIsSubmitting(true)

    try {
      const res = await submitWithdrawalRequestAction({
        requestType,
        fullName,
        email,
        phone: phone || undefined,
        reference,
        reason: reason || undefined,
      })

      if (!res.success || !res.receiptCode) {
        setErrorMessage(res.error || 'No se pudo procesar la solicitud.')
      } else {
        setReceiptCode(res.receiptCode)
      }
    } catch {
      setErrorMessage('Error inesperado de conexión. Intentá nuevamente.')
    } finally {
      setIsSubmitting(false)
    }
  }

  if (receiptCode) {
    return (
      <div className="p-6 sm:p-8 rounded-3xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 space-y-5 text-center">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="w-8 h-8" />
        </div>
        <div className="space-y-2">
          <h2 className="text-xl font-black text-slate-900 dark:text-white">
            Solicitud registrada correctamente
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Conservá tu código de constancia según lo previsto por la Resolución 424/2020 de Defensa del Consumidor. Nuestro equipo procesará la gestión dentro de las 24 horas hábiles y te responderá a{' '}
            <span className="font-mono font-bold">{email}</span>.
          </p>
        </div>

        <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 font-mono font-bold text-base text-emerald-700 dark:text-emerald-300 shadow-xs">
          <span>{receiptCode}</span>
          <button
            type="button"
            onClick={handleCopyReceipt}
            className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            title="Copiar constancia"
          >
            {copiedReceipt ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
          </button>
        </div>
      </div>
    )
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="p-6 sm:p-8 rounded-3xl bg-white dark:bg-[#0b101d] border border-slate-200 dark:border-slate-800 shadow-xl space-y-5"
    >
      <div className="space-y-2">
        <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 block">
          Tipo de trámite
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setRequestType('BAJA_SUSCRIPCION')}
            className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
              requestType === 'BAJA_SUSCRIPCION'
                ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30 text-slate-900 dark:text-white'
                : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <span className="text-sm font-bold block">Baja de Suscripción SaaS</span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Para dueños de clubes que desean dar de baja el abono mensual.
            </span>
          </button>

          <button
            type="button"
            onClick={() => setRequestType('ARREPENTIMIENTO_RESERVA')}
            className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
              requestType === 'ARREPENTIMIENTO_RESERVA'
                ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30 text-slate-900 dark:text-white'
                : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <span className="text-sm font-bold block">Arrepentimiento de Compra</span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Revocación dentro de los 10 días corridos (Art. 34 Ley 24.240).
            </span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 block">
            Nombre completo / Razón social
          </label>
          <input
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Ej: Juan Pérez / Complejo Norte"
            className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            required
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 block">
            Email de contacto
          </label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="tu@correo.com"
            className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            required
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 block">
            Nombre del club o N° de reserva
          </label>
          <input
            type="text"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="Ej: Padel Center / Reserva #AB12CD"
            className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            required
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 block">
            WhatsApp / Teléfono (opcional)
          </label>
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+54 9 381 ..."
            className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 block">
          Detalle o motivo (opcional)
        </label>
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          maxLength={600}
          placeholder="Indicá brevemente tu solicitud para agilizar el trámite..."
          className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 resize-none"
        />
      </div>

      {errorMessage && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/40 text-rose-700 dark:text-rose-400 text-xs flex items-start gap-2 font-medium">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-500" />
          <span>{errorMessage}</span>
        </div>
      )}

      <button
        type="submit"
        disabled={isSubmitting}
        className="w-full h-12 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-sm shadow-md shadow-emerald-600/20 transition-all cursor-pointer flex items-center justify-center gap-2 disabled:opacity-60"
      >
        {isSubmitting ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Registrando solicitud...</span>
          </>
        ) : (
          <>
            <Send className="w-4 h-4" />
            <span>Enviar solicitud y obtener código de constancia</span>
          </>
        )}
      </button>
    </form>
  )
}
