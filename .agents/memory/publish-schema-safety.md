---
name: Publish schema safety
description: Why publish-time schema reconciliation can invalidate startup migration history
---

For Replit-managed databases, reconcile required schema in development before publishing; do not add production repair DDL to application startup.

**Why:** Publishing can remove objects that exist only in production because it compares actual development and production schemas. Previously recorded startup migrations remain marked applied even after their objects are removed, so startup validation can fail despite a successful compilation.

**How to apply:** Inspect the publish schema diff and both databases read-only. Verify required objects independently of migration history. Obtain approval before development schema writes, as required by the project instructions. Preserve audit data and do not treat re-creating a missing table as recovery of its previous rows.

Do not consider a recreated audit table fully repaired until its protective triggers have been verified separately.

**Why:** A later publish restored the audit table and incident columns, but did not restore its immutability trigger even though its trigger function and recorded migration remained. The application's required-schema check still prevented startup.

**How to apply:** Check table constraints, trigger existence and enabled state, and the expected function after table recreation. An additive table/column diff and matching migration checksums alone do not establish readiness. Do not remove audit safeguards or add production startup repair DDL to bypass the failure.

For approved manual console repairs, verify the result separately rather than relying on the console completion message.

**Why:** The user reported that a selected multi-statement batch did not appear to execute. A single-statement repair submitted manually from the saved file subsequently completed, and the user confirmed the separate production readiness query returned TRUE. The original non-execution cause was not established.

**How to apply:** If batch execution is uncertain, use an explicitly approved atomic single-statement equivalent and a separate read-only check. Do not infer that the console cannot run batches, or that trigger readiness proves a publishing failure or HTTP 500 is resolved.

Treat a migration checksum mismatch separately from missing schema objects.

**Why:** A development startup failure occurred even though the affected training table and its constraints existed. Comparing the complete affected schema against a synthetic reference exposed a changed default expression; restoring that expression reproduced the recorded file checksum exactly, without changing database history.

**How to apply:** Prefer recovering the original migration contents. Catalog expressions can help reconstruct a candidate, but verify its exact checksum against the recorded value before treating it as the applied file. Keep the declarative schema aligned with the recovered baseline. Do not bypass checksum enforcement or overwrite recorded hashes merely to get startup working; any bookkeeping reconciliation needs an explicit, reviewed basis and authorization.
