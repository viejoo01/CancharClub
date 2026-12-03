'use client'

import { useState } from 'react'
import Link from 'next/link'
import {
  ArrowLeft,
  Eye,
  EyeOff,
  Loader2,
  CheckCircle2,
  ShieldAlert,
  Lock,
  ArrowRight,
} from 'lucide-react'
import { ThemeToggle } from '@/components/shared/theme-toggle'
import { CancharClubIcon } from '@/components/shared/canchar-club-logo'
import { completePasswordResetAction } from '@/actions/auth.actions'

export default function ResetPasswordPage() {
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [resetDone, setResetDone] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMessage(null)

    const cleanNew = newPassword.trim()
    const cleanConfirm = confirmPassword.trim()

    if (cleanNew.length < 8) {
      setErrorMessage('La nueva contraseña debe tener al menos 8 caracteres.')
      return
    }
    if (cleanNew !== cleanConfirm) {
      setErrorMessage('Las contraseñas ingresadas no coinciden.')
      return
    }

    setIsLoading(true)
    try {
      const res = await completePasswordResetAction(cleanNew)
      if (!res.success) {
        setErrorMessage(res.error || 'No se pudo actualizar la contraseña.')
      } else {
        setResetDone(true)
      }
    } catch {
      setErrorMessage('Ocurrió un error inesperado al actualizar tu contraseña.')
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
          <Lock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          <span>Nueva contraseña</span>
        </div>

        <h1 className="text-2xl font-black tracking-tight text-slate-900 dark:text-white">
          Definir nueva contraseña
        </h1>

        {resetDone ? (
          <div className="w-full mt-6 space-y-5">
            <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-300 text-sm space-y-2">
              <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-500" />
              <p className="font-bold">Contraseña actualizada</p>
              <p className="text-xs text-emerald-700 dark:text-emerald-400">
                Ya podés ingresar al panel de tu club con tu nueva contraseña.
              </p>
            </div>
            <Link
              href="/auth/login"
              className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
            >
              <span>Ingresar ahora</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="w-full space-y-4 mt-5 text-left">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Nueva contraseña
                </label>
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 font-semibold flex items-center gap-1 cursor-pointer"
                >
                  {showPassword ? (
                    <>
                      <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                      <span>Ocultar</span>
                    </>
                  ) : (
                    <>
                      <Eye className="w-3.5 h-3.5 text-slate-400" />
                      <span>Ver</span>
                    </>
                  )}
                </button>
              </div>
              <input
                type={showPassword ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Mínimo 8 caracteres"
                className="w-full h-12 px-4 rounded-xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/80 text-slate-900 dark:text-white placeholder:text-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-all"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                Confirmar contraseña
              </label>
              <input
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repetí la contraseña"
                className="w-full h-12 px-4 rounded-xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/80 text-slate-900 dark:text-white placeholder:text-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-all"
                required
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
              disabled={isLoading}
              className="w-full h-12 rounded-xl sm:rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-sm shadow-md shadow-emerald-600/20 transition-all cursor-pointer flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Guardando contraseña...</span>
                </>
              ) : (
                <>
                  <span>Guardar nueva contraseña</span>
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
