-- Training Matrix extends existing manpower and training; no master data is rewritten.
CREATE TABLE IF NOT EXISTS hse_training_catalogue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), training_code text NOT NULL UNIQUE,
  title text NOT NULL, category text NOT NULL, provider text NOT NULL DEFAULT '',
  reference_renewal text NOT NULL DEFAULT '', certificate_required boolean NOT NULL DEFAULT true,
  externally_assessed boolean NOT NULL DEFAULT true, description text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true, version integer NOT NULL DEFAULT 1,
  validity_policy text NOT NULL DEFAULT 'unknown' CHECK(validity_policy IN ('unknown','interval','no_expiry')),
  approved_months integer CHECK(approved_months BETWEEN 1 AND 600),
  rule_approved_by integer REFERENCES users(id), rule_approved_at timestamptz,
  created_by integer NOT NULL REFERENCES users(id), updated_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK(validity_policy='unknown' OR (rule_approved_at IS NOT NULL AND rule_approved_by IS NOT NULL)),
  CHECK(validity_policy<>'interval' OR approved_months IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS hse_training_matrix_context (
  manpower_id integer PRIMARY KEY REFERENCES hse_manpower_database(id) ON DELETE RESTRICT,
  company text NOT NULL DEFAULT '', project text NOT NULL DEFAULT '', location text NOT NULL DEFAULT '',
  work_scope text NOT NULL DEFAULT '', version integer NOT NULL DEFAULT 1,
  updated_by integer NOT NULL REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS hse_training_requirement_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
  contract text NOT NULL DEFAULT '', project text NOT NULL DEFAULT '', position text NOT NULL DEFAULT '',
  work_scope text NOT NULL DEFAULT '', rules jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(rules)='array'),
  state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','approved')),
  version integer NOT NULL DEFAULT 1, approved_by integer REFERENCES users(id), approved_at timestamptz,
  created_by integer NOT NULL REFERENCES users(id), updated_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK(state<>'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS hse_training_competency_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), manpower_id integer NOT NULL REFERENCES hse_manpower_database(id) ON DELETE RESTRICT,
  training_id uuid NOT NULL REFERENCES hse_training_catalogue(id) ON DELETE RESTRICT,
  version integer NOT NULL DEFAULT 0, current_version integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(manpower_id,training_id)
);
CREATE TABLE IF NOT EXISTS hse_training_certificate_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), manpower_id integer NOT NULL REFERENCES hse_manpower_database(id) ON DELETE RESTRICT,
  training_id uuid NOT NULL REFERENCES hse_training_catalogue(id) ON DELETE RESTRICT,
  filename text NOT NULL, mime_type text NOT NULL, data bytea NOT NULL,
  sha256 text NOT NULL, created_by integer NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  CHECK(octet_length(data) BETWEEN 1 AND 10485760)
);
CREATE TABLE IF NOT EXISTS hse_training_competency_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), record_id uuid NOT NULL REFERENCES hse_training_competency_records(id) ON DELETE RESTRICT,
  revision integer NOT NULL, training_date date, certificate_issue_date date, provider_expiry_date date,
  effective_expiry date, expiry_source text NOT NULL DEFAULT 'none' CHECK(expiry_source IN ('none','provider','approved_rule','no_expiry')),
  approved_months_snapshot integer, rule_approved_at_snapshot timestamptz,
  evidence_id uuid REFERENCES hse_training_certificate_evidence(id) ON DELETE RESTRICT,
  attendance_id uuid REFERENCES hse_training_attendance(id) ON DELETE RESTRICT,
  completion_note text NOT NULL DEFAULT '', correction_reason text NOT NULL,
  state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','verified','revoked')),
  actor_id integer NOT NULL REFERENCES users(id), actor_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(record_id,revision),
  CHECK(expiry_source<>'provider' OR effective_expiry=provider_expiry_date)
);
CREATE TABLE IF NOT EXISTS hse_training_matrix_sessions (
  session_id uuid PRIMARY KEY REFERENCES hse_training_sessions(id) ON DELETE RESTRICT,
  training_id uuid NOT NULL REFERENCES hse_training_catalogue(id) ON DELETE RESTRICT,
  linked_by integer NOT NULL REFERENCES users(id), linked_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS hse_training_matrix_proposals (
  id uuid PRIMARY KEY, payload_hash text NOT NULL, training_id uuid NOT NULL REFERENCES hse_training_catalogue(id) ON DELETE RESTRICT,
  session_id uuid NOT NULL UNIQUE REFERENCES hse_training_sessions(id) ON DELETE RESTRICT,
  manpower_ids jsonb NOT NULL, gaps jsonb NOT NULL, created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS hse_training_matrix_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id integer NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK(kind IN ('catalogue','competencies')), file_hash text NOT NULL,
  rows jsonb NOT NULL, expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes',
  committed_at timestamptz, result jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS hse_training_matrix_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), entity_type text NOT NULL, entity_id text NOT NULL,
  action text NOT NULL, actor_id integer NOT NULL REFERENCES users(id), actor_name text NOT NULL,
  before jsonb, after jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS training_competency_worker_idx ON hse_training_competency_records(manpower_id);
CREATE INDEX IF NOT EXISTS training_matrix_audit_entity_idx ON hse_training_matrix_audit(entity_type,entity_id,created_at);
CREATE OR REPLACE FUNCTION hse_training_matrix_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Training Matrix history is append-only'; END $$;
CREATE TRIGGER training_competency_revisions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hse_training_competency_revisions FOR EACH STATEMENT EXECUTE FUNCTION hse_training_matrix_immutable();
CREATE TRIGGER training_certificate_evidence_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hse_training_certificate_evidence FOR EACH STATEMENT EXECUTE FUNCTION hse_training_matrix_immutable();
CREATE TRIGGER training_matrix_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hse_training_matrix_audit FOR EACH STATEMENT EXECUTE FUNCTION hse_training_matrix_immutable();
CREATE TRIGGER training_matrix_proposals_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hse_training_matrix_proposals FOR EACH STATEMENT EXECUTE FUNCTION hse_training_matrix_immutable();
