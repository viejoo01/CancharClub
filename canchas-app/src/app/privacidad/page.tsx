import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowLeft, Lock, ShieldCheck } from 'lucide-react'
import { siteConfig } from '@/config/site'

export const metadata: Metadata = {
  title: 'Política de Privacidad | CancharClub',
  description:
    'Política de protección de datos personales de CancharClub conforme a la Ley 25.326 de la República Argentina.',
}

export default function PrivacidadPage() {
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
          <span className="text-xs font-mono text-slate-500">Ley 25.326 (Argentina)</span>
        </div>

        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-400 text-xs font-bold">
            <Lock className="w-3.5 h-3.5" />
            <span>Protección de Datos Personales</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-slate-900 dark:text-white">
            Política de Privacidad
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Responsable del tratamiento: <strong>{siteConfig.legal.companyName}</strong> ({siteConfig.legal.cuit}). Consultas y ejercicio de derechos:{' '}
            <a href={`mailto:${siteConfig.legal.dpoEmail}`} className="text-emerald-600 dark:text-emerald-400 underline">
              {siteConfig.legal.dpoEmail}
            </a>
            .
          </p>
        </header>

        <main className="p-6 sm:p-8 rounded-3xl bg-white dark:bg-[#0b101d] border border-slate-200 dark:border-slate-800 shadow-lg space-y-6 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
          <section className="space-y-2">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              1. Datos Recolectados y Finalidad
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Administradores y staff de clubes:</strong> Nombre del complejo, correo electrónico, teléfono comercial, ubicación, CUIT/alias de cobro y registros operativos de turnos, cantina y caja.
              </li>
              <li>
                <strong>Jugadores que reservan turnos o torneos:</strong> Nombre, teléfono de contacto (para confirmaciones, alertas climáticas y acceso a reservas), correo electrónico y estado de señas o créditos internos en el club.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              2. Datos Financieros y Seguridad
            </h2>
            <p>
              CancharClub <strong>no almacena números completos de tarjetas ni códigos de seguridad (CVV)</strong>. Los pagos online y mandatos de débito recurrente se procesan directamente en la infraestructura certificada PCI-DSS de Mercado Pago, conservando únicamente identificadores de contrato y últimos cuatro dígitos de referencia.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              3. Proveedores Tecnológicos y Aislamiento Multi-Tenant
            </h2>
            <p>
              Cada complejo opera bajo políticas estrictas de aislamiento por identificador de predio (<code className="font-mono text-xs">tenant_id</code>) y control de acceso por roles en Supabase PostgreSQL. Utilizamos infraestructura en la nube de Cloudflare, Supabase, Upstash, Resend y Mercado Pago exclusivamente para la prestación del servicio. No vendemos ni cedemos bases de datos a terceros con fines publicitarios.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              4. Derechos de Acceso, Rectificación y Supresión (Ley 25.326)
            </h2>
            <p>
              El titular de los datos personales tiene la facultad de ejercer el derecho de acceso en forma gratuita a intervalos no inferiores a seis meses, así como solicitar la actualización, rectificación o supresión de sus datos escribiendo a{' '}
              <a href={`mailto:${siteConfig.legal.dpoEmail}`} className="text-emerald-600 dark:text-emerald-400 underline">
                {siteConfig.legal.dpoEmail}
              </a>
              . La Agencia de Acceso a la Información Pública (AAIP), órgano de control de la Ley N° 25.326, tiene la atribución de atender denuncias y reclamos por incumplimientos a la protección de datos personales.
            </p>
          </section>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="inline-flex items-center gap-1.5 text-slate-500">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              Datos protegidos bajo TLS y RLS multi-tenant
            </span>
            <div className="flex items-center gap-4 font-bold">
              <Link href="/terminos" className="text-emerald-600 dark:text-emerald-400 hover:underline">
                Términos y Condiciones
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
