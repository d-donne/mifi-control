export const SCHEMA_VERSION = 3;

export const CREATE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY,
    box INTEGER NOT NULL,
    idx INTEGER NOT NULL,
    date TEXT NOT NULL,
    phone TEXT NOT NULL,
    content TEXT NOT NULL,
    smstat INTEGER NOT NULL,
    smsType INTEGER NOT NULL,
    sca TEXT NOT NULL,
    saveType INTEGER NOT NULL,
    priority INTEGER NOT NULL,
    firstSeenAt INTEGER NOT NULL,
    lastSeenAt INTEGER NOT NULL,
    onDevice INTEGER NOT NULL,
    mifiSeenAt INTEGER,
    erased INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL DEFAULT 1,
    cloudRev INTEGER NOT NULL DEFAULT 0,
    UNIQUE (box, idx, date, phone)
  );
  CREATE INDEX IF NOT EXISTS messages_pending ON messages (id)
    WHERE rev <> cloudRev OR erased = 1;
  CREATE TABLE IF NOT EXISTS cloud_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    keyId TEXT NOT NULL,
    cursor INTEGER NOT NULL,
    tag TEXT
  );
  PRAGMA user_version = ${SCHEMA_VERSION};
`;

/**
 * Runs before CREATE_SCHEMA on an older archive. Without a cursor, the next
 * sync compares everything with the cloud again.
 */
export const UPGRADE_SCHEMA = `
  ALTER TABLE messages ADD COLUMN mifiSeenAt INTEGER;
  UPDATE messages SET mifiSeenAt = firstSeenAt WHERE onDevice = 1;
  DROP TABLE IF EXISTS cloud_state;
`;

const FACTS =
  "box, idx, date, phone, content, smstat, smsType, sca, saveType, priority";
const FACTS_FROM_JSON = FACTS.split(", ")
  .map((name) => `value ->> '${name}'`)
  .join(", ");

/** ?1 JSON array of facts, ?2 fetch time. */
export const INGEST = `
  INSERT INTO messages (${FACTS}, firstSeenAt, lastSeenAt, onDevice, mifiSeenAt)
  SELECT ${FACTS_FROM_JSON}, ?2, ?2, 1, ?2 FROM json_each(?1) WHERE true
  ON CONFLICT (box, idx, date, phone) DO UPDATE SET
    content = CASE WHEN excluded.content = '' THEN messages.content
                   ELSE excluded.content END,
    smstat = excluded.smstat,
    lastSeenAt = excluded.lastSeenAt,
    onDevice = 1,
    mifiSeenAt = coalesce(messages.mifiSeenAt, excluded.mifiSeenAt),
    rev = messages.rev + (
      excluded.smstat <> messages.smstat
      OR (excluded.content <> '' AND excluded.content <> messages.content)
    )`;

/** ?1 time of a fetch that listed every message on the MiFi. */
export const MARK_ABSENT =
  "UPDATE messages SET onDevice = 0 WHERE onDevice = 1 AND lastSeenAt < ?1";

export const SELECT_ROWS = "SELECT * FROM messages WHERE erased = 0";

const KEYS = `(idx, date, phone) IN (
  SELECT value ->> 'idx', value ->> 'date', value ->> 'phone' FROM json_each(?1)
)`;

/** ?1 JSON array of keys. The row stays until its cloud copy is deleted too. */
export const ERASE = `UPDATE messages SET erased = 1, content = ''
  WHERE ${KEYS}`;

/** ?1 row limit. */
export const SELECT_PENDING =
  "SELECT * FROM messages WHERE rev <> cloudRev AND erased = 0 LIMIT ?1";

/** ?1 row limit. */
export const SELECT_ERASED = "SELECT * FROM messages WHERE erased = 1 LIMIT ?1";

/** ?1 JSON array of row ids. */
export const DROP_ERASED = `DELETE FROM messages
  WHERE erased = 1 AND id IN (SELECT value FROM json_each(?1))`;

export const DROP_NEVER_UPLOADED =
  "DELETE FROM messages WHERE erased = 1 AND cloudRev = 0";

/**
 * ?1 JSON array of { id, stored, refused }. A row edited during the upload
 * stays pending; a refused one is raised above the cloud's copy to replace it.
 */
export const ACKNOWLEDGE = `
  UPDATE messages SET
    cloudRev = ack.stored,
    rev = CASE WHEN ack.refused
               THEN max(messages.rev, ack.stored) + 1 ELSE messages.rev END
  FROM (
    SELECT value ->> 'id' AS id, value ->> 'stored' AS stored,
           value ->> 'refused' AS refused
    FROM json_each(?1)
  ) AS ack
  WHERE messages.id = ack.id`;

const UNSENT = "messages.rev <> messages.cloudRev";
const MERGED = {
  // The longer text wins: a long SMS arrives in parts.
  content: `CASE
    WHEN messages.erased = 1 THEN messages.content
    WHEN length(excluded.content) > length(messages.content)
      THEN excluded.content
    WHEN length(excluded.content) < length(messages.content) OR ${UNSENT}
      THEN messages.content
    ELSE excluded.content END`,
  smstat: `CASE WHEN ${UNSENT} THEN messages.smstat ELSE excluded.smstat END`,
  firstSeenAt: "min(messages.firstSeenAt, excluded.firstSeenAt)",
};
const MERGED_REV = `CASE
  WHEN (${MERGED.content}) = excluded.content
    AND (${MERGED.smstat}) = excluded.smstat THEN excluded.rev
  ELSE max(messages.rev, excluded.rev + 1) END`;

/**
 * ?1 JSON array of cloud copies. A merge goes back up only if it differs from
 * the cloud's copy: two phones would otherwise answer each other forever.
 * `firstSeenAt` alone isn't worth an upload. Rows that stay the same aren't
 * counted as changes.
 */
export const RESTORE = `
  INSERT INTO messages
    (${FACTS}, firstSeenAt, lastSeenAt, onDevice, rev, cloudRev)
  SELECT ${FACTS_FROM_JSON}, value ->> 'firstSeenAt', value ->> 'firstSeenAt', 0,
    value ->> 'rev', value ->> 'rev'
  FROM json_each(?1) WHERE true
  ON CONFLICT (box, idx, date, phone) DO UPDATE SET
    content = ${MERGED.content},
    smstat = ${MERGED.smstat},
    firstSeenAt = ${MERGED.firstSeenAt},
    rev = ${MERGED_REV},
    cloudRev = excluded.rev
  WHERE messages.content <> (${MERGED.content})
    OR messages.smstat <> (${MERGED.smstat})
    OR messages.firstSeenAt > excluded.firstSeenAt
    OR messages.rev <> (${MERGED_REV})
    OR messages.cloudRev <> excluded.rev`;

/** ?1 JSON array of row ids the cloud already lists as deleted. */
export const DROP_ROWS = `DELETE FROM messages
  WHERE id IN (SELECT value FROM json_each(?1))`;

/**
 * Not back to 0: DROP_NEVER_UPLOADED would then forget to delete the cloud copy
 * of a message erased before the next pull.
 */
export const RESET_CLOUD =
  "UPDATE messages SET cloudRev = -1 WHERE cloudRev > 0";

export const SELECT_CLOUD_STATE = "SELECT keyId, cursor, tag FROM cloud_state";

/** ?1 id of the data key, ?2 last change number read from the server, ?3 its tag. */
export const SAVE_CLOUD_STATE = `
  INSERT INTO cloud_state (id, keyId, cursor, tag) VALUES (1, ?1, ?2, ?3)
  ON CONFLICT (id) DO UPDATE SET
    keyId = excluded.keyId, cursor = excluded.cursor, tag = excluded.tag`;

/** Leaves the erased rows whose cloud copy still has to be deleted. */
export const CLEAR = `DELETE FROM messages WHERE erased = 0 OR cloudRev = 0;
  DELETE FROM cloud_state`;

export const SELECT_STATS = `
  SELECT count(*) AS total,
    coalesce(sum(rev = cloudRev), 0) AS backedUp
  FROM messages WHERE erased = 0`;
