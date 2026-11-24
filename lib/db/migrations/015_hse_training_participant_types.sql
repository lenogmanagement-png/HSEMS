-- Expand allowed categories without reclassifying or rewriting historical records.
-- External Participant is retained for existing records only; new inputs use the five current types.
ALTER TABLE hse_training_attendance DROP CONSTRAINT IF EXISTS hse_training_attendance_participant_type_check;
ALTER TABLE hse_training_attendance ADD CONSTRAINT hse_training_attendance_participant_type_check
  CHECK (participant_type IN ('LENOG Staff','Contract Manpower','Freelance','Visitor','Client','External Participant'));
