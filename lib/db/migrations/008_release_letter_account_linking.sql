-- Account linking is separate from historical letters and their audit trail.
CREATE TABLE IF NOT EXISTS hse_release_letter_account_links (
  token_hash text PRIMARY KEY,
  approver_id integer NOT NULL REFERENCES hse_release_letter_approvers(id),
  approver_version integer NOT NULL,
  requested_by integer NOT NULL REFERENCES users(id),
  claimed_by integer REFERENCES users(id),
  expires_at timestamptz NOT NULL,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS hse_release_letter_account_link_audit (
  id bigserial PRIMARY KEY,
  approver_id integer NOT NULL,
  actor_id integer NOT NULL,
  previous_user_id integer,
  linked_user_id integer,
  action text NOT NULL CHECK (action IN ('Linked','Unlinked')),
  created_at timestamptz NOT NULL DEFAULT now()
);
