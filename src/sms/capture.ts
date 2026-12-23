import type { HiLinkClient } from "@/src/api/main";
import { fetchAllSms, getSmsCount, isDeliveryReport } from "@/src/api/routes";
import {
  BoxType,
  Smstat,
  type SmsCount,
  type SmsMessage,
} from "@/src/api/types/sms";
import { ingest, readRows, toMessage } from "./archive";
import {
  applyOffsets,
  CONTINUOUS_POLL_MS,
  learnOffsets,
  loadOffsets,
} from "./clock";
import { withSmsSession } from "./lock";

export interface AllSms {
  /** Everything on the MiFi and in the archive, oldest first. */
  messages: SmsMessage[];
  /** Delivery reports for sent messages, kept out of `messages`. */
  reports: SmsMessage[];
  inboxCount: number;
  sentCount: number;
  /** Device slot counts from the same refresh; null if that request failed. */
  storage: SmsCount | null;
  /** The failure that cut the device listing short; `messages` is still usable. */
  error: Error | null;
  /** Without the archive, only the MiFi's own messages are listed. */
  archiveError: Error | null;
  /** See `FetchAllSmsResult`. */
  heldUntil: number;
}

export interface Capture extends AllSms {
  /** Unread messages this phone hadn't seen on the MiFi before this fetch. */
  arrived: SmsMessage[];
}

let lastFetch: {
  at: number;
  messages: SmsMessage[];
  complete: boolean;
} | null = null;

function toError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}

interface Archived {
  messages: SmsMessage[];
  arrived: SmsMessage[];
}

async function archiveAndMerge(
  boxes: { box: number; messages: SmsMessage[] }[],
  fetchedAt: number,
  complete: boolean,
): Promise<Archived> {
  await ingest(boxes, fetchedAt, complete);
  const rows = await readRows();
  // On an empty archive every message is new to it, but none just arrived.
  const started = rows.some(
    (row) => row.mifiSeenAt !== null && row.mifiSeenAt < fetchedAt,
  );
  const arrived = started
    ? rows.filter(
        (row) => row.mifiSeenAt === fetchedAt && row.smstat === Smstat.NEW,
      )
    : [];
  const pending = boxes
    .flatMap(({ messages }) => messages)
    .filter((m) => m.Smstat === Smstat.PENDING);
  return {
    messages: [...rows.map(toMessage), ...pending],
    arrived: arrived.map(toMessage),
  };
}

/** Reads every SMS off the MiFi, archives it, and returns both merged. */
export function captureSms(client: HiLinkClient): Promise<Capture> {
  return withSmsSession(async () => {
    await loadOffsets();
    const inbox = await fetchAllSms(client, BoxType.LOCAL_INBOX);
    const sent = await fetchAllSms(client, BoxType.LOCAL_SENT);
    const storage = await getSmsCount(client).catch(() => null);
    const received = [...inbox.messages, ...sent.messages];

    const fetchedAt = Date.now();
    const complete = !inbox.error && !sent.error;
    // Compared with the last fetch, not the cache: optimistic deletes and
    // read marks edit the cache.
    if (
      complete &&
      lastFetch?.complete &&
      fetchedAt - lastFetch.at < CONTINUOUS_POLL_MS
    ) {
      learnOffsets(lastFetch.messages, received, fetchedAt);
    }
    lastFetch = { at: fetchedAt, messages: received, complete };

    let archiveError: Error | null = null;
    let merged: Archived = { messages: received, arrived: [] };
    try {
      merged = await archiveAndMerge(
        [
          { box: BoxType.LOCAL_INBOX, messages: inbox.messages },
          { box: BoxType.LOCAL_SENT, messages: sent.messages },
        ],
        fetchedAt,
        complete,
      );
    } catch (e) {
      archiveError = toError(e);
    }

    const all = applyOffsets(merged.messages).sort((a, b) => a.time - b.time);
    const messages = all.filter((m) => !isDeliveryReport(m));
    const inboxCount = messages.filter(
      (m) => m.Smstat === Smstat.NEW || m.Smstat === Smstat.READ,
    ).length;

    return {
      messages,
      reports: all.filter(isDeliveryReport),
      inboxCount,
      sentCount: messages.length - inboxCount,
      storage,
      error: inbox.error ?? sent.error,
      archiveError,
      heldUntil: Math.max(inbox.heldUntil, sent.heldUntil),
      arrived: applyOffsets(merged.arrived).filter((m) => !isDeliveryReport(m)),
    };
  });
}
