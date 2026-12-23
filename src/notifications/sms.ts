import { groupThreads, messageKey } from "@/components/sms/threads";
import { Smstat, type SmsMessage } from "@/src/api/types/sms";
import { contactName, refreshContacts } from "@/src/contacts/contacts";
import type { AllSms } from "@/src/sms/capture";
import { createQueue } from "@/src/sms/lock";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { notificationPrefsReady, useNotificationPrefs } from "./prefs";

export const SMS_CHANNEL_ID = "sms";
const STORAGE_KEY = "mifi.knownTexts";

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
      title: contactName(phone) ?? phone,
      body:
        count > 1
          ? `${count} new messages: ${snippet || "(new message)"}`
          : snippet || "(new message)",
      data: { phone },
    },
    trigger: { channelId: SMS_CHANNEL_ID },
  });
}

/** Texts announced by this process, or already unread when it started. */
const announced = new Set<string>();
/**
 * The unread texts of the last fetch, on disk: without the archive, nothing
 * else tells a new text from an old one. Null until a first complete fetch.
 */
let known: Set<string> | null = null;
let loaded = false;

async function loadKnown(): Promise<void> {
  if (loaded) return;
  const saved = await SecureStore.getItemAsync(STORAGE_KEY)
    .then((raw): unknown => (raw ? JSON.parse(raw) : null))
    .catch(() => null);
  loaded = true;
  if (!Array.isArray(saved)) return;
  known = new Set(saved.map(String));
  for (const key of known) announced.add(key);
}

async function saveKnown(unread: string[], complete: boolean): Promise<void> {
  // A partial first list would get the older texts announced later.
  if (!known && !complete) return;
  const next = new Set(complete ? unread : [...(known ?? []), ...unread]);
  const before = known;
  if (before?.size === next.size && [...next].every((key) => before.has(key))) {
    return;
  }
  known = next;
  await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify([...next]));
}

async function announce(messages: SmsMessage[]): Promise<void> {
  const fresh = messages.filter((m) => !announced.has(messageKey(m)));
  for (const m of fresh) announced.add(messageKey(m));
  await notificationPrefsReady;
  if (fresh.length === 0 || !useNotificationPrefs.getState().texts) return;
  await refreshContacts().catch(() => undefined);
  for (const thread of groupThreads(fresh).reverse()) {
    await notifyThread(
      thread.phone,
      thread.count,
      thread.lastMessage.Content,
    ).catch(() => undefined);
  }
}

const inOrder = createQueue();

/**
 * One notification per sender; a message is never announced twice. `arrived`
 * is null when the archive couldn't tell which unread texts are new.
 */
export function notifyArrivals(
  arrived: SmsMessage[] | null,
  { messages, error }: Pick<AllSms, "messages" | "error">,
): Promise<void> {
  return inOrder(async () => {
    await loadKnown();
    const unread = messages.filter((m) => m.Smstat === Smstat.NEW);
    const before = known;
    const unlisted = before
      ? unread.filter((m) => !before.has(messageKey(m)))
      : [];
    await announce(arrived ?? unlisted);
    await saveKnown(unread.map(messageKey), !error).catch(() => undefined);
  });
}
