-- Idempotent startup migration: existing rows and column values are preserved.
-- Metadata only; no default, UPDATE, backfill or historical result recalculation.
-- Old answers remain NULL and use legacy interpretation. New PPE submissions
-- explicitly store evaluation version 2 for every answer.
ALTER TABLE ppe_inspection_items ADD COLUMN IF NOT EXISTS evaluation_version integer;
