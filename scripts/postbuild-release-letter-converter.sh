#!/usr/bin/env bash
set -euo pipefail
release_scripts_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
bash "$release_scripts_dir/check-release-letter-converter.sh"
node "$release_scripts_dir/check-release-letter-signatures.mjs"
# Preserve the existing deployment cleanup after dependency verification.
pnpm store prune
