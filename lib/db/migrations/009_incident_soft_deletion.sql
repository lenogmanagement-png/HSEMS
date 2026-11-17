-- Additive: existing incidents and dependencies remain intact.
ALTER TABLE incident_register ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE incident_register ADD COLUMN IF NOT EXISTS deleted_by integer;
CREATE TABLE IF NOT EXISTS incident_deletion_audit (
  id bigserial PRIMARY KEY,
  incident_id integer NOT NULL REFERENCES incident_register(id),
  reference_no text NOT NULL,
  deleted_at timestamptz NOT NULL,
  user_id integer NOT NULL,
  username text NOT NULL,
  action text NOT NULL CHECK (action = 'INCIDENT_DELETED'),
  UNIQUE (incident_id)
);
CREATE OR REPLACE FUNCTION incident_deletion_audit_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN
  RAISE EXCEPTION 'Incident deletion audit is immutable';
END $$;
DROP TRIGGER IF EXISTS incident_deletion_audit_immutable ON incident_deletion_audit;
CREATE TRIGGER incident_deletion_audit_immutable
  BEFORE UPDATE OR DELETE OR TRUNCATE ON incident_deletion_audit
  FOR EACH STATEMENT EXECUTE FUNCTION incident_deletion_audit_immutable();
