{
  description = "Garden - A personal curation system with PC-98 aesthetics";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
    rust-overlay = {
      url = "github:oxalica/rust-overlay";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs = { self, nixpkgs, flake-utils, rust-overlay, ... }:
    flake-utils.lib.eachDefaultSystem (system:
      let
        pkgs = import nixpkgs {
          inherit system;
          overlays = [ rust-overlay.overlays.default ];
        };

        # Rust toolchain with useful extensions
        # Pinned to specific version for reproducibility
        # To update: change version and run `nix flake update`
        # Available versions: nix flake show github:oxalica/rust-overlay
        rustToolchain = pkgs.rust-bin.stable."1.92.0".default.override {
          extensions = [ "rust-src" "rust-analyzer" ];
        };

        # Platform-specific Tauri dependencies
        # New SDK pattern (2025+): Use apple-sdk package instead of individual frameworks
        # See: https://discourse.nixos.org/t/the-darwin-sdks-have-been-updated/55295
        darwinDeps = with pkgs; lib.optionals stdenv.isDarwin [
          apple-sdk_14              # Includes WebKit, AppKit, Security, etc.
          libiconv                  # Common dependency for Rust on Darwin
        ];

        linuxDeps = with pkgs; lib.optionals stdenv.isLinux [
          # File watcher for `just dev-rust`. Linux only: it is not cached for
          # macOS in this package set, and building it there crashes the linker.
          cargo-watch
          webkitgtk_4_1
          gtk3
          libsoup_3
          glib
          glib-networking
          openssl
          pkg-config
          libappindicator-gtk3
          librsvg
        ];

      in {
        # The desktop app: `nix build`, `nix run`. The command-line tool:
        # `nix build .#garden-cli`.
        packages = {
          garden-cli = pkgs.callPackage ./nix/cli.nix { };
        } // pkgs.lib.optionalAttrs pkgs.stdenv.isLinux rec {
          garden = pkgs.callPackage ./nix/package.nix { };
          default = garden;
        };

        # A NixOS machine with the backup module on, run in a virtual
        # machine: `nix build .#checks.x86_64-linux.backup-module`.
        checks = nixpkgs.lib.optionalAttrs (nixpkgs.lib.hasSuffix "-linux" system) {
          backup-module = pkgs.callPackage ./nix/module-test.nix {
            module = self.nixosModules.default;
            archive = ./crates/garden-db/tests/archives/schema-20261215000000.db;
          };
        };

        devShells.default = pkgs.mkShell {
          buildInputs = with pkgs; [
            # Node.js ecosystem
            nodejs_22
            pnpm

            # Rust toolchain
            rustToolchain

            # Build orchestration
            just             # Task runner (our single entry point)
            turbo            # TypeScript build orchestration

            # Database tools
            sqlite           # SQLite CLI for database inspection
            # Note: sqlx-cli should be installed via: cargo install sqlx-cli

            # Build essentials
            pkg-config

            # Dev tools
            figlet
            git
            gh               # GitHub CLI for CI/PR management
            direnv           # Automatic environment loading
          ] ++ darwinDeps ++ linuxDeps;

          # Environment variables for Tauri on Linux
          shellHook = ''
            ${pkgs.lib.optionalString pkgs.stdenv.isLinux ''
              export GIO_MODULE_DIR="${pkgs.glib-networking}/lib/gio/modules/"
              # GTK's settings schemas. The installed app gets them from its
              # wrapper; without them here WebKit misreads the display's
              # scale, and every size in px shrinks to almost nothing.
              export XDG_DATA_DIRS="$GSETTINGS_SCHEMAS_PATH''${XDG_DATA_DIRS:+:$XDG_DATA_DIRS}"
            ''}

            echo ""
            figlet -f slant "garden"
            echo ""
            echo "  Node:    $(node --version)"
            echo "  pnpm:    $(pnpm --version)"
            echo "  Rust:    $(rustc --version | cut -d' ' -f2)"
            echo "  SQLite:  $(sqlite3 --version | cut -d' ' -f1)"
            echo ""
            echo "  Run 'just' to see available commands"
            echo ""
          '';
        };
      }
    ) // {
      # Back an archive up on a timer: `services.garden-backup`. The NixOS
      # module runs it for a named user, with nobody logged in; the Home
      # Manager module runs it in your own session, on any Linux.
      nixosModules.default = import ./nix/module.nix self;
      homeModules.default = import ./nix/home-module.nix self;
    };
}
