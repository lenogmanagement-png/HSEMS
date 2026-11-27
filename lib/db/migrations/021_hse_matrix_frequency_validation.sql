-- Keep the originally applied Phase 1 migration immutable. SQL CHECK treats NULL
-- as passing, so explicitly validate unset/no-expiry versus numeric frequencies.
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hse_matrix_training_types'::regclass AND conname='hse_matrix_frequency_complete_check') THEN
  ALTER TABLE hse_matrix_training_types ADD CONSTRAINT hse_matrix_frequency_complete_check
   CHECK (CASE WHEN frequency_unit IS NULL OR frequency_unit='no_expiry'
    THEN frequency_value IS NULL
    ELSE frequency_value IS NOT NULL AND frequency_value>0 AND frequency_value<=1000000 END);
 END IF;
END $$;
