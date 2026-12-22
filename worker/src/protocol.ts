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

/** The data key and the id key, locked with the password. */
export interface Keyring {
  wrappedKey: string;
  /** Names the data key. */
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
  /** The data key this phone uses. */
  keyId: string;
  ids: string[];
}

export interface ChangesResponse {
  /** The data key in use, which `records` are encrypted with. */
  keyId: string;
  records: CloudRecord[];
  /** Ids of deleted messages. */
  deletions: string[];
  /**
   * Pass as `since` next time. Lower than the `since` sent: the server was
   * restored from an older copy, so everything has to be compared again.
   */
  next: number;
  /** Pass along with `next`. Null while there is more. */
  tag: string | null;
  more: boolean;
}

export interface LookupResponse {
  records: CloudRecord[];
}
