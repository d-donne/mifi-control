CREATE TABLE salt (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  value TEXT NOT NULL
);

INSERT INTO salt (id, value) VALUES (1, lower(hex(randomblob(16))));

CREATE TABLE owner (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  token_hash TEXT NOT NULL,
  wrapped_key TEXT NOT NULL,
  key_id TEXT NOT NULL
);

CREATE TABLE records (
  id TEXT PRIMARY KEY,
  key_id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  blob TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;
