# Live HSE MS SSO outage: 2026-11-18

## Live evidence and limits

Recovery is not verified. No production changes were made.

- GET `https://hse-management-system.replit.app/api/auth/sso/start` returned
  HTTP 503 at 02:21:19 UTC after 8.78 seconds, body `Service Unavailable`.
  Trace: `931de683c603fdc030523386081e55d4`.
- Requests to `/`, `/api/healthz` and `/api/auth/sso/config` returned HTTP 500,
  all with the same generic HTML server-error page rather than app JSON.
- SSO start recheck at 02:23:51 UTC returned the same generic HTTP 500 page,
  trace `95afa0b211ed1b68d32d5050c1c5f10c`.
- These requests sent no session cookie and did not follow redirects or log in.

The failure affects more than SSO. A deployment/startup/routing problem is a
working hypothesis, not an established root cause. No server-side exception or
stack trace is exposed by these responses. Current tools have no authenticated
Replit deployment-status, revision-history, production-log or production-database
reader. No connected document session provides those tools. The actual serving
revision, its health, deployed secret presence, database target and earliest
exception remain UNVERIFIED. Logs were requested for the times/traces above.
The public status endpoint returned no unresolved incident but an old update
timestamp; this does not rule out an app-specific or platform incident.

## Request path review

The workspace's public SSO start route runs after `attachUser`. Without a session
cookie, `attachUser` does not query sessions. With a cookie, database lookup can
fail before the route. The route reads SSO settings, performs OIDC discovery,
creates state/nonce/PKCE and a secure flow cookie, and redirects to the issuer.
It does not query the audit table or invoke its trigger. Missing settings return
404; discovery failures are handled with a redirect to the login error page.

Startup is separate: required-schema validation completes before listening.
If migration 009 is recorded but its audit trigger is missing, startup exits.
This is a tested mechanism, not confirmation of the live outage's cause.
Do not execute the prepared audit repair without production evidence and explicit
approval. A SQL trigger repair will not fix unrelated platform/configuration
failures.

## Development validation

No authentication implementation was changed for this outage investigation.
Added `src/lib/sso-auth.test.ts` and the API package's `test:sso` command.
The new test uses a separate temporary PostgreSQL instance and a loopback
synthetic OIDC provider, with both database URLs and all OIDC credentials
overridden before app import. No real accounts, credentials or portal are used.

Four tests passed, including the parent test:

- SSO start responds 302 with correct issuer/redirect, state, nonce, S256 PKCE
  and Secure/HttpOnly/SameSite=Lax flow cookie.
- Absent flow and invalid state are rejected without issuing a session.
- A valid authorization-code callback verifies PKCE/client authentication at the
  synthetic provider, links an existing synthetic user, creates a secure session
  bounded to 24 hours, and preserves role and module access.
- Anonymous authentication/HSE reads return 401; root and API health return 200.

Production-mode workspace typechecking and API/frontend builds passed. Existing
source-map/chunk-size warnings did not fail the build. Production-startup tests
also passed all five tests against the newly built API bundle, with `/` and
`/api/healthz` returning 200 in 2.4 ms and 2.0 ms during a blocked-session query.
None of these establishes
that the live LENOG flow works or that production prerequisites are satisfied.

## Recovery decision and approval boundary

1. **A — application-only rollback:** first recovery candidate if deployment
   history identifies the exact last revision with working health and LENOG SSO,
   and the platform offers a restore/redeploy that preserves the database.
   No such revision ID or rollback capability has been verified here. Record the
   current and candidate revision IDs and unchanged production DB target before
   approval. Restoring old code cannot repair a changed database or credentials.
2. **D — configuration correction:** prefer a targeted correction instead if
   logs establish a missing/invalid production variable or routing setting.
   Workspace secret presence is not evidence of production correctness.
3. **C — database repair:** only if logs/read-only metadata establish the exact
   database prerequisite. Review the prepared transaction and request separate
   approval. It may take locks; do not reset data, overwrite from development,
   change migration history or disable safeguards.
4. **B — publish an SSO code fix:** no outage-causing SSO implementation defect
   has been demonstrated, so this option has no evidence-based patch to publish.

This is a conditional recovery order, not a claim of measured recovery time or
verified rollback safety. No production action is cleared yet.

Exact next action: in Replit Publishing, obtain the currently serving revision,
latest failed revision, and first runtime/startup error around the request traces
above. Identify the last revision with verified working SSO and confirm the
available application-only restore procedure. If an old healthy revision is
available and compatible with the unchanged database/configuration, request
explicit approval for that specific application revision restore. If it reports
the same schema/configuration failure, stop retrying rollback and approve only
the repair indicated by that evidence.

After any approved recovery, require live `/api/healthz` HTTP 200, SSO start 302
to the expected LENOG issuer, a real successful callback/login with correct HSE
permissions, and anonymous access still denied before declaring recovery.
Never select a database restore/reset or development-data overwrite as part of
application rollback. Retain the previous application revision for reversal;
application rollback does not reverse database mutations.
