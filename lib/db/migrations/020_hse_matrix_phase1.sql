-- Phase 1 requirements only. Intentionally independent of manpower, sessions and certificates.
CREATE TABLE IF NOT EXISTS hse_matrix_job_categories (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
 version integer NOT NULL DEFAULT 1,
 archived_at timestamptz,
 created_by integer NOT NULL REFERENCES users(id),
 updated_by integer NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS hse_matrix_category_name_unique ON hse_matrix_job_categories(lower(btrim(name))) WHERE archived_at IS NULL;
CREATE TABLE IF NOT EXISTS hse_matrix_positions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 category_id uuid NOT NULL REFERENCES hse_matrix_job_categories(id) ON DELETE RESTRICT,
 name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
 version integer NOT NULL DEFAULT 1, archived_at timestamptz,
 created_by integer NOT NULL REFERENCES users(id), updated_by integer NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS hse_matrix_position_name_unique ON hse_matrix_positions(category_id,lower(btrim(name))) WHERE archived_at IS NULL;
CREATE TABLE IF NOT EXISTS hse_matrix_training_types (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
 category text NOT NULL DEFAULT '', frequency_value numeric,
 frequency_unit text CHECK (frequency_unit IN ('no_expiry','months','years')),
 remarks text NOT NULL DEFAULT '', version integer NOT NULL DEFAULT 1, archived_at timestamptz,
 created_by integer NOT NULL REFERENCES users(id), updated_by integer NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((frequency_unit IS NULL AND frequency_value IS NULL) OR (frequency_unit='no_expiry' AND frequency_value IS NULL) OR (frequency_unit IN ('months','years') AND frequency_value IS NOT NULL AND frequency_value>0 AND frequency_value<='1000000'::numeric))
);
CREATE UNIQUE INDEX IF NOT EXISTS hse_matrix_training_name_unique ON hse_matrix_training_types(lower(btrim(name))) WHERE archived_at IS NULL;
CREATE TABLE IF NOT EXISTS hse_matrix_requirements (
 position_id uuid NOT NULL REFERENCES hse_matrix_positions(id) ON DELETE RESTRICT,
 training_type_id uuid NOT NULL REFERENCES hse_matrix_training_types(id) ON DELETE RESTRICT,
 updated_by integer NOT NULL REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(position_id,training_type_id)
);
