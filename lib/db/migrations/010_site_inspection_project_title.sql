-- Nullable and additive: never backfill or rewrite historical inspections.
ALTER TABLE inspection_schedule ADD COLUMN IF NOT EXISTS project_title text;
