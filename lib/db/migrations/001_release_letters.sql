-- Additive module migration only. No existing HSE tables or rows are changed.
CREATE TABLE IF NOT EXISTS hse_release_letters (
  id serial PRIMARY KEY,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  status text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Pending Approval','Approved','Issued','Voided')),
  reference text UNIQUE,
  document jsonb NOT NULL,
  template_snapshot jsonb,
  template_pdf bytea,
  issued_pdf bytea,
  created_by integer NOT NULL,
  approved_by integer,
  approved_at timestamptz,
  issued_by integer,
  issued_at timestamptz,
  void_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT release_letter_issuance CHECK (
    (reference IS NULL AND issued_at IS NULL AND issued_pdf IS NULL AND status <> 'Issued') OR
    (reference IS NOT NULL AND issued_at IS NOT NULL AND issued_pdf IS NOT NULL AND status IN ('Issued','Voided'))
  ),
  CONSTRAINT release_letter_approval CHECK (
    status NOT IN ('Approved','Issued') OR
    (approved_by IS NOT NULL AND approved_at IS NOT NULL AND template_snapshot IS NOT NULL AND template_pdf IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS hse_release_letters_status_date_idx ON hse_release_letters(status, created_at DESC);
CREATE TABLE IF NOT EXISTS hse_release_letter_counters (
  series text PRIMARY KEY,
  value integer NOT NULL CHECK (value > 0)
);
CREATE TABLE IF NOT EXISTS hse_release_letter_audit (
  id serial PRIMARY KEY,
  letter_id integer NOT NULL REFERENCES hse_release_letters(id),
  actor_id integer NOT NULL,
  actor_name text NOT NULL,
  event text NOT NULL,
  details jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hse_release_letter_audit_letter_idx ON hse_release_letter_audit(letter_id, id);
CREATE OR REPLACE FUNCTION hse_release_letter_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Release letter audit history is immutable';
END;
$$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'hse_release_letter_audit'::regclass AND tgname = 'release_letter_audit_immutable') THEN
    CREATE TRIGGER release_letter_audit_immutable BEFORE UPDATE OR DELETE ON hse_release_letter_audit
      FOR EACH ROW EXECUTE FUNCTION hse_release_letter_audit_immutable();
  END IF;
END $$;
