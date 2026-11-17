{ pkgs ? import <nixpkgs> {} }:
let
  # Use the maintained stable converter from the project's stable-25_05 channel.
  # Refuse older package sets rather than silently reusing the obsolete runtime.
  libreoffice = pkgs.libreoffice-still;
  # Permit only the original Microsoft Core Fonts package, under its EULA.
  # Install through Nix; never copy Windows fonts or commit extracted binaries.
  fontPkgs = import pkgs.path {
    inherit (pkgs.stdenv.hostPlatform) system;
    config.allowUnfreePredicate = pkg: pkgs.lib.getName pkg == "corefonts";
  };
  # A private search list excludes ~/.local and user Fontconfig aliases. Both
  # validation and conversion must work from deployment dependencies alone.
  fontConfig = pkgs.writeText "lenog-release-fonts.conf" ''
    <?xml version="1.0"?>
    <!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
    <fontconfig>
      <dir>${fontPkgs.corefonts}/share/fonts</dir>
      <dir>${pkgs.liberation_ttf}/share/fonts</dir>
      <cachedir prefix="xdg">fontconfig/lenog-release</cachedir>
    </fontconfig>
  '';
  withFonts = name: executable: pkgs.writeShellScriptBin name ''
    export FONTCONFIG_FILE=${fontConfig}
    ${if name == "lenog-release-libreoffice" then ''
      export SAL_USE_VCLPLUGIN=svp
      exec "''${LIBREOFFICE_BIN:-${executable}}" "$@"
    '' else ''
      exec ${executable} "$@"
    ''}
  '';
in assert pkgs.lib.assertMsg
  (pkgs.lib.versionAtLeast (pkgs.lib.getVersion libreoffice) "24.8")
  "Release Letter conversion requires LibreOffice 24.8 or newer; use the project's stable-25_05 Nix channel.";
pkgs.symlinkJoin {
  name = "lenog-release-letter-converter-${pkgs.lib.getVersion libreoffice}";
  paths = [
    (withFonts "lenog-release-libreoffice" "${libreoffice}/bin/libreoffice")
    (withFonts "lenog-release-pdftotext" "${pkgs.poppler_utils}/bin/pdftotext")
    (withFonts "lenog-release-pdffonts" "${pkgs.poppler_utils}/bin/pdffonts")
    (withFonts "lenog-release-fc-match" "${pkgs.fontconfig}/bin/fc-match")
  ];
}
