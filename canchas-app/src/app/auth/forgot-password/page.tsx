'use client'

import { useState } from 'react'
import Link from 'next/link'
import {
  ArrowLeft,
  Mail,
  Loader2,
  CheckCircle2,
  ShieldAlert,
  ArrowRight,
  KeyRound,
} from 'lucide-react'
import { ThemeToggle } from '@/components/shared/theme-toggle'
import { CancharClubIcon } from '@/components/shared/canchar-club-logo'
import { requestPasswordResetAction } from '@/actions/auth.actions'

export default function ForgotPasswordPage() {
  const [emailInput, setEmailInput] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [sentEmail, setSentEmail] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMessage(null)

    const clean = emailInput.trim().toLowerCase()
    if (!clean) {
      setErrorMessage('Ingresá tu email o usuario de acceso.')
      return
    }

    const finalEmail = clean.includes('@') ? clean : `${clean}@club.com`
    setIsLoading(true)

    try {
      const res = await requestPasswordResetAction(finalEmail)
      if (!res.success) {
        setErrorMessage(res.error || 'No pudimos enviar el enlace de recuperación.')
      } else {
        setSentEmail(finalEmail)
      }
    } catch {
      setErrorMessage('Ocurrió un error al procesar tu solicitud.')
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070b14] text-slate-900 dark:text-slate-100 flex flex-col items-center justify-between p-4 sm:p-6 transition-colors duration-200">
      <div className="w-full max-w-md flex items-center justify-between pt-2 pb-4">
        <Link
          href="/auth/login"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Volver al ingreso</span>
        </Link>
        <ThemeToggle />
      </div>

      <main className="w-full max-w-md my-auto p-6 sm:p-8 rounded-[28px] bg-white dark:bg-[#0b101d] border border-slate-200/90 dark:border-slate-800/90 shadow-2xl flex flex-col items-center text-center">
        <div className="w-16 h-16 rounded-2xl bg-emerald-500/10 dark:bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center mb-3.5 shadow-md shadow-emerald-500/10">
          <CancharClubIcon className="w-12 h-12 drop-shadow-md" />
        </div>

        <div className="inline-flex items-center gap-1.5 mb-2 px-3 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/60 text-slate-600 dark:text-slate-300 text-xs font-semibold">
          <KeyRound className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          <span>Recuperación de acceso</span>
        </div>

        <h1 className="text-2xl font-black tracking-tight text-slate-900 dark:text-white">
          Restablecer contraseña
        </h1>

        {sentEmail ? (
          <div className="w-full mt-6 space-y-5">
            <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-300 text-sm space-y-2">
              <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-500" />
              <p className="font-bold">Revisá tu casilla de correo</p>
              <p className="text-xs leading-relaxed text-emerald-700 dark:text-emerald-400">
                Si existe una cuenta asociada a <span className="font-mono font-bold">{sentEmail}</span>, enviamos un enlace seguro para crear una nueva contraseña. Revisá también la carpeta de spam.
              </p>
            </div>
            <Link
              href="/auth/login"
              className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
            >
              <span>Volver al inicio de sesión</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="w-full space-y-4 mt-5 text-left">
            <p className="text-xs text-slate-500 dark:text-slate-400 text-center">
              Ingresá el email con el que administrás tu club y te enviaremos un enlace de restablecimiento.
            </p>

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                Email de acceso
              </label>
              <div className="relative flex items-center">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
                <input
                  type="text"
                  autoFocus
                  value={emailInput}
                  onChange={(e) => {
                    const cleaned = e.target.value.toLowerCase().replace(/[^a-z0-9._@-]/g, '')
                    setEmailInput(cleaned)
                  }}
                  placeholder="nombre@club.com"
                  className="w-full h-12 pl-10 pr-24 rounded-xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/80 text-slate-900 dark:text-white placeholder:text-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-950 transition-all font-mono"
                  required
                />
                {!emailInput.includes('@') && (
                  <div className="absolute right-2 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 font-bold text-xs select-none border border-emerald-200 dark:border-emerald-500/20 font-mono pointer-events-none">
                    @club.com
                  </div>
                )}
              </div>
            </div>

            {errorMessage && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/40 text-rose-700 dark:text-rose-400 text-xs flex items-start gap-2 font-medium">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-500" />
                <span>{errorMessage}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isLoading}
              className="w-full h-12 rounded-xl sm:rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-sm shadow-md shadow-emerald-600/20 transition-all cursor-pointer flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Enviando enlace...</span>
                </>
              ) : (
                <>
                  <span>Enviar enlace de recuperación</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        )}
      </main>

      <footer className="w-full max-w-sm text-center py-4 text-xs text-slate-400 dark:text-slate-500">
        <p>© 2026 CancharClub. Todos los derechos reservados.</p>
      </footer>
    </div>
  )
}
