import { Database } from "bun:sqlite";
import * as nodeCrypto from "node:crypto";
import { join } from "node:path";
import worker from "../src/index";

const ROOT = join(import.meta.dir, "../..");
const KEY_BYTES = 32;
const NONCE_BYTES = 12;

export interface Row {
  id: number;
  idx: number;
  content: string;
  smstat: number;
  firstSeenAt: number;
  rev: number;
  cloudRev: number;
}

export interface Sms {
  Index: number;
  Smstat: number;
  Phone: string;
  Content: string;
  Date: string;
  Sca: string;
  SaveType: number;
  Priority: number;
  SmsType: number;
}

interface App {
  connectBackup(
    login: { url: string; password: string },
    mode: "new" | "existing",
  ): Promise<number>;
  disconnectBackup(): Promise<void>;
  changePassword(password: string, replaceDataKey: boolean): Promise<void>;
  syncBackup(): Promise<boolean>;
  backupReady: Promise<void>;
  useBackup: {
    getState(): {
      error: string | null;
      passwordChanged: boolean;
      config: { root: string; dataKey: string } | null;
    };
  };
  passwordKeys(root: string): Promise<{ wrapping: AesKey }>;
  ingest(
    boxes: { box: number; messages: Sms[] }[],
    at: number,
    complete: boolean,
  ): Promise<void>;
  readRows(): Promise<Row[]>;
  eraseMessages(messages: Sms[]): Promise<void>;
  captureSms(mifi: Mifi): Promise<{ messages: Sms[]; arrived: Sms[] }>;
  deleteEverywhere(mifi: Mifi, messages: Sms[]): Promise<void>;
}

/** Holds received messages, and answers like the app's signed-in client. */
export class Mifi {
  inbox: Sms[] = [];
  reachable = true;
  requests: string[] = [];

  requestAs = async (
    path: string,
    { bodyObj = {} }: { bodyObj?: Record<string, unknown> } = {},
  ) => {
    this.requests.push(path);
    if (!this.reachable) throw new Error("The MiFi didn't answer");
    if (path === "/api/sms/delete-sms") {
      this.inbox = this.inbox.filter((m) => m.Index !== bodyObj.Index);
    }
    const listed = path === "/api/sms/sms-list" && bodyObj.BoxType === 1;
    return {
      response: { Messages: { Message: listed ? [...this.inbox] : [] } },
    };
  };
}

export interface Phone extends App {
  requests: string[];
  /** Makes the request with this number, counted from now, fail. */
  failAfter(requests: number): void;
  /** Runs once, just before the next request like this one. */
  before(request: string, action: () => Promise<void>): void;
  disk: Disk;
}

function sqlite() {
  const files = new Map<string, Database>();
  return {
    openDatabaseAsync: async (file: string) => {
      const db = files.get(file) ?? new Database(":memory:");
      files.set(file, db);
      return {
        getFirstAsync: async (sql: string, ...params: (string | number)[]) =>
          sql === "PRAGMA cipher_version"
            ? { cipher_version: "test" }
            : db.query(sql).get(...params),
        getAllAsync: async (sql: string, ...params: (string | number)[]) =>
          db.query(sql).all(...params),
        runAsync: async (sql: string, ...params: (string | number)[]) =>
          db.query(sql).run(...params),
        execAsync: async (sql: string) => void db.run(sql),
        closeAsync: async () => undefined,
      };
    },
    deleteDatabaseAsync: async (file: string) => void files.delete(file),
  };
}

function secureStore() {
  const items = new Map<string, string>();
  return {
    getItemAsync: async (key: string) => items.get(key) ?? null,
    setItemAsync: async (key: string, value: string) =>
      void items.set(key, value),
    deleteItemAsync: async (key: string) => void items.delete(key),
  };
}

type Bytes = Uint8Array<ArrayBuffer>;

class AesKey {
  constructor(readonly raw: Bytes) {}
  static generate = async () =>
    new AesKey(crypto.getRandomValues(new Uint8Array(KEY_BYTES)));
  static import = async (raw: Uint8Array) => new AesKey(Uint8Array.from(raw));
  bytes = async () => this.raw;
  encoded = async (encoding: "hex" | "base64") =>
    Buffer.from(this.raw).toString(encoding);
}

class Sealed {
  constructor(readonly raw: Bytes) {}
  static fromCombined = (combined: string) =>
    new Sealed(Uint8Array.from(Buffer.from(combined, "base64")));
  combined = async (encoding: "base64") =>
    Buffer.from(this.raw).toString(encoding);
}

const aes = (key: AesKey) =>
  crypto.subtle.importKey("raw", key.raw, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);

interface Disk {
  secure: ReturnType<typeof secureStore>;
  sqlite: ReturnType<typeof sqlite>;
}

export const expoCrypto = {
  AESEncryptionKey: AesKey,
  AESSealedData: Sealed,
  aesEncryptAsync: async (
    data: Bytes,
    key: AesKey,
    { additionalData }: { additionalData: Bytes },
  ) => {
    const iv = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
    const sealed = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData },
      await aes(key),
      data,
    );
    return new Sealed(Uint8Array.from([...iv, ...new Uint8Array(sealed)]));
  },
  aesDecryptAsync: async (
    { raw }: Sealed,
    key: AesKey,
    { additionalData }: { additionalData: Bytes },
  ) =>
    new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: raw.slice(0, NONCE_BYTES), additionalData },
        await aes(key),
        raw.slice(NONCE_BYTES),
      ),
    ),
};

/** Stands in for the slow Argon2id; only its inputs matter here. */
const quickCrypto = {
  ...nodeCrypto,
  Buffer,
  argon2: (
    _: string,
    { message, nonce }: { message: Uint8Array; nonce: Uint8Array },
    done: (error: null, key: Uint8Array) => void,
  ) =>
    done(
      null,
      new Bun.CryptoHasher("sha256").update(message).update(nonce).digest(),
    ),
};

const NATIVE: Record<string, string[]> = {
  "expo-secure-store": ["getItemAsync", "setItemAsync", "deleteItemAsync"],
  "expo-sqlite": ["openDatabaseAsync", "deleteDatabaseAsync"],
  "expo-crypto": Object.keys(expoCrypto),
  "react-native-quick-crypto": Object.keys(quickCrypto).filter(
    (name) => name !== "default",
  ),
  "@/src/api/utils/xhr": ["xhrRequest"],
};

/** The app's real backup code, with only its native modules replaced. */
async function bundle(): Promise<string> {
  const built = await Bun.build({
    entrypoints: ["phone-entry"],
    target: "bun",
    plugins: [
      {
        name: "phone",
        setup(build) {
          build.onResolve({ filter: /^phone-entry$/ }, ({ path }) => ({
            path,
            namespace: "entry",
          }));
          build.onLoad({ filter: /.*/, namespace: "entry" }, () => ({
            contents: ["backup", "archive", "keys", "capture", "remove"]
              .map((name) => `export * from "${ROOT}/src/sms/${name}.ts";`)
              .join("\n"),
            loader: "ts",
          }));
          build.onResolve({ filter: /.*/ }, ({ path }) =>
            path in NATIVE ? { path, namespace: "native" } : undefined,
          );
          build.onLoad({ filter: /.*/, namespace: "native" }, ({ path }) => ({
            contents: `const native = globalThis.phoneModules[${JSON.stringify(path)}];
              export const { ${NATIVE[path]?.join(", ")} } = native;`,
            loader: "js",
          }));
        },
      },
    ],
  });
  const output = built.outputs[0];
  if (!output) throw new Error("The app's backup code didn't bundle");
  return output.text();
}

const bundled = bundle();

/** With another phone's `disk`, this is that phone after a restart. */
export async function createPhone(
  db: D1Database,
  disk: Disk = { secure: secureStore(), sqlite: sqlite() },
): Promise<Phone> {
  const requests: string[] = [];
  let failing = Infinity;
  const actions = new Map<string, () => Promise<void>>();
  const xhrRequest = async (
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string },
  ) => {
    failing -= 1;
    if (failing === 0) throw new Error("Network request failed");
    const name = `${init.method} ${new URL(url).pathname}`;
    requests.push(name);
    const action = actions.get(name);
    actions.delete(name);
    await action?.();
    return worker.fetch(
      new Request(url, init) as Parameters<typeof worker.fetch>[0],
      { DB: db } as Env,
    );
  };
  Object.assign(globalThis, {
    phoneModules: {
      "expo-secure-store": disk.secure,
      "expo-sqlite": disk.sqlite,
      "expo-crypto": expoCrypto,
      "react-native-quick-crypto": quickCrypto,
      "@/src/api/utils/xhr": { xhrRequest },
    },
  });
  // Every blob has its own URL, so each phone gets its own module state.
  const code = new Blob([await bundled], { type: "text/javascript" });
  const app = (await import(URL.createObjectURL(code))) as App;
  return {
    ...app,
    disk,
    requests,
    before: (request, action) => void actions.set(request, action),
    failAfter: (count) => {
      failing = count;
    },
  };
}
