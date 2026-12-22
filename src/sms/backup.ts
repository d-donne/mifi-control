import * as SecureStore from "expo-secure-store";
import { create } from "zustand";
import {
  acknowledge,
  dropErased,
  dropNeverUploaded,
  eraseArchive,
  erasedRows,
  eraseRows,
  pendingRows,
  readRows,
  readStats,
  resetCloudState,
  restoreRows,
  type Acknowledgement,
  type ArchiveKey,
  type ArchiveRow,
  type RestoredRow,
} from "./archive";
import {
  allDeletions,
  allRecords,
  claimServer,
  CLOUD_BATCH,
  deleteRecords,
  fetchKeyring,
  fetchSalt,
  lookupRecords,
  putRecords,
  replaceKeyring,
  WrongPasswordError,
  type CloudServer,
} from "./cloud";
import { openRecord, sealRow } from "./records";
import {
  backupRoot,
  dataKeys,
  generateDataKey,
  hashToken,
  lockDataKey,
  passwordKeys,
  recordId,
  unlockDataKey,
  type DataKeys,
} from "./keys";
import type { Keyring } from "@/worker/src/protocol";
import { createQueue } from "./lock";

const KEYS = {
  config: "mifi.smsBackup",
  prefs: "mifi.smsBackupPrefs",
} as const;

export interface BackupLogin {
  url: string;
  password: string;
}

/** Only "new" may take over a server that has no backup yet. */
export type ConnectMode = "new" | "existing";

interface BackupConfig extends BackupLogin {
  /** Kept so the slow password step runs only once. */
  root: string;
  dataKey: string;
}

export interface BackupPrefs {
  autoCleanup: boolean;
  background: boolean;
}

interface BackupState {
  config: BackupConfig | null;
  prefs: BackupPrefs;
  error: string | null;
  /** The server refused our password or key: another phone changed it. */
  passwordChanged: boolean;
}

export const useBackup = create<BackupState>()(() => ({
  config: null,
  prefs: { autoCleanup: false, background: true },
  error: null,
  passwordChanged: false,
}));

function parseObject(raw: string | null): Record<string, unknown> {
  const value: unknown = raw ? JSON.parse(raw) : null;
  return typeof value === "object" && value !== null ? { ...value } : {};
}

async function hydrate(): Promise<void> {
  const [config, prefs] = await Promise.all([
    SecureStore.getItemAsync(KEYS.config).then(parseObject),
    SecureStore.getItemAsync(KEYS.prefs).then(parseObject),
  ]);
  useBackup.setState({
    config:
      typeof config.url === "string" &&
      typeof config.password === "string" &&
      typeof config.root === "string" &&
      typeof config.dataKey === "string"
        ? {
            url: config.url,
            password: config.password,
            root: config.root,
            dataKey: config.dataKey,
          }
        : null,
    prefs: {
      autoCleanup: prefs.autoCleanup === true,
      background: prefs.background !== false,
    },
  });
}

/** Resolves once the saved settings are in the store. */
export const backupReady: Promise<void> = hydrate().catch((e: unknown) =>
  useBackup.setState({ error: messageOf(e) }),
);

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export async function setBackupPrefs(
  change: Partial<BackupPrefs>,
): Promise<void> {
  const prefs = { ...useBackup.getState().prefs, ...change };
  useBackup.setState({ prefs });
  await SecureStore.setItemAsync(KEYS.prefs, JSON.stringify(prefs));
}

interface Session {
  server: CloudServer;
  keys: DataKeys;
}

async function openSession(config: BackupConfig): Promise<Session> {
  const { token } = await passwordKeys(config.root);
  return {
    server: { url: config.url, token },
    keys: await dataKeys(config.dataKey),
  };
}

/** Connecting, syncing and password changes never overlap. */
const exclusively = createQueue();

async function saveConfig(config: BackupConfig): Promise<void> {
  await SecureStore.setItemAsync(KEYS.config, JSON.stringify(config));
  useBackup.setState({ config, error: null, passwordChanged: false });
}

let current: { config: BackupConfig; session: Promise<Session> } | null = null;

function session(): Promise<Session> | null {
  const { config } = useBackup.getState();
  if (!config) return null;
  if (current?.config !== config) {
    current = { config, session: openSession(config) };
  }
  return current.session;
}

interface Restored {
  held: ArchiveKey[];
  unreadable: number;
}

async function restore({ server, keys }: Session): Promise<Restored> {
  const held: ArchiveKey[] = [];
  let unreadable = 0;
  for await (const records of allRecords(server)) {
    const opened = await Promise.allSettled(
      records.map((record) => openRecord(keys, record)),
    );
    const rows = opened
      .filter(
        (result): result is PromiseFulfilledResult<RestoredRow> =>
          result.status === "fulfilled",
      )
      .map((result) => result.value);
    unreadable += records.length - rows.length;
    if (rows.length > 0) await restoreRows(rows);
    for (const { box, idx, date, phone } of rows) {
      held.push({ box, idx, date, phone });
    }
  }
  return { held, unreadable };
}

/**
 * Another phone's deletions, wherever this one still has the message. They stay
 * queued as our own, so they also reach the cloud under the current key.
 */
async function applyDeletions(
  server: CloudServer,
  madeWith: DataKeys[],
): Promise<void> {
  const deleted = new Set<string>();
  for await (const ids of allDeletions(server)) {
    for (const id of ids) deleted.add(id);
  }
  if (deleted.size === 0) return;
  const rows = await readRows();
  await eraseRows(
    rows.filter((row) =>
      madeWith.some((keys) => deleted.has(recordId(keys, row))),
    ),
  );
}

/** Throws if another phone changed the password or replaced the data key. */
async function checkCurrentKey({ server, keys }: Session): Promise<void> {
  const { keyId } = await fetchKeyring(server);
  if (keyId !== keys.keyId) {
    throw new WrongPasswordError(
      "The encryption key was replaced on another phone",
    );
  }
}

async function existingKeyring(server: CloudServer): Promise<Keyring> {
  try {
    return await fetchKeyring(server);
  } catch (e) {
    if (!(e instanceof WrongPasswordError)) throw e;
    throw new WrongPasswordError(
      "Wrong password, or this server has no backup yet",
    );
  }
}

async function connect(login: BackupLogin, mode: ConnectMode): Promise<number> {
  const root = await backupRoot(login.password, () => fetchSalt(login.url));
  const password = await passwordKeys(root);
  const server = { url: login.url, token: password.token };
  const keyring =
    mode === "existing"
      ? await existingKeyring(server)
      : await claimServer(
          server,
          await lockDataKey(password, await generateDataKey()),
        );
  const dataKey = await unlockDataKey(password, keyring);
  const config = { ...login, root, dataKey };
  const opened = await openSession(config);
  const { held, unreadable } = await restore(opened);
  // Deletions from before a key change are listed under the key we had then.
  const previous = useBackup.getState().config;
  await applyDeletions(server, [
    opened.keys,
    ...(previous ? [await dataKeys(previous.dataKey)] : []),
  ]);
  await resetCloudState(held);
  await saveConfig(config);
  return unreadable;
}

/**
 * Turns the backup on, first bringing back whatever the server already holds.
 * Returns how many cloud copies couldn't be decrypted.
 */
export function connectBackup(
  login: BackupLogin,
  mode: ConnectMode,
): Promise<number> {
  return exclusively(() => connect(login, mode));
}

async function disconnect(): Promise<void> {
  await SecureStore.deleteItemAsync(KEYS.config);
  useBackup.setState({ config: null, error: null, passwordChanged: false });
}

export function disconnectBackup(): Promise<void> {
  return exclusively(disconnect);
}

async function backUpBeforeErasing(opened: Session): Promise<void> {
  // An archive that can't be read has nothing left to upload.
  if (!(await readStats().catch(() => null))) return;
  try {
    await checkCurrentKey(opened);
    await uploadPending(opened);
  } catch (e) {
    const reason = messageOf(e).replace(/\.$/, "");
    throw new Error(
      `Nothing was erased, because some messages may not be backed up. ${reason}. To erase anyway, turn off the backup first.`,
      { cause: e },
    );
  }
}

/** The cloud copy stays; the backup turns off so it isn't pulled back. */
export function eraseLocalArchive(): Promise<void> {
  return exclusively(async () => {
    const opened = await session();
    if (opened) {
      await backUpBeforeErasing(opened);
      // Deletions the server can't take now stay queued in the archive.
      await eraseFromCloud(opened).catch(() => undefined);
    }
    await eraseArchive();
    await disconnect();
  });
}

interface Upload {
  acks: Acknowledgement[];
  /** Copies another phone changed first, to merge and upload again. */
  newer: RestoredRow[];
  /** Rows refused because another phone deleted them. */
  deleted: ArchiveRow[];
}

async function upload(
  { server, keys }: Session,
  rows: ArchiveRow[],
): Promise<Upload> {
  const records = await Promise.all(rows.map((row) => sealRow(keys, row)));
  const response = await putRecords(server, { keyId: keys.keyId, records });
  const stored = new Map(response.stored.map(({ id, rev }) => [id, rev]));
  const conflicts = new Map(response.conflicts.map((copy) => [copy.id, copy]));
  const refused = new Set(response.deleted);
  const acks: Acknowledgement[] = [];
  const newer: RestoredRow[] = [];
  const deleted: ArchiveRow[] = [];
  for (const [i, row] of rows.entries()) {
    const id = records[i]?.id ?? "";
    if (refused.has(id)) {
      deleted.push(row);
      continue;
    }
    const rev = stored.get(id);
    if (rev === undefined) {
      throw new Error("The backup server didn't keep every message");
    }
    const conflict = conflicts.get(id);
    const copy =
      conflict && (await openRecord(keys, conflict).catch(() => null));
    if (copy) newer.push(copy);
    else acks.push({ id: row.id, stored: rev, refused: Boolean(conflict) });
  }
  return { acks, newer, deleted };
}

async function uploadPending(opened: Session): Promise<void> {
  for (;;) {
    const rows = await pendingRows(CLOUD_BATCH);
    if (rows.length === 0) return;
    const { acks, newer, deleted } = await upload(opened, rows);
    await acknowledge(acks);
    if (deleted.length > 0) await eraseRows(deleted);
    if (newer.length > 0) await restoreRows(newer);
  }
}

/**
 * Uploads the whole archive under a new data key, next to the current copy.
 * The server goes on using the old key until the keyring is replaced.
 */
async function uploadUnderNewKey(
  opened: Session,
  dataKey: string,
): Promise<Acknowledgement[]> {
  // Another phone may have uploaded messages this one doesn't have.
  await restore(opened);
  await applyDeletions(opened.server, [opened.keys]);
  const next = { server: opened.server, keys: await dataKeys(dataKey) };
  const rows = await readRows();
  const acks: Acknowledgement[] = [];
  for (let start = 0; start < rows.length; start += CLOUD_BATCH) {
    const batch = rows.slice(start, start + CLOUD_BATCH);
    acks.push(...(await upload(next, batch)).acks);
  }
  // Another phone may have deleted some of them during the upload.
  await applyDeletions(opened.server, [opened.keys]);
  return acks;
}

/**
 * A new password only re-locks the data key. Replacing that key too encrypts
 * every message again, for when someone may have got hold of it.
 */
export function changePassword(
  password: string,
  replaceDataKey: boolean,
): Promise<void> {
  return exclusively(async () => {
    const { config } = useBackup.getState();
    if (!config) throw new Error("Turn on the backup first");
    const opened = await openSession(config);
    const root = await backupRoot(password, () => fetchSalt(config.url));
    // The old password must stop working, or other phones keep the old key.
    if (root === config.root) {
      throw new Error(
        "Choose a password that's different from the current one",
      );
    }
    await checkCurrentKey(opened);
    const next = await passwordKeys(root);
    const dataKey = replaceDataKey ? await generateDataKey() : config.dataKey;
    const acks = replaceDataKey
      ? await uploadUnderNewKey(opened, dataKey)
      : null;

    await replaceKeyring(opened.server, next.token, {
      ...(await lockDataKey(next, dataKey)),
      tokenHash: hashToken(next.token),
    });
    await saveConfig({ url: config.url, password, root, dataKey });
    if (acks) {
      await resetCloudState([]);
      await acknowledge(acks);
    }
  });
}

async function eraseFromCloud({ server, keys }: Session): Promise<void> {
  for (;;) {
    const rows = await erasedRows(CLOUD_BATCH);
    if (rows.length === 0) return;
    await deleteRecords(server, {
      keyId: keys.keyId,
      ids: rows.map((row) => recordId(keys, row)),
    });
    await dropErased(rows);
  }
}

let syncing: Promise<void> | null = null;

async function sync(): Promise<void> {
  await backupReady;
  const opening = session();
  try {
    if (!opening) {
      await dropNeverUploaded();
      return;
    }
    const opened = await opening;
    await uploadPending(opened);
    await eraseFromCloud(opened);
    useBackup.setState({ error: null, passwordChanged: false });
  } catch (e) {
    useBackup.setState({
      error: messageOf(e),
      passwordChanged: e instanceof WrongPasswordError,
    });
  }
}

/** Never rejects: the last failure is kept in the store as `error`. */
export function syncBackup(): Promise<void> {
  syncing ??= exclusively(sync).finally(() => {
    syncing = null;
  });
  return syncing;
}

/** Downloads and decrypts the cloud copies, keeping rows whose text matches. */
export async function verifiedInCloud(
  rows: ArchiveRow[],
): Promise<ArchiveRow[]> {
  const opening = session();
  if (!opening) throw new Error("Turn on the backup first");
  const { server, keys } = await opening;
  const verified: ArchiveRow[] = [];
  for (let start = 0; start < rows.length; start += CLOUD_BATCH) {
    const batch = new Map(
      rows
        .slice(start, start + CLOUD_BATCH)
        .map((row) => [recordId(keys, row), row]),
    );
    const copies = await lookupRecords(server, {
      keyId: keys.keyId,
      ids: [...batch.keys()],
    });
    for (const record of copies) {
      const row = batch.get(record.id);
      const copy = await openRecord(keys, record).catch(() => null);
      if (row && copy?.content === row.content) verified.push(row);
    }
  }
  return verified;
}
