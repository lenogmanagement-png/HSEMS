# PPE QR secret configuration — inspection and operator steps

**Update:** the development workflow and running backend now receive the public origin from `.replit`. The encryption key remains missing, and published settings remain unverified. See [current public-origin configuration](ppe-qr-public-origin-configuration.md). The inspection table below records the earlier secret-store/runtime check.

Checked 2026-11-27. No production activation, deployment, database changes, key rotation, or LENOG SSO changes were performed. No encryption-key value was printed, logged, or saved to source files.

## Current status

| Check | Result |
| --- | --- |
| Actual published application origin | `https://hse-management-system.replit.app` |
| Published HTTPS health | HTTP 200, application health response |
| Intended worker URL | `https://hse-management-system.replit.app/ppe/collection` |
| Published public PPE API | HTTP 401 `Not authenticated`; the published workflow is not ready |
| Public page implementation | Present in current source, before the staff authentication provider |
| Development backend | HTTP 200 through Preview's `/api/healthz` |
| Workspace Replit Secret `HSE_PUBLIC_APP_URL` | Missing, confirmed using the specific Secrets lookup with its output captured |
| Workspace backend environment `HSE_PUBLIC_APP_URL` | Missing |
| Workspace Replit Secret `PPE_QR_PII_KEY` | Missing, confirmed without displaying any secret value |
| Workspace backend environment `PPE_QR_PII_KEY` | Missing |
| Workspace encrypted PPE requests | Zero, confirmed by a read-only count |
| Workspace QR configuration | None; inactive |
| Published secrets and encrypted-record count | Not accessible through the available controls; cannot infer them from workspace settings |

The available `replit secrets` CLI supports `list`, `get`, and `exec`. It has **no write command**. No Replit secret-writing connector is available in this session. Therefore neither setting has been silently written to Replit Secrets, and runtime configuration remains incomplete. The workspace's empty request table does not establish that production has no encrypted records.

Development and publishing have separate configuration contexts. Check the published values explicitly; changing workspace Secrets alone is not proof that the running published backend has received them.

## 1. Set the origin

For development workspace settings:

1. Open the LENOG HSE MS project in Replit.
2. Select **Tools → Setup → Secrets**.
3. Search for `HSE_PUBLIC_APP_URL`. If an existing correct setting is found, preserve it.
4. Add or correct only this entry using **New Secret → Key / Value → Add Secret**. It may alternatively be stored as a non-sensitive configuration because the origin is public.

Exact setting:

```text
HSE_PUBLIC_APP_URL=https://hse-management-system.replit.app
```

Use **only the HTTPS origin**. Do not append `/ppe/collection`, another path, query parameters, or fragments. Do not use localhost or the temporary `.replit.dev` Preview hostname for production QR links.

For the published environment, open **Publishing → Adjust settings → Production app secrets** and inspect the same setting there. Save only the intended PPE entries; do not use bulk `.env`/JSON replacement, and do not change SSO credentials.

The origin is reachable, but the published public PPE API currently returns 401. Setting the origin alone will not repair that release. The new public route must be available in a separately reviewed/approved release before runtime URL verification can succeed. No publication is performed by these inspection steps.

## 2. Preserve or provision the encryption key

Perform these checks independently in each relevant environment:

1. Search Secrets for `PPE_QR_PII_KEY` without revealing or copying an existing value unnecessarily.
2. If a valid 64-character hexadecimal key exists, **keep it unchanged**. Ensure the backend receives that existing setting; do not generate a replacement to fix an environment propagation problem.
3. If the key is missing or invalid and existing encrypted requests might exist, stop and recover the original key from approved secrets storage/backups. Do not generate a new key over existing encrypted data.
4. Only when the key is confirmed absent and the **same target database** has no encrypted collection records may a new key be created. The local development count is zero; production's count remains unverified.

A database administrator can perform this read-only count against the actual target database without returning any personal data:

```sql
SELECT count(*) AS encrypted_collection_records
FROM hse_ppe_qr_requests
WHERE identity_encrypted IS NOT NULL OR phone_encrypted IS NOT NULL;
```

If the table is absent, first confirm the intended database/schema and release status. An error connecting or querying is not proof that the count is zero. Do not reset a database to make the query succeed.

### Generate without printing a key

Only after the prerequisites above are satisfied, use a trusted device and a private Replit browser session. This optional browser-console command generates 32 cryptographically random bytes, formats exactly 64 hexadecimal characters, and copies the value directly to the clipboard. It does not print or return the key to the console:

```js
void (async () => {
  const value = Array.from(
    crypto.getRandomValues(new Uint8Array(32)),
    byte => byte.toString(16).padStart(2, "0")
  ).join("");
  await navigator.clipboard.writeText(value);
})();
```

Run only this reviewed command in the browser's developer console on a trusted HTTPS page, after granting clipboard permission if required. If clipboard access fails, use your approved password/secrets manager's cryptographically secure generator instead; do not fall back to logging the value.

Then:

1. Return to **Tools → Setup → Secrets → New Secret**, or to **Publishing → Adjust settings → Production app secrets** for the selected production environment.
2. Enter the key name `PPE_QR_PII_KEY`.
3. Paste directly into the secret **Value** field and save. Do not paste the value into chat, source code, a shell command, a `.env` file, screenshots, or issue reports.
4. Clear the clipboard after storage. Keep a secure backup and use the same saved key across instances that access the same encrypted request records. Do not accidentally synchronize a newly generated development key over an existing production key.

No operational key was generated by this task because a supported secure write into Replit Secrets is unavailable. A fresh random test key was generated only inside an isolated test process; it was neither printed nor persisted as a project/deployment secret.

## 3. Make settings available at runtime without activation

After saving workspace settings, stop/start the existing development backend workflow so its process receives them. A restart without saving secrets cannot fix missing variables.

For production, saving settings does not establish that the current running release has picked them up. Any required release/restart is an operator action under the existing approval process. **Do not publish or activate production QR collection as part of this setup inspection.**

A server-side format check may print booleans only:

```js
const value = process.env.HSE_PUBLIC_APP_URL;
let originOnly = false;
try {
  const parsed = new URL(value);
  originOnly = parsed.protocol === "https:" &&
    parsed.origin === value &&
    !parsed.username && !parsed.password;
} catch {}
console.log({
  publicOriginConfigured: originOnly,
  piiKeyConfigured: /^[a-f0-9]{64}$/i.test(process.env.PPE_QR_PII_KEY || "")
});
```

Run this check in the intended **backend environment**, not browser JavaScript. Never print the environment, use an unrestricted `printenv`, or echo the key. Both checks must be true. Authenticated `GET /api/hse/ppe/qr/config` also returns missing-setting guidance without returning the key.

## 4. Verification and approval boundary

**Latest isolated run: 18/18 checks passed.** It used a new cryptographically random 32-byte key held only in the temporary test process.

Current isolated synthetic verification covers QR generation/view/PNG download/clipboard, the canonical public form on mobile emulation, request submission, encrypted request storage/decryption during handover, masking, unauthorized administration denial, and atomic exactly-once stock deduction after physical-handover confirmation. It does not configure the actual workspace or published release.

Operator acceptance after configuration and the separately approved release:

1. Confirm `/api/healthz` responds and the public PPE API reaches its designated route without an internal staff login.
2. Verify protected administration still returns 401/403 to unauthenticated workers.
3. Confirm the intended public page shows **LENOG PPE COLLECTION FORM**, not the login page or a generic SPA fallback.
4. Obtain production QR activation approval before clicking **Generate QR Code** or **Activate QR** on production. In this implementation, Generate both verifies the URL and activates collection; it is not a read-only preview action.
5. With approval, open **PPE Inventory → QR PPE COLLECTION**. Verify Generate, View, Download, Copy, and mobile scanning, and ensure the generated URL is exactly the canonical published worker URL.
6. Use approved synthetic data in development to verify Pending Collection, authenticated physical handover, issuance history, and stock deduction. Do not submit fake workers into production merely to test configuration.
7. Preserve existing keys and history. If any pre-existing encrypted record cannot decrypt, stop issuance and restore the original key; do not rotate it or overwrite the record.

Nothing in this process changes LENOG SSO or makes internal inventory administration public. QR generation remains operationally blocked until the settings and public release are ready; no failed check was bypassed.

## References

- [Replit Secrets documentation](https://docs.replit.com/core-concepts/project-editor/app-setup/secrets): Tools → Setup → Secrets; individual entry creation; published secrets under Publishing → Adjust settings → Production app secrets; avoid bulk replacement.
- [Replit Publishing documentation](https://docs.replit.com/learn/projects-and-artifacts/replit-deployments): the published application is a separate release from the Project Editor.
