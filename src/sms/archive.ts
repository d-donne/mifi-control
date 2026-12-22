import { messageTime } from "@/src/api/routes";
import { Smstat, type SmsMessage } from "@/src/api/types/sms";
import { AESEncryptionKey } from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import {
  deleteDatabaseAsync,
  openDatabaseAsync,
  type SQLiteDatabase,
} from "expo-sqlite";
import * as sql from "./archiveSql";

const STORE_KEY = "mifi.smsArchive";

export interface ArchiveFacts {
  box: number;
  idx: number;
  date: string;
  phone: string;
  content: string;
  smstat: number;
  smsType: number;
  sca: string;
  saveType: number;
  priority: number;
}

export interface ArchiveRow extends ArchiveFacts {
  id: number;
  firstSeenAt: number;
  lastSeenAt: number;
  onDevice: 0 | 1;
  rev: number;
  /** The `rev` the cloud confirmed; 0 before the first upload. */
  cloudRev: number;
}

export type ArchiveKey = Pick<ArchiveFacts, "box" | "idx" | "date" | "phone">;

export interface RestoredRow extends ArchiveFacts {
  firstSeenAt: number;
  rev: number;
}

export interface ArchiveStats {
  total: number;
  backedUp: number;
}

/** After uploading row `id`, the cloud holds revision `stored`. */
export interface Acknowledgement {
  id: number;
  stored: number;
  /** The cloud kept another copy instead of ours. */
  refused: boolean;
}

interface ArchiveFile {
  file: string;
  key: string;
}

function parseArchiveFile(raw: string): ArchiveFile {
  const value: unknown = JSON.parse(raw);
  if (
    typeof value === "object" &&
    value !== null &&
    "file" in value &&
    typeof value.file === "string" &&
    "key" in value &&
    typeof value.key === "string" &&
    /^[0-9a-f]{64}$/.test(value.key)
  ) {
    return { file: value.file, key: value.key };
  }
  throw new Error("The message archive key is damaged");
}

/** A lost key makes its file unreadable, so a new key always gets a new file. */
async function archiveFile(): Promise<ArchiveFile> {
  const raw = await SecureStore.getItemAsync(STORE_KEY);
  if (raw) return parseArchiveFile(raw);
  const key = await (await AESEncryptionKey.generate()).encoded("hex");
  const created = { file: `sms-${Date.now()}.db`, key: key.toLowerCase() };
  await SecureStore.setItemAsync(STORE_KEY, JSON.stringify(created));
  return created;
}

async function open(): Promise<SQLiteDatabase> {
  const { file, key } = await archiveFile();
  const db = await openDatabaseAsync(file);
  try {
    // Without SQLCipher in the binary, PRAGMA key is ignored and the file is plain text.
    if (!(await db.getFirstAsync("PRAGMA cipher_version"))) {
      throw new Error("This build can't encrypt the message archive");
    }
    await db.execAsync(`PRAGMA key = "x'${key}'"`);
    await db.execAsync("PRAGMA journal_mode = WAL");
    const version = await db.getFirstAsync<{ user_version: number }>(
      "PRAGMA user_version",
    );
    if ((version?.user_version ?? 0) < sql.SCHEMA_VERSION) {
      await db.execAsync(sql.CREATE_SCHEMA);
    }
    return db;
  } catch (e) {
    await db.closeAsync().catch(() => undefined);
    throw e;
  }
}

let opening: Promise<SQLiteDatabase> | null = null;

function track(database: Promise<SQLiteDatabase>): Promise<SQLiteDatabase> {
  const attempt = database.catch((e: unknown) => {
    if (opening === attempt) opening = null;
    throw e;
  });
  opening = attempt;
  return attempt;
}

function archive(): Promise<SQLiteDatabase> {
  return opening ?? track(open());
}

/** Dropping the key makes the old file unreadable even if it can't be deleted. */
async function startOver(): Promise<SQLiteDatabase> {
  const raw = await SecureStore.getItemAsync(STORE_KEY).catch(() => null);
  await SecureStore.deleteItemAsync(STORE_KEY);
  const file = /sms-\d+\.db/.exec(raw ?? "")?.[0];
  if (file) await deleteDatabaseAsync(file).catch(() => undefined);
  return open();
}

function toKeys(messages: SmsMessage[]): string {
  return JSON.stringify(
    messages.map((m) => ({ idx: m.Index, date: m.Date, phone: m.Phone })),
  );
}

function toFacts(message: SmsMessage, box: number): ArchiveFacts {
  return {
    box,
    idx: message.Index,
    date: message.Date,
    phone: message.Phone,
    content: message.Content,
    smstat: message.Smstat,
    smsType: message.SmsType,
    sca: message.Sca,
    saveType: message.SaveType,
    priority: message.Priority,
  };
}

export function toMessage(row: ArchiveRow): SmsMessage {
  const message = {
    Index: row.idx,
    Smstat:
      row.smstat === Smstat.NEW && !row.onDevice ? Smstat.READ : row.smstat,
    Phone: row.phone,
    Content: row.content,
    Date: row.date,
    Sca: row.sca,
    SaveType: row.saveType,
    Priority: row.priority,
    SmsType: row.smsType,
    archived: !row.onDevice,
  };
  return { ...message, time: messageTime(message) };
}

/** Pending sends are left out until the MiFi reports how they ended. */
export async function ingest(
  boxes: { box: number; messages: SmsMessage[] }[],
  fetchedAt: number,
  complete: boolean,
): Promise<void> {
  const db = await archive();
  const facts = boxes.flatMap(({ box, messages }) =>
    messages
      .filter((m) => m.Smstat !== Smstat.PENDING)
      .map((m) => toFacts(m, box)),
  );
  await db.runAsync(sql.INGEST, JSON.stringify(facts), fetchedAt);
  if (complete) await db.runAsync(sql.MARK_ABSENT, fetchedAt);
}

export async function readRows(): Promise<ArchiveRow[]> {
  return (await archive()).getAllAsync<ArchiveRow>(sql.SELECT_ROWS);
}

export async function eraseMessages(messages: SmsMessage[]): Promise<void> {
  await (await archive()).runAsync(sql.ERASE, toKeys(messages));
}

export async function eraseRows(rows: ArchiveRow[]): Promise<void> {
  await (
    await archive()
  ).runAsync(sql.ERASE_ROWS, JSON.stringify(rows.map((r) => r.id)));
}

export async function pendingRows(limit: number): Promise<ArchiveRow[]> {
  return (await archive()).getAllAsync<ArchiveRow>(sql.SELECT_PENDING, limit);
}

export async function erasedRows(limit: number): Promise<ArchiveRow[]> {
  return (await archive()).getAllAsync<ArchiveRow>(sql.SELECT_ERASED, limit);
}

export async function dropErased(rows: ArchiveRow[]): Promise<void> {
  await (
    await archive()
  ).runAsync(sql.DROP_ERASED, JSON.stringify(rows.map((r) => r.id)));
}

/** Erased messages the cloud never had need no trace to delete it there. */
export async function dropNeverUploaded(): Promise<void> {
  await (await archive()).runAsync(sql.DROP_NEVER_UPLOADED);
}

export async function acknowledge(acks: Acknowledgement[]): Promise<void> {
  await (await archive()).runAsync(sql.ACKNOWLEDGE, JSON.stringify(acks));
}

export async function restoreRows(rows: RestoredRow[]): Promise<void> {
  await (await archive()).runAsync(sql.RESTORE, JSON.stringify(rows));
}

/** Marks everything as not uploaded, except the messages in `held`. */
export async function resetCloudState(held: ArchiveKey[]): Promise<void> {
  await (await archive()).runAsync(sql.RESET_CLOUD, JSON.stringify(held));
}

export async function readStats(): Promise<ArchiveStats> {
  const stats = await (
    await archive()
  ).getFirstAsync<ArchiveStats>(sql.SELECT_STATS);
  return stats ?? { total: 0, backedUp: 0 };
}

/** A damaged archive is replaced by a new one. */
export async function eraseArchive(): Promise<void> {
  const db = await archive().catch(() => null);
  try {
    if (db) return await db.execAsync(`${sql.CLEAR}; VACUUM;`);
  } catch {
    await db?.closeAsync().catch(() => undefined);
  }
  await track(startOver());
}
