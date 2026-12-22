import type { SmsCount } from "@/src/api/types/sms";
import { slotsUsed } from "@/src/sms/cleanup";
import { createQueue } from "@/src/sms/lock";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { notificationPrefsReady, useNotificationPrefs } from "./prefs";

/** Slots to free before an alert can repeat, so one delete and one new text don't. */
const RESET_MARGIN = 5;

const CHANNEL_ID = "storage";
const NOTIFICATION_ID = "mifi-storage";
const STORAGE_KEY = "mifi.storageAlert";

async function post(free: number, max: number): Promise<void> {
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: "MiFi message storage",
    importance: Notifications.AndroidImportance.HIGH,
  });
  await Notifications.scheduleNotificationAsync({
    identifier: NOTIFICATION_ID,
    content: {
      title:
        free === 0
          ? "MiFi message storage is full"
          : "MiFi message storage is nearly full",
      body:
        free === 0
          ? "New texts won't arrive until you free up space."
          : `Room for ${free} more of ${max}. After that, new texts stop arriving.`,
      data: { screen: "sms-settings" },
    },
    trigger: { channelId: CHANNEL_ID },
  });
}

async function check(storage: SmsCount): Promise<void> {
  await notificationPrefsReady;
  const { storage: enabled, storageLeft } = useNotificationPrefs.getState();
  const max = storage.LocalMax;
  if (!enabled || max <= 0) return;

  const free = Math.max(0, max - slotsUsed(storage));
  const alerted = await SecureStore.getItemAsync(STORAGE_KEY);
  if (free >= storageLeft + RESET_MARGIN) {
    if (alerted === null) return;
    await SecureStore.deleteItemAsync(STORAGE_KEY);
    await Notifications.dismissNotificationAsync(NOTIFICATION_ID);
    return;
  }
  if (free > storageLeft) return;
  const level = free === 0 ? "full" : "low";
  if (level === alerted) return;
  if (alerted === "full" && free < RESET_MARGIN) return;
  await post(free, max);
  await SecureStore.setItemAsync(STORAGE_KEY, level);
}

const inOrder = createQueue();

/** Alerts once when space runs low and once when it's gone. */
export function checkStorage(storage: SmsCount): Promise<void> {
  return inOrder(() => check(storage));
}
