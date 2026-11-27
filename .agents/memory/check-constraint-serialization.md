---
name: Publish CHECK constraint serialization
description: A CASE-based constraint was valid in PostgreSQL but serialized as a nested CHECK during Publish
---

Distinguish a valid database CHECK expression from the SQL emitted by the Publish schema serializer.

**Why:** A production-fork validation failed because a valid development constraint using CASE was emitted as `CHECK (CHECK (...))`. A fresh schema diff reproduced the malformed SQL, while PostgreSQL catalog reads showed that the development constraint itself was valid and validated. An equivalent Boolean expression eliminated the nested wrapper in the regenerated diff, and that exact emitted CREATE statement passed local PostgreSQL validation.

**How to apply:** Inspect both `pg_get_constraintdef` and `pg_get_expr`, and recompute the actual Publish diff before blaming source SQL. A logically equivalent parenthesized Boolean expression can avoid this serialization form; establish equivalence, obtain approval for replacing a development constraint, and verify the newly generated diff afterward. Do not delete validation rules, edit applied migrations, or add production/startup DDL as a workaround.
