#!/usr/bin/env bash
set -euo pipefail
# These wrappers share an immutable Fontconfig file and Nix font dependencies.
# Never rely on workspace .local fonts, cached fc-match results, or substitutes.
lenog-release-libreoffice --version
lenog-release-pdftotext -v
for release_font_style in Regular Bold Italic 'Bold Italic'; do
  case "$release_font_style" in
    Regular) release_expected_face=TimesNewRomanPSMT ;;
    Bold) release_expected_face=TimesNewRomanPS-BoldMT ;;
    Italic) release_expected_face=TimesNewRomanPS-ItalicMT ;;
    'Bold Italic') release_expected_face=TimesNewRomanPS-BoldItalicMT ;;
  esac
  release_font_face=$("${RELEASE_LETTER_FC_MATCH_BIN:-lenog-release-fc-match}" \
    -f '%{postscriptname}' "Times New Roman:style=$release_font_style")
  if [[ "$release_font_face" != "$release_expected_face" ]]; then
    echo "Release Letter build blocked: original Times New Roman ($release_font_style) is unavailable." >&2
    exit 1
  fi
done
echo 'Release Letter converter and Times New Roman checks passed.'
bash "$(dirname -- "${BASH_SOURCE[0]}")/smoke-test-release-letter-converter.sh"
