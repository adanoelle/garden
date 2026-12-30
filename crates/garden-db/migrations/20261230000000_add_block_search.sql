-- Full-text search over what is written about blocks.
--
-- `blocks_fts` is an index and holds nothing of its own: every word in it
-- comes from `blocks`, and the triggers below keep it in step. It can be
-- dropped and built again from `blocks` at any time.

-- A number for each block that stays the same for the life of the block.
-- The index finds a block by number, and `blocks` is keyed by text, whose
-- hidden row numbers SQLite may change when a database is copied or
-- compacted. An INTEGER PRIMARY KEY is never changed.
CREATE TABLE block_search_keys (
    key INTEGER PRIMARY KEY,
    block_id TEXT NOT NULL UNIQUE
);

-- Words are matched whatever their case or accents ("cezanne" finds
-- "Cézanne"), and from their beginnings ("sarg" finds "Sargent").
-- `link` holds addresses, and is searched only when asked for by name: the
-- words in an address ("www", "collection", "art") say little about a block.
CREATE VIRTUAL TABLE blocks_fts USING fts5(
    title,
    maker,
    dated,
    source,
    place,
    note,
    body,
    link,
    tokenize = 'unicode61 remove_diacritics 2',
    prefix = '2 3'
);

-- What the index holds for a block, in one place for the triggers and the
-- first filling. `body` is the words of the block itself: a text block's
-- text, a link's title and description, alt text, an audio file's title
-- and artist.
CREATE VIEW block_search_text AS
SELECT
    id AS block_id,
    coalesce(title, '') AS title,
    coalesce(creator, '') AS maker,
    coalesce(original_date, '') AS dated,
    trim(coalesce(source_title, '') || ' ' || coalesce(source_page, '')) AS source,
    coalesce(source_place, '') AS place,
    coalesce(notes, '') AS note,
    trim(
        coalesce(json_extract(content_json, '$.body'), '') || ' ' ||
        coalesce(json_extract(content_json, '$.title'), '') || ' ' ||
        coalesce(json_extract(content_json, '$.description'), '') || ' ' ||
        coalesce(json_extract(content_json, '$.alt_text'), '') || ' ' ||
        coalesce(json_extract(content_json, '$.artist'), '')
    ) AS body,
    trim(
        coalesce(source_url, '') || ' ' ||
        coalesce(json_extract(content_json, '$.url'), '') || ' ' ||
        coalesce(json_extract(content_json, '$.original_url'), '')
    ) AS link
FROM blocks;

CREATE TRIGGER blocks_search_insert AFTER INSERT ON blocks
BEGIN
    INSERT INTO block_search_keys (block_id) VALUES (new.id);
    INSERT INTO blocks_fts (rowid, title, maker, dated, source, place, note, body, link)
    SELECT k.key, t.title, t.maker, t.dated, t.source, t.place, t.note, t.body, t.link
    FROM block_search_text t
    JOIN block_search_keys k ON k.block_id = t.block_id
    WHERE t.block_id = new.id;
END;

CREATE TRIGGER blocks_search_update AFTER UPDATE ON blocks
BEGIN
    DELETE FROM blocks_fts
    WHERE rowid = (SELECT key FROM block_search_keys WHERE block_id = old.id);
    INSERT INTO blocks_fts (rowid, title, maker, dated, source, place, note, body, link)
    SELECT k.key, t.title, t.maker, t.dated, t.source, t.place, t.note, t.body, t.link
    FROM block_search_text t
    JOIN block_search_keys k ON k.block_id = t.block_id
    WHERE t.block_id = new.id;
END;

CREATE TRIGGER blocks_search_delete AFTER DELETE ON blocks
BEGIN
    DELETE FROM blocks_fts
    WHERE rowid = (SELECT key FROM block_search_keys WHERE block_id = old.id);
    DELETE FROM block_search_keys WHERE block_id = old.id;
END;

-- The blocks that are already here.
INSERT INTO block_search_keys (block_id) SELECT id FROM blocks ORDER BY created_at;
INSERT INTO blocks_fts (rowid, title, maker, dated, source, place, note, body, link)
SELECT k.key, t.title, t.maker, t.dated, t.source, t.place, t.note, t.body, t.link
FROM block_search_text t
JOIN block_search_keys k ON k.block_id = t.block_id;
