# Training QR attendance configuration investigation

Rechecked 2026-11-24 during the attendance import work. No publication, production environment edit, authentication change or production data write was performed.

## Root cause and environment findings

`HSE_PUBLIC_APP_URL` is absent from the development process environment and the API workflow in `.replit`. The targeted command `replit secrets get HSE_PUBLIC_APP_URL` also returns `NotFound: requested secret does not exist`. QR generation intentionally fails closed when this value is absent. Disabling that guard or guessing an address would produce unusable attendance links.

Production settings are separate. The available CLI supports reading project secrets, not inspecting or editing published application configurations. **Production's value is unknown; it has not been established that the variable is missing in both environments.** No persistent environment setting was changed.

Verified published origin:

```text
https://hse-management-system.replit.app
```

Fresh anonymous checks on 2026-11-24:

| Check | Result |
| --- | --- |
| `/api/healthz` | HTTP 200, `{"status":"ok"}` |
| Public API with a deliberately invalid 64-zero training token | HTTP 404, `This attendance link is not valid.` |
| Mobile-sized Chromium browser opening `/training-attendance/<64-zero-token>` | Remains on the attendance route; displays invalid-link feedback without an administrator login |
| Page title | `HSE MS · Lenog` |
| Anonymous `/api/hse/training/permissions` | HTTP 401 |
| Published bundle `/assets/index-D0_xEuhH.js` | Contains Training public/staff route markers and Toolbox attendance |

This supersedes the 2026-11-23 finding that the published release lacked Training routes. The live frontend and backend now recognize the public Training attendance path. No valid production token was created or submitted: production records were not test fixtures.

## Exact manual Replit configuration

1. Open this project's **Project Editor → Tools → Setup → Secrets**.
2. Under **Configurations**, select **More** beside **New configuration**, then **New published app configuration**.
3. Inspect an existing entry first; add or update only:

   ```text
   HSE_PUBLIC_APP_URL=https://hse-management-system.replit.app
   ```

4. Save using **Add configuration** (or update the existing entry).
5. Also check **Publishing → Adjust settings → Production app secrets** for this same key. Avoid conflicting entries in secrets and configurations. Do not change SSO or database secrets.
6. Activation of the setting in production requires the normal operator-controlled publishing/restart workflow. This task does **not** authorize or perform publication. Include the attendance-import release and its automatic migration when a release is separately approved.
7. After activation, open a selected production training's attendance panel, generate its QR, explicitly open attendance, and check the link on a phone. Close attendance when finished. Use a separately approved acceptance session for any production submission.

These navigation steps follow [Replit's current Secrets and Configurations documentation](https://docs.replit.com/core-concepts/project-editor/app-setup/secrets).

Do not set development to the published origin just to remove the banner: a development session token may not exist in the production database. Development has no verified shareable public origin in this investigation, so its persistent setting remains unset. Replit Preview addresses remain rejected by the existing QR URL validator. Synthetic tests instead configure a reachable loopback frontend inside their isolated process and exercise the public form with mobile browser emulation. Loopback test addresses must never be distributed as production/mobile QR links.

## Verified local behavior

The attendance test suite uses synthetic sessions and a disposable PostgreSQL cluster. It verifies distinct stable session tokens; mobile public form loading/submission without staff login; session binding; normalized participant uniqueness; explicit authorized opening/closing; CSV export; and unchanged Toolbox QR behavior. The import extension additionally tests imports alongside QR submissions and verifies imported records in overview, analytics and main-dashboard totals.

The configuration guard remains in place. Public participant routes remain outside internal authentication; all administrative routes retain the existing LENOG account, approval and HSE access gates.
