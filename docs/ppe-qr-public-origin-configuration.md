# PPE QR public origin configuration

Verified 2026-11-27. The development public-origin setting is now configured. Encryption-key setup and published-environment activation remain operator actions.

## Configuration applied

Added this non-sensitive server environment setting to the development API workflow in `.replit`:

```text
HSE_PUBLIC_APP_URL=https://hse-management-system.replit.app
```

The value is the HTTPS origin only, without `/hse/ppe`, `/ppe/collection`, query parameters, or a Preview hostname. The backend was restarted and its running process was checked without exposing secret values. Development health through Preview's API proxy returns HTTP 200.

The public origin is stored as workflow configuration, not as a hardcoded encryption secret. The workspace Secrets entry for the origin can therefore remain absent: the running backend receives the setting from its API workflow configuration. This change does not configure the separately published application environment.

## Settings status

| Environment | Public application origin | Encryption key |
| --- | --- | --- |
| Development workflow/runtime | Configured and verified in the running backend | Missing; no key was overwritten or generated as an operational secret |
| Workspace Replit Secrets | Origin need not be duplicated because the workflow supplies it | Specific secret lookup confirms it is missing |
| Published environment | Cannot inspect or write using available controls; manual check required | Cannot inspect or write; preserve any existing key |

The Replit CLI available here supports secret names/read/child-process injection only. It provides no supported secret-writing command. The connected hosting tools do not manage this Replit deployment. No encryption key was placed in `.replit`, a source file, shell arguments, logs, or this report.

Read-only inspection found zero PPE collection requests and zero encrypted request records in the **development** database. QR configuration remains absent/inactive. Production's encrypted-record count is unknown; development's zero count is not permission to replace a production key.

## Public route verification

The existing implementation uses:

```text
https://hse-management-system.replit.app/ppe/collection
```

The source routes the worker page before the staff authentication provider and exposes only the designated collection APIs without staff login. Internal `/hse/ppe` administration remains protected. No routing or SSO changes were made in this configuration task.

The published HTTPS health endpoint returned HTTP 200, confirming the origin is reachable. Its public PPE API returned HTTP 401 `Not authenticated`. An anonymous mobile-browser check of `/ppe/collection` redirected to `/login` and did not display the worker-form heading. The published worker form is **not verified functional**; the reviewed public-route implementation still needs to be available in the approved published release. Workers must not be sent to `/hse/ppe` as a workaround. The URL verifier has not been weakened to accept the unavailable public workflow.

## QR and security tests

The existing isolated QR/client suite passed **18/18 checks** using synthetic records and a fresh temporary random encryption key. It verified generation, viewing, PNG download, clipboard contents, canonical public-page access on mobile emulation, saved pending requests, administrator visibility, encrypted request storage/decryption during handover, rejected unauthorized administration, and exactly-once stock deduction after authorized physical handover.

This is development test evidence, not a claim that the workspace's missing secret or production configuration has been completed. Actual generation against the published origin still requires the encryption secret and the deployed public workflow. No production QR was generated or activated, no fake worker was submitted to production, and no existing inventory or encrypted record was changed.

Command:

```sh
pnpm --filter @workspace/api-server run test:ppe-qr
```

## Manual Replit steps

1. Open **Tools → Setup → Secrets** in the project. Search for `PPE_QR_PII_KEY`.
2. Preserve any existing valid key. If it is missing from the target environment, first check whether that environment's actual PPE database contains encrypted requests. If records exist, recover the original key rather than generating a replacement. Production's status cannot be established from the empty development database.
3. Only when a new key is safe, use the [non-printing generation and storage procedure](ppe-qr-secret-setup.md#generate-without-printing-a-key) to create 32 cryptographically random bytes encoded as exactly 64 hexadecimal characters. Store the result using **New Secret → Key: PPE_QR_PII_KEY → Value → Add Secret**. Do not paste the value into chat, source, logs, terminal command arguments, or this report.
4. Restart the development API workflow after adding the secret. The origin is already set in its workflow configuration.
5. Independently inspect **Publishing → Adjust settings → Production app secrets**. Set/check `HSE_PUBLIC_APP_URL` against the exact origin above, without a path. Preserve an existing production `PPE_QR_PII_KEY`; do not synchronize a new development key over it. Changing development workflow configuration does not set published secrets.
6. Keep publication and activation under the existing approval process. This task does not publish, deploy, or approve activation. **Generate QR Code currently activates collection**, so do not click it on production without approval. An approved release must expose the public collection workflow before generation's public URL verification can succeed.

[Replit's Secrets documentation](https://docs.replit.com/core-concepts/project-editor/app-setup/secrets) documents the development Secrets panel and the separate Production app secrets settings. The detailed [secret setup guide](ppe-qr-secret-setup.md) includes key-preservation checks and a non-printing generator.

## Files changed

- `.replit`: persistent development API public-origin configuration.
- `docs/ppe-qr-public-origin-configuration.md`: this status report and remaining setup steps.
- `docs/ppe-qr-secret-setup.md`: current development-origin status note.
