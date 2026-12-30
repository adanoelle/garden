# ADR-004: Full-Text Search in the Archive's Own Database

## Status

Accepted

## Date

2026-12-30

## Context

Search was a filter in the interface. It ran over the channels and the few
blocks the home page had loaded, and matched one string per block: for an
image, the title of its source. A block was not found by its own title, by
who made it, by its date or by its note, and a block the page had not
loaded was not found at all.

Garden is an archive of images with captions. What is written about a
block (its title, maker, date, source, place and note) is how it is
remembered, so all of it has to be searchable, across the whole archive,
and it has to stay quick as the archive grows to tens of thousands of
blocks.

Two things about how names are written matter in an archive of art:

- Accents. "Cezanne" must find "Cézanne".
- Typing. A search should narrow as it is typed, so "sarg" must find
  "Sargent".

## Decision

Keep a full-text index in the archive's SQLite database, using FTS5, and
search through it.

### What is indexed

One row for each block, in the virtual table `blocks_fts`, with a column
for each line of the caption:

| Column | Holds | Written in a query as |
|---|---|---|
| `title` | the block's title | `title:` |
| `maker` | who made it | `by:` |
| `dated` | when it was made, as written | `dated:` |
| `source` | the source's title and page | `source:` |
| `place` | where it was found | `place:` |
| `note` | the note | `note:` |
| `body` | the block's own words: a text block's text, a link's title and description, alt text, an audio file's title and artist | `text:` |
| `link` | addresses: the source's, a link's, where a file came from | `link:` |

`link` is searched only when it is named. The words of an address ("www",
"collection", "art") say little about a block, and would put most of an
archive in the results of a common word.

Channels are not indexed. There are few of them, with two short lines
each, so they are matched in memory.

### The index is derived, never a source

Everything in `blocks_fts` is computed from `blocks` by the view
`block_search_text`, and three triggers on `blocks` keep it in step on
insert, update and delete. No code writes to the index, so no code can
forget to. It could be dropped and rebuilt from `blocks` at any time.

### A number that survives copying

FTS5 finds a row by an integer. `blocks` is keyed by text, and SQLite may
renumber the hidden row numbers of such a table when a database is
compacted, which is how every backup is made (`VACUUM INTO`). A backup
whose index pointed at the wrong blocks would be a quiet kind of damage.

So `block_search_keys` gives each block a number of its own, in an
`INTEGER PRIMARY KEY` column, which SQLite never changes. The index uses
that number. A test makes a copy and checks that a search of the copy
finds the right block.

### Queries

A query is words that must all be found. A word can be kept to one column
by naming it (`by:sargent`), and quotation marks keep words together and
in order (`"clasped hands"`). Case and accents are ignored (the
`unicode61` tokenizer with `remove_diacritics 2`), and the last word of
each part matches from its beginning.

The query is read in `garden-core` (`SearchQuery::parse`) into words of
letters and digits only. The SQLite adapter writes those words into FTS5's
query language itself, each run inside quotation marks. Nothing typed
reaches FTS5 as syntax, so no input can cause a syntax error or mean
something the person did not type.

### Order of results

Best first, by FTS5's `bm25` with a weight for each column: a word in the
title (10) or the maker's name (8) counts for more than in the source (4),
the note or the body (3), or the date or place (2). Among equals, the
newest block comes first.

### Where it sits

`BlockRepository::search` is the port. `GardenService::search` reads the
query, asks the port for blocks and matches channels, and returns both.
The Tauri command `search` and `garden.search()` in `@garden/types` carry
it to the interface. The in-memory repository matches by the same rules
without ranking or accent folding, for tests of the service.

## Consequences

### Positive

- Every line of a caption is searchable, across the whole archive, in
  about a millisecond on a small archive and without a scan on a large one.
- Accents and case do not matter, and results narrow as a query is typed.
- A query can name a field, which is what a link from a caption line
  ("everything by this maker") needs.
- The index cannot fall out of step with the blocks, because only the
  database writes it.
- Old archives become searchable when they are upgraded: the migration
  fills the index from the blocks already there, and the test of old
  archives checks it for every schema.

### Negative

- A new migration, so an archive opened by this Garden cannot be opened by
  an earlier one. This is true of every migration.
- A word matches from its beginning and not from its middle: "gent" does
  not find "Sargent". A trigram tokenizer would, with a larger index and
  weaker ranking.
- Every change to a block rewrites its row in the index, whichever field
  changed. This is a few writes for each block changed.
- The database grows by roughly the size of the text in it.
- A maker's name is found only as it was written. "J. S. Sargent" and
  "John Singer Sargent" are both found by "sargent", but `by:"john
  singer"` finds one of them. Keeping names consistent is a separate
  matter.

### Neutral

- Dates are searched as text. `dated:1905` finds "1905" and "c. 1905";
  a range of years is not a text search.
- The interface still uses its own filter until it is moved to the new
  command.
- Postgres, the other storage backend the architecture allows for, would
  implement `BlockRepository::search` with its own full-text search.

## Alternatives Considered

### 1. Scan with `LIKE`

No migration and no index: match each column with `LIKE '%word%'`. Fast
enough for years at this size, and it matches inside words. But `LIKE`
does not ignore accents, has no ranking, and reads every block for every
keystroke.

### 2. An external-content FTS5 table

FTS5 can index another table's rows without storing the text twice. It
finds those rows by their row number, which is exactly the number that
copying may change, and it needs the same triggers. The saving is the
size of the text, which is small beside the media.

### 3. A search library outside the database (Tantivy)

Better ranking and tokenizing, in a second store beside the database.
That store would have to be kept in step by application code, backed up
or rebuilt, and versioned. One file that holds everything is worth more
here than better ranking.

### 4. Search in the interface, over everything loaded

Load every block into the page and filter there. It works until the
archive is large, and the command line and any other program reading the
archive would each need their own.

## References

- [SQLite FTS5](https://www.sqlite.org/fts5.html)
- [VACUUM and row numbers](https://www.sqlite.org/lang_vacuum.html)
- [ADR-003](003-command-line-tool.md), for the promise that backups keep
  opening
