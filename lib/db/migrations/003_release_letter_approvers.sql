-- Independent document signatory configuration. This grants no login or workflow permissions.
CREATE TABLE IF NOT EXISTS hse_release_letter_approvers (
  id serial PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
  position text NOT NULL CHECK (length(trim(position)) BETWEEN 1 AND 150),
  user_id integer,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by integer,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Never infer workflow identity from a display name. An administrator links the
-- verified portal-linked users.id explicitly in Approver Settings. Reruns retain
-- all existing mappings, names, designations and active states.
INSERT INTO hse_release_letter_approvers(code,name,position,user_id)
VALUES
  ('dwayne-marshall-labangka','Dwayne Marshall Labangka','Chief Project Officer',NULL),
  ('muhammad-faiq-aim-bin-jusnih','Muhammad Fa''iq Aim Bin Jusnih','Assistant Operation Manager',NULL)
ON CONFLICT(code) DO NOTHING;
