export const SCHEMA_VERSION = 1;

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
    erased INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL DEFAULT 1,
    cloudRev INTEGER NOT NULL DEFAULT 0,
    UNIQUE (box, idx, date, phone)
  );
  CREATE INDEX IF NOT EXISTS messages_pending ON messages (id)
    WHERE rev <> cloudRev OR erased = 1;
  PRAGMA user_version = ${SCHEMA_VERSION};
`;

const FACTS =
  "box, idx, date, phone, content, smstat, smsType, sca, saveType, priority";
const FACTS_FROM_JSON = FACTS.split(", ")
  .map((name) => `value ->> '${name}'`)
  .join(", ");

/** ?1 JSON array of facts, ?2 fetch time. */
export const INGEST = `
  INSERT INTO messages (${FACTS}, firstSeenAt, lastSeenAt, onDevice)
  SELECT ${FACTS_FROM_JSON}, ?2, ?2, 1 FROM json_each(?1) WHERE true
  ON CONFLICT (box, idx, date, phone) DO UPDATE SET
    content = CASE WHEN excluded.content = '' THEN messages.content
                   ELSE excluded.content END,
    smstat = excluded.smstat,
    lastSeenAt = excluded.lastSeenAt,
    onDevice = 1,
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

/** ?1 JSON array of row ids. */
export const ERASE_ROWS = `UPDATE messages SET erased = 1, content = ''
  WHERE id IN (SELECT value FROM json_each(?1))`;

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

/**
 * ?1 JSON array of cloud copies. A message already here is merged and goes back
 * up as a newer revision. The longer text wins: a long SMS arrives in parts.
 */
export const RESTORE = `
  INSERT INTO messages
    (${FACTS}, firstSeenAt, lastSeenAt, onDevice, rev, cloudRev)
  SELECT ${FACTS_FROM_JSON}, value ->> 'firstSeenAt', value ->> 'firstSeenAt', 0,
    value ->> 'rev', value ->> 'rev'
  FROM json_each(?1) WHERE true
  ON CONFLICT (box, idx, date, phone) DO UPDATE SET
    content = CASE WHEN messages.erased = 0
                     AND length(excluded.content) > length(messages.content)
                   THEN excluded.content
                   ELSE messages.content END,
    firstSeenAt = min(messages.firstSeenAt, excluded.firstSeenAt),
    rev = max(messages.rev, excluded.rev) + 1,
    cloudRev = excluded.rev`;

/**
 * ?1 JSON array of the keys the cloud holds. Erased rows keep `cloudRev`:
 * without it, DROP_NEVER_UPLOADED would forget to delete their cloud copy.
 */
export const RESET_CLOUD = `UPDATE messages SET cloudRev = 0
  WHERE erased = 0 AND (box, idx, date, phone) NOT IN (
    SELECT value ->> 'box', value ->> 'idx', value ->> 'date',
           value ->> 'phone' FROM json_each(?1)
  )`;

/** Leaves the erased rows whose cloud copy still has to be deleted. */
export const CLEAR = "DELETE FROM messages WHERE erased = 0 OR cloudRev = 0";

export const SELECT_STATS = `
  SELECT count(*) AS total,
    coalesce(sum(rev = cloudRev), 0) AS backedUp
  FROM messages WHERE erased = 0`;
