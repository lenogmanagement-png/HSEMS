#!/usr/bin/env bash
set -euo pipefail
# Development setup only. Production gets the same package through replit.nix.
# Microsoft Core Fonts EULA: https://corefonts.sourceforge.net/eula.htm
# No database changes, source font binaries, or copies from Windows installs.
release_scripts_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
release_converter_store=$(nix-build "$release_scripts_dir/release-letter-converter.nix" --no-out-link)
nix-env -i "$release_converter_store"
bash "$release_scripts_dir/check-release-letter-converter.sh"
