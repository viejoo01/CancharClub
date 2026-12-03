import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowLeft, FileText, ShieldCheck } from 'lucide-react'
import { siteConfig } from '@/config/site'

export const metadata: Metadata = {
  title: 'Términos y Condiciones | CancharClub',
  description:
    'Términos y condiciones generales de uso de la plataforma SaaS y portal de reservas deportivas CancharClub en República Argentina.',
}

export default function TerminosPage() {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070b14] text-slate-900 dark:text-slate-100 py-10 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto space-y-8">
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Volver al inicio</span>
          </Link>
          <span className="text-xs font-mono text-slate-500">Última actualización: 2026</span>
        </div>

        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-400 text-xs font-bold">
            <FileText className="w-3.5 h-3.5" />
            <span>Marco Contractual — República Argentina</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-slate-900 dark:text-white">
            Términos y Condiciones de Uso
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Titular de la plataforma: <strong>{siteConfig.legal.companyName}</strong> ({siteConfig.legal.cuit}) —{' '}
            {siteConfig.legal.jurisdiction}. Contacto oficial:{' '}
            <a href={`mailto:${siteConfig.supportEmail}`} className="text-emerald-600 dark:text-emerald-400 underline">
              {siteConfig.supportEmail}
            </a>
            .
          </p>
        </header>

        <main className="p-6 sm:p-8 rounded-3xl bg-white dark:bg-[#0b101d] border border-slate-200 dark:border-slate-800 shadow-lg space-y-6 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
          <section className="space-y-2">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              1. Objeto e Intermediación Tecnológica
            </h2>
            <p>
              CancharClub provee una plataforma de software como servicio (SaaS) destinada a la administración integral de complejos deportivos (turnos, caja diaria, cantina, torneos y reportes) y pone a disposición un portal público para que jugadores reserven canchas directamente ante cada club adherido.
            </p>
            <p>
              La prestación del turno deportivo, el estado de las instalaciones y las políticas de suspensión climática son responsabilidad exclusiva de cada complejo deportivo administrador.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              2. Prueba Gratuita y Suscripción SaaS de Clubes
            </h2>
            <p>
              Los complejos nuevos cuentan con un período de prueba gratuito de 15 días corridos desde el alta. Finalizada la prueba, la suscripción mensual se calcula de forma proporcional al número de canchas activas y al valor del turno estándar más alto del club, respetando los topes máximos por plan publicados en la plataforma.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              3. Pagos, Débito Automático y Mora (Mercado Pago MLA)
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Pago manual post-prueba o sin tarjeta vinculada:</strong> Días 1 a 7 desde el vencimiento constituyen la ventana de pago sin recargo. A partir del Día 8 impago se devenga un recargo por mora del 3% diario sobre la cuota base; en Días 13–14 se suspende el portal público de reservas y a partir del Día 15 se bloquea el panel operativo hasta regularizar la deuda.
              </li>
              <li>
                <strong>Clubes con débito automático recurrente:</strong> El cobro se intenta en la fecha ancla mensual (Día 0). Ante rechazo bancario se realiza un reintento automático al Día 1 sin recargo; de persistir el rechazo, la mora del 3% diario comienza a computarse desde el Día 2.
              </li>
              <li>
                <strong>Seguridad de tarjetas:</strong> CancharClub no almacena números completos de tarjeta, CVV ni tokens de un solo uso; las vinculaciones y acreditaciones operan exclusivamente mediante Mercado Pago.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              4. Reservas Online, Señas y Cancelaciones
            </h2>
            <p>
              Las señas abonadas online mediante Mercado Pago Checkout Pro se acreditan de manera directa en la cuenta vinculada del club. Las devoluciones por suspensión climática o cancelación se rigen por las políticas vigentes de cada predio o mediante saldo/crédito interno dentro de la plataforma.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              5. Baja del Servicio y Jurisdicción
            </h2>
            <p>
              Tanto los clubes suscriptores como los usuarios pueden solicitar la baja de su suscripción o ejercer su derecho de arrepentimiento (Ley 24.240 y Resolución 424/2020) a través del{' '}
              <Link href="/arrepentimiento" className="text-emerald-600 dark:text-emerald-400 font-bold underline">
                Botón de Arrepentimiento y Baja
              </Link>
              . Para todo conflicto no resuelto por vía administrativa serán competentes los tribunales ordinarios correspondientes al domicilio legal declarado en {siteConfig.legal.jurisdiction}, sin perjuicio de los derechos irrenunciables del consumidor.
            </p>
          </section>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="inline-flex items-center gap-1.5 text-slate-500">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              Cumplimiento normativo Argentina
            </span>
            <div className="flex items-center gap-4 font-bold">
              <Link href="/privacidad" className="text-emerald-600 dark:text-emerald-400 hover:underline">
                Política de Privacidad
              </Link>
              <Link href="/arrepentimiento" className="text-emerald-600 dark:text-emerald-400 hover:underline">
                Botón de Arrepentimiento
              </Link>
            </div>
          </div>
        </main>
      </div>
    </div>
  )
}
