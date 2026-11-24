-- Expand the source check only; preserve all historical attendance and audit data.
ALTER TABLE hse_training_attendance DROP CONSTRAINT IF EXISTS hse_training_attendance_source_check;
ALTER TABLE hse_training_attendance ADD CONSTRAINT hse_training_attendance_source_check CHECK (source IN ('QR','Manual','Import'));
