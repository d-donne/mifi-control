import { Database } from "bun:sqlite";
import { beforeEach, expect, test } from "bun:test";
import worker from "../src/index";
import type { ChangesResponse, PutResponse } from "../src/protocol";
import { asD1, memoryD1, migrate } from "./d1";

const OWNER = "a".repeat(64);
const STRANGER = "b".repeat(64);
const KEY = "1".repeat(32);
const NEXT_KEY = "2".repeat(32);
const KEYRING = { wrappedKey: "YQ==", keyId: KEY };
const sha256 = (text: string) =>
  new Bun.CryptoHasher("sha256").update(text).digest("hex");
const id = (n: number) => n.toString(16).padStart(64, "0");

let db: D1Database;

function call(method: string, path: string, body?: unknown, token = OWNER) {
  const request = new Request(`https://backup.test${path}`, {
    method,
    headers: { authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return worker.fetch(
    request as Parameters<typeof worker.fetch>[0],
    { DB: db } as Env,
  );
}

const put = (...records: [number, number, string][]) => putWith(KEY, records);

const putWith = async (keyId: string, records: [number, number, string][]) => {
  const response = await call("PUT", "/v1/records", {
    keyId,
    records: records.map(([n, rev, blob]) => ({
      id: id(n),
      rev,
      base: rev - 1,
      blob,
    })),
  });
  return ((await response.json()) as PutResponse).stored;
};

const putFrom = async (base: number, rev: number, blob: string) => {
  const response = await call("PUT", "/v1/records", {
    keyId: KEY,
    records: [{ id: id(1), rev, base, blob }],
  });
  return (await response.json()) as PutResponse;
};

const changes = async (since = 0, tag?: string | null) =>
  (await (
    await call("GET", `/v1/changes?since=${since}${tag ? `&tag=${tag}` : ""}`)
  ).json()) as ChangesResponse;

const allChanges = async () => {
  const records: string[] = [];
  const deletions: string[] = [];
  let since = 0;
  for (let more = true; more;) {
    const page = await changes(since);
    records.push(...page.records.map((r) => r.id));
    deletions.push(...page.deletions);
    since = page.next;
    more = page.more;
  }
  return { records, deletions, since };
};

const blobs = async () => (await changes()).records.map((r) => r.blob);

beforeEach(async () => {
  db = memoryD1();
  await call("POST", "/v1/claim", KEYRING);
});

test("only the first token to claim the server gets in", async () => {
  const again = await call("POST", "/v1/claim", {
    wrappedKey: "Yg==",
    keyId: NEXT_KEY,
  });
  expect(await again.json()).toEqual(KEYRING);
  expect((await call("POST", "/v1/claim", KEYRING, STRANGER)).status).toBe(401);
  expect((await call("GET", "/v1/changes", undefined, STRANGER)).status).toBe(
    401,
  );
});

test("a new password keeps the records and locks out the old one", async () => {
  await put([1, 1, "YQ=="]);
  const next = {
    tokenHash: sha256(STRANGER),
    wrappedKey: "Yg==",
    keyId: KEY,
  };
  expect((await call("PUT", "/v1/keyring", next, STRANGER)).status).toBe(401);
  expect((await call("PUT", "/v1/keyring", next)).status).toBe(200);
  expect((await call("GET", "/v1/changes")).status).toBe(401);
  const page = await call("GET", "/v1/changes", undefined, STRANGER);
  expect(((await page.json()) as ChangesResponse).records.length).toBe(1);
});

test("records under a new key stay out of sight until it takes over", async () => {
  await put([1, 1, "b2xk"]);
  await putWith(NEXT_KEY, [[2, 1, "bmV3"]]);
  expect(await blobs()).toEqual(["b2xk"]);
  await call("PUT", "/v1/keyring", {
    tokenHash: sha256(OWNER),
    wrappedKey: "Yg==",
    keyId: NEXT_KEY,
  });
  expect(await blobs()).toEqual(["bmV3"]);
  const old = await call("POST", "/v1/records/lookup", {
    keyId: NEXT_KEY,
    ids: [id(1)],
  });
  expect(await old.json()).toEqual({ records: [] });
});

test("an unclaimed server refuses everything but a claim", async () => {
  db = memoryD1();
  expect((await call("GET", "/v1/changes")).status).toBe(401);
});

test("a newer revision wins and a stale one is reported", async () => {
  expect(await put([1, 2, "bmV3"])).toEqual([{ id: id(1), rev: 2 }]);
  expect(await put([1, 1, "b2xk"])).toEqual([{ id: id(1), rev: 2 }]);
  expect(await blobs()).toEqual(["bmV3"]);
  await put([1, 3, "bmV3ZXI="]);
  expect(await blobs()).toEqual(["bmV3ZXI="]);
});

test("an edit that missed another phone's change gets that copy back", async () => {
  await put([1, 1, "YQ=="]);
  await putFrom(1, 2, "aGlkZGVu");
  const kept = { id: id(1), rev: 2, blob: "aGlkZGVu" };
  for (const rev of [2, 3]) {
    expect(await putFrom(1, rev, "cmVhZA==")).toEqual({
      stored: [{ id: id(1), rev: 2 }],
      conflicts: [kept],
      deleted: [],
    });
  }
  expect((await putFrom(1, 2, "aGlkZGVu")).conflicts).toEqual([]);
  expect((await putFrom(2, 3, "bWVyZ2Vk")).conflicts).toEqual([]);
  expect(await blobs()).toEqual(["bWVyZ2Vk"]);
});

test("pages cover every record once", async () => {
  for (const start of [0, 100, 200]) {
    await put(
      ...Array.from(
        { length: start === 200 ? 5 : 100 },
        (_, i): [number, number, string] => [start + i, 1, "YQ=="],
      ),
    );
  }
  const { records } = await allChanges();
  expect(records.sort()).toEqual(Array.from({ length: 205 }, (_, i) => id(i)));
});

test("only changes after the given number are listed", async () => {
  await put([1, 1, "YQ=="], [2, 1, "Yg=="]);
  const { next, tag } = await changes();
  expect(tag).toMatch(/^[0-9a-f]{16}$/);
  expect(await changes(next, tag)).toEqual({
    keyId: KEY,
    records: [],
    deletions: [],
    next,
    tag,
    more: false,
  });
  await put([2, 2, "bmV3"]);
  await call("POST", "/v1/records/delete", { keyId: KEY, ids: [id(1)] });
  const later = await changes(next, tag);
  expect(later.records).toEqual([{ id: id(2), rev: 2, blob: "bmV3" }]);
  expect(later.deletions).toEqual([id(1)]);
  expect((await call("GET", "/v1/changes?since=x")).status).toBe(400);
});

test("rows from before the change numbers are listed too", async () => {
  const old = new Database(":memory:");
  migrate(old, "", "0003");
  db = asD1(old);
  await call("POST", "/v1/claim", KEYRING);
  for (const n of [1, 2]) {
    old.run("INSERT INTO records VALUES (?, ?, 1, 'YQ==', 0)", [id(n), KEY]);
    old.run("INSERT INTO deletions VALUES (?)", [id(n + 2)]);
  }
  migrate(old, "0003");
  expect(await allChanges()).toEqual({
    records: [id(1), id(2)],
    deletions: [id(3), id(4)],
    since: 4,
  });
  await put([5, 1, "YQ=="]);
  expect((await changes(4)).records.map((r) => r.id)).toEqual([id(5)]);
});

test("a number from a lost history starts the listing over", async () => {
  await put([1, 1, "YQ=="], [2, 1, "Yg=="]);
  const { next } = await changes();
  const startOver = {
    keyId: KEY,
    records: [],
    deletions: [],
    next: 0,
    tag: null,
    more: true,
  };
  expect(await changes(next, "f".repeat(16))).toEqual(startOver);
  expect(await changes(next + 1)).toEqual(startOver);
  await put([3, 1, "YQ=="]);
  expect(await changes(next, "f".repeat(16))).toEqual(startOver);
});

for (const last of ["0004", "0005", "~"]) {
  test(`what the old Worker stores before migration ${last} is listed`, async () => {
    const old = new Database(":memory:");
    migrate(old, "", last);
    old.run("INSERT INTO deletions (id) VALUES (?), (?)", [id(1), id(2)]);
    if (last === "0004") {
      old.run(
        "INSERT INTO records (id, key_id, rev, blob, updated_at) VALUES (?, ?, 1, 'YQ==', 0)",
        [id(3), KEY],
      );
    }
    migrate(old, last);
    db = asD1(old);
    await call("POST", "/v1/claim", KEYRING);
    const { records, deletions, since } = await allChanges();
    expect(deletions.sort()).toEqual([id(1), id(2)]);
    expect(records).toEqual(last === "0004" ? [id(3)] : []);
    expect(since).toBe(2 + records.length);
    await put([4, 1, "YQ=="]);
    expect((await changes(since)).records.map((r) => r.id)).toEqual([id(4)]);
  });
}

test("lookup and delete touch only the ids asked for", async () => {
  await put([1, 1, "YQ=="], [2, 1, "Yg=="]);
  const found = await call("POST", "/v1/records/lookup", {
    keyId: KEY,
    ids: [id(2)],
  });
  expect(await found.json()).toEqual({
    records: [{ id: id(2), rev: 1, blob: "Yg==" }],
  });
  await call("POST", "/v1/records/delete", { keyId: KEY, ids: [id(1)] });
  expect(await blobs()).toEqual(["Yg=="]);
});

test("a deleted message can't be uploaded again", async () => {
  await put([1, 1, "YQ=="], [2, 1, "Yg=="]);
  const remove = { keyId: KEY, ids: [id(1), id(3)] };
  await call("POST", "/v1/records/delete", remove);
  await call("POST", "/v1/records/delete", remove);
  for (const base of [0, 1]) {
    expect(await putFrom(base, 2, "YQ==")).toEqual({
      stored: [],
      conflicts: [],
      deleted: [id(1)],
    });
  }
  expect(await blobs()).toEqual(["Yg=="]);
});

test("deletions are listed in pages and outlive a new key", async () => {
  for (let start = 0; start < 1050; start += 50) {
    const ids = Array.from({ length: 50 }, (_, i) => id(start + i));
    await call("POST", "/v1/records/delete", { keyId: KEY, ids });
  }
  await call("PUT", "/v1/keyring", {
    tokenHash: sha256(OWNER),
    wrappedKey: "Yg==",
    keyId: NEXT_KEY,
  });
  const { deletions } = await allChanges();
  expect(deletions.sort()).toEqual(
    Array.from({ length: 1050 }, (_, i) => id(i)),
  );
});

test("a replaced key is refused even with a password that works", async () => {
  await put([1, 1, "YQ=="]);
  await putWith(NEXT_KEY, [[2, 1, "Yg=="]]);
  const keyring = { tokenHash: sha256(OWNER), wrappedKey: "Yg==" };
  await call("PUT", "/v1/keyring", { ...keyring, keyId: NEXT_KEY });

  const records = [{ id: id(3), rev: 1, base: 0, blob: "YQ==" }];
  const ids = [id(1)];
  const refused = [
    await call("PUT", "/v1/records", { keyId: KEY, records }),
    await call("POST", "/v1/records/lookup", { keyId: KEY, ids }),
    await call("POST", "/v1/records/delete", { keyId: KEY, ids }),
    await call("PUT", "/v1/keyring", { ...keyring, keyId: KEY }),
  ];
  expect(refused.map((response) => response.status)).toEqual([
    401, 401, 401, 401,
  ]);
  expect(await blobs()).toEqual(["Yg=="]);
});

test("deleting a message also removes its copy under the next key", async () => {
  await put([1, 1, "b2xk"], [2, 1, "b2xk"]);
  await putWith(NEXT_KEY, [
    [1, 1, "bmV3"],
    [2, 1, "bmV3"],
  ]);
  expect(await blobs()).toEqual(["b2xk", "b2xk"]);
  await call("POST", "/v1/records/delete", { keyId: KEY, ids: [id(1)] });
  await call("PUT", "/v1/keyring", {
    tokenHash: sha256(OWNER),
    wrappedKey: "Yg==",
    keyId: NEXT_KEY,
  });
  expect(await blobs()).toEqual(["bmV3"]);
});

test("malformed batches are rejected", async () => {
  for (const records of [[], [{ id: "x", rev: 1, blob: "YQ==" }], "no"]) {
    expect(
      (await call("PUT", "/v1/records", { keyId: KEY, records })).status,
    ).toBe(400);
  }
});

test("the salt is public, stable and unique to each server", async () => {
  const salt = async () => {
    const response = await worker.fetch(
      new Request("https://backup.test/v1/salt") as Parameters<
        typeof worker.fetch
      >[0],
      { DB: db } as Env,
    );
    return ((await response.json()) as { salt: string }).salt;
  };
  const first = await salt();
  expect(first).toMatch(/^[0-9a-f]{32}$/);
  expect(await salt()).toBe(first);
  db = memoryD1();
  expect(await salt()).not.toBe(first);
});
