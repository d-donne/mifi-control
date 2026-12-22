import type {
  CloudRecord,
  DeletionsResponse,
  Keyring,
  LookupResponse,
  PageResponse,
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
  const [, held, gone] = await db.batch<CloudRecord>([
    db
      .prepare(
        `INSERT INTO records (id, key_id, rev, blob, updated_at)
         SELECT value ->> 'id', ?3, value ->> 'rev', value ->> 'blob', ?2
         FROM json_each(?1)
         WHERE value ->> 'id' NOT IN (SELECT id FROM deletions)
         ON CONFLICT (id) DO UPDATE SET
           rev = excluded.rev,
           blob = excluded.blob,
           updated_at = excluded.updated_at
         WHERE excluded.rev > records.rev AND records.rev = (
           SELECT value ->> 'base' FROM json_each(?1)
           WHERE value ->> 'id' = excluded.id
         )`,
      )
      .bind(batch, Date.now(), keyId),
    db
      .prepare(
        `SELECT id, rev, blob FROM records
         WHERE id IN (SELECT value ->> 'id' FROM json_each(?))`,
      )
      .bind(batch),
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

async function pageRecords(
  db: D1Database,
  keyId: string,
  after: string,
): Promise<PageResponse> {
  const { results } = await db
    .prepare(
      `SELECT id, rev, blob FROM records
       WHERE key_id = ? AND id > ? ORDER BY id LIMIT ?`,
    )
    .bind(keyId, after, PAGE_SIZE)
    .all<CloudRecord>();
  return {
    records: results,
    next: results.length === PAGE_SIZE ? (results.at(-1)?.id ?? null) : null,
  };
}

async function lookupRecords(
  db: D1Database,
  ids: string[],
): Promise<LookupResponse> {
  const { results } = await db
    .prepare(
      `SELECT id, rev, blob FROM records
       WHERE id IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(ids))
    .all<CloudRecord>();
  return { records: results };
}

/** Remembers the ids, so a phone that still has the messages can't restore them. */
async function deleteRecords(db: D1Database, ids: string[]): Promise<void> {
  const batch = JSON.stringify(ids);
  await db.batch([
    db
      .prepare(
        `INSERT INTO deletions (id) SELECT value FROM json_each(?) WHERE true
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

async function pageDeletions(
  db: D1Database,
  after: string,
): Promise<DeletionsResponse> {
  const { results } = await db
    .prepare("SELECT id FROM deletions WHERE id > ? ORDER BY id LIMIT ?")
    .bind(after, DELETIONS_PAGE_SIZE)
    .all<{ id: string }>();
  const ids = results.map(({ id }) => id);
  return {
    ids,
    next: ids.length === DELETIONS_PAGE_SIZE ? (ids.at(-1) ?? null) : null,
  };
}

/** Ids made with any other key match nothing, which would pass for success. */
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
    case "GET /v1/records":
      return Response.json(
        await pageRecords(
          db,
          keyring.keyId,
          url.searchParams.get("after") ?? "",
        ),
      );
    case "GET /v1/deletions":
      return Response.json(
        await pageDeletions(db, url.searchParams.get("after") ?? ""),
      );
    case "POST /v1/records/lookup":
      return Response.json(
        await lookupRecords(db, await readIds(request, keyring)),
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
