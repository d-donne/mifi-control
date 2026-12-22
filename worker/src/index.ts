import type {
  ChangesResponse,
  CloudRecord,
  Keyring,
  LookupResponse,
  PutRecord,
  PutResponse,
  ReplaceKeyringRequest,
  SaltResponse,
} from "./protocol";

const MAX_BATCH = 100;
const PAGE_SIZE = 100;
const DELETIONS_PAGE_SIZE = 1000;
const MAX_BODY_BYTES = 1_000_000;
const MAX_WRAPPED_KEY = 200;
const HEX_128 = /^[0-9a-f]{32}$/;
const HEX_256 = /^[0-9a-f]{64}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function isRecord(value: unknown): value is PutRecord {
  if (typeof value !== "object" || value === null) return false;
  const { id, rev, base, blob } = value as Partial<PutRecord>;
  return (
    typeof id === "string" &&
    HEX_256.test(id) &&
    Number.isSafeInteger(rev) &&
    Number.isSafeInteger(base) &&
    typeof blob === "string" &&
    BASE64.test(blob)
  );
}

function isId(value: unknown): value is string {
  return typeof value === "string" && HEX_256.test(value);
}

function isKeyring(value: Partial<Keyring>): value is Keyring {
  const { wrappedKey, keyId } = value;
  return (
    typeof wrappedKey === "string" &&
    wrappedKey.length <= MAX_WRAPPED_KEY &&
    BASE64.test(wrappedKey) &&
    typeof keyId === "string" &&
    HEX_128.test(keyId)
  );
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    throw new HttpError(413, "Body too large");
  }
  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== "object" || body === null) {
    throw new HttpError(400, "Expected a JSON object");
  }
  return { ...body };
}

function batchOf<T>(
  items: unknown,
  isItem: (value: unknown) => value is T,
): T[] {
  if (
    !Array.isArray(items) ||
    items.length === 0 ||
    items.length > MAX_BATCH ||
    !items.every(isItem)
  ) {
    throw new HttpError(400, `Expected 1 to ${MAX_BATCH} valid items`);
  }
  return items;
}

async function tokenHash(request: Request): Promise<string> {
  const token = /^Bearer ([0-9a-f]{64})$/.exec(
    request.headers.get("authorization") ?? "",
  )?.[1];
  if (!token) throw new HttpError(401, "Unauthorized");
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** The first token to claim an empty server owns it. */
async function claim(
  db: D1Database,
  hash: string,
  keyring: Partial<Keyring>,
): Promise<void> {
  if (!isKeyring(keyring)) throw new HttpError(400, "Expected a keyring");
  await db
    .prepare(
      `INSERT INTO owner (id, token_hash, wrapped_key, key_id)
       VALUES (1, ?, ?, ?) ON CONFLICT DO NOTHING`,
    )
    .bind(hash, keyring.wrappedKey, keyring.keyId)
    .run();
}

async function authorize(db: D1Database, hash: string): Promise<Keyring> {
  const keyring = await db
    .prepare(
      `SELECT wrapped_key AS wrappedKey, key_id AS keyId
       FROM owner WHERE token_hash = ?`,
    )
    .bind(hash)
    .first<Keyring>();
  if (!keyring) throw new HttpError(401, "Unauthorized");
  return keyring;
}

/** A phone still on a replaced data key must reconnect to get the new one. */
async function refuseRetiredKey(db: D1Database, keyId: string): Promise<void> {
  const retired = await db
    .prepare("SELECT key_id FROM retired_keys WHERE key_id = ?")
    .bind(keyId)
    .first();
  if (retired) throw new HttpError(401, "This data key was replaced");
}

/** Switches password and data key at once, dropping records of any other key. */
async function replaceKeyring(
  db: D1Database,
  currentHash: string,
  next: Partial<ReplaceKeyringRequest>,
): Promise<void> {
  const { tokenHash: nextHash } = next;
  if (!isId(nextHash) || !isKeyring(next)) {
    throw new HttpError(400, "Expected a keyring");
  }
  await refuseRetiredKey(db, next.keyId);
  const [, updated] = await db.batch([
    db
      .prepare(
        `INSERT INTO retired_keys (key_id)
         SELECT key_id FROM owner WHERE token_hash = ? AND key_id <> ?
         ON CONFLICT DO NOTHING`,
      )
      .bind(currentHash, next.keyId),
    db
      .prepare(
        `UPDATE owner SET token_hash = ?, wrapped_key = ?, key_id = ?
         WHERE token_hash = ? RETURNING id`,
      )
      .bind(nextHash, next.wrappedKey, next.keyId, currentHash),
    db.prepare(
      "DELETE FROM records WHERE key_id <> (SELECT key_id FROM owner)",
    ),
  ]);
  if (updated?.results.length !== 1) throw new HttpError(401, "Unauthorized");
}

async function readSalt(db: D1Database): Promise<SaltResponse> {
  const salt = await db
    .prepare("SELECT value FROM salt")
    .first<string>("value");
  if (!salt) throw new Error("The salt migration hasn't run");
  return { salt };
}

/**
 * Runs first in a write batch. Each item then takes its own number:
 * the counter minus its position in the batch.
 */
function countChanges(db: D1Database, items: number): D1PreparedStatement {
  return db.prepare("UPDATE change_counter SET value = value + ?").bind(items);
}

const NEXT_SEQ = "(SELECT value FROM change_counter) - key";

async function putRecords(
  db: D1Database,
  keyId: unknown,
  records: PutRecord[],
): Promise<PutResponse> {
  if (typeof keyId !== "string" || !HEX_128.test(keyId)) {
    throw new HttpError(400, "Expected a key id");
  }
  await refuseRetiredKey(db, keyId);
  const batch = JSON.stringify(records);
  const [, , held, gone] = await db.batch<CloudRecord>([
    countChanges(db, records.length),
    db
      .prepare(
        `INSERT INTO records (id, key_id, rev, blob, updated_at, seq)
         SELECT value ->> 'id', ?3, value ->> 'rev', value ->> 'blob', ?2,
           ${NEXT_SEQ}
         FROM json_each(?1)
         WHERE value ->> 'id' NOT IN (SELECT id FROM deletions)
         ON CONFLICT (id, key_id) DO UPDATE SET
           rev = excluded.rev,
           blob = excluded.blob,
           updated_at = excluded.updated_at,
           seq = excluded.seq
         WHERE excluded.rev > records.rev AND records.rev = (
           SELECT value ->> 'base' FROM json_each(?1)
           WHERE value ->> 'id' = excluded.id
         )`,
      )
      .bind(batch, Date.now(), keyId),
    db
      .prepare(
        `SELECT id, rev, blob FROM records
         WHERE id IN (SELECT value ->> 'id' FROM json_each(?)) AND key_id = ?`,
      )
      .bind(batch, keyId),
    db
      .prepare(
        `SELECT id FROM deletions
         WHERE id IN (SELECT value ->> 'id' FROM json_each(?))`,
      )
      .bind(batch),
  ]);
  const copies = held?.results ?? [];
  const sent = new Map(records.map(({ id, blob }) => [id, blob]));
  return {
    stored: copies.map(({ id, rev }) => ({ id, rev })),
    conflicts: copies.filter(({ id, blob }) => blob !== sent.get(id)),
    deleted: (gone?.results ?? []).map(({ id }) => id),
  };
}

async function lookupRecords(
  db: D1Database,
  keyId: string,
  ids: string[],
): Promise<LookupResponse> {
  const { results } = await db
    .prepare(
      `SELECT id, rev, blob FROM records
       WHERE id IN (SELECT value FROM json_each(?)) AND key_id = ?`,
    )
    .bind(JSON.stringify(ids), keyId)
    .all<CloudRecord>();
  return { records: results };
}

/**
 * Remembers the ids, so a phone that still has the messages can't restore them.
 * Also removes copies already uploaded under a key that is about to take over.
 */
async function deleteRecords(db: D1Database, ids: string[]): Promise<void> {
  const batch = JSON.stringify(ids);
  await db.batch([
    countChanges(db, ids.length),
    db
      .prepare(
        `INSERT INTO deletions (id, seq)
         SELECT value, ${NEXT_SEQ} FROM json_each(?) WHERE true
         ON CONFLICT DO NOTHING`,
      )
      .bind(batch),
    db
      .prepare(
        "DELETE FROM records WHERE id IN (SELECT value FROM json_each(?))",
      )
      .bind(batch),
  ]);
}

interface Cursor {
  since: number;
  /** Null partway through a listing, where no tag was given. */
  tag: string | null;
}

/** Lists everything numbered above `since`, reading only the counter if nothing is. */
async function readChanges(
  db: D1Database,
  keyId: string,
  { since, tag }: Cursor,
): Promise<ChangesResponse> {
  const counter = await db
    .prepare(
      `SELECT value AS latest,
         (SELECT tag FROM change_tags WHERE value = change_counter.value) AS latestTag,
         (SELECT tag FROM change_tags WHERE value = ?) AS sinceTag
       FROM change_counter`,
    )
    .bind(since)
    .first<{ latest: number; latestTag: string; sinceTag: string | null }>();
  if (!counter) throw new Error("The changes migration hasn't run");
  const { latest, latestTag, sinceTag } = counter;
  const none = { keyId, records: [], deletions: [] };
  if (since > latest || (tag !== null && tag !== sinceTag)) {
    return { ...none, next: 0, tag: null, more: true };
  }
  if (since === latest) {
    return { ...none, next: latest, tag: latestTag, more: false };
  }
  const [records, deletions] = await Promise.all([
    db
      .prepare(
        `SELECT id, rev, blob, seq FROM records
         WHERE key_id = ? AND seq > ? ORDER BY seq LIMIT ?`,
      )
      .bind(keyId, since, PAGE_SIZE)
      .all<CloudRecord & { seq: number }>(),
    db
      .prepare(
        "SELECT id, seq FROM deletions WHERE seq > ? ORDER BY seq LIMIT ?",
      )
      .bind(since, DELETIONS_PAGE_SIZE)
      .all<{ id: string; seq: number }>(),
  ]);
  // A full page may have been cut short, so the next one starts at its end.
  const next = Math.min(
    latest,
    (records.results.length === PAGE_SIZE && records.results.at(-1)?.seq) ||
      latest,
    (deletions.results.length === DELETIONS_PAGE_SIZE &&
      deletions.results.at(-1)?.seq) ||
      latest,
  );
  return {
    keyId,
    records: records.results.map(({ id, rev, blob }) => ({ id, rev, blob })),
    deletions: deletions.results.map(({ id }) => id),
    next,
    tag: next < latest ? null : latestTag,
    more: next < latest,
  };
}

function readCursor(url: URL): Cursor {
  const since = Number(url.searchParams.get("since") ?? 0);
  if (!Number.isSafeInteger(since) || since < 0) {
    throw new HttpError(400, "Expected a change number");
  }
  return { since, tag: url.searchParams.get("tag") };
}

/** A phone still on a replaced data key has to reconnect first. */
async function readIds(request: Request, keyring: Keyring): Promise<string[]> {
  const { keyId, ids } = await readBody(request);
  if (keyId !== keyring.keyId) {
    throw new HttpError(401, "This data key isn't in use");
  }
  return batchOf(ids, isId);
}

async function handle(request: Request, db: D1Database): Promise<Response> {
  const url = new URL(request.url);
  const route = `${request.method} ${url.pathname}`;
  if (route === "GET /v1/salt") return Response.json(await readSalt(db));

  const hash = await tokenHash(request);
  if (route === "POST /v1/claim") {
    await claim(db, hash, await readBody(request));
  }
  const keyring = await authorize(db, hash);

  switch (route) {
    case "POST /v1/claim":
    case "GET /v1/keyring":
      return Response.json(keyring);
    case "PUT /v1/keyring":
      await replaceKeyring(db, hash, await readBody(request));
      return Response.json({});
    case "PUT /v1/records": {
      const { keyId, records } = await readBody(request);
      return Response.json(
        await putRecords(db, keyId, batchOf(records, isRecord)),
      );
    }
    case "GET /v1/changes":
      return Response.json(
        await readChanges(db, keyring.keyId, readCursor(url)),
      );
    case "POST /v1/records/lookup":
      return Response.json(
        await lookupRecords(db, keyring.keyId, await readIds(request, keyring)),
      );
    case "POST /v1/records/delete":
      await deleteRecords(db, await readIds(request, keyring));
      return Response.json({});
    default:
      throw new HttpError(404, "Not found");
  }
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env.DB);
    } catch (e) {
      if (e instanceof HttpError) {
        return Response.json({ error: e.message }, { status: e.status });
      }
      console.error(e);
      return Response.json({ error: "Server error" }, { status: 500 });
    }
  },
} satisfies ExportedHandler<Env>;
