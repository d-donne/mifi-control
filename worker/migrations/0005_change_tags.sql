CREATE TABLE change_tags (
  value INTEGER PRIMARY KEY,
  tag TEXT NOT NULL
);

-- A database restored from an older copy counts through the same numbers again,
-- but with other tags.
CREATE TRIGGER tag_change AFTER UPDATE ON change_counter BEGIN
  INSERT OR REPLACE INTO change_tags (value, tag)
  VALUES (NEW.value, lower(hex(randomblob(8))));
END;

-- The Worker from before 0003 doesn't number what it stores, and it keeps
-- running until the deploy.
CREATE TRIGGER number_deletion AFTER INSERT ON deletions WHEN NEW.seq = 0 BEGIN
  UPDATE change_counter SET value = value + 1;
  UPDATE deletions SET seq = (SELECT value FROM change_counter)
  WHERE id = NEW.id;
END;

UPDATE records SET seq = numbered.seq
FROM (
  SELECT id, key_id, (SELECT value FROM change_counter)
    + row_number() OVER (ORDER BY id, key_id) AS seq
  FROM records WHERE seq = 0
) AS numbered
WHERE records.id = numbered.id AND records.key_id = numbered.key_id;

UPDATE change_counter
SET value = max(value, (SELECT coalesce(max(seq), 0) FROM records));

UPDATE deletions SET seq = numbered.seq
FROM (
  SELECT id, (SELECT value FROM change_counter)
    + row_number() OVER (ORDER BY id) AS seq
  FROM deletions WHERE seq = 0
) AS numbered
WHERE deletions.id = numbered.id;

UPDATE change_counter
SET value = max(value, (SELECT coalesce(max(seq), 0) FROM deletions));
