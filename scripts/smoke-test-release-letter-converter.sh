#!/usr/bin/env bash
set -euo pipefail

# Exercise the same isolated profile and PDF export used by Release Letters.
# The input contains synthetic text only; no database or private templates.
release_test_dir=$(mktemp -d)
trap 'rm -rf -- "$release_test_dir"' EXIT
cat > "$release_test_dir/converter-check.fodt" <<'FODT'
<?xml version="1.0" encoding="UTF-8"?>
<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
 xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
 xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
 xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"
 office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.text">
 <office:font-face-decls>
  <style:font-face style:name="Times New Roman" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" svg:font-family="'Times New Roman'"/>
 </office:font-face-decls>
 <office:styles>
  <style:default-style style:family="paragraph"><style:text-properties style:font-name="Times New Roman" fo:font-size="12pt"/></style:default-style>
  <style:style style:name="Bold" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>
  <style:style style:name="Italic" style:family="text"><style:text-properties fo:font-style="italic"/></style:style>
  <style:style style:name="BoldItalic" style:family="text"><style:text-properties fo:font-weight="bold" fo:font-style="italic"/></style:style>
 </office:styles>
 <office:body><office:text>
  <text:p>CONVERTER CHECK REGULAR</text:p>
  <text:p><text:span text:style-name="Bold">CONVERTER CHECK BOLD</text:span></text:p>
  <text:p><text:span text:style-name="Italic">CONVERTER CHECK ITALIC</text:span></text:p>
  <text:p><text:span text:style-name="BoldItalic">CONVERTER CHECK BOLD ITALIC</text:span></text:p>
 </office:text></office:body>
</office:document>
FODT

timeout 60 lenog-release-libreoffice \
  "-env:UserInstallation=file://$release_test_dir/profile" \
  --headless --convert-to pdf:writer_pdf_Export \
  --outdir "$release_test_dir" "$release_test_dir/converter-check.fodt"
test -s "$release_test_dir/converter-check.pdf"
lenog-release-pdftotext "$release_test_dir/converter-check.pdf" "$release_test_dir/text.txt"
for style in REGULAR BOLD ITALIC 'BOLD ITALIC'; do
  grep -Fxq "CONVERTER CHECK $style" "$release_test_dir/text.txt"
done
lenog-release-pdffonts "$release_test_dir/converter-check.pdf" > "$release_test_dir/fonts.txt"
for face in TimesNewRomanPSMT TimesNewRomanPS-BoldMT TimesNewRomanPS-ItalicMT TimesNewRomanPS-BoldItalicMT; do
  if ! grep -Eq "(^|[+])${face}[[:space:]]+TrueType[[:space:]]+[^[:space:]]+[[:space:]]+yes" "$release_test_dir/fonts.txt"; then
    echo "Release Letter build blocked: PDF did not embed $face." >&2
    cat "$release_test_dir/fonts.txt" >&2
    exit 1
  fi
done
echo 'Release Letter PDF conversion and all four embedded Times New Roman faces passed.'
