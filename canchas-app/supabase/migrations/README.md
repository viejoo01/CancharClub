# CancharClub — Orden Canónico de Migraciones SQL

Todas las nuevas migraciones deben crearse **únicamente** en `canchas-app/supabase/migrations/` con prefijo de timestamp (`YYYYMMDDHHMMSS_descripcion.sql`) siguiendo convenciones idempotentes (`IF EXISTS` / `IF NOT EXISTS` / `DO $$`).

## Orden de aplicación desde base limpia

1. **Esquema base raíz (`supabase/migrations/`)** *(histórico)*:
   - `supabase/migrations/001_initial_schema.sql`
   - `supabase/migrations/002_dunning_billing_system.sql`
2. **Migraciones incrementales (`canchas-app/supabase/migrations/`)** en orden cronológico:
   - `20260907_advanced_ops_and_growth.sql` ... `20261110_tenant_invoices_rls_and_indexes.sql`
   - `20261202000000_phase0_security_rls_hardening.sql` (endurecimiento RLS, trigger de perfiles, allowlists de columnas y `REVOKE/GRANT` de RPCs sensibles)
   - `20261202010000_settle_booking_balance_qr_mp.sql` (soporte `qr_mp` / `mercado_pago` en `settle_booking_balance` manteniendo acceso exclusivo `service_role`)

> **Importante:** No agregar nuevas migraciones fuera de `canchas-app/supabase/migrations/`.
