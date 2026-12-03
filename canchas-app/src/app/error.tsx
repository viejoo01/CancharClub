'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { AlertTriangle, RefreshCw, Home } from 'lucide-react'
import { reportError } from '@/lib/observability/error-reporter'

interface RootErrorProps {
  error: Error & { digest?: string }
  reset: () => void
}

export default function RootError({ error, reset }: RootErrorProps) {
  useEffect(() => {
    void reportError(error, {
      area: 'app.error_boundary',
      extra: { digest: error.digest },
    })
  }, [error])

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070b14] text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
      <main className="w-full max-w-md rounded-3xl bg-white dark:bg-[#0b101d] border border-slate-200 dark:border-slate-800 p-8 text-center shadow-2xl space-y-5">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500">
          <AlertTriangle className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-black tracking-tight text-slate-900 dark:text-white">
            Ocurrió un inconveniente inesperado
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            No pudimos completar la carga de esta pantalla. Podés reintentar o volver al inicio de CancharClub.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-3 pt-2">
          <button
            type="button"
            onClick={reset}
            className="flex-1 h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Intentar nuevamente</span>
          </button>
          <Link
            href="/"
            className="flex-1 h-11 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Home className="w-4 h-4" />
            <span>Volver al inicio</span>
          </Link>
        </div>
      </main>
    </div>
  )
}
