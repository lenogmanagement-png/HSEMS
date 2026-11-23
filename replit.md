# HSE Management System

Lenog's HSE MS (safety reporting, manpower, PPE, inspections, toolbox meetings, risk register) split out of the Operation Department system (ODOS). Full details, setup and data import steps are in `README.md`.

## Run & Operate

- **Project** workflow runs both: web app `artifacts/data-app` (port 24452) and API `artifacts/api-server` (port 8080, `/api`)
- `pnpm run typecheck` — full typecheck
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/db run push` — create/update tables (needs user approval first)
- DB env: `APP_DATABASE_URL` if set, otherwise Replit's `DATABASE_URL`
- Sign-in secrets: `SSO_ISSUER`, `SSO_CLIENT_ID`, `SSO_CLIENT_SECRET`, `SSO_REDIRECT_URI`, optional `SSO_PORTAL_URL` — nobody can sign in until set
- Lenog data connection (server to server) reuses those same secrets — no extra env vars. Outgoing check: Users page → Settings → Lenog Data Connection. Incoming endpoint: `GET /api/lenog-integration/v1/status`

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- Web: React + Vite; API: Express 5 (esbuild bundle)
- DB: PostgreSQL + Drizzle ORM (`lib/db/src/schema`, 26 files)

## Architecture decisions

- Not linked to ODOS: separate copies of the data, no live sync
- `contracts` is a read-only snapshot of ODOS contracts (re-import to refresh)
- HSE Training uses local session and QR/manual attendance records, with read-only analytics and dashboard performance; it does not synchronize ODOS Training & Competency. `employee_id` on HSE manpower, manpower database and PPE issuance is a plain integer with no foreign key
- Public `/toolbox-attendance/:token` page is mounted before sign-in on web and API
- Public `/training-attendance/:token` and `/api/public/training/:token` routes are also mounted before staff authentication; published QR links require `HSE_PUBLIC_APP_URL` and the Training release. See `docs/hse-training-qr-configuration.md`.

## User preferences

- Ask the user before: db push, setting secrets, data import, adding Object Storage, publishing
- No personal data, connection strings or passwords in chat or cross-session messages

## Gotchas

- No post-merge step runs a db push — tables are only created when the user approves
- Data import (`scripts/import-hse-data.sh`) needs `hse-data.dump` + `hse-contracts.csv` from ODOS and must target the published production database; both files carry NRIC numbers — never commit them
- Uploads are on-disk files under `artifacts/api-server/uploads-*`, lost on autoscale redeploy until moved to App Storage
- QR codes printed from ODOS still record attendance in ODOS
- The Lenog data connection stays `400 unauthorized_client` until a Lenog superadmin ticks it for HSEMS in Lenog → Systems → Edit → Data connection; that error means the credentials were *accepted*
- `PREVIEW_OPEN_ACCESS=true` gives a no-login guest in development only; never active when `NODE_ENV=production`
