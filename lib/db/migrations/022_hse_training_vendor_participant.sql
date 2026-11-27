-- Add Vendor without changing existing attendance rows or historical classifications.
-- Keep all prior migrations immutable and retain External Participant for history.
ALTER TABLE hse_training_attendance DROP CONSTRAINT IF EXISTS hse_training_attendance_participant_type_check;
ALTER TABLE hse_training_attendance ADD CONSTRAINT hse_training_attendance_participant_type_check
 CHECK (participant_type IN ('LENOG Staff','Contract Manpower','Freelance','Visitor','Client','Vendor','External Participant'));
