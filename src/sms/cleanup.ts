import { normalizePhone } from "@/components/sms/threads";
import type { HiLinkClient } from "@/src/api/main";
import { getSmsCount, isDeliveryReport } from "@/src/api/routes";
import { Smstat, type SmsCount } from "@/src/api/types/sms";
import { readRows, toMessage, type ArchiveRow } from "./archive";
import { applyOffsets } from "./clock";
import { withSmsSession } from "./lock";
import { canLeaveMifi, offload } from "./remove";

export const CLEANUP_START = 400;
export const CLEANUP_TARGET = 300;
export const KEEP_PER_CONVERSATION = 5;

export function slotsUsed(storage: SmsCount): number {
  return storage.LocalInbox + storage.LocalOutbox + storage.LocalDraft;
}

/** Oldest messages that can leave the MiFi to bring it down to the target. */
export function planCleanup(rows: ArchiveRow[], used: number): ArchiveRow[] {
  const excess = used - CLEANUP_TARGET;
  if (excess <= 0) return [];

  const newestFirst = rows
    .filter((row) => row.onDevice)
    .map((row) => ({ row, message: applyOffsets([toMessage(row)])[0] }))
    .sort((a, b) => (b.message?.time ?? 0) - (a.message?.time ?? 0));

  const kept = new Map<string, number>();
  const removable: ArchiveRow[] = [];
  for (const { row, message } of newestFirst) {
    if (!message) continue;
    if (!isDeliveryReport(message)) {
      const contact = normalizePhone(row.phone);
      const count = kept.get(contact) ?? 0;
      if (count < KEEP_PER_CONVERSATION) {
        kept.set(contact, count + 1);
        continue;
      }
    }
    if (canLeaveMifi(row) && row.smstat !== Smstat.NEW) removable.push(row);
  }
  return removable.reverse().slice(0, excess);
}

/** Returns how many messages were removed from the MiFi. */
export function freeUpSpace(client: HiLinkClient): Promise<number> {
  return withSmsSession(async () => {
    const used = slotsUsed(await getSmsCount(client));
    const plan = planCleanup(await readRows(), used);
    return offload(client, plan);
  });
}
