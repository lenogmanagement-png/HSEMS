#!/usr/bin/env bash
set -euo pipefail
# Development setup for Replit. Nothing is deployed and no database is modified.
# Microsoft core fonts remain a local installation, never bundled in Git.
nix-env -iA nixpkgs.libreoffice
release_fonts_store=$(nix-build '<nixpkgs>' -A corefonts --arg config '{ allowUnfree = true; }' --no-out-link)
release_fonts_dir="${XDG_DATA_HOME:-$HOME/.local/share}/fonts/lenog-corefonts"
mkdir -p "$release_fonts_dir"
cp "$release_fonts_store"/share/fonts/truetype/times*.ttf "$release_fonts_dir/"
fc-cache -f
libreoffice --version
fc-match 'Times New Roman'
