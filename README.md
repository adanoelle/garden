<h1>Garden <a href="https://github.com/adanoelle/garden/actions/workflows/ci.yml"><img src="https://github.com/adanoelle/garden/actions/workflows/ci.yml/badge.svg" alt="CI" align="right"></a></h1>

<div align="center">
  <video src="https://github.com/user-attachments/assets/e242537b-d22e-4374-9383-8eeafd6feef8" controls autoplay loop muted></video>
</div>

A personal content curation system with PC-98 inspired aesthetics.

Garden is an [Are.na](https://are.na)-inspired tool for collecting and organizing
content—images, videos, audio, links, and text—into channels. Built with a
local-first architecture for privacy and offline use.

## Features

- **Local-first**: Your data stays on your machine. No accounts, no cloud sync (yet).
- **Media support**: Import images, videos, and audio from files or URLs
- **Inbox folder**: Drop scans and files into a folder; they appear in an "Inbox" channel
- **Channels**: Organize content into themed collections
- **Connections**: Link blocks across multiple channels
- **PC-98 aesthetics**: Warm neutral palette, dither patterns, Commit Mono typography

## Quick Start

### Using Nix (Recommended)

```bash
# Clone the repository
git clone https://github.com/yourusername/garden.git
cd garden

# Enter the development environment
nix develop

# Install dependencies and run
just setup
just dev-desktop
```

### Install with Nix (Linux)

The flake also builds the desktop app as a package:

```bash
nix run github:adanoelle/garden      # try it
nix build github:adanoelle/garden    # ./result/bin/garden-desktop
```

In a NixOS or Home Manager flake, add this repository as an input and
install `inputs.garden.packages.${system}.default`.

### Back up on a timer (NixOS and Home Manager)

The flake has two modules that run `garden backup` every day. Both define
`services.garden-backup` with the same options, apart from `user`.

With Home Manager, on NixOS or any other Linux, the backup runs in your own
session while you are logged in:

```nix
{ config, ... }:
{
  imports = [ inputs.garden.homeModules.default ];

  services.garden-backup = {
    enable = true;
    destination = "${config.home.homeDirectory}/garden/backups";
  };
}
```

A folder inside the inbox folder is safe to use: the inbox only takes
files from its top level. A folder on the archive's own disk covers a
mistake, not a lost disk.

The NixOS module runs it as the archive's owner whether or not anyone is
logged in:

```nix
{
  imports = [ inputs.garden.nixosModules.default ];

  services.garden-backup = {
    enable = true;
    user = "ada";
    destination = "/mnt/backup/garden";
    # If the drive is not always attached, name its mount point, so that a
    # backup is never written to the folder underneath it:
    requireMount = "/mnt/backup";
  };
}
```

`keep` (default 14) is how many copies of the database are kept, and
`startAt` (default `"daily"`) is when it runs. A run missed while the
machine was off is made up when it is next on. `systemctl status
garden-backup` shows the last run.

`garden check <folder>` reads a backup and says whether everything it
should hold is there. `garden restore <folder>` makes an archive from one,
on a machine or in a folder that has none; it never writes over an archive.

The module writes a plain folder. Getting that folder off the machine,
encrypted and with history, is a job for a backup tool pointed at it.

Without either module, `nix build github:adanoelle/garden#garden-cli`
builds the `garden` command on its own.

### Manual Setup

**Prerequisites**: Node.js 20+, pnpm 9+, Rust 1.75+

```bash
# Install dependencies
pnpm install

# Run the desktop app
just dev-desktop
```

### Verify Your Environment

```bash
just doctor
```

## The Inbox Folder

While Garden is running it watches one folder, `garden` in your home
folder (`~/garden`), and imports what arrives there into a channel called
"Inbox".

- **Images, video and audio** become one block each (JPEG, PNG, GIF and
  WebP images).
- **A PDF** becomes one image block per page, in page order. This needs
  `pdftoppm` from [Poppler](https://poppler.freedesktop.org) on your
  `PATH`; the Nix package includes it. Without it, PDFs stay in the folder.
- **Originals are kept.** After import a file moves to
  `~/garden/imported`. Empty that folder whenever you like.
- A file is imported a few seconds after it stops changing. Other file
  types are left where they are.

Set `GARDEN_INBOX` to use a different folder.

To record where a batch of scans came from, open the channel, press
**Select**, pick the blocks (or **All**), and press **Set source**. The
title, creator, date and place you enter are applied to every picked
block. The page is set per block, from the block's own metadata dialog.

The same selection can be sorted: **Add to** puts the picked blocks in
another channel as well, and **Move to** also takes them out of this one.
Type in the picker to find a channel, or to name a new one.

A block that is in no channel is not lost. Removing it from its last
channel, or deleting that channel, sends it to **Unsorted**, which is
linked from the home page whenever it holds anything. **Delete** is the
only action that removes a block for good.

## Documentation

- **[Getting Started](docs/GETTING-STARTED.md)** — First-time setup and usage guide
- **[Component Library](docs/COMPONENT-LIBRARY.md)** — Using @garden/components
- **[Architecture](docs/ARCHITECTURE.md)** — System design and data flow
- **[Contributing](CONTRIBUTING.md)** — Development workflow and guidelines

## Project Structure

```
garden/
├── apps/
│   ├── desktop/           # Tauri desktop application
│   └── web/               # Web application (public site)
├── packages/
│   ├── components/        # @garden/components (Lit web components)
│   ├── types/             # @garden/types (generated from Rust)
│   └── views/             # @garden/views (page compositions)
├── crates/
│   ├── garden-core/       # Domain logic (models, services, ports)
│   ├── garden-db/         # SQLite storage adapter
│   └── garden-tauri/      # Tauri IPC commands
└── docs/                  # Documentation
```

## Common Commands

| Command            | Description                             |
| ------------------ | --------------------------------------- |
| `just dev-desktop` | Run desktop app in development mode     |
| `just dev`         | Run all development servers             |
| `just check`       | Run all lints and tests (CI equivalent) |
| `just build`       | Build all packages                      |
| `just gen-types`   | Regenerate TypeScript types from Rust   |
| `just doctor`      | Verify development environment          |

See `just --list` for all available commands.

## Architecture

Garden uses a **hexagonal architecture** with clear separation of concerns:

```
┌─────────────────────────────────────────────────────────────┐
│                     Desktop App (Tauri)                      │
├─────────────────────────────────────────────────────────────┤
│  @garden/views    │  @garden/components  │  @garden/types   │
├───────────────────┴──────────────────────┴──────────────────┤
│                    garden-tauri (IPC)                        │
├─────────────────────────────────────────────────────────────┤
│                    garden-core (Domain)                      │
│              Models │ Services │ Ports                       │
├─────────────────────────────────────────────────────────────┤
│                    garden-db (Storage)                       │
│                       SQLite                                 │
└─────────────────────────────────────────────────────────────┘
```

- **garden-core**: Pure domain logic with no I/O dependencies
- **garden-db**: Implements repository traits with SQLite
- **garden-tauri**: Adapts domain to Tauri IPC commands
- **@garden/types**: TypeScript types generated from Rust via ts-rs

## Design System

The component library features a distinctive visual language:

- **Colors**: Two-color palette inspired by Farrow & Ball (warm neutrals)
- **Texture**: Dither patterns (25%, 50%, 75% density) for hover states
- **Typography**: Commit Mono throughout, hierarchy via size and weight
- **Interaction**: Rest → Dither hover → Solid active states

See the [Component Library docs](docs/COMPONENT-LIBRARY.md) for usage details.

## License

MIT
