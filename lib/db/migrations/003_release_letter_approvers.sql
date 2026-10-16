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

-- Reuse an existing account only for an unambiguous normalized full-name match.
-- Account status and job title do not determine signatory eligibility. No Users rows change.
WITH requested(code,name,position,identity) AS (VALUES
  ('dwayne-marshall-labangka','Dwayne Marshall Labangka','Chief Project Officer','dwaynemarshalllabangka'),
  ('muhammad-faiq-aim-bin-jusnih','Muhammad Fa''iq Aim Bin Jusnih','Assistant Operation Manager','muhammadfaiqaimbinjusnih')
)
INSERT INTO hse_release_letter_approvers(code,name,position,user_id)
SELECT r.code,r.name,r.position,
 (SELECT CASE WHEN count(*)=1 THEN min(id) END FROM users u
  WHERE regexp_replace(lower(u.first_name || u.last_name),'[^a-z0-9]','','g')=r.identity)
FROM requested r
ON CONFLICT(code) DO NOTHING;
