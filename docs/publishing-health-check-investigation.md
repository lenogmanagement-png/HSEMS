# HSE MS publishing health-check investigation

## Status

Local health-route correction is tested. No publish, production SQL, production
data change, or workspace database write was performed. The latest failed
production revision's exact cause remains unverified: this session has no
connected Replit deployment telemetry tool, and its revision logs were requested
from the user. The previous live revision's successful responses would not
establish readiness of the failed revision. Do not approve another Publish solely
from this local result.

## Confirmed defect and correction

Production probes `/api/healthz`, as specified in
`artifacts/api-server/.replit-artifact/artifact.toml`. Previously this route ran
after cookie parsing and `attachUser`. With a session cookie, `attachUser` queried
PostgreSQL before the health handler could respond.

The production bundle reproduced a greater-than-one-second health timeout while
a separate transaction locked the synthetic sessions table. The root endpoint
continued responding. The correction mounts the existing public health router
before body parsing and session lookup, just like the root endpoint. Only the
existing health endpoint bypasses this middleware. Application route
authentication and authorization are unchanged.

This establishes a code defect, not that production probes included cookies or
that this defect caused the latest failed Promote. Those require revision logs.

## Startup and configuration findings

- Configured API build: `pnpm --filter @workspace/api-server run build`.
- Configured API run: `node --enable-source-maps artifacts/api-server/dist/index.mjs`
  from the repository root, with `PORT=8080` and `NODE_ENV=production`.
- API routing includes `/api`; its startup probe is `/api/healthz`.
- The frontend is a static Vite build at `artifacts/data-app/dist/public` with
  an index fallback. It is not a second production Node server.
- The integration test ran the same API Node command with a free test port to
  avoid interfering with the running development server. Actual listen-address
  logs confirmed a wildcard interface; IPv4 HTTP requests succeeded.
- `/` already preceded middleware. `/api/healthz` now does too. Both return 200
  without session lookup after successful startup.
- Required-schema migrations still finish before the listening socket opens.
  Connection problems, lock waits, schema incompatibility, missing triggers,
  or migration errors can prevent or delay startup. The database connection
  pool has no explicitly configured connection-acquisition timeout. Migration
  transactions set 30-second lock and 60-second statement timeouts; these are
  per statement, not a bound on total startup time. No change was made that
  reports readiness before schema/security validation.
- Startup logs now distinguish database validation beginning, validation
  succeeding, and listening, with elapsed time and actual bind address. These
  logs expose no environment-variable values or credentials.
- Database URL precedence remains `APP_DATABASE_URL`, then `DATABASE_URL`.
  The workspace has the fallback configured; deployed secret presence and
  connectivity cannot be inferred from workspace settings.
- SSO settings are read and discovery runs when sign-in is requested, not at
  process startup. Tests explicitly remove SSO credentials and still start.
  Production SSO values, redirect registration, and end-to-end SSO were not
  verified. No secrets were displayed or modified.
- No production configuration defect was established; deployment configuration
  was left unchanged.

## Audit trigger is a separate investigation

After initial successful synthetic startup, the test removed only the incident
audit trigger, leaving the migration ledger intact. The next production-bundle
start exited with status 1 and:

`Incident deletion audit immutability trigger is unavailable`

It never opened the port. This confirms the fail-closed mechanism, independently
of request-time health routing. It does not confirm the current production
trigger state.

`db/production-objects.sql` was reviewed against migration 009 and run twice only
against the temporary PostgreSQL 16 instance. Both executions succeeded and the
existing synthetic audit row was identical afterward. UPDATE, DELETE and
TRUNCATE remained rejected. Startup succeeded after repair. The script is
transactional, uses bounded lock/statement waits, and changes function/trigger
definitions rather than records. Replacing an unexpected production definition
still requires review; actual production schema compatibility is not verified.

See `production-audit-trigger-repair.md` for read-only checks, prerequisites and
manual execution instructions. No repair was added to startup or publishing.

## Files changed

- `artifacts/api-server/src/app.ts`: mount public health router before middleware.
- `artifacts/api-server/src/routes/index.ts`: remove its duplicate late mount.
- `artifacts/api-server/src/index.ts`: log startup stages, duration and binding.
- `artifacts/api-server/package.json`: add `test:production-startup` command.
- `artifacts/api-server/src/lib/production-startup.test.ts`: isolated production
  startup, critical route, health timeout, missing configuration and audit repair
  regression tests.
- `docs/production-audit-trigger-repair.md`: distinguish historical diagnosis
  from current evidence; document approval, preflight and synthetic validation.
- This investigation report.

`db/production-objects.sql`, migrations, authentication policies and deployment
configuration were not changed.

## Validation results

Passed `pnpm run typecheck` for the workspace and repeated API typechecking after
the final test additions. The real API build succeeded. The new regression first
reproduced the health timeout before the correction, then passed afterward.

The combined run passed all 46 tests:

```sh
pnpm --filter @workspace/api-server exec tsx --test \
  src/lib/production-startup.test.ts \
  src/lib/incident-deletion.test.ts \
  src/lib/manpower-certificates.test.ts \
  src/lib/ppe-evaluation.test.ts
```

Observed blocked-session health timings: `/` 1.9 ms; `/api/healthz` 1.4 ms,
both HTTP 200. Tests cover authenticated manpower, manpower-database, inspection,
incident and HIRARC risk reads, unauthenticated 401s, production preview-login
404, migration failure, audit protection, missing runtime configuration,
manpower certificate persistence, PPE historical interpretation and incident
rollback/history preservation. All database fixtures used newly initialized
temporary local clusters; no existing HSE database was targeted. This does not
constitute production-data validation or a full regression of every HSE module.

## Remaining production steps

1. Obtain the latest failed revision ID and its startup/Promote logs. Identify
   the first error and whether it reached database-ready or listening. Check
   the failed revision, not the serving previous version.
2. Verify deployed environment-variable presence without exposing values,
   effective run directory/command/port, bind address, and the probe's status
   and timing against that revision. Confirm database connectivity and schema
   read-only if startup fails before listening.
3. If the audit trigger is currently missing, review its production definitions
   and request explicit approval before running the prepared manual repair.
   Republish alone is not a trigger repair.
4. Resolve the error evidenced by those logs. Only then mark the application
   ready for the user to click Publish. Publishing itself remains a user action.

## Final readiness recheck

Decision: **READY TO PUBLISH: NO**, pending failed-revision evidence and read-only
production schema verification, rather than a remaining reproduced local failure.

The saved workspace fixes were rebuilt using
`NODE_ENV=production PORT=24452 BASE_PATH=/ pnpm run build`. Workspace typechecking
and API/frontend production builds passed. The generated API bundle mounts the
health router before session middleware, and all ten packaged migration SQL files
match their source contents. Bundle SHA-256:
`2f30bead15b1c6093b191edb7e2bb65b78867017b6d04732289845418f798558`.

The final combined run added incident-client, legacy/current checklist-reader
and synthetic Lenog integration authorization tests to the earlier four files:
**69 passed, zero failed**. The freshly rebuilt production bundle passed startup,
wildcard binding and missing-configuration tests. While synthetic session queries
were locked, `/` returned HTTP 200 in 6.1 ms and `/api/healthz` in 1.6 ms.
Converter checks, PDF conversion, embedded Times New Roman checks and private
signature asset checks also passed. Build sourcemap/chunk-size warnings and
converter Java/OpenCL warnings did not cause those commands to fail.

The latest accessible development workflow log records schema validation followed
by a successful bind to `0.0.0.0:8080` in 176 ms; an earlier development port
conflict was followed by that successful start. These are not failed production
revision logs. No Replit production log reader is connected in this session.

No production SQL, settings change or publish was performed. Authentication,
access-control code and audit validation were not weakened. The trigger repair
remains conditional on confirming its current absence in production, and requires
explicit approval. Its repeatability and record preservation were reverified only
in a new temporary database. Before publishing, the production schema diff also
needs review for destructive operations; this session cannot certify that diff.

Exact next user action: open the latest failed revision in Publishing logs and
provide its first startup error and revision ID, along with the read-only audit
preflight results from `production-audit-trigger-repair.md`. Do not execute the
repair or retry Publish solely on the strength of the local tests.
