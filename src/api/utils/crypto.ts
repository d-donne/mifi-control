import * as Crypto from "expo-crypto";
import {
  Buffer,
  constants,
  createDecipheriv,
  createHmac,
  createPublicKey,
  pbkdf2Sync,
  publicEncrypt,
  randomBytes,
} from "react-native-quick-crypto";
import { HiLinkError } from "../errors";

/**
 * hash for huawei's password_type 4 schema
 */
export async function huaweiPasswordHash(password: string): Promise<string> {
  const hex = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    password,
    { encoding: Crypto.CryptoEncoding.HEX },
  );
  return btoa(hex);
}

export async function encodePassword(
  username: string,
  password: string,
  token: string,
): Promise<string> {
  const innerHash = await huaweiPasswordHash(password);
  return await huaweiPasswordHash(`${username}${innerHash}${token}`);
}

/** GET webserver/publickey: hex modulus and exponent. */
export interface MifiPublicKey {
  encpubkeyn: string;
  encpubkeye: string;
}

/** A secret as the MiFi returns it: hex ciphertext, its HMAC, PBKDF2 rounds. */
export interface SealedSecret {
  pwd: string;
  hash: string;
  iter: string;
}

const base64url = (hex: string) =>
  Buffer.from(hex, "hex").toString("base64url");

// The most OAEP with SHA-1 fits in the MiFi's 2048-bit key.
const RSA_BLOCK = 214;

export function encryptForMifi(text: string, key: MifiPublicKey): string {
  const publicKey = createPublicKey({
    key: {
      kty: "RSA",
      n: base64url(key.encpubkeyn),
      e: base64url(key.encpubkeye),
    },
    format: "jwk",
  });
  const encoded = btoa(text);
  let encrypted = "";
  for (let i = 0; i < encoded.length; i += RSA_BLOCK) {
    encrypted += publicEncrypt(
      {
        key: publicKey,
        padding: constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: "sha1",
      },
      Buffer.from(encoded.slice(i, i + RSA_BLOCK)),
    ).toString("hex");
  }
  return encrypted;
}

/** The web UI's scheme for reading stored passwords (`getWifiKey` in guestwifi.js). */
export function createSecretExchange(key: MifiPublicKey) {
  const nonce = randomBytes(32).toString("hex");
  const salt = randomBytes(32);
  return {
    nonce: encryptForMifi(nonce + salt.toString("hex"), key),
    open: ({ pwd, hash, iter }: SealedSecret) => {
      const derived = pbkdf2Sync(nonce, salt, Number(iter), 32, "sha256");
      const ciphertext = Buffer.from(pwd, "hex");
      const mac = createHmac("sha256", derived.subarray(24, 32))
        .update(ciphertext)
        .digest("hex");
      if (mac !== hash.toLowerCase()) {
        throw new HiLinkError("The MiFi's answer couldn't be verified.");
      }
      // The web UI knows only 8 of the 16 IV bytes, so the first block (inside
      // the XML header) can come out garbled. Callers skip to <response>.
      const iv = Buffer.concat([derived.subarray(16, 24), Buffer.alloc(8)]);
      const decipher = createDecipheriv(
        "aes-128-cbc",
        derived.subarray(0, 16),
        iv,
      );
      return Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]).toString("utf8");
    },
  };
}
