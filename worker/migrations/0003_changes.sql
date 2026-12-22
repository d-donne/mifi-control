CREATE TABLE change_counter (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  value INTEGER NOT NULL
);

ALTER TABLE records ADD COLUMN seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE deletions ADD COLUMN seq INTEGER NOT NULL DEFAULT 0;

UPDATE records SET seq = numbered.seq
FROM (SELECT id, row_number() OVER (ORDER BY id) AS seq FROM records) AS numbered
WHERE records.id = numbered.id;

UPDATE deletions SET seq = numbered.seq + (SELECT count(*) FROM records)
FROM (SELECT id, row_number() OVER (ORDER BY id) AS seq FROM deletions) AS numbered
WHERE deletions.id = numbered.id;

INSERT INTO change_counter (id, value)
SELECT 1, (SELECT count(*) FROM records) + (SELECT count(*) FROM deletions);

CREATE INDEX records_by_seq ON records (key_id, seq);
CREATE INDEX deletions_by_seq ON deletions (seq);
