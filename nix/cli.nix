# The `garden` command-line tool as a Nix package.
#
# Cargo.lock pins the dependencies. Only the `garden-cli` crate is built,
# so the desktop app's libraries are not needed. OpenSSL still is, on
# Linux: the domain crate can fetch media from the web, and the command
# links what that uses.
{
  lib,
  stdenv,
  rustPlatform,
  pkg-config,
  openssl,
}:

rustPlatform.buildRustPackage {
  pname = "garden-cli";
  version = "0.1.0";

  src = lib.cleanSource ../.;

  cargoLock.lockFile = ../Cargo.lock;

  nativeBuildInputs = [ pkg-config ];
  buildInputs = lib.optionals stdenv.hostPlatform.isLinux [ openssl ];

  cargoBuildFlags = [
    "-p"
    "garden-cli"
  ];
  cargoTestFlags = [
    "-p"
    "garden-cli"
  ];

  meta = {
    description = "Garden from the command line: back up an archive without the app open";
    homepage = "https://github.com/adanoelle/garden";
    license = lib.licenses.unlicense;
    mainProgram = "garden";
    platforms = lib.platforms.unix;
  };
}
