-- Additive only: original letters, issued PDFs and existing audit rows are untouched.
CREATE TABLE IF NOT EXISTS hse_release_letter_signed_revisions (
  id serial PRIMARY KEY,
  letter_id integer NOT NULL REFERENCES hse_release_letters(id),
  revision integer NOT NULL CHECK (revision > 0),
  pdf bytea NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  original_sha256 text NOT NULL CHECK (original_sha256 ~ '^[a-f0-9]{64}$'),
  authorization_reference text NOT NULL CHECK (length(trim(authorization_reference)) BETWEEN 3 AND 500),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 3 AND 2000),
  signature_sha256 text NOT NULL CHECK (signature_sha256 ~ '^[a-f0-9]{64}$'),
  signatory_name text NOT NULL,
  signatory_position text NOT NULL,
  created_by integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(letter_id, revision)
);
DO $migration$ BEGIN
  IF to_regprocedure('hse_release_letter_revision_immutable()') IS NULL THEN
    EXECUTE $function$CREATE FUNCTION hse_release_letter_revision_immutable() RETURNS trigger LANGUAGE plpgsql AS $body$
    BEGIN
      RAISE EXCEPTION 'Release letter signed revisions are immutable';
    END;
    $body$$function$;
  END IF;
END $migration$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='hse_release_letter_signed_revisions'::regclass AND tgname='release_letter_revision_immutable') THEN
    CREATE TRIGGER release_letter_revision_immutable BEFORE UPDATE OR DELETE ON hse_release_letter_signed_revisions
      FOR EACH ROW EXECUTE FUNCTION hse_release_letter_revision_immutable();
  END IF;
END $$;
