-- MANUAL ONLY: run in the production Database SQL console with editing enabled.
-- PostgreSQL 14+ is required for CREATE OR REPLACE TRIGGER (production uses 16).
-- Restores audit protection only. Does not change rows, table ownership,
-- migration history, or the table/column schema. Safe to run more than once.
-- Do not attach this script to application startup or publishing commands.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Fail and roll back if the audit table has not been restored yet.
DO $guard$
BEGIN
  IF to_regclass('public.incident_deletion_audit') IS NULL THEN
    RAISE EXCEPTION 'Required table public.incident_deletion_audit is missing; stop and review the schema repair.';
  END IF;
END;
$guard$;

CREATE OR REPLACE FUNCTION public.incident_deletion_audit_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'Incident deletion audit is immutable';
END;
$function$;

CREATE OR REPLACE TRIGGER incident_deletion_audit_immutable
  BEFORE UPDATE OR DELETE OR TRUNCATE
  ON public.incident_deletion_audit
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.incident_deletion_audit_immutable();

ALTER TABLE public.incident_deletion_audit
  ENABLE TRIGGER incident_deletion_audit_immutable;

COMMIT;

-- Expected: exactly one row containing audit_protection_ready = true.
SELECT EXISTS (
  SELECT 1
  FROM pg_trigger AS t
  WHERE t.tgrelid = to_regclass('public.incident_deletion_audit')
    AND t.tgname = 'incident_deletion_audit_immutable'
    AND NOT t.tgisinternal
    AND t.tgenabled IN ('O', 'A')
    AND t.tgtype = 58
    AND t.tgfoid = 'public.incident_deletion_audit_immutable()'::regprocedure
) AS audit_protection_ready;
