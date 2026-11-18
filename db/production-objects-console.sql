-- MANUAL ONLY. Paste this ENTIRE file into the Production SQL console.
-- It is ONE PostgreSQL statement. No separate BEGIN or COMMIT is needed.
-- Do not add it to startup, build, or publishing.
-- The function and trigger logic match production-objects.sql.
DO $repair$
DECLARE
  existing_enabled "char";
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);

  IF to_regclass('public.incident_deletion_audit') IS NULL THEN
    RAISE EXCEPTION 'Required audit table is missing. Stop and review; no repair was applied.';
  END IF;

  SELECT t.tgenabled INTO existing_enabled
  FROM pg_trigger AS t
  WHERE t.tgrelid = to_regclass('public.incident_deletion_audit')
    AND t.tgname = 'incident_deletion_audit_immutable'
    AND NOT t.tgisinternal;

  EXECUTE $ddl$
    CREATE OR REPLACE FUNCTION public.incident_deletion_audit_immutable()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $function$
    BEGIN
      RAISE EXCEPTION 'Incident deletion audit is immutable';
    END;
    $function$
  $ddl$;

  EXECUTE $ddl$
    CREATE OR REPLACE TRIGGER incident_deletion_audit_immutable
      BEFORE UPDATE OR DELETE OR TRUNCATE
      ON public.incident_deletion_audit
      FOR EACH STATEMENT
      EXECUTE FUNCTION public.incident_deletion_audit_immutable()
  $ddl$;

  -- Preserve ALWAYS firing if it was previously configured.
  IF existing_enabled = 'A' THEN
    EXECUTE 'ALTER TABLE public.incident_deletion_audit ENABLE ALWAYS TRIGGER incident_deletion_audit_immutable';
  ELSE
    EXECUTE 'ALTER TABLE public.incident_deletion_audit ENABLE TRIGGER incident_deletion_audit_immutable';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger AS t
    WHERE t.tgrelid = to_regclass('public.incident_deletion_audit')
      AND t.tgname = 'incident_deletion_audit_immutable'
      AND NOT t.tgisinternal
      AND t.tgenabled IN ('O', 'A')
      AND t.tgtype = 58
      AND t.tgfoid = to_regprocedure('public.incident_deletion_audit_immutable()')
  ) THEN
    RAISE EXCEPTION 'Audit protection verification failed. The repair was rolled back.';
  END IF;

  RAISE NOTICE 'Audit trigger repair completed. Run the separate verification query; audit_protection_ready must be TRUE.';
END;
$repair$;
