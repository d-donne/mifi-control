import type { CloudRecord, PutRecord } from "@/worker/src/protocol";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { AESSealedData, aesDecryptAsync, aesEncryptAsync } from "expo-crypto";
import type { ArchiveRow, RestoredRow } from "./archive";
import { recordId, type DataKeys } from "./keys";

const FORMAT = 1;
/** Ciphertext lengths reveal only which multiple of this a message fits in. */
const PAD_BYTES = 256;
const SPACE = 0x20;

type RecordBody = Omit<RestoredRow, "rev">;

function associatedData(id: string, rev: number): Uint8Array {
  return utf8ToBytes(`${id}|${rev}|${FORMAT}`);
}

function pad(json: string): Uint8Array {
  const bytes = utf8ToBytes(json);
  const padded = new Uint8Array(
    Math.ceil(bytes.length / PAD_BYTES) * PAD_BYTES,
  ).fill(SPACE);
  padded.set(bytes);
  return padded;
}

function isBody(value: unknown): value is RecordBody {
  if (typeof value !== "object" || value === null) return false;
  const body = value as Partial<Record<keyof RecordBody, unknown>>;
  return (
    [body.date, body.phone, body.content, body.sca].every(
      (field) => typeof field === "string",
    ) &&
    [
      body.box,
      body.idx,
      body.smstat,
      body.smsType,
      body.saveType,
      body.priority,
      body.firstSeenAt,
    ].every((field) => typeof field === "number")
  );
}

export async function sealRow(
  keys: DataKeys,
  row: ArchiveRow,
): Promise<PutRecord> {
  const body: RecordBody = {
    box: row.box,
    idx: row.idx,
    date: row.date,
    phone: row.phone,
    content: row.content,
    smstat: row.smstat,
    smsType: row.smsType,
    sca: row.sca,
    saveType: row.saveType,
    priority: row.priority,
    firstSeenAt: row.firstSeenAt,
  };
  const id = recordId(keys, row);
  const sealed = await aesEncryptAsync(pad(JSON.stringify(body)), keys.record, {
    additionalData: associatedData(id, row.rev),
  });
  return {
    id,
    rev: row.rev,
    base: row.cloudRev,
    blob: await sealed.combined("base64"),
  };
}

export async function openRecord(
  keys: DataKeys,
  record: CloudRecord,
): Promise<RestoredRow> {
  const bytes = await aesDecryptAsync(
    AESSealedData.fromCombined(record.blob),
    keys.record,
    { additionalData: associatedData(record.id, record.rev) },
  );
  const body: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!isBody(body) || recordId(keys, body) !== record.id) {
    throw new Error("Unreadable backup record");
  }
  return { ...body, rev: record.rev };
}
