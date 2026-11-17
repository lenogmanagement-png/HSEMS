---
name: Converter runtime verification
description: Distinguishing the configured Nix package set from installed converter dependencies
---

Verify the resolved converter wrapper and interpreter, not just the configured Nix channel, when diagnosing native converter failures.

**Why:** This environment retained converter wrappers backed by an obsolete shell even after the project selected a newer channel. The shell itself crashed on a trivial command, independently of document input. Rebuilding and replacing the converter closure against the selected package set resolved the crash.

**How to apply:** Compare installed executable resolution with the evaluated dependency closure before blaming document content or changing PDF generation. Verify real conversion and embedded font faces after dependency changes; a successful version command alone does not prove document export works. Never bypass the required original-font checks to make publishing pass.
