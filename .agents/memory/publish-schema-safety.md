---
name: Publish schema safety
description: Why publish-time schema reconciliation can invalidate startup migration history
---

For Replit-managed databases, reconcile required schema in development before publishing; do not add production repair DDL to application startup.

**Why:** Publishing can remove objects that exist only in production because it compares actual development and production schemas. Previously recorded startup migrations remain marked applied even after their objects are removed, so startup validation can fail despite a successful compilation.

**How to apply:** Inspect the publish schema diff and both databases read-only. Verify required objects independently of migration history. Obtain approval before development schema writes, as required by the project instructions. Preserve audit data and do not treat re-creating a missing table as recovery of its previous rows.
