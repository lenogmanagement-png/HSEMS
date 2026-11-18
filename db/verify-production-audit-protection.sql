-- READ-ONLY. Run separately AFTER the repair completes successfully.
-- Expected: one row with audit_protection_ready = TRUE (or t).
SELECT EXISTS (
  SELECT 1
  FROM pg_trigger AS t
  WHERE t.tgrelid = to_regclass('public.incident_deletion_audit')
    AND t.tgname = 'incident_deletion_audit_immutable'
    AND NOT t.tgisinternal
    AND t.tgenabled IN ('O', 'A')
    AND t.tgtype = 58
    AND t.tgfoid = to_regprocedure('public.incident_deletion_audit_immutable()')
) AS audit_protection_ready;
