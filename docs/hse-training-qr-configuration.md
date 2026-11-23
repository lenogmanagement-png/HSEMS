# Training QR attendance configuration investigation

Checked 2026-11-23. **Configuration remains pending manual Replit action and an approved release of the Training QR feature.** No publication, environment edits, production authentication changes, or production record writes were performed. This investigation only adds this report; the existing QR implementation is unchanged.

## Findings

Verified published HSE MS origin:

```text
https://hse-management-system.replit.app
```

The repository identifies this origin in earlier deployment investigations. Fresh anonymous HTTPS requests verified the live application, rather than relying only on those references:

| Read-only check                                                          | Result                                                                                                               |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Homepage, mobile user agent                                              | HTTP 200, title `HSE MS · Lenog`, no cross-domain redirect                                                           |
| `/api/healthz`                                                           | HTTP 200, `{"status":"ok"}`                                                                                          |
| `/training-attendance/` followed by a deliberately invalid 64-zero token | Serves app HTML; mobile browser then redirects to `/login`                                                           |
| `/api/public/training/` followed by that invalid token                   | HTTP 401, `Not authenticated`                                                                                        |
| `/api/hse/training/permissions` without a staff session                  | HTTP 401, as expected for an internal endpoint                                                                       |
| Currently referenced frontend bundle `/assets/index-D3-Ra6m-.js`         | No `training-attendance`, `/public/training/`, or `/hse/training/` markers; existing `toolbox-attendance` is present |

The published version appears to predate the local Training module and its public attendance routes. An invalid token in the local Training QR implementation returns an invalid-link response through the public route; it does not send a participant to internal login. Therefore setting an environment variable alone cannot make the currently published application accept Training attendance. No production authentication bypass or relaxation is proposed.

The domain is a publicly reachable HTTPS application origin and is accepted by the existing URL validator. It is the correct intended base value once the Training QR release is deployed, but **it is not currently an operational Training attendance destination**.

`HSE_PUBLIC_APP_URL` is missing from the development task environment and running development API processes. A targeted `replit secrets get HSE_PUBLIC_APP_URL` also returned `NotFound: requested secret does not exist`. No other secret values were requested or printed. Production configuration is separate and could not be inspected through the available tools; its value must be checked in Publishing.

`REPLIT_DOMAINS` and `REPLIT_DEV_DOMAIN` identify a `.replit.dev` development Preview address. It was not used as a QR origin. The current CLI offers secret read operations, not a configuration writer or production deployment settings editor. No persistent production environment-management tool is available in this session. A shell-local export would not safely configure the deployed application.

## Exact manual Replit configuration

The URL is non-sensitive, so use Replit's environment-specific Configurations section:

1. Open the HSE MS project in the **Project Editor**.
2. Select **Tools → Secrets** under **Setup**.
3. In **Configurations**, select **More** beside **New configuration**.
4. Select **New published app configuration**.
5. Add only this key/value:

   ```text
   Key:   HSE_PUBLIC_APP_URL
   Value: https://hse-management-system.replit.app
   ```

6. Select **Add configuration**. If the key already exists for the published environment, edit that entry instead of creating a duplicate. Leave unrelated values unchanged.
7. Also inspect **Tools → Publishing → Adjust settings → Production app secrets** for an existing secret with this same key. If the deployment already defines it there, update that single existing entry and avoid conflicting configuration/secret entries.
8. Do not select **Publish/Republish** as part of this configuration investigation. Replit applies deployment settings to a published snapshot through its publishing workflow; saving/preparing the setting does not prove the current live process has adopted it. Activation needs a separately authorized release containing the existing Training QR frontend and public backend routes.

Official navigation references, checked during the investigation:

- [Replit Secrets: configurations and production secrets](https://docs.replit.com/core-concepts/project-editor/app-setup/secrets)
- [Replit Publishing: Adjust settings and deployment settings](https://docs.replit.com/features/publishing/overview)

To remove the banner in the development app later, a testing configuration must separately provide `HSE_PUBLIC_APP_URL` and the API workflow must restart. Do not point development-generated participant QR codes at the published origin until the corresponding Training sessions and public routes exist in that published environment. A development session token from a different database is not valid on production. Local synthetic browser tests use explicit localhost addresses only within their isolated test process.

## QR attendance verification

Fresh command:

```sh
LOG_LEVEL=error pnpm --filter @workspace/api-server run test:training:attendance
```

**14 tests passed; zero failures and zero skips.** The suite uses synthetic participants/sessions and a disposable PostgreSQL cluster; neither development nor production training records are test fixtures.

Verified existing behavior:

- Different sessions generate different unguessable 256-bit registration tokens; regenerating a session's QR retains its stable link.
- QR links resolve to `/training-attendance/<session-token>`.
- Participant page and submit API work without an internal administrator account or staff session.
- Submitted attendance is linked to the token's correct session.
- Concurrent/repeated submissions for one identity/session create one attendance row; a different session accepts the same participant.
- Authorized staff can open and close registration; closing and cancelling immediately block further submissions.
- Staff-only controls and exports enforce existing access rules.
- Mobile Android/iPhone-sized Chromium emulation supports the public form, submission, closed state, QR PNG download, and staff polling.
- Existing Toolbox QR API and shared mobile components remain operational.
- The verified published origin passes the existing URL generator in a subprocess-scoped test. This does not configure any persistent environment.

**Live acceptance is still pending.** The published mobile attendance path currently redirects to internal login. There was no live participant submission, no real training token creation, and no production database write. Physical QR scans and native iOS Safari testing remain acceptance checks after the separately approved release and environment configuration.
