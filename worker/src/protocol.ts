/** One encrypted SMS. The server can't read `blob` or reverse `id`. */
export interface CloudRecord {
  id: string;
  rev: number;
  /** Base64 of nonce, ciphertext and tag. */
  blob: string;
}

/** Public: a password can't be turned into keys without it. */
export interface SaltResponse {
  salt: string;
}

/** The data key, locked with the password, and the id of that data key. */
export interface Keyring {
  wrappedKey: string;
  keyId: string;
}

export interface ReplaceKeyringRequest extends Keyring {
  /** SHA-256 of the token the new password gives. */
  tokenHash: string;
}

export interface PutRecord extends CloudRecord {
  /** The server's `rev` this edit started from; 0 for a new record. */
  base: number;
}

export interface PutRequest {
  /** The data key these are encrypted with; it may not be in use yet. */
  keyId: string;
  records: PutRecord[];
}

export type StoredRevision = Pick<CloudRecord, "id" | "rev">;

export interface PutResponse {
  /** What the server holds after the write. */
  stored: StoredRevision[];
  /** Copies kept instead of ours, because they changed since our `base`. */
  conflicts: CloudRecord[];
  /** Ids refused because the message was deleted on another phone. */
  deleted: string[];
}

export interface IdsRequest {
  /** The data key the ids were made with. */
  keyId: string;
  ids: string[];
}

export interface DeletionsResponse {
  ids: string[];
  /** Pass as `after` for the next page; null on the last one. */
  next: string | null;
}

export interface PageResponse {
  records: CloudRecord[];
  /** Pass as `after` for the next page; null on the last one. */
  next: string | null;
}

export interface LookupResponse {
  records: CloudRecord[];
}
