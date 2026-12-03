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
