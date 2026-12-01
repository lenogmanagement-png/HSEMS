-- Additive only: historical photo metadata and meeting/attendance rows are untouched.
CREATE TABLE IF NOT EXISTS hse_toolbox_photo_files (
  photo_id integer PRIMARY KEY REFERENCES hse_toolbox_photos(id) ON DELETE CASCADE,
  content bytea NOT NULL
);
