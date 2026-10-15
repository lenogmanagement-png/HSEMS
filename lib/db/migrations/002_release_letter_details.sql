-- Preserve existing documents and issued PDFs. Approver details and the manual
-- running number live in the existing document JSONB historical snapshot.
-- Reserve manual references on drafts using the existing UNIQUE reference key.
ALTER TABLE hse_release_letters DROP CONSTRAINT IF EXISTS release_letter_issuance;
ALTER TABLE hse_release_letters ADD CONSTRAINT release_letter_issuance CHECK (
  (issued_at IS NULL AND issued_pdf IS NULL AND status <> 'Issued') OR
  (reference IS NOT NULL AND issued_at IS NOT NULL AND issued_pdf IS NOT NULL AND status IN ('Issued','Voided'))
);
