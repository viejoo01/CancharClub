import Link from 'next/link'
import { Compass, Home, LogIn } from 'lucide-react'

export default function NotFound() {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070b14] text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
      <main className="w-full max-w-md rounded-3xl bg-white dark:bg-[#0b101d] border border-slate-200 dark:border-slate-800 p-8 text-center shadow-2xl space-y-5">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-500">
          <Compass className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <p className="text-xs font-extrabold uppercase tracking-widest text-emerald-600 dark:text-emerald-400">
            Error 404
          </p>
          <h1 className="text-2xl font-black tracking-tight text-slate-900 dark:text-white">
            Página no encontrada
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            El enlace al club, torneo o turno que buscás no existe o fue movido.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-3 pt-2">
          <Link
            href="/"
            className="flex-1 h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Home className="w-4 h-4" />
            <span>Ir al inicio</span>
          </Link>
          <Link
            href="/auth/login"
            className="flex-1 h-11 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
          >
            <LogIn className="w-4 h-4" />
            <span>Ingresar al panel</span>
          </Link>
        </div>
      </main>
    </div>
  )
}
