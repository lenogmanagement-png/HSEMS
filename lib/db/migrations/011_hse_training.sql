-- Phase 1: additive tables only. No existing HSE records are changed.
CREATE SEQUENCE IF NOT EXISTS hse_training_reference_seq;
CREATE TABLE IF NOT EXISTS hse_training_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_no text NOT NULL UNIQUE DEFAULT ('HSE-TR-' || lpad(nextval('hse_training_reference_seq')::text, 8, '0')),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  category text NOT NULL CHECK (category IN ('HSE Awareness','Competency Training','Safety Induction','Refresher Training','Emergency Response Training','External Training','Other')),
  training_type text NOT NULL DEFAULT '',
  training_date date NOT NULL CHECK (training_date BETWEEN '1900-01-01' AND '2199-12-31'),
  start_time text NOT NULL DEFAULT '' CHECK (start_time = '' OR start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time text NOT NULL DEFAULT '' CHECK (end_time = '' OR end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  venue text NOT NULL CHECK (length(trim(venue)) BETWEEN 1 AND 500),
  project_department text NOT NULL DEFAULT '', trainer text NOT NULL DEFAULT '', organizer text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'Planned' CHECK (status IN ('Planned','Scheduled','Completed','Cancelled')),
  planned_participants integer CHECK (planned_participants >= 0), remarks text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1 CHECK (version > 0), archived_at timestamptz,
  created_by integer NOT NULL REFERENCES users(id), updated_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_time = '' OR (start_time <> '' AND end_time > start_time))
);
CREATE INDEX IF NOT EXISTS hse_training_active_date_idx ON hse_training_sessions(training_date) WHERE archived_at IS NULL;
CREATE TABLE IF NOT EXISTS hse_training_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_id uuid NOT NULL REFERENCES hse_training_sessions(id),
  actor_id integer NOT NULL REFERENCES users(id), action text NOT NULL,
  before jsonb, after jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hse_training_audit_session_idx ON hse_training_audit(session_id, created_at);
