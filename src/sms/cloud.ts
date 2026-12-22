import { xhrRequest } from "@/src/api/utils/xhr";
import type {
  CloudRecord,
  DeletionsResponse,
  IdsRequest,
  Keyring,
  LookupResponse,
  PageResponse,
  PutRequest,
  PutResponse,
  ReplaceKeyringRequest,
  SaltResponse,
} from "@/worker/src/protocol";

const TIMEOUT_MS = 20_000;
export const CLOUD_BATCH = 50;

/** The password is wrong, or it or the data key was changed on another phone. */
export class WrongPasswordError extends Error {}

export interface CloudServer {
  url: string;
  token: string;
}

/** Accepts "sms.example.com" or an https address; null for anything else. */
export function normalizeServerUrl(input: string): string | null {
  const text = input.trim().replace(/\/+$/, "");
  const match = /^(?:https:\/\/)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i.exec(text);
  return match?.[1] ? `https://${match[1].toLowerCase()}` : null;
}

async function call<T>(
  server: Pick<CloudServer, "url"> & Partial<CloudServer>,
  method: "GET" | "POST" | "PUT",
  path: string,
  body?: unknown,
): Promise<T> {
  const response = await xhrRequest(`${server.url}/v1${path}`, {
    method,
    headers: {
      ...(server.token && { Authorization: `Bearer ${server.token}` }),
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    timeoutMs: TIMEOUT_MS,
  }).catch(() => {
    throw new Error(
      "Can't reach the backup server. Check the internet connection, and that this phone's date and time are right.",
    );
  });
  if (response.status === 401) {
    throw new WrongPasswordError("Wrong password for this backup server");
  }
  if (!response.ok) {
    throw new Error(`The backup server returned HTTP ${response.status}`);
  }
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- our own Worker, typed by the shared protocol
    return JSON.parse(await response.text()) as T;
  } catch {
    throw new Error("That address isn't a backup server");
  }
}

export async function fetchSalt(url: string): Promise<string> {
  const { salt } = await call<Partial<SaltResponse>>({ url }, "GET", "/salt");
  if (!salt || !/^[0-9a-f]{32}$/.test(salt)) {
    throw new Error("That address isn't a backup server");
  }
  return salt;
}

/** Takes over an empty server with `keyring`; returns the one it holds. */
export function claimServer(
  server: CloudServer,
  keyring: Keyring,
): Promise<Keyring> {
  return call<Keyring>(server, "POST", "/claim", keyring);
}

export function fetchKeyring(server: CloudServer): Promise<Keyring> {
  return call<Keyring>(server, "GET", "/keyring");
}

export async function replaceKeyring(
  server: CloudServer,
  nextToken: string,
  next: ReplaceKeyringRequest,
): Promise<void> {
  try {
    await call(server, "PUT", "/keyring", next);
  } catch (e) {
    // The switch may have gone through with only its answer lost.
    const held = await fetchKeyring({
      url: server.url,
      token: nextToken,
    }).catch(() => null);
    if (held?.wrappedKey !== next.wrappedKey) throw e;
  }
}

export async function putRecords(
  server: CloudServer,
  request: PutRequest,
): Promise<PutResponse> {
  const { stored, conflicts, deleted } = await call<Partial<PutResponse>>(
    server,
    "PUT",
    "/records",
    request,
  );
  if (!stored || !conflicts || !deleted) {
    throw new Error("The backup server needs updating: deploy its new version");
  }
  return { stored, conflicts, deleted };
}

export async function* allRecords(
  server: CloudServer,
): AsyncGenerator<CloudRecord[]> {
  let after: string | null = "";
  while (after !== null) {
    const page: PageResponse = await call<PageResponse>(
      server,
      "GET",
      `/records?after=${after}`,
    );
    if (page.records.length > 0) yield page.records;
    after = page.next;
  }
}

export async function* allDeletions(
  server: CloudServer,
): AsyncGenerator<string[]> {
  let after: string | null = "";
  while (after !== null) {
    const page: DeletionsResponse = await call<DeletionsResponse>(
      server,
      "GET",
      `/deletions?after=${after}`,
    );
    yield page.ids;
    after = page.next;
  }
}

export async function lookupRecords(
  server: CloudServer,
  request: IdsRequest,
): Promise<CloudRecord[]> {
  return (
    await call<LookupResponse>(server, "POST", "/records/lookup", request)
  ).records;
}

export async function deleteRecords(
  server: CloudServer,
  request: IdsRequest,
): Promise<void> {
  await call(server, "POST", "/records/delete", request);
}
