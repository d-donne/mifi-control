import { SmsType, Smstat, type SmsMessage } from "@/src/api/types/sms";
import type { PhoneContacts } from "@/src/contacts/contacts";
import { isDeliveryReport } from "@/src/api/routes";
import { str } from "@/src/api/utils";

/** Pending, sent and failed messages are ours; NEW and READ are received. */
export function isOutgoing(message: SmsMessage): boolean {
  return (
    message.Smstat === Smstat.PENDING ||
    message.Smstat === Smstat.SEND ||
    message.Smstat === Smstat.SEND_FAILED
  );
}

/** The MiFi reuses a deleted message's `Index` for the next one that arrives. */
export function messageKey(message: SmsMessage): string {
  return `${message.Index}:${message.Date}`;
}

export interface SmsThread {
  phone: string;
  normalizedPhone: string;
  lastMessage: SmsMessage;
  unreadCount: number;
  count: number;
}

/**
 * Grouping key for a sender/recipient.
 *
 * Digits-bearing values (real numbers): last-9-digits so one contact maps
 * to one thread across the device's formats — "+233241234567" /
 * "233241234567" / "0241234567" all key to "241234567".
 *
 * Alphanumeric sender IDs (telecom/bank names like "MTN", "ABSA"): have no
 * (or too few) digits — key by the raw string, lowercased. Collapsing them
 * to "" would merge every named sender into one phantom thread (this was
 * the "most contacts missing" bug). Short codes ("4040") keep their digits
 * and group naturally.
 */
export function normalizePhone(raw: unknown): string {
  const s = str(raw).trim();
  const digits = s.replace(/\D/g, "");
  if (digits.length < 2) return s.toLowerCase(); // sender name or unusable
  return digits.length > 9 ? digits.slice(-9) : digits;
}

/**
 * Unlike `normalizePhone`, keeps the country code, so a stranger abroad can't
 * take a contact's name. Numbers without one are Ghanaian, like the SIM.
 */
export function contactKey(phone: string): string {
  const number = phone.replace(/[^\d+]/g, "").replace(/^00/, "+");
  const ghana = /^(?:\+?2330?|0?)(\d{9})$/.exec(number);
  return ghana ? `233${ghana[1]}` : number.replace("+", "");
}

export function groupThreads(messages: SmsMessage[]): SmsThread[] {
  const map = new Map<string, SmsThread>();
  for (const m of messages) {
    const norm = normalizePhone(m.Phone ?? "");
    const existing = map.get(norm);
    if (!existing) {
      map.set(norm, {
        phone: m.Phone,
        normalizedPhone: norm,
        lastMessage: m,
        unreadCount: m.Smstat === 0 ? 1 : 0,
        count: 1,
      });
    } else {
      if (m.time > existing.lastMessage.time) existing.lastMessage = m;
      if (m.Smstat === 0) existing.unreadCount += 1;
      existing.count += 1;
    }
  }
  return [...map.values()].sort(
    (a, b) => b.lastMessage.time - a.lastMessage.time,
  );
}

export function filterThreads(
  threads: SmsThread[],
  query: string,
  contacts: PhoneContacts,
): SmsThread[] {
  const q = query.trim().toLowerCase();
  return threads.filter(
    (t) =>
      t.phone.toLowerCase().includes(q) ||
      contacts.get(contactKey(t.phone))?.name.toLowerCase().includes(q),
  );
}

export function searchMessages(
  messages: SmsMessage[],
  query: string,
): SmsMessage[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return messages.filter((m) => m.Content.toLowerCase().includes(q));
}

/** Splits `text` around `query`; the odd entries are the matches. */
export function splitMatches(text: string, query: string): string[] {
  const q = query.trim();
  if (!q) return [text];
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.split(new RegExp(`(${escaped})`, "gi"));
}

const SNIPPET_LEAD = 24;

export function matchSnippet(content: string, query: string): string {
  const text = content.trim().replace(/\s/g, " ");
  const at = text.toLowerCase().indexOf(query.trim().toLowerCase());
  if (at <= SNIPPET_LEAD) return text;
  const from = at - SNIPPET_LEAD;
  const space = text.indexOf(" ", from);
  return `…${text.slice(space !== -1 && space < at ? space + 1 : from)}`;
}

/**
 * All messages of one contact, ascending by time — the conversation
 * view. Reads from the SAME array the list groups (the useAllSms query),
 * so list and detail can never disagree about what exists.
 */
export function threadMessages(
  messages: SmsMessage[],
  phone: unknown,
): SmsMessage[] {
  return messages
    .filter((m) => phonesMatch(m.Phone, phone))
    .sort((a, b) => a.time - b.time);
}

export function phonesMatch(a: unknown, b: unknown): boolean {
  return normalizePhone(a) === normalizePhone(b);
}

/** Codes and numbers worth one-tap copying: "482913", "+233241234567". */
export function copyableNumbers(content: string, limit = 4): string[] {
  const found: string[] = [];
  for (const token of content.split(/[\s,;()]+/)) {
    const value = token.replace(/[.:!?]+$/, "");
    if (/^\+?\d{4,15}$/.test(value) && !found.includes(value)) {
      found.push(value);
      if (found.length === limit) break;
    }
  }
  return found;
}

/** Numbers and short codes can be texted back; sender names can't. */
export function canReply(phone: string): boolean {
  return /^\+?\d{3,15}$/.test(phone.replace(/[\s-]/g, ""));
}

/** Parts the carrier bills for: 160/153 chars in GSM, 70/67 in UCS-2. */
export function smsSegments(text: string): number {
  const unicode = /[^\t\n\r -~]/.test(text);
  const single = unicode ? 70 : 160;
  const part = unicode ? 67 : 153;
  return text.length <= single ? 1 : Math.ceil(text.length / part);
}

export type Delivery = "delivered" | "undelivered";

/** The latest message sent to the report's number before it. */
function reportedMessage(
  report: SmsMessage,
  sent: SmsMessage[],
): SmsMessage | undefined {
  let match: SmsMessage | undefined;
  for (const m of sent) {
    // Sent and received stamps come from different clocks; allow a minute.
    if (m.time <= report.time + 60_000 && phonesMatch(m.Phone, report.Phone)) {
      match = m;
    }
  }
  return match;
}

/** The delivery reports among `all` that belong to `chosen`. */
export function reportsOf(
  chosen: SmsMessage[],
  all: SmsMessage[],
): SmsMessage[] {
  const keys = new Set(chosen.map(messageKey));
  const sent = all
    .filter((m) => m.Smstat === Smstat.SEND)
    .sort((a, b) => a.time - b.time);
  return all.filter((report) => {
    if (!isDeliveryReport(report)) return false;
    const message = reportedMessage(report, sent);
    return message
      ? keys.has(messageKey(message))
      : chosen.some((m) => phonesMatch(m.Phone, report.Phone));
  });
}

/** `messages` must be oldest first. */
export function deliveryByMessage(
  messages: SmsMessage[],
  reports: SmsMessage[],
): Map<string, Delivery> {
  const sent = messages.filter((m) => m.Smstat === Smstat.SEND);
  const result = new Map<string, Delivery>();
  for (const report of reports) {
    const match = reportedMessage(report, sent);
    if (match) {
      result.set(
        messageKey(match),
        report.SmsType === SmsType.DELIVERY_SUCCESS
          ? "delivered"
          : "undelivered",
      );
    }
  }
  return result;
}
