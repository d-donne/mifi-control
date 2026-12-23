import {
  HiLinkError,
  isLoginRejection,
  LOGIN_LOCKOUT_CODES,
  LOGIN_PASSWORD_CHANGE_CODES,
  LOGIN_WRONG_CREDENTIALS_CODES,
  NETWORK_ERROR_CODE,
  SAME_PASSWORD_CODE,
  TOKEN_ERROR_CODES,
} from "@/src/api/errors";
import { HiLinkClient } from "@/src/api/main";
import { getDevice, prepareAdminPasswordChange } from "@/src/api/routes";
import * as SecureStore from "expo-secure-store";
import { create } from "zustand";

const KEYS = {
  baseUrl: "mifi.baseUrl",
  username: "mifi.username",
  password: "mifi.password",
  deviceName: "mifi.deviceName",
  rejection: "mifi.loginRejection",
  /** A new password sent to the MiFi, until a sign-in shows whether it took. */
  pendingPassword: "mifi.pendingPassword",
} as const;

const RECONNECT_CHECKS = 4;
const RECONNECT_PAUSE_MS = 2_000;

/** Longest the splash screen waits on the startup reconnect. */
const RESTORE_SPLASH_MAX_MS = 4_000;

export interface StoredCredentials {
  baseUrl: string;
  username: string;
  password: string;
}

export interface SessionError {
  /**
   * credentials: wrong username/password (shown on the form).
   * locked: too many attempts; the same credentials may work once it ends.
   * blocked: forced password change — retrying won't help.
   */
  kind: "credentials" | "locked" | "blocked" | "network" | "other";
  message: string;
}

export type SessionStatus =
  | "hydrating"
  | "signedOut"
  | "connecting"
  | "connected";

interface SessionState {
  status: SessionStatus;
  /** True while the startup reconnect runs; keeps the splash screen up. */
  restoring: boolean;
  /** Last credentials that logged in successfully (persisted). */
  credentials: StoredCredentials | null;
  /** Last credentials attempted; pre-fills the sign-in form after a failure. */
  draft: StoredCredentials | null;
  client: HiLinkClient | null;
  error: SessionError | null;
  /** Model name from the last connected device, e.g. "E5576-320". */
  deviceName: string | null;
  signIn: (creds: StoredCredentials) => Promise<boolean>;
  retry: () => Promise<boolean>;
  signOut: () => Promise<void>;
  /** Resolves once signed in with the new password; throws if it didn't take. */
  changePassword: (next: string) => Promise<void>;
}

async function readCredentials(): Promise<StoredCredentials | null> {
  const [baseUrl, username, password] = await Promise.all([
    SecureStore.getItemAsync(KEYS.baseUrl),
    SecureStore.getItemAsync(KEYS.username),
    SecureStore.getItemAsync(KEYS.password),
  ]);
  return baseUrl && username && password
    ? { baseUrl, username, password }
    : null;
}

async function writeCredentials(creds: StoredCredentials): Promise<void> {
  await Promise.all([
    SecureStore.setItemAsync(KEYS.baseUrl, creds.baseUrl),
    SecureStore.setItemAsync(KEYS.username, creds.username),
    SecureStore.setItemAsync(KEYS.password, creds.password),
  ]);
}

async function deleteCredentials(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(KEYS.rejection),
    SecureStore.deleteItemAsync(KEYS.pendingPassword),
    SecureStore.deleteItemAsync(KEYS.baseUrl),
    SecureStore.deleteItemAsync(KEYS.username),
    SecureStore.deleteItemAsync(KEYS.password),
  ]);
}

export function sameCredentials(
  a: StoredCredentials | null,
  b: StoredCredentials | null,
): boolean {
  return (
    a !== null &&
    b !== null &&
    a.baseUrl === b.baseUrl &&
    a.username === b.username &&
    a.password === b.password
  );
}

export function hostOf(baseUrl: string): string {
  return baseUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

function toSessionError(e: unknown, baseUrl: string): SessionError {
  const code = e instanceof HiLinkError ? String(e.code) : "";
  if (LOGIN_LOCKOUT_CODES.has(code)) {
    return {
      kind: "locked",
      message:
        "Too many failed sign-in attempts. The MiFi is blocking sign-in — wait a few minutes before trying again.",
    };
  }
  if (LOGIN_PASSWORD_CHANGE_CODES.has(code)) {
    return {
      kind: "blocked",
      message:
        "The MiFi wants its admin password changed before it allows sign-in. Change it on the device's web page, then sign in with the new password.",
    };
  }
  if (isLoginRejection(e)) {
    return {
      kind: "credentials",
      message:
        code === "108001"
          ? "Unknown username."
          : code === "108002"
            ? "Wrong password."
            : "Wrong username or password.",
    };
  }
  if (code === NETWORK_ERROR_CODE) {
    return {
      kind: "network",
      message: `Can't reach the MiFi at ${hostOf(baseUrl)}. Make sure this phone is connected to its Wi-Fi.`,
    };
  }
  return {
    kind: "other",
    message: e instanceof Error ? e.message : String(e),
  };
}

/**
 * Kept across restarts: background checks start new processes, and each would
 * repeat a rejected login until the MiFi locks sign-in.
 */
async function rememberRejection(
  e: unknown,
  creds: StoredCredentials,
): Promise<void> {
  if (!isLoginRejection(e)) return;
  if (!sameCredentials(useSession.getState().credentials, creds)) return;
  await SecureStore.setItemAsync(KEYS.rejection, String(e.code)).catch(
    () => undefined,
  );
}

async function rememberDeviceName(client: HiLinkClient): Promise<void> {
  const { DeviceName } = await getDevice(client, "information");
  if (!DeviceName || DeviceName === useSession.getState().deviceName) return;
  useSession.setState({ deviceName: DeviceName });
  await SecureStore.setItemAsync(KEYS.deviceName, DeviceName);
}

/** Increments on every sign-in/out so a slow, superseded attempt is ignored. */
let generation = 0;

function isWrongPassword(e: unknown): boolean {
  return (
    e instanceof HiLinkError &&
    LOGIN_WRONG_CREDENTIALS_CODES.has(String(e.code))
  );
}

async function forgetPending(rejected: string): Promise<void> {
  const pending = await SecureStore.getItemAsync(KEYS.pendingPassword).catch(
    () => null,
  );
  if (pending !== rejected) return;
  await SecureStore.deleteItemAsync(KEYS.pendingPassword).catch(
    () => undefined,
  );
}

/** Asks without signing in, so waiting never costs a login attempt. */
async function reachableSoon(
  baseUrl: string,
  checks = RECONNECT_CHECKS,
): Promise<boolean> {
  if (checks === 0) return false;
  await new Promise((resolve) => setTimeout(resolve, RECONNECT_PAUSE_MS));
  return (
    (await HiLinkClient.isReachable(baseUrl)) ||
    reachableSoon(baseUrl, checks - 1)
  );
}

interface ConnectOptions {
  /** Several passwords are possible, so only a checked one may be saved. */
  provePassword: boolean;
  /** Sit out a short Wi-Fi drop instead of failing on it. */
  waitForMifi: boolean;
}

async function connect(
  { baseUrl, username, password }: StoredCredentials,
  { provePassword, waitForMifi }: ConnectOptions,
): Promise<HiLinkClient> {
  try {
    return await HiLinkClient.connect(
      baseUrl,
      username,
      password,
      provePassword,
    );
  } catch (e) {
    const dropped = e instanceof HiLinkError && e.code === NETWORK_ERROR_CODE;
    if (!waitForMifi || !dropped || !(await reachableSoon(baseUrl))) throw e;
    return HiLinkClient.connect(baseUrl, username, password, provePassword);
  }
}

/** Tries the next password only after the MiFi rejects one: each rejection counts toward the lockout. */
async function connectWithAny(
  creds: StoredCredentials,
  [password, ...rest]: string[],
  options: ConnectOptions,
): Promise<{ client: HiLinkClient; accepted: StoredCredentials }> {
  const accepted = { ...creds, password };
  try {
    return { client: await connect(accepted, options), accepted };
  } catch (e) {
    if (!isWrongPassword(e)) throw e;
    await forgetPending(password);
    if (rest.length === 0) throw e;
    return connectWithAny(creds, rest, options);
  }
}

/** After a password change with a lost answer, either password may be the right one. */
async function passwordsFor(creds: StoredCredentials): Promise<string[]> {
  if (!sameCredentials(useSession.getState().credentials, creds)) {
    return [creds.password];
  }
  const pending = await SecureStore.getItemAsync(KEYS.pendingPassword).catch(
    () => null,
  );
  return pending ? [pending, creds.password] : [creds.password];
}

/** The pending password goes last: if saving fails, the next start still has it. */
async function keepCredentials(creds: StoredCredentials): Promise<void> {
  const pending = await SecureStore.getItemAsync(KEYS.pendingPassword);
  if (
    pending !== null ||
    !sameCredentials(useSession.getState().credentials, creds)
  ) {
    await writeCredentials(creds);
  }
  await SecureStore.deleteItemAsync(KEYS.pendingPassword);
}

async function openSession(
  id: number,
  creds: StoredCredentials,
  passwords: string[],
  options: ConnectOptions,
): Promise<boolean> {
  let client: HiLinkClient;
  let accepted: StoredCredentials;
  try {
    ({ client, accepted } = await connectWithAny(creds, passwords, options));
  } catch (e) {
    await rememberRejection(e, creds);
    if (id !== generation) return false;
    useSession.setState({
      status: "signedOut",
      client: null,
      error: toSessionError(e, creds.baseUrl),
    });
    return false;
  }

  await SecureStore.deleteItemAsync(KEYS.rejection).catch(() => undefined);
  if (id !== generation) {
    client.close();
    return false;
  }
  await keepCredentials(accepted).catch(() => undefined);
  client.onLoginRejected((e) => {
    if (useSession.getState().client !== client) return;
    void rememberRejection(e, accepted);
    client.close();
    useSession.setState({
      status: "signedOut",
      client: null,
      draft: useSession.getState().credentials,
      error: toSessionError(e, creds.baseUrl),
    });
  });
  useSession.setState({
    status: "connected",
    client,
    credentials: accepted,
    draft: null,
    error: null,
  });
  rememberDeviceName(client).catch(() => undefined);
  return true;
}

function refusalMessage(code: string): string {
  if (code === SAME_PASSWORD_CODE) {
    return "The MiFi won't take that password again. Choose a different one.";
  }
  if (TOKEN_ERROR_CODES.has(code)) {
    return "The MiFi's session ended before the change. The old password still works, so try again.";
  }
  return `The MiFi refused the change (code ${code}). The old password still works.`;
}

export const useSession = create<SessionState>()((set, get) => ({
  status: "hydrating",
  restoring: false,
  credentials: null,
  draft: null,
  client: null,
  error: null,
  deviceName: null,

  /**
   * One login attempt with `creds`; persists them only if the device
   * accepts them. The previous client is closed first: the device keeps a
   * single session, and a still-polling old client would re-login with
   * its old password and count toward the lockout.
   */
  signIn: async (creds) => {
    const id = ++generation;
    get().client?.close();
    set({ status: "connecting", draft: creds, client: null, error: null });

    const passwords = await passwordsFor(creds);
    return openSession(id, creds, passwords, {
      provePassword: passwords.length > 1,
      waitForMifi: false,
    });
  },

  retry: async () => {
    const creds = get().draft ?? get().credentials;
    return creds ? get().signIn(creds) : false;
  },

  signOut: async () => {
    ++generation;
    const { client } = get();
    set({
      status: "signedOut",
      client: null,
      credentials: null,
      draft: null,
      error: null,
    });
    void client?.logout();
    await deleteCredentials().catch(() => undefined);
  },

  changePassword: async (next) => {
    const { client, credentials } = get();
    if (!client || !credentials) throw new Error("Sign in to the MiFi first.");
    const current = credentials.password;
    const send = await prepareAdminPasswordChange(client, current, next);
    await SecureStore.setItemAsync(KEYS.pendingPassword, next);
    if (get().client !== client) {
      await SecureStore.deleteItemAsync(KEYS.pendingPassword);
      throw new Error("Sign in to the MiFi first.");
    }

    const id = ++generation;
    let refusal: HiLinkError | null = null;
    try {
      await send();
    } catch (e) {
      if (e instanceof HiLinkError) refusal = e;
    }
    const signedIn = await openSession(
      id,
      credentials,
      refusal ? [current, next] : [next, current],
      { provePassword: refusal === null, waitForMifi: true },
    );
    if (!signedIn) {
      throw new Error(
        get().error?.kind === "credentials"
          ? "The MiFi accepts neither the old password nor the new one."
          : "Couldn't confirm the change. Signing in tries both passwords.",
      );
    }
    if (get().credentials?.password === next) return;
    throw new Error(
      refusal
        ? refusalMessage(String(refusal.code))
        : "The change didn't go through. The old password still works.",
    );
  },
}));

/** A lockout ends by itself; any other rejection lasts until a new sign-in. */
async function stillRejected(code: string, baseUrl: string): Promise<boolean> {
  if (!LOGIN_LOCKOUT_CODES.has(code)) return true;
  return (await HiLinkClient.loginGate(baseUrl)).lockedMinutes !== null;
}

async function hydrate(): Promise<void> {
  const [creds, deviceName, rejection] = await Promise.all([
    readCredentials().catch(() => null),
    SecureStore.getItemAsync(KEYS.deviceName).catch(() => null),
    SecureStore.getItemAsync(KEYS.rejection).catch(() => null),
  ]);
  if (!creds) {
    useSession.setState({ status: "signedOut", deviceName });
    return;
  }
  if (rejection && (await stillRejected(rejection, creds.baseUrl))) {
    useSession.setState({
      status: "signedOut",
      credentials: creds,
      deviceName,
      error: toSessionError(new HiLinkError("", rejection), creds.baseUrl),
    });
    return;
  }
  useSession.setState({ credentials: creds, deviceName, restoring: true });
  const giveUp = setTimeout(
    () => useSession.setState({ restoring: false }),
    RESTORE_SPLASH_MAX_MS,
  );
  await useSession.getState().signIn(creds);
  clearTimeout(giveUp);
  useSession.setState({ restoring: false });
}

void hydrate();
