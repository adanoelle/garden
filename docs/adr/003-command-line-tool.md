# ADR-003: A Command-Line Tool Beside the App

## Status

Accepted

## Date

2026-12-15

## Context

Until now the only way to reach an archive was the desktop app. Some things
should not need a window:

- **Backups have to run on a schedule.** An archive had no copy at all, and
  a backup that depends on someone opening the app and pressing a button
  does not get made.
- **Bulk work is awkward in an interface.** Loading a folder of scans with
  their sources, or writing a channel out as files, is one line in a shell
  and many clicks in a window.
- **Other programs cannot read the archive.** A script, or an assistant
  working in a terminal, has no way to list a channel or look up a block
  short of reading the database file directly, which ties it to the schema.

The hexagonal layout (ADR-001) already allows for this: the domain and the
storage know nothing about Tauri, so a second way in is another adapter
beside `garden-tauri`, not a change to either.

## Decision

Add a crate, `crates/garden-cli`, that builds a binary named `garden`. It is
an adapter in the sense of ADR-001: it turns command-line arguments into
calls on the domain and storage crates and prints the result.

### What it is for

Work that should happen without the window: keeping the archive safe,
bringing things in and writing them out in bulk, and letting other programs
read it.

| Purpose | Commands | State |
|---|---|---|
| Safety | `backup` | Built |
| Safety | `check` (is a backup whole), `restore` (an archive from a backup) | Built |
| Safety | `check` of the archive itself (media no block uses, blocks whose file is gone) | Intended |
| Out | `export` (a channel or the whole archive as files with an index) | Intended |
| In | `add`, `import` (a folder of scans, with their sources) | Intended |
| Reading | `list`, `show`, `search`, with JSON output | Intended |

"Intended" records what the tool is meant to grow into, so that the first
command is shaped with the rest in mind. It is not a commitment to build
each one.

### What it is not for

Curating: connecting blocks, ordering a channel, writing captions one at a
time. Those are acts of looking, and the app does them. Offering them twice
would double what has to be kept in step for no gain.

### Rules for commands

1. **A command is thin.** It parses its arguments, calls a function in
   `garden-core` or `garden-db`, and prints. Anything the app could also
   need lives in those crates, where it is tested once. The backup is the
   model: `garden-db` holds the logic, the CLI calls it for `backup`, and
   the app calls it for its daily snapshot.
2. **It can run while the app is open.** SQLite's write-ahead log lets two
   processes use one database. A command that cannot be safe alongside the
   app must refuse to run while the app is open. `restore` does so by
   refusing whenever an archive is there at all: it only ever makes one
   where there is none.
3. **A command that only reads never changes the archive.** `backup` does
   not run migrations, so it works on an archive from another version.
4. **It refuses a missing archive.** Opening a database that is not there
   would create an empty one, and a backup of that would report success.
5. **It suits a timer.** Results go to standard output, errors to standard
   error, and a failure exits non-zero.
6. **Reading commands can print JSON**, in the shapes the app already uses
   (the generated types), so that a program reading the output does not
   depend on the schema.

### Finding the archive

In order: `--data-dir`, then `$GARDEN_DATA_DIR`, then the folder the app
uses (`$XDG_DATA_HOME/com.garden.app` or `~/.local/share/com.garden.app` on
Linux, `~/Library/Application Support/com.garden.app` on macOS).

### The first command: `backup`

```
garden backup <folder> [--data-dir <dir>] [--keep <n>]
```

A backup is a plain folder:

```
<folder>/
├── manifest.json                     what wrote the backup, and what it holds
├── database/
│   └── garden-2026-12-15-162206.db   one complete copy per run, newest 14 kept
└── media/                            every media file, never removed
```

- The database copy is made with SQLite's `VACUUM INTO`, which writes a
  consistent file while the database is in use.
- A media file is never changed once stored, so the media folder is kept up
  by copying what is missing. A file is never removed from a backup, even
  after its block is deleted.
- Each file is written under a temporary name and renamed when whole, so an
  interrupted run leaves nothing that looks like a good copy.
- The folder is not encrypted, compressed or versioned beyond the dated
  database copies. Getting it off the machine, encrypted and with history,
  is left to a backup tool pointed at the folder.

- The copy is opened and checked before the run counts as done, and
  `manifest.json` then records the backup's format, the version of Garden,
  the schema of the database copy, the time, and how many channels, blocks,
  connections and media files it holds.

### A backup keeps working

**A backup made by any released Garden opens in every later one.** A
database copy carries the record of the schema changes it has had; a later
Garden applies the rest when it opens it. Three rules keep the promise:

1. A migration that has been released is never edited, only added to.
2. A block's content is JSON inside its row, with no version of its own. A
   change to its shape adds optional fields; anything else comes with a
   migration that rewrites the rows.
3. A stored media file is never moved or renamed.

The rules are checked, not trusted: `crates/garden-db/tests/archives/` holds
a small archive for every schema there has been, and a test opens each with
the current code, upgrades it and reads everything back. A new migration
needs its archive added (the test says how), and an existing one is never
rewritten.

Going the other way is not promised. An archive that a newer Garden has
upgraded is refused by an older one, with a message that says so. The way
back is a copy made before the upgrade, which the app takes on its own.

The app uses the same code to keep one copy of the database for each day it
is opened, the last fourteen, in `snapshots/` beside the archive. That copy
is taken before migrations run.

## Consequences

### Positive

- Backups can run from a timer, with nobody at the machine.
- The backup format is ordinary files: readable without Garden, and a good
  input for any backup or sync tool.
- Bulk and scripted work has a home, and logic written for it is available
  to the app as well.
- The hexagonal layout is exercised by a second adapter, which shows up
  anything that had leaked into the Tauri crate.

### Negative

- A second way in is a second thing to keep working when the domain
  changes.
- The app's folder name (`com.garden.app`) is repeated in the CLI, because
  the app takes it from Tauri's configuration, which the CLI cannot read.
  Changing the identifier means changing both.
- Two processes can now write to one archive. SQLite keeps the database
  consistent, but the app does not see a change made behind it until it
  reloads.
- Arguments are parsed by hand, which holds for three commands and will not
  for six.

### Neutral

- No new third-party dependencies: the crate uses `garden-db`, `tokio` and
  `chrono`, all already in the workspace.
- Each new migration adds a file of about 50 KB to the repository.
- `garden check <folder>` reads a backup and says whether it is whole,
  and `garden restore <folder>` makes an archive from one. A restore never
  writes over an archive, and leaves the database at the schema it was
  backed up with for the app to bring up to date. A backup is still plain
  files, so it can be restored by hand without the tool.
- The Nix flake builds the tool as `garden-cli`, and has a NixOS module
  and a Home Manager module, both `services.garden-backup`, that run
  `garden backup` on a timer (`nix/module.nix`, `nix/home-module.nix`;
  added 2026-12-16).

## Alternatives Considered

### 1. Backup from inside the app only

A "back up now" button, and nothing else. Rejected as the only way: it
cannot run on a schedule, and the first backup that matters is the one
nobody remembered to make. The app does take its own daily snapshot, using
the same code.

### 2. A second binary inside the desktop crate

Fewer crates, but it would pull Tauri and the webview into a tool meant to
run from a timer on a machine that may have no display, and tie its build to
the frontend's.

### 3. Shell scripts around `sqlite3` and `rsync`

Enough for a backup, and nothing more. Scripts would know the schema and the
folder layout separately from the code that defines them, and could not
grow into `add`, `export` or `check` without becoming a second
implementation.

### 4. An argument-parsing library from the start

Not needed for one command with two options. Worth adopting at about four
commands, along with a small shared module for finding and opening the
archive, so that each command stays a short file.

## References

- [ADR-001: Hexagonal Architecture](001-hexagonal-architecture.md)
- [SQLite: VACUUM INTO](https://www.sqlite.org/lang_vacuum.html#vacuuminto)
- `crates/garden-cli/src/main.rs`, `crates/garden-db/src/sqlite/backup.rs`
