-- Additive ledger; opening balances remain in the existing receipt model.
ALTER TABLE hse_ppe_items ADD COLUMN IF NOT EXISTS stock_revision bigint NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS hse_ppe_adjustments (
  id serial PRIMARY KEY,
  item_id integer NOT NULL REFERENCES hse_ppe_items(id) ON DELETE RESTRICT,
  location_id integer REFERENCES hse_locations(id) ON DELETE RESTRICT,
  previous_quantity integer NOT NULL,
  new_quantity integer NOT NULL CHECK (new_quantity >= 0),
  difference integer NOT NULL CHECK (difference <> 0 AND difference = new_quantity - previous_quantity),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  adjusted_by integer NOT NULL,
  adjusted_by_name text NOT NULL,
  adjusted_at timestamptz NOT NULL DEFAULT now(),
  request_id uuid NOT NULL UNIQUE,
  expected_revision text NOT NULL
);
CREATE INDEX IF NOT EXISTS hse_ppe_adjustments_item_idx ON hse_ppe_adjustments(item_id, adjusted_at);

-- Every stock writer (including imports and existing receipt/issue edits) locks
-- the same item before writing. A revision detects even equal-balance changes.
CREATE OR REPLACE FUNCTION hse_ppe_bump_stock_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_item integer; new_item integer;
BEGIN
  IF TG_OP <> 'INSERT' THEN old_item := OLD.item_id; END IF;
  IF TG_OP <> 'DELETE' THEN new_item := NEW.item_id; END IF;
  PERFORM id FROM hse_ppe_items WHERE id IN (old_item, new_item) ORDER BY id FOR UPDATE;
  UPDATE hse_ppe_items SET stock_revision = stock_revision + 1 WHERE id IN (old_item, new_item);
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS hse_ppe_receipt_revision ON hse_ppe_receipts;
CREATE TRIGGER hse_ppe_receipt_revision BEFORE INSERT OR UPDATE OR DELETE ON hse_ppe_receipts
FOR EACH ROW EXECUTE FUNCTION hse_ppe_bump_stock_revision();
DROP TRIGGER IF EXISTS hse_ppe_issue_revision ON hse_ppe_issuance;
CREATE TRIGGER hse_ppe_issue_revision BEFORE INSERT OR UPDATE OR DELETE ON hse_ppe_issuance
FOR EACH ROW EXECUTE FUNCTION hse_ppe_bump_stock_revision();
DROP TRIGGER IF EXISTS hse_ppe_adjustment_revision ON hse_ppe_adjustments;
CREATE TRIGGER hse_ppe_adjustment_revision BEFORE INSERT ON hse_ppe_adjustments
FOR EACH ROW EXECUTE FUNCTION hse_ppe_bump_stock_revision();
CREATE OR REPLACE FUNCTION hse_ppe_preserve_adjustment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'PPE stock adjustments are append-only'; END $$;
DROP TRIGGER IF EXISTS hse_ppe_adjustment_immutable ON hse_ppe_adjustments;
CREATE TRIGGER hse_ppe_adjustment_immutable BEFORE UPDATE OR DELETE ON hse_ppe_adjustments
FOR EACH ROW EXECUTE FUNCTION hse_ppe_preserve_adjustment();
DROP TRIGGER IF EXISTS hse_ppe_adjustment_no_truncate ON hse_ppe_adjustments;
CREATE TRIGGER hse_ppe_adjustment_no_truncate BEFORE TRUNCATE ON hse_ppe_adjustments
FOR EACH STATEMENT EXECUTE FUNCTION hse_ppe_preserve_adjustment();
