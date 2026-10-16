-- Additive and repeatable: retain documents, PDFs, references and audit history.
ALTER TABLE hse_release_letters
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by integer;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='hse_release_letters'::regclass AND conname='release_letter_soft_delete') THEN
    ALTER TABLE hse_release_letters ADD CONSTRAINT release_letter_soft_delete CHECK (
      (deleted_at IS NULL AND deleted_by IS NULL) OR
      (deleted_at IS NOT NULL AND deleted_by IS NOT NULL AND status IN ('Draft','Voided'))
    );
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS hse_release_letters_active_date_idx
  ON hse_release_letters(created_at DESC,id DESC) WHERE deleted_at IS NULL;
