-- A block's own name.
-- Until now a block borrowed one: its alt text, its source's title, or its
-- kind ("Image"). A title set here comes first; the rest still stand in
-- when it is empty, so nothing already in an archive changes name.
ALTER TABLE blocks ADD COLUMN title TEXT;
