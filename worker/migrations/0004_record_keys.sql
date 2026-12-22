CREATE TABLE records_by_key (
  id TEXT NOT NULL,
  key_id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  blob TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  PRIMARY KEY (id, key_id)
) WITHOUT ROWID;

INSERT INTO records_by_key (id, key_id, rev, blob, updated_at, seq)
SELECT id, key_id, rev, blob, updated_at, seq FROM records;

DROP TABLE records;
ALTER TABLE records_by_key RENAME TO records;

CREATE INDEX records_by_seq ON records (key_id, seq);
