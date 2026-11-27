-- Additive QR requests; stock continues to be derived from the existing ledger.
CREATE TABLE IF NOT EXISTS hse_ppe_qr_config (
  id integer PRIMARY KEY CONSTRAINT ppe_qr_single_config CHECK(id=1), token text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT false, public_url text,
  verified_at timestamptz, updated_by integer, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS hse_ppe_qr_requests (
  id uuid PRIMARY KEY, reference text NOT NULL UNIQUE, submission_id uuid NOT NULL UNIQUE,
  payload_hash text NOT NULL, worker_name text NOT NULL, identity_encrypted text NOT NULL,
  phone_encrypted text NOT NULL, contract_value text NOT NULL, contract_label text NOT NULL,
  contract_source text NOT NULL, contract_source_id integer NOT NULL,
  manpower_id integer REFERENCES hse_manpower(id) ON DELETE RESTRICT,
  manpower_database_id integer REFERENCES hse_manpower_database(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending' CONSTRAINT ppe_qr_request_status CHECK(status IN ('pending','issued','rejected','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(), confirmed_at timestamptz,
  confirmed_by integer, confirmed_by_name text, decision_reason text
);
CREATE INDEX IF NOT EXISTS hse_ppe_qr_request_created_idx ON hse_ppe_qr_requests(created_at);
CREATE INDEX IF NOT EXISTS hse_ppe_qr_request_payload_idx ON hse_ppe_qr_requests(payload_hash, created_at);
CREATE TABLE IF NOT EXISTS hse_ppe_qr_lines (
  request_id uuid NOT NULL REFERENCES hse_ppe_qr_requests(id) ON DELETE RESTRICT,
  item_id integer NOT NULL REFERENCES hse_ppe_items(id) ON DELETE RESTRICT,
  quantity integer NOT NULL CONSTRAINT ppe_qr_line_quantity CHECK(quantity BETWEEN 1 AND 1000),
  item_name text NOT NULL, unit text NOT NULL, PRIMARY KEY(request_id,item_id)
);
CREATE TABLE IF NOT EXISTS hse_ppe_qr_audit (
  id serial PRIMARY KEY, request_id uuid REFERENCES hse_ppe_qr_requests(id) ON DELETE RESTRICT,
  action text NOT NULL, actor_id integer, actor_name text, detail text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS hse_ppe_qr_rate_limits (
  key text PRIMARY KEY, attempts integer NOT NULL, expires_at timestamptz NOT NULL
);
ALTER TABLE hse_ppe_issuance ADD COLUMN IF NOT EXISTS qr_request_id uuid;
ALTER TABLE hse_ppe_issuance ADD COLUMN IF NOT EXISTS issuance_reference text;
ALTER TABLE hse_ppe_issuance ADD COLUMN IF NOT EXISTS issuance_method text NOT NULL DEFAULT 'manual';
ALTER TABLE hse_ppe_issuance ADD COLUMN IF NOT EXISTS manpower_id integer REFERENCES hse_manpower(id) ON DELETE RESTRICT;
ALTER TABLE hse_ppe_issuance ADD COLUMN IF NOT EXISTS manpower_database_id integer REFERENCES hse_manpower_database(id) ON DELETE RESTRICT;
ALTER TABLE hse_ppe_issuance ADD COLUMN IF NOT EXISTS issued_at timestamptz;
ALTER TABLE hse_ppe_issuance ADD COLUMN IF NOT EXISTS confirmed_by integer;
CREATE UNIQUE INDEX IF NOT EXISTS hse_ppe_qr_issued_item_idx ON hse_ppe_issuance(qr_request_id,item_id) WHERE qr_request_id IS NOT NULL;
CREATE OR REPLACE FUNCTION hse_ppe_qr_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'PPE QR history is immutable'; END $$;
DROP TRIGGER IF EXISTS ppe_qr_audit_immutable ON hse_ppe_qr_audit;
CREATE TRIGGER ppe_qr_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hse_ppe_qr_audit FOR EACH STATEMENT EXECUTE FUNCTION hse_ppe_qr_immutable();
DROP TRIGGER IF EXISTS ppe_qr_lines_immutable ON hse_ppe_qr_lines;
CREATE TRIGGER ppe_qr_lines_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hse_ppe_qr_lines FOR EACH STATEMENT EXECUTE FUNCTION hse_ppe_qr_immutable();
CREATE OR REPLACE FUNCTION hse_ppe_qr_protect_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'PPE QR requests cannot be deleted'; END IF;
  IF OLD.status <> 'pending' OR NEW.status NOT IN ('issued','rejected','cancelled') OR
    (to_jsonb(NEW) - ARRAY['status','confirmed_at','confirmed_by','confirmed_by_name','decision_reason']) IS DISTINCT FROM
    (to_jsonb(OLD) - ARRAY['status','confirmed_at','confirmed_by','confirmed_by_name','decision_reason']) THEN
    RAISE EXCEPTION 'PPE QR requests only allow a pending decision';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ppe_qr_request_protected ON hse_ppe_qr_requests;
CREATE TRIGGER ppe_qr_request_protected BEFORE UPDATE OR DELETE ON hse_ppe_qr_requests FOR EACH ROW EXECUTE FUNCTION hse_ppe_qr_protect_request();
DROP TRIGGER IF EXISTS ppe_qr_request_no_truncate ON hse_ppe_qr_requests;
CREATE TRIGGER ppe_qr_request_no_truncate BEFORE TRUNCATE ON hse_ppe_qr_requests FOR EACH STATEMENT EXECUTE FUNCTION hse_ppe_qr_immutable();
CREATE OR REPLACE FUNCTION hse_ppe_qr_protect_issuance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.qr_request_id IS NOT NULL THEN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'QR issuance cannot be deleted; record a return or stock adjustment'; END IF;
    IF (to_jsonb(NEW) - ARRAY['returned','returned_date','return_condition','return_remark','updated_at','condition']) IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['returned','returned_date','return_condition','return_remark','updated_at','condition']) THEN
      RAISE EXCEPTION 'QR issuance details are immutable; record a return or stock adjustment';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ppe_qr_issuance_protected ON hse_ppe_issuance;
CREATE TRIGGER ppe_qr_issuance_protected BEFORE UPDATE OR DELETE ON hse_ppe_issuance FOR EACH ROW EXECUTE FUNCTION hse_ppe_qr_protect_issuance();

-- Schema tooling may already have created these nullable metadata columns.
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='hse_ppe_issuance'::regclass AND conname='ppe_qr_request_fk') THEN
    ALTER TABLE hse_ppe_issuance ADD CONSTRAINT ppe_qr_request_fk FOREIGN KEY(qr_request_id) REFERENCES hse_ppe_qr_requests(id) ON DELETE RESTRICT;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION hse_ppe_qr_protect_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM hse_ppe_issuance WHERE qr_request_id IS NOT NULL) THEN RAISE EXCEPTION 'QR issuance history cannot be truncated'; END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS ppe_qr_issuance_no_truncate ON hse_ppe_issuance;
CREATE TRIGGER ppe_qr_issuance_no_truncate BEFORE TRUNCATE ON hse_ppe_issuance FOR EACH STATEMENT EXECUTE FUNCTION hse_ppe_qr_protect_truncate();
