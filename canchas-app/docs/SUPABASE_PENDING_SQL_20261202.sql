-- =============================================================================
-- CANCHARCLUB — SQL CONSOLIDADO DE MIGRACIONES PENDIENTES (2026-12-02)
-- Ejecutar completo en Supabase Dashboard -> SQL Editor (o vía npm run db:migrate
-- una vez renovado SUPABASE_ACCESS_TOKEN en .env.local).
-- Incluye:
--   1. 20261202000000_phase0_security_rls_hardening.sql
--   2. 20261202010000_settle_booking_balance_qr_mp.sql
--   3. Registro en supabase_migrations.schema_migrations + reload de PostgREST
-- =============================================================================

-- =============================================================================
-- CANCHARCLUB — MIGRACIÓN FASE 0: ENDURECIMIENTO DE SEGURIDAD Y RLS
-- Fecha: 2026-12-02
-- Características: 100% idempotente, cero destructivo (sin DROP TABLE/COLUMN/TRUNCATE).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. PREVENCIÓN DE ESCALAMIENTO DE PRIVILEGIOS EN public.profiles
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.profiles') IS NOT NULL THEN
    ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.profiles FORCE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "profiles_own" ON public.profiles;
    DROP POLICY IF EXISTS "profiles_own_select" ON public.profiles;
    DROP POLICY IF EXISTS "profiles_own_update" ON public.profiles;

    CREATE POLICY "profiles_own_select" ON public.profiles
      FOR SELECT
      TO authenticated
      USING (
        id = auth.uid()
        OR public.current_user_role() = 'SUPERADMIN'
      );

    CREATE POLICY "profiles_own_update" ON public.profiles
      FOR UPDATE
      TO authenticated
      USING (id = auth.uid())
      WITH CHECK (id = auth.uid());
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     AND public.current_user_role() IS DISTINCT FROM 'SUPERADMIN' THEN
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'Forbidden: cannot modify protected profile fields (role, tenant_id, is_active)';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.profiles') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_prevent_profile_privilege_escalation ON public.profiles;
    CREATE TRIGGER trg_prevent_profile_privilege_escalation
      BEFORE UPDATE ON public.profiles
      FOR EACH ROW
      EXECUTE FUNCTION public.prevent_profile_privilege_escalation();
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. ALLOWLIST DE COLUMNAS EN public.tenants PARA anon Y authenticated
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  anon_cols TEXT;
  auth_cols TEXT;
BEGIN
  IF to_regclass('public.tenants') IS NOT NULL THEN
    REVOKE SELECT ON public.tenants FROM anon, authenticated;

    SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
      INTO anon_cols
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'tenants'
       AND column_name <> ALL (ARRAY[
         'mp_access_token',
         'mp_refresh_token',
         'mp_public_key',
         'mp_collector_id',
         'mp_user_id',
         'mp_webhook_secret',
         'mp_client_secret',
         'mp_customer_id',
         'mp_card_id',
         'afip_cert',
         'afip_key',
         'whatsapp_api_key',
         'iot_auth_key',
         'mp_preapproval_id',
         'mp_token_expires_at',
         'description'
       ]);

    SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
      INTO auth_cols
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'tenants'
       AND column_name <> ALL (ARRAY[
         'mp_access_token',
         'mp_refresh_token',
         'mp_public_key',
         'mp_collector_id',
         'mp_user_id',
         'mp_webhook_secret',
         'mp_client_secret',
         'mp_customer_id',
         'mp_card_id',
         'afip_cert',
         'afip_key',
         'whatsapp_api_key',
         'iot_auth_key'
       ]);

    IF anon_cols IS NOT NULL THEN
      EXECUTE format('GRANT SELECT (%s) ON public.tenants TO anon;', anon_cols);
    END IF;

    IF auth_cols IS NOT NULL THEN
      EXECUTE format('GRANT SELECT (%s) ON public.tenants TO authenticated;', auth_cols);
    END IF;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 3. ALLOWLIST DE COLUMNAS EN public.tournament_teams PARA anon
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  team_anon_cols TEXT;
BEGIN
  IF to_regclass('public.tournament_teams') IS NOT NULL THEN
    REVOKE SELECT ON public.tournament_teams FROM anon;

    SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
      INTO team_anon_cols
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'tournament_teams'
       AND column_name <> ALL (ARRAY['phone', 'mp_payment_id']);

    IF team_anon_cols IS NOT NULL THEN
      EXECUTE format('GRANT SELECT (%s) ON public.tournament_teams TO anon;', team_anon_cols);
    END IF;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 4. BLOQUEO DE POLÍTICAS PERMISIVAS EN public.court_orders
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.court_orders') IS NOT NULL THEN
    ALTER TABLE public.court_orders ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.court_orders FORCE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "Permitir lectura de pedidos" ON public.court_orders;
    DROP POLICY IF EXISTS "Permitir actualizar pedidos" ON public.court_orders;
    DROP POLICY IF EXISTS "Permitir crear pedidos anonimos y autenticados" ON public.court_orders;
    DROP POLICY IF EXISTS "tenant_court_orders_select" ON public.court_orders;
    DROP POLICY IF EXISTS "tenant_court_orders_insert" ON public.court_orders;
    DROP POLICY IF EXISTS "tenant_court_orders_update" ON public.court_orders;
    DROP POLICY IF EXISTS "court_orders: tenant isolation" ON public.court_orders;
    DROP POLICY IF EXISTS "court_orders_staff_isolation" ON public.court_orders;

    CREATE POLICY "court_orders_staff_isolation" ON public.court_orders
      FOR ALL
      TO authenticated
      USING (
        public.current_user_role() = 'SUPERADMIN'
        OR (
          tenant_id IS NOT NULL
          AND tenant_id = public.current_tenant_id()
          AND public.current_user_role() IN ('TENANT_ADMIN', 'TENANT_STAFF')
        )
      )
      WITH CHECK (
        public.current_user_role() = 'SUPERADMIN'
        OR (
          tenant_id IS NOT NULL
          AND tenant_id = public.current_tenant_id()
          AND public.current_user_role() IN ('TENANT_ADMIN', 'TENANT_STAFF')
        )
      );
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 5. AISLAMIENTO ESTRICTO DE STAFF MULTI-TENANT (ELIMINACIÓN DE ACCESO CUSTOMER)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
  staff_tables TEXT[] := ARRAY[
    'cash_shifts',
    'players',
    'court_lights',
    'booking_payments',
    'recurring_slots',
    'customer_credits',
    'waitlists',
    'products',
    'price_change_logs'
  ];
BEGIN
  FOREACH tbl IN ARRAY staff_tables LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL
       AND EXISTS (
         SELECT 1
           FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = tbl
            AND column_name = 'tenant_id'
       ) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY;', tbl);

      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', tbl || '_tenant_isolation', tbl);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', tbl || ': tenant isolation', tbl);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', tbl || '_staff_isolation', tbl);

      IF tbl = 'recurring_slots' THEN
        EXECUTE 'DROP POLICY IF EXISTS "Tenants acceden a sus propios turnos fijos" ON public.recurring_slots;';
      ELSIF tbl = 'customer_credits' THEN
        EXECUTE 'DROP POLICY IF EXISTS "Tenants acceden a sus propios créditos" ON public.customer_credits;';
      ELSIF tbl = 'waitlists' THEN
        EXECUTE 'DROP POLICY IF EXISTS "Tenants acceden a su lista de espera" ON public.waitlists;';
        EXECUTE 'DROP POLICY IF EXISTS "waitlists: tenant manage own" ON public.waitlists;';
        EXECUTE 'DROP POLICY IF EXISTS "waitlists: public insert" ON public.waitlists;';
        EXECUTE '
          CREATE POLICY "waitlists: public insert" ON public.waitlists
            FOR INSERT
            TO anon, authenticated
            WITH CHECK (tenant_id IS NOT NULL);
        ';
      ELSIF tbl = 'products' THEN
        EXECUTE 'DROP POLICY IF EXISTS "products_public_read_active" ON public.products;';
        EXECUTE '
          CREATE POLICY "products_public_read_active" ON public.products
            FOR SELECT
            TO anon, authenticated
            USING (is_active = true);
        ';
      END IF;

      EXECUTE format('
        CREATE POLICY %I ON public.%I
          FOR ALL
          TO authenticated
          USING (
            public.current_user_role() = ''SUPERADMIN''
            OR (
              tenant_id IS NOT NULL
              AND tenant_id = public.current_tenant_id()
              AND public.current_user_role() IN (''TENANT_ADMIN'', ''TENANT_STAFF'')
            )
          )
          WITH CHECK (
            public.current_user_role() = ''SUPERADMIN''
            OR (
              tenant_id IS NOT NULL
              AND tenant_id = public.current_tenant_id()
              AND public.current_user_role() IN (''TENANT_ADMIN'', ''TENANT_STAFF'')
            )
          );
      ', tbl || '_staff_isolation', tbl);
    END IF;
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 6. RESTRICCIÓN DE RPCS SENSIBLES A service_role Y FIJACIÓN DE search_path
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  r RECORD;
  restricted_procs TEXT[] := ARRAY[
    'settle_booking_balance',
    'register_cash_payment_atomic',
    'register_club_atomic',
    'consume_customer_credits_atomic',
    'refund_customer_credits_atomic',
    'evaluate_tenant_dunning',
    'claim_waitlist_slot_atomic',
    'register_tournament_team_atomic'
  ];
  helper_procs TEXT[] := ARRAY[
    'handle_new_user',
    'current_tenant_id',
    'current_user_role',
    'get_slot_price',
    'get_max_nocturnal_price',
    'on_invoice_paid',
    'prevent_profile_privilege_escalation'
  ];
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = ANY (restricted_procs)
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon, authenticated;', r.proname, r.args);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO service_role;', r.proname, r.args);
    EXECUTE format('ALTER FUNCTION public.%I(%s) SET search_path = public, pg_temp;', r.proname, r.args);
  END LOOP;

  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = ANY (helper_procs)
  LOOP
    EXECUTE format('ALTER FUNCTION public.%I(%s) SET search_path = public, pg_temp;', r.proname, r.args);
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 7. SECURITY INVOKER EN VISTA public.v_daily_bookings
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.v_daily_bookings') IS NOT NULL THEN
    EXECUTE 'ALTER VIEW public.v_daily_bookings SET (security_invoker = true);';
  END IF;
END $$;

-- ==============================================================================
-- CANCHARCLUB MIGRATION: 20261202010000_settle_booking_balance_qr_mp.sql
-- Agrega soporte explícito para 'qr_mp' y 'mercado_pago' en settle_booking_balance
-- y preserva los privilegios restrictivos de Fase 0 (solo service_role).
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.settle_booking_balance(
  p_booking_id UUID,
  p_tenant_id UUID,
  p_amount_cents INT DEFAULT NULL,
  p_payment_method TEXT DEFAULT 'cash',
  p_staff_id UUID DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_booking RECORD;
  v_total_accredited_cents BIGINT := 0;
  v_pending_balance_cents BIGINT := 0;
  v_effective_amount_cents BIGINT := 0;
  v_amount_ars NUMERIC(10,2) := 0;
  v_new_total_accredited_cents BIGINT := 0;
  v_new_balance_due_cents BIGINT := 0;
  v_is_fully_paid BOOLEAN := FALSE;
  v_new_status public.booking_status;
  v_today_arg DATE;
  v_now_timestamptz TIMESTAMPTZ := NOW();
  v_formatted_amount TEXT;
  v_time_str TEXT;
  v_note_entry TEXT;
  v_updated_notes TEXT;
  v_payment_id UUID;

  -- Normalización de método de pago
  v_norm_method TEXT;
  v_method_db_text TEXT;
  v_method_label TEXT;
  v_enum_payment_method public.payment_method;
BEGIN
  -- A. Validar parámetros requeridos
  IF p_booking_id IS NULL OR p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'TENANT_OR_BOOKING_REQUIRED: Parámetros booking_id y tenant_id son obligatorios.';
  END IF;

  -- B. Obtener la reserva bloqueando la fila para actualización atómica (anti race condition)
  SELECT
    id,
    tenant_id,
    price_total_cents,
    deposit_cents,
    payment_method,
    staff_notes,
    status,
    paid_at,
    balance_paid_at,
    customer_name,
    customer_phone,
    recurring_slot_id
  INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id AND tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BOOKING_NOT_FOUND: Reserva no encontrada o no pertenece al club.';
  END IF;

  -- C. Blindaje contra cobro de turnos de abonados fijos
  IF v_booking.recurring_slot_id IS NOT NULL
     OR v_booking.payment_method::text = 'abono_fijo'
     OR (v_booking.staff_notes IS NOT NULL AND v_booking.staff_notes ILIKE '%ABONO FIJO%') THEN
    RAISE EXCEPTION 'ABONO_FIJO_RESTRICTED: Este turno corresponde a un Abonado Fijo cubierto por mensualidad. El cobro del abono se realiza de forma única desde la sección Turnos Fijos.';
  END IF;

  -- D. Calcular pagos acreditados reales desde booking_payments
  IF LOWER(v_booking.status::text) IN ('pending_deposit', 'pending_lock', 'pending') THEN
    SELECT COALESCE(SUM(amount_cents), 0)
    INTO v_total_accredited_cents
    FROM public.booking_payments
    WHERE booking_id = p_booking_id AND tenant_id = p_tenant_id;
  ELSE
    SELECT COALESCE(SUM(amount_cents), 0)
    INTO v_total_accredited_cents
    FROM public.booking_payments
    WHERE booking_id = p_booking_id AND tenant_id = p_tenant_id;

    -- Si no hay registros en booking_payments, usar deposit_cents previo si status ya estaba confirmado
    IF v_total_accredited_cents = 0 AND COALESCE(v_booking.deposit_cents, 0) > 0 THEN
      v_total_accredited_cents := COALESCE(v_booking.deposit_cents, 0);
    END IF;
  END IF;

  -- E. Calcular saldo restante adeudado real
  v_pending_balance_cents := GREATEST(0, COALESCE(v_booking.price_total_cents, 0) - v_total_accredited_cents);

  IF v_pending_balance_cents <= 0 THEN
    RAISE EXCEPTION 'ALREADY_PAID: El turno ya se encuentra totalmente saldado ($0 pendiente).';
  END IF;

  -- F. Determinar el monto efectivo a cobrar
  IF p_amount_cents IS NULL OR p_amount_cents <= 0 THEN
    v_effective_amount_cents := v_pending_balance_cents;
  ELSE
    v_effective_amount_cents := LEAST(p_amount_cents, v_pending_balance_cents);
  END IF;

  v_amount_ars := ROUND((v_effective_amount_cents::NUMERIC / 100.0), 2);

  -- G. Normalizar método de pago
  v_norm_method := LOWER(COALESCE(TRIM(p_payment_method), 'cash'));

  IF v_norm_method IN ('transfer', 'transferencia', 'bank_transfer') THEN
    v_method_db_text := 'TRANSFERENCIA';
    v_method_label := 'Transferencia';
    v_enum_payment_method := 'bank_transfer'::public.payment_method;
  ELSIF v_norm_method IN ('mercadopago', 'mercado_pago', 'mercadopago_qr', 'mp', 'qr', 'mp_qr', 'qr_mp') THEN
    v_method_db_text := 'MERCADO_PAGO';
    v_method_label := 'Mercado Pago';
    v_enum_payment_method := 'mercadopago'::public.payment_method;
  ELSIF v_norm_method IN ('debit_card', 'tarjeta_debito', 'debito') THEN
    v_method_db_text := 'TARJETA_DEBITO';
    v_method_label := 'Tarjeta Débito';
    v_enum_payment_method := 'cash'::public.payment_method;
  ELSIF v_norm_method IN ('credit_card', 'tarjeta_credito', 'credito') THEN
    v_method_db_text := 'TARJETA_CREDITO';
    v_method_label := 'Tarjeta Crédito';
    v_enum_payment_method := 'cash'::public.payment_method;
  ELSIF v_norm_method IN ('wallet', 'saldo', 'account_credit', 'customer_credit') THEN
    v_method_db_text := 'SALDO_BILLETERA';
    v_method_label := 'Saldo a Favor';
    v_enum_payment_method := 'account_credit'::public.payment_method;
  ELSE
    v_method_db_text := 'EFECTIVO';
    v_method_label := 'Efectivo';
    v_enum_payment_method := 'cash'::public.payment_method;
  END IF;

  -- H. Determinar fecha en huso horario oficial de Argentina
  v_today_arg := (TIMEZONE('America/Argentina/Buenos_Aires', v_now_timestamptz))::DATE;

  -- I. Insertar cobro en booking_payments (Auditoría inmutable de ingresos)
  INSERT INTO public.booking_payments (
    tenant_id,
    booking_id,
    amount_ars,
    amount_cents,
    payment_method,
    payment_type,
    payment_date,
    registered_at,
    received_by_profile_id,
    notes,
    created_at
  ) VALUES (
    p_tenant_id,
    p_booking_id,
    v_amount_ars,
    v_effective_amount_cents,
    v_method_db_text,
    CASE
      WHEN v_total_accredited_cents = 0 AND v_effective_amount_cents = v_booking.price_total_cents THEN 'TOTAL'
      WHEN v_total_accredited_cents = 0 THEN 'DEPOSIT'
      ELSE 'BALANCE'
    END,
    v_today_arg,
    v_now_timestamptz,
    p_staff_id,
    p_notes,
    v_now_timestamptz
  ) RETURNING id INTO v_payment_id;

  -- J. Recalcular total pagado y saldo pendiente
  v_new_total_accredited_cents := v_total_accredited_cents + v_effective_amount_cents;
  v_new_balance_due_cents := GREATEST(0, COALESCE(v_booking.price_total_cents, 0) - v_new_total_accredited_cents);
  v_is_fully_paid := (v_new_balance_due_cents = 0);
  v_new_status := CASE WHEN v_is_fully_paid THEN 'confirmed_cash'::public.booking_status ELSE 'confirmed'::public.booking_status END;

  -- K. Formatear notas de auditoría
  v_formatted_amount := TO_CHAR(v_amount_ars, 'FM999,999,999.00');
  v_time_str := TO_CHAR(TIMEZONE('America/Argentina/Buenos_Aires', v_now_timestamptz), 'HH24:MI');
  v_note_entry := 'Cobro $' || v_formatted_amount || ' (' || v_method_label || ') a las ' || v_time_str || ' hs [' || TO_CHAR(v_now_timestamptz, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') || ']' ||
                  CASE WHEN p_notes IS NOT NULL AND length(trim(p_notes)) > 0 THEN ' - ' || trim(p_notes) ELSE '' END;

  IF v_booking.staff_notes IS NOT NULL AND length(trim(v_booking.staff_notes)) > 0 THEN
    v_updated_notes := v_booking.staff_notes || ' | ' || v_note_entry;
  ELSE
    v_updated_notes := v_note_entry;
  END IF;

  -- L. Actualizar reserva en bookings de forma atómica
  UPDATE public.bookings
  SET
    deposit_cents = v_new_total_accredited_cents,
    staff_deposit_amount_cents = v_new_total_accredited_cents,
    payment_method = CASE
      WHEN v_booking.payment_method IS NOT NULL AND v_booking.payment_method::text != 'cash' AND v_total_accredited_cents > 0
      THEN v_booking.payment_method
      ELSE v_enum_payment_method
    END,
    paid_at = COALESCE(v_booking.paid_at, v_now_timestamptz),
    balance_paid_at = CASE WHEN v_is_fully_paid THEN v_now_timestamptz ELSE v_booking.balance_paid_at END,
    status = v_new_status,
    balance_due = ROUND((v_new_balance_due_cents::NUMERIC / 100.0), 2),
    staff_notes = v_updated_notes,
    updated_at = v_now_timestamptz
  WHERE id = p_booking_id AND tenant_id = p_tenant_id;

  -- M. Devolver resultado estructurado en formato JSONB
  RETURN jsonb_build_object(
    'success', TRUE,
    'payment_id', v_payment_id,
    'booking_id', p_booking_id,
    'amount_charged_cents', v_effective_amount_cents,
    'amount_charged_ars', v_amount_ars,
    'payment_method', v_method_db_text,
    'payment_method_label', v_method_label,
    'total_paid_cents', v_new_total_accredited_cents,
    'total_paid_ars', ROUND((v_new_total_accredited_cents::NUMERIC / 100.0), 2),
    'balance_due_cents', v_new_balance_due_cents,
    'balance_due_ars', ROUND((v_new_balance_due_cents::NUMERIC / 100.0), 2),
    'status', v_new_status::text,
    'is_fully_paid', v_is_fully_paid,
    'registered_at', v_now_timestamptz
  );
END;
$$;

-- Preservar endurecimiento de privilegios (Fase 0): ejecutable únicamente desde backend con service_role
REVOKE ALL ON FUNCTION public.settle_booking_balance(UUID, UUID, INT, TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_booking_balance(UUID, UUID, INT, TEXT, UUID, TEXT) TO service_role;

-- -----------------------------------------------------------------------------
-- 8. REGISTRO OFICIAL DE MIGRACIONES Y RECARGA DE SCHEMA POSTGREST
-- -----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS supabase_migrations;

CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (
  version text NOT NULL PRIMARY KEY,
  name text,
  statements text[]
);

INSERT INTO supabase_migrations.schema_migrations (version, name)
VALUES
  ('20261202000000_phase0_security_rls_hardening', 'phase0_security_rls_hardening'),
  ('20261202010000_settle_booking_balance_qr_mp', 'settle_booking_balance_qr_mp')
ON CONFLICT (version) DO UPDATE SET name = EXCLUDED.name;

NOTIFY pgrst, 'reload schema';
