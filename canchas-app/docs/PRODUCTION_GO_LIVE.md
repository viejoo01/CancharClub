# CancharClub — Runbook de Lanzamiento a Producción

Checklist operativo obligatorio antes de habilitar cobros y clientes reales en `https://www.cancharclub.com.ar`.

## 1. Base de Datos y Seguridad Supabase
- Aplicar en orden todas las migraciones de `canchas-app/supabase/migrations/` culminando en `20261202000000_phase0_security_rls_hardening.sql` y `20261202010000_settle_booking_balance_qr_mp.sql`.
- **Rotar `SUPABASE_SERVICE_ROLE_KEY`** desde Supabase Dashboard → Settings → API y actualizar el secreto en Cloudflare/Vercel.
- Habilitar **Supabase Pro + PITR (Point-in-Time Recovery)** para backups continuos sin pausado por inactividad.

## 2. Secretos y Variables de Entorno
Cargar mediante `wrangler secret put <CLAVE>` (Cloudflare Workers) o Variables de Entorno de Vercel (nunca en `wrangler.jsonc`):
- `SUPABASE_SERVICE_ROLE_KEY`
- `SUPERADMIN_USER_ID` y `SUPERADMIN_USERNAME`
- `SUPERADMIN_PASSWORD` y `SUPERADMIN_SESSION_SECRET` (hex 64 chars)
- `MP_TOKEN_ENCRYPTION_KEY` *(recomendado; si no se define se deriva de `SUPERADMIN_SESSION_SECRET`, AES-256-GCM para OAuth tokens)*
- `MP_SUPERADMIN_ACCESS_TOKEN` (o `MP_ACCESS_TOKEN`), `MP_CLIENT_SECRET`, `MP_WEBHOOK_SECRET`
- `UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN`
- `RESEND_API_KEY` y `RESEND_FROM_EMAIL`
- `CRON_SECRET`
- `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN`
- `NEXT_PUBLIC_COMPANY_CUIT`

Ejecutar validación automática previa al deploy:
```bash
cd canchas-app
npm run verify:prod
npm run lint
npx tsc --noEmit
npm run test
npm run build
```

## 3. Infraestructura Externa (Redis, Email, Auth SMTP)
- **Upstash Redis**: crear cluster en `sa-east-1` y conectar `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` para rate limiting distribuido y locks anti-overbooking.
- **Resend + Supabase Auth SMTP**: verificar el dominio `cancharclub.com.ar` (SPF, DKIM, DMARC) en Resend y configurar el SMTP custom en Supabase Auth para los correos de recuperación (`/auth/forgot-password`).

## 4. Webhooks Oficiales de Mercado Pago (Producción)
Registrar en Mercado Pago Developers con firma `MP_WEBHOOK_SECRET` activa:
- Reservas / Señas de clubes: `https://www.cancharclub.com.ar/api/webhooks/mercadopago`
- Cobranzas / Suscripciones SaaS: `https://www.cancharclub.com.ar/api/webhooks/billing/mercadopago`

## 5. Piloto End-to-End con Monto Real (AR$ 15–100)
Antes de abrir registros públicos:
1. Registrar un club piloto real, cargar 1 cancha y tarifa real.
2. Conectar OAuth Mercado Pago del club y completar 1 reserva online con pago real de seña; confirmar webhook `HTTP 200`, registro en `booking_payments` y estado `deposit_paid`.
3. Vincular tarjeta en `/onboarding/tarjeta` (`/preapproval`) y verificar acreditación/rechazo y cálculo de mora en UTC-3.
4. Confirmar que los 5 cron triggers de `worker-entry.js` respondan `HTTP 200`.
