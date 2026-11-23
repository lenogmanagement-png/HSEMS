-- Additive, training-specific structures only; no historical data updates.
CREATE TABLE IF NOT EXISTS hse_training_registration (
  session_id uuid PRIMARY KEY REFERENCES hse_training_sessions(id), token text NOT NULL UNIQUE CHECK (token ~ '^[a-f0-9]{64}$'),
  attendance_open boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS hse_training_attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_id uuid NOT NULL REFERENCES hse_training_sessions(id),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
  identification text NOT NULL CHECK (identification ~ '^[A-Z0-9]{4,30}$'),
  company text NOT NULL CHECK (length(trim(company)) BETWEEN 1 AND 200), position text NOT NULL DEFAULT '' CHECK (length(position) <= 160),
  participant_type text NOT NULL CHECK (participant_type IN ('LENOG Staff','Contract Manpower','External Participant')),
  status text NOT NULL DEFAULT 'Present' CHECK (status IN ('Present','Absent','Pending','Cancelled')),
  source text NOT NULL CHECK (source IN ('QR','Manual')),
  manpower_id integer REFERENCES hse_manpower_database(id) ON DELETE SET NULL,
  registered_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hse_training_attendance_identity_unique UNIQUE(session_id, identification)
);
CREATE INDEX IF NOT EXISTS hse_training_attendance_session_idx ON hse_training_attendance(session_id);
CREATE TABLE IF NOT EXISTS hse_training_attendance_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_id uuid NOT NULL REFERENCES hse_training_sessions(id),
  attendance_id uuid REFERENCES hse_training_attendance(id), actor_id integer REFERENCES users(id),
  action text NOT NULL, before jsonb, after jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hse_training_attendance_audit_session_idx ON hse_training_attendance_audit(session_id, created_at);
CREATE OR REPLACE FUNCTION hse_training_attendance_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Training attendance audit is immutable'; END $$;
DROP TRIGGER IF EXISTS hse_training_attendance_audit_immutable ON hse_training_attendance_audit;
CREATE TRIGGER hse_training_attendance_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hse_training_attendance_audit
  FOR EACH STATEMENT EXECUTE FUNCTION hse_training_attendance_audit_immutable();
CREATE TABLE IF NOT EXISTS hse_training_attendance_rate_limits (
  key text PRIMARY KEY, attempts integer NOT NULL, expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS hse_training_attendance_rate_expiry_idx ON hse_training_attendance_rate_limits(expires_at);
