CREATE INDEX IF NOT EXISTS pims_reminder_history_status_idx
  ON hse_pims_reminder_history (status, updated_at DESC, id DESC);
