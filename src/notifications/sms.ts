import { groupThreads, messageKey } from "@/components/sms/threads";
import type { SmsMessage } from "@/src/api/types/sms";
import * as Notifications from "expo-notifications";
import { notificationPrefsReady, useNotificationPrefs } from "./prefs";

export const SMS_CHANNEL_ID = "sms";

let handlerSet = false;

export function initSmsNotifications(): void {
  if (handlerSet) return;
  handlerSet = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

let permissionsInFlight: Promise<boolean> | null = null;

export function ensureSmsPermissions(): Promise<boolean> {
  if (!permissionsInFlight) {
    permissionsInFlight = (async () => {
      // Android 13+ only shows the permission prompt once a channel exists.
      // Android fixes a channel's settings when it's first created.
      await Notifications.setNotificationChannelAsync(SMS_CHANNEL_ID, {
        name: "SMS",
        importance: Notifications.AndroidImportance.HIGH,
        lockscreenVisibility:
          Notifications.AndroidNotificationVisibility.PRIVATE,
      });
      const { granted } = await Notifications.requestPermissionsAsync();
      return granted;
    })().catch(() => false);
  }
  return permissionsInFlight;
}

function notifyThread(
  phone: string,
  count: number,
  preview: string,
): Promise<string> {
  const snippet = preview.trim().slice(0, 160);
  return Notifications.scheduleNotificationAsync({
    content: {
      title: phone,
      body:
        count > 1
          ? `${count} new messages: ${snippet || "(new message)"}`
          : snippet || "(new message)",
      data: { phone },
    },
    trigger: { channelId: SMS_CHANNEL_ID },
  });
}

const announced = new Set<string>();

/** One notification per sender; a message is never announced twice. */
export async function notifyArrivals(messages: SmsMessage[]): Promise<void> {
  const fresh = messages.filter((m) => !announced.has(messageKey(m)));
  for (const m of fresh) announced.add(messageKey(m));
  await notificationPrefsReady;
  if (!useNotificationPrefs.getState().texts) return;
  for (const thread of groupThreads(fresh).reverse()) {
    await notifyThread(
      thread.phone,
      thread.count,
      thread.lastMessage.Content,
    ).catch(() => undefined);
  }
}
