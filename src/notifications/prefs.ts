import { MifiWatch } from "@/modules/mifi-watch";
import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { create } from "zustand";

const STORAGE_KEY = "mifi.notifications";
/** Where earlier versions kept `background`. */
const FORMER_KEY = "mifi.smsBackupPrefs";

/** Android runs its own background tasks no more often than this. */
export const SLOWEST_CHECK = 15;
/** Every 10 seconds with the screen on. Must match `FASTEST` in WatchAlarm.kt. */
export const FASTEST_CHECK = 0;
export const CHECK_MINUTES = [FASTEST_CHECK, 1, 5, SLOWEST_CHECK] as const;
export type CheckMinutes = (typeof CHECK_MINUTES)[number];

export const STORAGE_LEFT = [50, 25, 10] as const;
type StorageLeft = (typeof STORAGE_LEFT)[number];

export interface NotificationPrefs {
  texts: boolean;
  battery: boolean;
  storage: boolean;
  /** Free slots on the MiFi at which the storage alert fires. */
  storageLeft: StorageLeft;
  /** Check the MiFi while the app is closed. */
  background: boolean;
  /** Anything under SLOWEST_CHECK also needs the battery exemption. */
  checkMinutes: CheckMinutes;
}

export const useNotificationPrefs = create<NotificationPrefs>()(() => ({
  texts: true,
  battery: true,
  storage: true,
  storageLeft: 25,
  background: true,
  checkMinutes: SLOWEST_CHECK,
}));

type SavedPrefs = Partial<Record<keyof NotificationPrefs, unknown>>;

async function readSaved(key: string): Promise<SavedPrefs | null> {
  const raw = await SecureStore.getItemAsync(key);
  const saved: unknown = raw ? JSON.parse(raw) : null;
  return typeof saved === "object" ? saved : null;
}

async function hydrate(): Promise<void> {
  const prefs = await readSaved(STORAGE_KEY);
  if (!prefs) {
    const former = await readSaved(FORMER_KEY);
    if (former?.background === false) {
      await setNotificationPrefs({ background: false });
    }
    return;
  }
  useNotificationPrefs.setState({
    texts: prefs.texts !== false,
    battery: prefs.battery !== false,
    storage: prefs.storage !== false,
    storageLeft: STORAGE_LEFT.find((n) => n === prefs.storageLeft) ?? 25,
    background: prefs.background !== false,
    checkMinutes:
      CHECK_MINUTES.find((n) => n === prefs.checkMinutes) ?? SLOWEST_CHECK,
  });
}

export const notificationPrefsReady: Promise<void> = hydrate().catch(
  () => undefined,
);

export async function setNotificationPrefs(
  change: Partial<NotificationPrefs>,
): Promise<void> {
  useNotificationPrefs.setState(change);
  await SecureStore.setItemAsync(
    STORAGE_KEY,
    JSON.stringify(useNotificationPrefs.getState()),
  );
}

function onAppStateChange(listener: () => void): () => void {
  const subscription = AppState.addEventListener("change", listener);
  return () => subscription.remove();
}

/** Re-read on return to the app: the exemption is granted outside it. */
function useUnrestricted(): boolean {
  return useSyncExternalStore(
    onAppStateChange,
    () => MifiWatch?.isUnrestricted() ?? false,
    () => false,
  );
}

/** The interval in effect, which is the slowest without the exemption. */
export function useCheckMinutes(): CheckMinutes {
  const wanted = useNotificationPrefs((s) => s.checkMinutes);
  return useUnrestricted() ? wanted : SLOWEST_CHECK;
}
