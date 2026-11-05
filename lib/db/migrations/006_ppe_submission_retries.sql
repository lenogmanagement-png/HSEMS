-- Idempotent startup migration: existing tables and receipts are preserved.
-- PPE-only retry receipts. No backfill or changes to existing inspections.
CREATE TABLE IF NOT EXISTS ppe_inspection_submissions (
  actor_id integer NOT NULL,
  submission_id uuid NOT NULL,
  payload_hash text NOT NULL,
  inspection_id integer NOT NULL REFERENCES inspection_schedule(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (actor_id, submission_id)
);
