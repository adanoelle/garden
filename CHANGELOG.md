# Changelog

All notable changes to Garden will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Full-text search over the whole archive, in the database: every line of
  a block's caption, a text block's text and a link's title, with accents
  and case ignored and words matched from their beginnings. A query can
  keep a word to one line (`by:sargent`, `dated:1905`, `source:`,
  `place:`, `note:`, `title:`, `text:`, `link:`) and keep words together
  with quotation marks. Results come best first. The interface does not
  use it yet. See ADR-004.
- `garden check <folder>` reads a backup and says whether it is whole: the
  database copy is sound, every media file its blocks point to is there,
  and it holds what its manifest says. `garden restore <folder>` makes an
  archive from a backup where there is none, and never writes over one.
- A NixOS module and a Home Manager module, both `services.garden-backup`,
  run `garden backup` on a timer, and can refuse to run when the backup
  drive is not mounted. The NixOS one runs as the archive's owner with
  nobody logged in; the Home Manager one runs in your own session on any
  Linux. The flake builds the `garden` command on its own as `garden-cli`.
- Backups. `garden backup <folder>` writes a complete copy of the database
  and any media the folder does not have yet; it can run while the app is
  open, or from a timer. The app also keeps a copy of the database for each
  day it is opened, the last fourteen, in `snapshots` beside the archive,
  taken before any change of schema. A backup opens in the Garden that made
  it and in every later one: each has a manifest saying what wrote it, and
  a test opens an archive from every schema there has been.
- An archive that a newer Garden has upgraded is refused with a message
  that says so.
- Inbox folder: files dropped into `~/garden` are imported into an
  "Inbox" channel. A PDF becomes one image block per page. Originals move
  to `~/garden/imported`.
- Nix package for the desktop app (`nix run github:adanoelle/garden`).
- Source fields for things found in print: a block can record the page and
  the place its source was found. A source title now shows without a URL.
- Select several blocks in a channel and set their source in one step.
- Sort blocks into channels: **Add to** and **Move to** for a selection, and
  **Add to channel** on a block's page. A channel can be made from the
  picker by typing a new name.
- **Unsorted**: a view of the blocks that are in no channel, linked from the
  home page whenever there are any.
- A new look. One hairline frame runs around the whole application, with
  a top bar and a channel list down the left side. Paper is the ground
  whatever the system colour scheme; a neutral dark ground is there for
  `data-theme="dark"`. Dither textures are gone: hover and focus are flat
  fills.
- Channel grid: equal square cells that show each block whole, with its
  number, title and source underneath. Newest first, 48 to a page.
- Channel index: a second layout that lists a channel's blocks one to a
  line, with number, kind, date added, title, source, page and where it was
  found. The choice between grid and index is remembered.
- Open a block in place from the index. A drawer shows the block, its notes
  and its facts, with the actions from its page; the arrow keys move through
  the list and Escape closes it.
- The paper ground is toned, so images are the brightest things shown.
- A choice of ground in the top bar: toned paper, or a neutral grey for
  judging colour. The choice is remembered.
- Inter for titles, labels and prose, bundled with the app. Numbers, dates
  and source lines stay in mono.
- The one signal colour is now amber. It marks selected blocks and keyboard
  focus.
- On Linux the window has no title bar; the application's own frame is its
  edge.
- Delete blocks for good, one at a time or as a selection. Their media
  files are removed; scans kept in the inbox's `imported` folder are not.
- Window controls on Linux, where the window has no system title bar:
  minimise, maximise and close at the end of the header. Dragging the empty
  part of the header moves the window, and a double-click there maximises it.
- Dialogs and the block page follow the look. Dialog titles and all buttons
  are lowercase; rules are hairlines. A block's page is headed by the
  block's own name, with a small line above it leading back to its channel,
  and its dates and counts are set in mono.
- In the index view, an open block lists the other channels it is in
  ("also in"); a name there goes to that channel.
- Dates are written one way, year-month-day, in the grid, the index, the
  drawer and a block's page.
- Hovering draws a hairline box, everywhere; fills are kept for what is
  current or selected. Things with a border darken it instead.
- The ground is chosen from two small discs in the header, in the grounds'
  own colours, in place of words.
- Tooltips are drawn by the app, in its own type and lines.
- A block can be given a title of its own. Without one it goes by its alt
  text, its source's title or its kind, as before.
- A block's page sets a caption beside the block, as a museum label would:
  its title, who made it and when, where it is from, the note, and the
  channels it is in, by name. Clicking a line turns the caption into a form
  in place. The note is part of the caption, not a section under the block.
- A "time" view of the whole archive: a row for each year with a cell for
  each month, each saying how many blocks it holds. It runs on any of a
  block's three dates: when it was added to Garden, when it was put into a
  chosen channel, or when the thing was made (by year, read from the
  block's date). Opening a period shows its blocks as a channel would.
  Periods are worked out when asked for; nothing new is stored.
- "Remove" on a block's page takes the block out of one channel and leaves
  it in Garden: the channel it was opened from, or its only one. Opened
  from elsewhere, a block in several channels asks which. "Delete" is
  still the one that removes it for good.

### Fixed

- An image added from a web address records its pixel size. The file was
  being measured before it had been written out in full, so the size came
  out empty.
- Disabled buttons, inputs, checkboxes, radios and menu items take a disabled text colour in place of fading, and playback bars stop animating when the system asks for reduced motion.
- Saving metadata on an image or video block no longer drops fields from
  its content.
- Emptying a field in the metadata dialog now clears it.
- The development shell uses a current package set and Node 22. With the
  older set, the desktop app opened a blank window on Linux systems whose
  graphics drivers need a newer C library than the shell provided.
- The delete button in a confirm dialog kept its text readable on hover; it
  had turned the colour of its background.
- The way back from a block's page works from the keyboard.
- A block is called the same thing in the grid, the index, the drawer and on
  its own page, and a text block with nothing in it is headed "Text" rather
  than left without a title.
- The "also in" line no longer goes stale after the open block is added to a
  channel, and is not looked up for every row stepped through.
- A window control that fails says so. The header no longer drags or
  maximises a fullscreen window.
- Moving blocks, deleting several and setting a source on several are each
  stored as one change. A failure partway used to leave some blocks done
  and others not; a move could leave a block in both channels.

## [0.1.0] - 2026-01-23

### Added

- Initial release of Garden desktop app
- Core domain models: Blocks, Channels, Connections
- SQLite storage with WAL mode for performance
- Tauri 2.0 desktop integration with native performance
- Lit web component library with PC-98 inspired design
- Type-safe Rust to TypeScript pipeline via ts-rs
- Media import support for images, audio, and video
- Channel organization and navigation
- Block metadata and notes editing
- Waveform visualization for audio blocks
- Keyboard navigation and accessibility support
- Nix flake for reproducible development environment
- Comprehensive documentation and architecture guides
