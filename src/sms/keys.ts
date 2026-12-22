import { hkdf } from "@noble/hashes/hkdf.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  bytesToHex,
  concatBytes,
  hexToBytes,
  utf8ToBytes,
} from "@noble/hashes/utils.js";
import {
  AESEncryptionKey,
  AESSealedData,
  aesDecryptAsync,
  aesEncryptAsync,
} from "expo-crypto";
import type { Keyring } from "@/worker/src/protocol";
import { argon2 } from "react-native-quick-crypto";

// Crockford's alphabet: no I, L, O or U to misread.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ROOT_BYTES = 32;
const CHECKSUM_BYTES = 3;
const CODE_LENGTH = ((ROOT_BYTES + CHECKSUM_BYTES) * 8) / 5;

export const MIN_PASSWORD_LENGTH = 12;

// Changing any of these locks every password-protected backup.
const ARGON2 = { memory: 64 * 1024, passes: 3, parallelism: 4 } as const;

/** What the password unlocks: access to the server, and the data key. */
export interface PasswordKeys {
  /** Bearer token for the backup server. */
  token: string;
  wrapping: AESEncryptionKey;
}

/** What encrypts the messages; a new password leaves it unchanged. */
export interface DataKeys {
  keyId: string;
  record: AESEncryptionKey;
  id: Uint8Array;
}

function checksum(root: Uint8Array): Uint8Array {
  return sha256(root).slice(0, CHECKSUM_BYTES);
}

export function encodeRecoveryCode(root: Uint8Array): string {
  let bits = "";
  for (const byte of concatBytes(root, checksum(root))) {
    bits += byte.toString(2).padStart(8, "0");
  }
  const letters = (bits.match(/.{5}/g) ?? []).map((group) =>
    ALPHABET.charAt(Number.parseInt(group, 2)),
  );
  return (letters.join("").match(/.{4}/g) ?? []).join("-");
}

/** Returns null for anything mistyped or incomplete. */
export function decodeRecoveryCode(code: string): Uint8Array | null {
  const letters = code
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (letters.length !== CODE_LENGTH) return null;
  let bits = "";
  for (const letter of letters) {
    const value = ALPHABET.indexOf(letter);
    if (value === -1) return null;
    bits += value.toString(2).padStart(5, "0");
  }
  const bytes = Uint8Array.from(bits.match(/.{8}/g) ?? [], (group) =>
    Number.parseInt(group, 2),
  );
  const root = bytes.slice(0, ROOT_BYTES);
  return bytesToHex(checksum(root)) === bytesToHex(bytes.slice(ROOT_BYTES))
    ? root
    : null;
}

export async function generateRecoveryCode(): Promise<string> {
  return encodeRecoveryCode(await (await AESEncryptionKey.generate()).bytes());
}

function stretchPassword(password: string, salt: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    argon2(
      "argon2id",
      {
        ...ARGON2,
        message: utf8ToBytes(password.normalize("NFKC")),
        nonce: hexToBytes(salt),
        tagLength: ROOT_BYTES,
      },
      (error, key) => (error ? reject(error) : resolve(Uint8Array.from(key))),
    );
  });
}

/** A recovery code is already random; anything else is stretched as a password. */
export async function backupRoot(
  password: string,
  fetchSalt: () => Promise<string>,
): Promise<string> {
  const root =
    decodeRecoveryCode(password) ??
    (await stretchPassword(password, await fetchSalt()));
  return bytesToHex(root);
}

function deriver(secretHex: string) {
  const secret = hexToBytes(secretHex);
  return (purpose: string, length = 32) =>
    hkdf(
      sha256,
      secret,
      undefined,
      utf8ToBytes(`mifi-sms/v1/${purpose}`),
      length,
    );
}

export async function passwordKeys(root: string): Promise<PasswordKeys> {
  const derive = deriver(root);
  return {
    token: bytesToHex(derive("token")),
    wrapping: await AESEncryptionKey.import(derive("wrapping")),
  };
}

export async function dataKeys(dataKey: string): Promise<DataKeys> {
  const derive = deriver(dataKey);
  return {
    keyId: bytesToHex(derive("key-id", 16)),
    record: await AESEncryptionKey.import(derive("record")),
    id: derive("id"),
  };
}

export async function generateDataKey(): Promise<string> {
  return bytesToHex(await (await AESEncryptionKey.generate()).bytes());
}

/** The server recognises a password by this, and stores nothing that signs in. */
export function hashToken(token: string): string {
  return bytesToHex(sha256(utf8ToBytes(token)));
}

export async function lockDataKey(
  { wrapping }: PasswordKeys,
  dataKey: string,
): Promise<Keyring> {
  const { keyId } = await dataKeys(dataKey);
  const sealed = await aesEncryptAsync(hexToBytes(dataKey), wrapping, {
    additionalData: utf8ToBytes(keyId),
  });
  return { keyId, wrappedKey: await sealed.combined("base64") };
}

export async function unlockDataKey(
  { wrapping }: PasswordKeys,
  { keyId, wrappedKey }: Keyring,
): Promise<string> {
  const dataKey = await aesDecryptAsync(
    AESSealedData.fromCombined(wrappedKey),
    wrapping,
    { additionalData: utf8ToBytes(keyId) },
  );
  return bytesToHex(dataKey);
}

/** Same message, same id on every phone; meaningless without the key. */
export function recordId(
  keys: DataKeys,
  message: { box: number; idx: number; date: string; phone: string },
): string {
  const { box, idx, date, phone } = message;
  return bytesToHex(
    hmac(sha256, keys.id, utf8ToBytes(JSON.stringify([box, idx, date, phone]))),
  );
}
