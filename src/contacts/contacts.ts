import { canReply, contactKey } from "@/components/sms/threads";
import {
  Contact,
  ContactField,
  getPermissionsAsync,
  requestPermissionsAsync,
} from "expo-contacts";
import { create } from "zustand";

export interface PhoneContact {
  name: string;
  phone: string;
}

/** Keyed by `contactKey`. */
export type PhoneContacts = ReadonlyMap<string, PhoneContact>;

interface ContactsState {
  contacts: PhoneContacts;
  /** Null until the first check. */
  allowed: boolean | null;
}

export const useContacts = create<ContactsState>()(() => ({
  contacts: new Map(),
  allowed: null,
}));

function sameContacts(a: PhoneContacts, b: PhoneContacts): boolean {
  return (
    a.size === b.size &&
    [...a].every(([key, { name, phone }]) => {
      const other = b.get(key);
      return other?.name === name && other.phone === phone;
    })
  );
}

/** The number to text; empty for service codes and numbers with an extension. */
function dialable(saved: string): string {
  if (/[a-z*#,;]/i.test(saved)) return "";
  const compact = saved.replace(/[^\d+()]/g, "").replace(/^\(?00/, "+");
  if (!/^\(?\+/.test(compact)) return compact.replace(/\D/g, "");
  // "+233 (0)24…": the 0 is only dialled inside the country.
  return `+${compact.replace("(0)", "").replace(/\D/g, "")}`;
}

async function readContacts(): Promise<PhoneContacts> {
  const people = await Contact.getAllDetails([
    ContactField.FULL_NAME,
    ContactField.PHONES,
  ]);
  const contacts = new Map<string, PhoneContact>();
  for (const { fullName, phones } of people) {
    const name = fullName?.trim();
    if (!name) continue;
    for (const { number } of phones ?? []) {
      const phone = dialable(number ?? "");
      const key = contactKey(phone);
      if (canReply(phone) && !contacts.has(key)) {
        contacts.set(key, { name, phone });
      }
    }
  }
  return contacts;
}

export async function refreshContacts(): Promise<void> {
  const { granted } = await getPermissionsAsync();
  const contacts = granted
    ? await readContacts()
    : new Map<string, PhoneContact>();
  const current = useContacts.getState();
  if (current.allowed === granted && sameContacts(current.contacts, contacts)) {
    return;
  }
  useContacts.setState({ contacts, allowed: granted });
}

/** False if Android no longer shows its prompt, so only its settings can. */
export async function askForContacts(): Promise<boolean> {
  const { granted, canAskAgain } = await getPermissionsAsync();
  if (!granted && !canAskAgain) return false;
  await requestPermissionsAsync();
  await refreshContacts();
  return true;
}

export function contactName(phone: string): string | undefined {
  return useContacts.getState().contacts.get(contactKey(phone))?.name;
}

export async function saveContact(phone: string): Promise<void> {
  // The screen itself needs no access, so a refusal doesn't stop it.
  await askForContacts().catch(() => false);
  if (contactName(phone)) return;
  await Contact.presentCreateForm({
    phones: [{ label: "mobile", number: phone }],
  });
  await refreshContacts();
}
