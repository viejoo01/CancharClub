'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { AlertTriangle, RefreshCw, Home } from 'lucide-react'
import { reportError } from '@/lib/observability/error-reporter'

interface GlobalErrorProps {
  error: Error & { digest?: string }
  reset: () => void
}

export default function GlobalError({ error, reset }: GlobalErrorProps) {
  useEffect(() => {
    void reportError(error, {
      area: 'app.global_error_boundary',
      level: 'fatal',
      extra: { digest: error.digest },
    })
  }, [error])
  return (
    <html lang="es-AR">
      <body className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6 font-sans">
        <main className="w-full max-w-md rounded-3xl bg-slate-900 border border-slate-800 p-8 text-center shadow-2xl space-y-5">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
            <AlertTriangle className="w-7 h-7" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-black tracking-tight text-white">
              Error crítico de la aplicación
            </h1>
            <p className="text-sm text-slate-400">
              CancharClub encontró un problema al iniciar la vista. Reintentá la carga o regresá a la página principal.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <button
              type="button"
              onClick={reset}
              className="flex-1 h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Reintentar</span>
            </button>
            <Link
              href="/"
              className="flex-1 h-11 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-200 font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Home className="w-4 h-4" />
              <span>Volver al inicio</span>
            </Link>
          </div>
        </main>
      </body>
    </html>
  )
}
