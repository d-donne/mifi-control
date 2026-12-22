import { Database } from "bun:sqlite";
import { beforeEach, expect, test } from "bun:test";
import { asD1, migrate } from "./d1";
import { createPhone, expoCrypto, Mifi, type Phone, type Sms } from "./phone";

const NEW = 0;
const READ = 1;
const INBOX = 1;
const url = "https://backup.test";
const login = { url, password: "correct horse battery" };
const next = { url, password: "another long password" };

const sms = (n: number, change: Partial<Sms> = {}): Sms => ({
  Index: 40000 + n,
  Smstat: READ,
  Phone: "Test sender",
  Content: `Message ${n}`,
  Date: "2026-12-22 10:00:00",
  Sca: "",
  SaveType: 0,
  Priority: 0,
  SmsType: 1,
  ...change,
});

let clock = 0;
const receive = (phone: Phone, ...messages: Sms[]) => {
  clock += 1000;
  return phone.ingest([{ box: INBOX, messages }], clock, false);
};

const texts = async (phone: Phone) =>
  (await phone.readRows()).map((row) => row.content).sort();

const unsent = async (phone: Phone) =>
  (await phone.readRows()).filter((row) => row.rev !== row.cloudRev).length;

let server: Database;
let a: Phone;
let b: Phone;

const writes = () =>
  server.query<{ n: number }, []>("SELECT total_changes() AS n").get()?.n;

async function sync(...phones: Phone[]) {
  for (const phone of phones) {
    await phone.syncBackup();
    expect(phone.useBackup.getState().error).toBeNull();
  }
}

/** Syncs both phones until they should be done, then expects silence. */
async function expectSettled() {
  await sync(a, b, a, b);
  const before = writes();
  for (const phone of [a, b]) phone.requests.length = 0;
  for (const phone of [a, b, a, b]) {
    expect(await phone.syncBackup()).toBe(false);
  }
  expect(writes()).toBe(before);
  for (const phone of [a, b]) {
    expect(phone.requests).toEqual(["GET /v1/changes", "GET /v1/changes"]);
    expect(await unsent(phone)).toBe(0);
  }
  expect(await texts(a)).toEqual(await texts(b));
}

beforeEach(async () => {
  server = new Database(":memory:");
  migrate(server);
  const db = asD1(server);
  a = await createPhone(db);
  b = await createPhone(db);
  await a.connectBackup(login, "new");
  await b.connectBackup(login, "existing");
});

test("an idle phone picks up new messages", async () => {
  await receive(a, sms(1), sms(2));
  await sync(a);
  expect(await b.syncBackup()).toBe(true);
  expect(await texts(b)).toEqual(["Message 1", "Message 2"]);
  await expectSettled();
});

test("an idle phone picks up deletions", async () => {
  await receive(a, sms(1), sms(2));
  await sync(a, b);
  await a.eraseMessages([sms(1)]);
  await sync(a);
  b.requests.length = 0;
  expect(await b.syncBackup()).toBe(true);
  expect(await texts(b)).toEqual(["Message 2"]);
  expect(b.requests).toEqual(["GET /v1/changes"]);
  await expectSettled();
});

for (const replaceKey of [false, true]) {
  const change = replaceKey ? "replaced key" : "new password";
  test(`an idle phone notices a ${change}`, async () => {
    await receive(a, sms(1));
    await sync(a, b);
    await a.changePassword(next.password, replaceKey);
    await b.syncBackup();
    expect(b.useBackup.getState().passwordChanged).toBe(true);
    await b.connectBackup(next, "existing");
    expect(await texts(b)).toEqual(["Message 1"]);
    await expectSettled();
  });
}

test("a phone deletes what was removed before a key replacement", async () => {
  await receive(a, sms(1), sms(2));
  await sync(a, b);
  await a.eraseMessages([sms(1)]);
  await sync(a);
  await a.changePassword(next.password, true);
  await b.connectBackup(next, "existing");
  expect(await texts(b)).toEqual(["Message 2"]);
  await expectSettled();
});

for (const off of [true, false]) {
  const state = off ? "with its backup off" : "that was offline";
  test(`a phone ${state} during two key replacements keeps deletions`, async () => {
    await receive(a, sms(1), sms(2));
    await sync(a, b);
    if (off) await b.disconnectBackup();
    await a.eraseMessages([sms(1)]);
    await sync(a);
    const last = { url, password: "yet another password" };
    await a.changePassword(next.password, true);
    await a.changePassword(last.password, true);
    await b.connectBackup(last, "existing");
    expect(await texts(b)).toEqual(["Message 2"]);
    await expectSettled();
    expect(await texts(a)).toEqual(["Message 2"]);
  });
}

for (const request of ["PUT /v1/records", "PUT /v1/keyring"]) {
  test(`a deletion just before ${request} survives a key replacement`, async () => {
    await receive(a, sms(1), sms(2));
    await sync(a, b);
    a.before(request, async () => {
      await b.eraseMessages([sms(1)]);
      await sync(b);
    });
    await a.changePassword(next.password, true);
    await b.connectBackup(next, "existing");
    await expectSettled();
    expect(await texts(a)).toEqual(["Message 2"]);
  });
}

test("a backup from before the id key keeps working", async () => {
  await receive(a, sms(1), sms(2));
  await sync(a, b);
  const { config } = a.useBackup.getState();
  const owner = server
    .query<{ key_id: string }, []>("SELECT key_id FROM owner")
    .get();
  if (!config || !owner) throw new Error("The backup isn't connected");
  const sealed = await expoCrypto.aesEncryptAsync(
    Uint8Array.from(Buffer.from(config.dataKey, "hex")),
    (await a.passwordKeys(config.root)).wrapping,
    { additionalData: new TextEncoder().encode(owner.key_id) },
  );
  server.run("UPDATE owner SET wrapped_key = ?", [
    await sealed.combined("base64"),
  ]);
  const saved = await a.disk.secure.getItemAsync("mifi.smsBackup");
  const { idKey: _, ...older } = JSON.parse(saved ?? "") as { idKey: string };
  await a.disk.secure.setItemAsync("mifi.smsBackup", JSON.stringify(older));

  a = await createPhone(asD1(server), a.disk);
  await b.disconnectBackup();
  await b.connectBackup(login, "existing");
  await expectSettled();
  await a.eraseMessages([sms(1)]);
  await sync(a);
  await a.changePassword(next.password, true);
  await b.connectBackup(next, "existing");
  await expectSettled();
  expect(await texts(b)).toEqual(["Message 2"]);
});

test("phones that saw the same messages settle", async () => {
  await receive(a, sms(1), sms(2));
  await receive(b, sms(1), sms(2));
  await expectSettled();
});

test("the longer text and the newer status reach both phones", async () => {
  await receive(a, sms(1, { Content: "Part", Smstat: NEW }));
  await sync(a, b);
  await receive(b, sms(1, { Content: "Part one and two", Smstat: READ }));
  await expectSettled();
  for (const phone of [a, b]) {
    const [row] = await phone.readRows();
    expect(row).toMatchObject({ content: "Part one and two", smstat: READ });
  }
});

test("different texts of the same length settle on one", async () => {
  await receive(a, sms(1, { Content: "aaaa" }));
  await receive(b, sms(1, { Content: "bbbb" }));
  await expectSettled();
});

test("edits made on both phones at once settle", async () => {
  await receive(a, sms(1, { Smstat: NEW, Content: "Part" }));
  await sync(a, b);
  await receive(a, sms(1, { Smstat: READ, Content: "Part" }));
  await receive(b, sms(1, { Smstat: NEW, Content: "Part one" }));
  await expectSettled();
  expect(await texts(a)).toEqual(["Part one"]);
});

test("an interrupted pull is repeated", async () => {
  const messages = Array.from({ length: 250 }, (_, i) => sms(i));
  await receive(a, ...messages);
  await sync(a);
  b.failAfter(2);
  await b.syncBackup();
  expect(b.useBackup.getState().error).not.toBeNull();
  await sync(b);
  expect((await texts(b)).length).toBe(250);
  await expectSettled();
});

/** Puts back everything the server held when this was called. */
function snapshot(): () => void {
  const tables = server
    .query<{ name: string }, []>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    )
    .all()
    .map(({ name }) => name);
  for (const name of tables) {
    server.run(`CREATE TEMP TABLE saved_${name} AS SELECT * FROM main.${name}`);
  }
  return () => {
    for (const name of tables) {
      if (name === "change_counter" || name === "change_tags") continue;
      server.run(`DELETE FROM main.${name}`);
      server.run(`INSERT INTO main.${name} SELECT * FROM saved_${name}`);
    }
    server.run(
      "UPDATE change_counter SET value = (SELECT value FROM saved_change_counter)",
    );
    server.run("DELETE FROM change_tags");
    server.run("INSERT INTO change_tags SELECT * FROM saved_change_tags");
  };
}

for (const added of [0, 2, 5]) {
  test(`a restored server gets lost messages back after ${added} new ones`, async () => {
    await receive(b, sms(1));
    await sync(b);
    const restore = snapshot();
    await receive(b, sms(2), sms(3));
    await sync(b, b);
    restore();
    a = await createPhone(asD1(server));
    await a.connectBackup(login, "existing");
    await receive(a, ...Array.from({ length: added }, (_, i) => sms(10 + i)));
    await sync(a, b);
    await expectSettled();
    expect(await texts(a)).toContain("Message 2");
    expect((await texts(a)).length).toBe(3 + added);
  });
}

test("a deletion after a failed reconnect still reaches the server", async () => {
  await receive(a, sms(1), sms(2));
  await sync(a, b);
  await a.changePassword(next.password, true);
  b.failAfter(3);
  await expect(b.connectBackup(next, "existing")).rejects.toThrow();
  await b.disconnectBackup();
  await b.eraseMessages([sms(1)]);
  await b.syncBackup();
  await b.connectBackup(next, "existing");
  expect(await texts(b)).toEqual(["Message 2"]);
  await expectSettled();
  expect(await texts(a)).toEqual(["Message 2"]);
});

test("a deletion from before an older version replaced the key is kept", async () => {
  await receive(a, sms(1), sms(2));
  await sync(a, b);
  await a.eraseMessages([sms(1)]);
  await sync(a);
  // The older version named messages with the new data key.
  await a.changePassword(next.password, true);
  await a.disconnectBackup();
  server.run("DELETE FROM owner");
  server.run("DELETE FROM records");
  await a.connectBackup(next, "new");
  await b.connectBackup(next, "existing");
  expect(await texts(b)).toEqual(["Message 2"]);
  await expectSettled();
  expect(await texts(a)).toEqual(["Message 2"]);
});

test("a wrong password stays noticed while the server can't be reached", async () => {
  await a.changePassword(next.password, false);
  await b.syncBackup();
  b.failAfter(1);
  await b.syncBackup();
  expect(b.useBackup.getState()).toMatchObject({ passwordChanged: true });
  expect(b.useBackup.getState().error).toContain("Can't reach");
  await b.connectBackup(next, "existing");
  expect(b.useBackup.getState().passwordChanged).toBe(false);
});

const capture = async (phone: Phone, mifi: Mifi) => {
  await Bun.sleep(2);
  return phone.captureSms(mifi);
};

test("a new message is announced even if the backup had it first", async () => {
  const mifi = new Mifi();
  mifi.inbox = [sms(1, { Smstat: NEW })];
  for (const phone of [a, b]) {
    expect((await capture(phone, mifi)).arrived).toEqual([]);
  }
  mifi.inbox = [...mifi.inbox, sms(2, { Smstat: NEW })];
  await capture(a, mifi);
  await sync(a, b);
  expect(await texts(b)).toEqual(["Message 1", "Message 2"]);
  const { arrived } = await capture(b, mifi);
  expect(arrived.map((m) => m.Content)).toEqual(["Message 2"]);
  expect((await capture(b, mifi)).arrived).toEqual([]);
});

test("a phone new to the MiFi doesn't announce what is already there", async () => {
  const mifi = new Mifi();
  mifi.inbox = [sms(1, { Smstat: NEW })];
  await capture(a, mifi);
  await sync(a, b);
  expect((await capture(b, mifi)).arrived).toEqual([]);
});

test("deleting a message from the backup also clears it from the MiFi", async () => {
  const mifi = new Mifi();
  mifi.inbox = [sms(1), sms(2)];
  await capture(a, mifi);
  await sync(a, b);
  mifi.reachable = false;
  const { messages } = await capture(b, mifi);
  const chosen = messages.filter((m) => m.Content === "Message 1");
  await expect(b.deleteEverywhere(mifi, chosen)).rejects.toThrow();
  expect(await texts(b)).toEqual(["Message 1", "Message 2"]);
  mifi.reachable = true;
  await b.deleteEverywhere(mifi, chosen);
  expect(mifi.inbox.map((m) => m.Content)).toEqual(["Message 2"]);
  await expectSettled();
  expect(await texts(a)).toEqual(["Message 2"]);
});

test("a message seen leaving the MiFi can be deleted away from it", async () => {
  const mifi = new Mifi();
  mifi.inbox = [sms(1), sms(2)];
  await capture(a, mifi);
  mifi.inbox = [sms(2)];
  const { messages } = await capture(a, mifi);
  mifi.reachable = false;
  await a.deleteEverywhere(
    mifi,
    messages.filter((m) => m.Content === "Message 1"),
  );
  expect(await texts(a)).toEqual(["Message 2"]);
});

test("an archive from the first version is upgraded", async () => {
  const mifi = new Mifi();
  mifi.inbox = [sms(1, { Smstat: NEW })];
  await capture(a, mifi);
  await sync(a);
  const saved = await a.disk.secure.getItemAsync("mifi.smsArchive");
  const { file } = JSON.parse(saved ?? "") as { file: string };
  const archive = await a.disk.sqlite.openDatabaseAsync(file);
  await archive.execAsync(`
    ALTER TABLE messages DROP COLUMN mifiSeenAt;
    DROP TABLE cloud_state;
    PRAGMA user_version = 1;
  `);
  a = await createPhone(asD1(server), a.disk);
  mifi.inbox = [...mifi.inbox, sms(2, { Smstat: NEW })];
  const { arrived } = await capture(a, mifi);
  expect(arrived.map((m) => m.Content)).toEqual(["Message 2"]);
  await expectSettled();
});
