# Lenog HSE MS

The HSE Management System module, split out of the Operation Department system
(ODOS) into its own project. Same stack: pnpm workspace, Express 5 API, React +
Vite front end, Drizzle ORM on PostgreSQL. It is **not linked** to ODOS — the
two hold separate copies of their data.

## What's in it

- **HSE MS:** Dashboard; HSE Admin (PPE Management, Manpower Entry Monitoring,
  Manpower Database, Safe Manhours, External Project Register, Location
  Register); Site Reporting (Monthly Activity Schedule, Toolbox Meeting,
  Scheduled Waste, Awareness Program Summary, UAUC, Incident Register, Site
  Reporting Register incl. PPE/site inspections, BOC); Risk Assessment (Risk
  Register, HIRARC, JHSA); Open Action Items.
- **Public toolbox attendance page** (`/toolbox-attendance/:token`) opened from a
  meeting's QR code — no sign-in, gated by the meeting's token. QR codes printed
  from ODOS still point at ODOS.
- **Admin:** Users (roles and module access), for super admins.
- **Sign-in:** only through Lenog (OpenID Connect). No passwords.

Not included (stays in ODOS): Training & Competency. There are no employee or
HRMS records here: `employee_id` on HSE manpower, manpower database and PPE
issuance is kept only as the ODOS id, with no foreign key.

**Contracts** are a read-only snapshot of ODOS's `contracts` table (only the
columns HSE reads), used by the contract pickers, Safe Manhours and Inspection
Schedule. They are managed in ODOS; re-run the import to refresh them.

## First-time setup

1. **Database:** add Replit's built-in PostgreSQL. Replit sets `DATABASE_URL`.
   Don't point it at an external database. Note the published app gets its own
   production database — the data import must target that one.
2. `pnpm install`
3. Create the tables: `pnpm --filter @workspace/db run push`
4. **Lenog sign-in:** register this project in *published* Lenog's Superadmin
   Portal (redirect URI `https://<this app's domain>/api/auth/sso/callback`),
   then set Secrets `SSO_ISSUER`, `SSO_CLIENT_ID`, `SSO_CLIENT_SECRET`,
   `SSO_REDIRECT_URI`, optionally `SSO_PORTAL_URL`. Nobody can sign in until set.
5. Run the **Project** workflow (web on 24452, API on 8080).

**Uploads:** photos and attachments (PPE, site inspections, toolbox, scheduled
waste) are saved as files under `artifacts/api-server/uploads-*`. A published
autoscale app can lose these on redeploy — move them to Replit App Storage
before relying on them in production.

## Importing data from ODOS

Tables are listed in `scripts/hse-tables.txt` (login sessions excluded;
contracts come separately as CSV). The files carry NRIC numbers: never commit
them, never send them through chat, delete them once the import is verified.

**1. Export — run in the ODOS project** (read-only on the source; copy
`scripts/hse-tables.txt` there first):

```bash
pg_dump "$SOURCE_DATABASE_URL" -Fc --no-owner --no-acl \
  $(sed 's/^/-t public./' hse-tables.txt) -f hse-data.dump

psql "$SOURCE_DATABASE_URL" -c "\copy (select id, parent_contract_id, ctr_number, description, client, plant, contract_start_date, contract_end_date, cancelled from contracts) to 'hse-contracts.csv' csv header"
```

Note each table's row count so you can compare after import.

**2. Upload both files here, then import:**

```bash
scripts/import-hse-data.sh hse-data.dump hse-contracts.csv
```

It refuses to run if the tables already hold data (`--replace` overwrites a
previous test import in *this* project's database only). ODOS foreign keys to
tables HSEMS doesn't have are skipped; the schema push recreates HSEMS's own.
Afterwards it prints row counts — compare, then delete both files.

## Access rules (unchanged from ODOS)

- `super_admin` sees everything, including Users.
- HSE access: `hse_super_admin`, an `hse` module grant, or a Lenog-company user
  in the Operation department. `moduleAccess = null` means full access.
- Only `super_admin` / `hse_super_admin` may delete HSE records outright.
