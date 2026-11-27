-- Add missing constraints to schemas created by development tooling.
-- Historical migration 016 remains byte-for-byte unchanged.
-- Also enforce constraints when the table was created by schema tooling.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hse_ppe_adjustments'::regclass AND conname='ppe_adjustment_quantities') THEN
    ALTER TABLE hse_ppe_adjustments ADD CONSTRAINT ppe_adjustment_quantities
      CHECK (new_quantity >= 0 AND difference <> 0 AND difference = new_quantity - previous_quantity);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hse_ppe_adjustments'::regclass AND conname='ppe_adjustment_reason') THEN
    ALTER TABLE hse_ppe_adjustments ADD CONSTRAINT ppe_adjustment_reason CHECK (length(trim(reason)) BETWEEN 1 AND 500);
  END IF;
END $$;
