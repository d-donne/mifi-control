import { messageKey } from "@/components/sms/threads";
import type { HiLinkClient } from "@/src/api/main";
import { deleteSms, fetchAllSms, isDeliveryReport } from "@/src/api/routes";
import { BoxType, type SmsMessage } from "@/src/api/types/sms";
import { eraseMessages, readRows, toMessage, type ArchiveRow } from "./archive";
import { syncBackup, verifiedInCloud } from "./backup";
import { withSmsSession } from "./lock";

/** "changed": the same message, but with text we haven't seen yet. */
type SlotState = "held" | "changed" | "gone";

function slotKey(message: SmsMessage): string {
  return JSON.stringify([messageKey(message), message.Phone]);
}

/**
 * `delete-sms` takes a slot number, and the MiFi reuses slots: delete only what
 * a listing taken now still shows in that slot.
 */
async function readSlots(
  client: HiLinkClient,
): Promise<(message: SmsMessage) => SlotState> {
  const contents = new Map<string, string>();
  for (const box of [BoxType.LOCAL_INBOX, BoxType.LOCAL_SENT]) {
    const { messages, error } = await fetchAllSms(client, box);
    if (error) throw error;
    for (const message of messages) {
      contents.set(slotKey(message), message.Content);
    }
  }
  return (message) => {
    const content = contents.get(slotKey(message));
    if (content === undefined) return "gone";
    return content === "" || content === message.Content ? "held" : "changed";
  };
}

/**
 * Whether this phone saw all of them leave the MiFi. One that came from the
 * backup may still be there.
 */
async function haveLeftMifi(messages: SmsMessage[]): Promise<boolean> {
  if (!messages.every((m) => m.archived)) return false;
  const chosen = new Set(messages.map(slotKey));
  return (await readRows())
    .filter((row) => chosen.has(slotKey(toMessage(row))))
    .every((row) => row.onDevice === 0 && row.mifiSeenAt !== null);
}

/** Deletes messages from the MiFi, this phone and the backup. */
export function deleteEverywhere(
  client: HiLinkClient,
  messages: SmsMessage[],
): Promise<void> {
  return withSmsSession(async () => {
    const slotOf = (await haveLeftMifi(messages))
      ? () => "gone"
      : await readSlots(client);
    const kept = messages.filter((m) => slotOf(m) === "changed");
    const deleted: SmsMessage[] = [];
    try {
      for (const message of messages) {
        const slot = slotOf(message);
        if (slot === "changed") continue;
        if (slot === "held") await deleteSms(client, message.Index);
        deleted.push(message);
      }
    } finally {
      // The next sync deletes the cloud copies.
      await eraseMessages(deleted).catch(() => {
        throw new Error(
          "Gone from the MiFi, but the copy on this phone couldn't be deleted",
        );
      });
    }
    if (kept.length > 0) {
      throw new Error(
        "More of the text just arrived. Read it, then try again.",
      );
    }
  });
}

/** An empty message is still arriving; only delivery reports have no text. */
export function canLeaveMifi(row: ArchiveRow): boolean {
  return (
    row.onDevice === 1 &&
    row.rev === row.cloudRev &&
    (row.content !== "" || isDeliveryReport(toMessage(row)))
  );
}

/** Frees the slots of rows whose cloud copy checks out; returns how many. */
export async function offload(
  client: HiLinkClient,
  rows: ArchiveRow[],
): Promise<number> {
  if (rows.length === 0) return 0;
  const verified = await verifiedInCloud(rows);
  const slotOf = await readSlots(client);
  const removable = verified
    .map(toMessage)
    .filter((message) => slotOf(message) === "held");
  for (const message of removable) {
    await deleteSms(client, message.Index);
  }
  return removable.length;
}

/** Leaves the messages readable in the app; returns how many left the MiFi. */
export async function removeFromMifi(
  client: HiLinkClient,
  messages: SmsMessage[],
): Promise<number> {
  await syncBackup();
  return withSmsSession(async () => {
    const chosen = new Set(messages.map(slotKey));
    const rows = (await readRows()).filter(
      (row) => canLeaveMifi(row) && chosen.has(slotKey(toMessage(row))),
    );
    return offload(client, rows);
  });
}
