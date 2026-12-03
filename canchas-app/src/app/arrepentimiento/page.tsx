import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowLeft, RotateCcw, ExternalLink } from 'lucide-react'
import { siteConfig } from '@/config/site'
import { WithdrawalForm } from '@/components/legal/withdrawal-form'

export const metadata: Metadata = {
  title: 'Botón de Arrepentimiento y Baja | CancharClub',
  description:
    'Canal oficial de revocación y baja de suscripción conforme a la Ley 24.240 y Resolución 424/2020 de Defensa del Consumidor.',
}

export default function ArrepentimientoPage() {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070b14] text-slate-900 dark:text-slate-100 py-10 px-4 sm:px-6">
      <div className="max-w-2xl mx-auto space-y-7">
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Volver al inicio</span>
          </Link>
          <span className="text-xs font-mono text-slate-500">Ley 24.240 • Res. 424/2020</span>
        </div>

        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-700 dark:text-amber-400 text-xs font-bold">
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Defensa de las y los Consumidores</span>
          </div>
          <h1 className="text-3xl font-black tracking-tight text-slate-900 dark:text-white">
            Botón de Arrepentimiento y Baja
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Conforme a la <strong>Ley 24.240 de Defensa del Consumidor</strong> y la <strong>Resolución 424/2020</strong> de la Secretaría de Comercio Interior, podés solicitar la revocación de tu contratación dentro de los 10 días corridos o gestionar la baja inmediata de tu suscripción mensual sin cargos adicionales.
          </p>
        </header>

        <WithdrawalForm />

        <footer className="p-4 rounded-2xl bg-white dark:bg-[#0b101d] border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <span>
            Ante cualquier consulta directa: <strong>{siteConfig.supportEmail}</strong>
          </span>
          <a
            href={siteConfig.legal.defensaConsumidorUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-bold text-emerald-600 dark:text-emerald-400 hover:underline"
          >
            <span>Defensa del Consumidor (Argentina.gob.ar)</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </footer>
      </div>
    </div>
  )
}
