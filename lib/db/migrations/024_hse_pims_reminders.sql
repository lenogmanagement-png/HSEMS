ALTER TABLE hse_manpower ADD COLUMN IF NOT EXISTS pims_expiry_date date;

CREATE TABLE IF NOT EXISTS hse_pims_reminder_settings (
  id integer PRIMARY KEY CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS hse_pims_reminder_recipients (
  id serial PRIMARY KEY,
  name text NOT NULL,
  phone text NOT NULL UNIQUE,
  wants_whatsapp boolean NOT NULL DEFAULT false,
  whatsapp_opted_in_at timestamptz
);

-- Keep snapshots so later employee and recipient edits do not rewrite history.
CREATE TABLE IF NOT EXISTS hse_pims_reminder_history (
  id serial PRIMARY KEY,
  manpower_id integer NOT NULL,
  employee_name text NOT NULL,
  expiry_date date NOT NULL,
  recipient_id integer NOT NULL REFERENCES hse_pims_reminder_recipients(id),
  recipient_name text NOT NULL,
  recipient_phone text NOT NULL,
  milestone integer NOT NULL CHECK (milestone IN (30, 14, 7, 0)),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'successful', 'failed')),
  provider_message_id text UNIQUE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (manpower_id, expiry_date, recipient_id, milestone)
);
