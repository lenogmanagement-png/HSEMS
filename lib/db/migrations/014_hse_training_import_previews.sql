-- Short-lived confirmation proofs contain metadata only, never uploaded files or identities.
CREATE TABLE IF NOT EXISTS hse_training_attendance_import_previews (
  proof_hash text PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES hse_training_sessions(id),
  actor_id integer NOT NULL REFERENCES users(id),
  file_hash text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '15 minutes'
);
CREATE INDEX IF NOT EXISTS hse_training_import_preview_expiry_idx ON hse_training_attendance_import_previews(expires_at);
