import { MifiWatch } from "@/modules/mifi-watch";
import type { MonitoringStatus } from "@/src/api/types";
import { createQueue } from "@/src/sms/lock";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { notificationPrefsReady, useNotificationPrefs } from "./prefs";

/** The MiFi reports steps of 25 and is off at 0, so this is the last warning. */
const LOW = 25;
/** A step above LOW, so a reading that wobbles around it alerts once. */
const RESET_ABOVE = 50;

const CHANNEL_ID = "battery";
const NOTIFICATION_ID = "mifi-battery";
const STORAGE_KEY = "mifi.batteryAlert";

type Battery = Pick<MonitoringStatus, "BatteryPercent" | "BatteryStatus">;

async function post(): Promise<void> {
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: "MiFi battery",
    importance: Notifications.AndroidImportance.HIGH,
  });
  await Notifications.scheduleNotificationAsync({
    identifier: NOTIFICATION_ID,
    content: {
      title: "MiFi battery is low",
      body: "Plug it in to stay online.",
    },
    trigger: { channelId: CHANNEL_ID },
  });
}

async function check({ BatteryPercent, BatteryStatus }: Battery) {
  await notificationPrefsReady;
  const enabled = useNotificationPrefs.getState().battery;
  // Higher than that, it can't run low before the hourly full run.
  MifiWatch?.watchBattery(enabled && BatteryPercent <= RESET_ABOVE);
  if (!enabled) return;

  const alerted = (await SecureStore.getItemAsync(STORAGE_KEY)) !== null;
  if (BatteryStatus === 1 || BatteryPercent > RESET_ABOVE) {
    if (!alerted) return;
    await SecureStore.deleteItemAsync(STORAGE_KEY);
    await Notifications.dismissNotificationAsync(NOTIFICATION_ID);
  } else if (BatteryPercent <= LOW && !alerted) {
    await post();
    await SecureStore.setItemAsync(STORAGE_KEY, "1");
  }
}

const inOrder = createQueue();

/** Alerts once, remembered across restarts until the MiFi charges. */
export function checkBattery(battery: Battery): Promise<void> {
  return inOrder(() => check(battery));
}
