-- Source fields for things found in print and in the world
-- (a scan from a library book has a page and a place, but no URL)

-- Where in the source this is from: a page, plate or folio
ALTER TABLE blocks ADD COLUMN source_page TEXT;

-- Where the source was found: a library, shelf mark, shop or street
ALTER TABLE blocks ADD COLUMN source_place TEXT;
