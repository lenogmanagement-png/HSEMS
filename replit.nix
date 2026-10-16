{ pkgs }: {
  deps = [
    pkgs.libreoffice
    pkgs.liberation_ttf
    (import ./scripts/release-letter-converter.nix { inherit pkgs; })
  ];
}
