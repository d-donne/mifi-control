import { contactKey } from "@/components/sms/threads";
import {
  refreshContacts,
  saveContact,
  useContacts,
} from "@/src/contacts/contacts";
import { useEffect } from "react";
import { AppState } from "react-native";
import Toast from "react-native-toast-message";

export function useContactName(phone: string): string | undefined {
  return useContacts((s) => s.contacts.get(contactKey(phone))?.name);
}

/** Contacts are edited in other apps, so they're read again on every return. */
export function useContactsRefresh(): void {
  useEffect(() => {
    const refresh = () => void refreshContacts().catch(() => undefined);
    refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => subscription.remove();
  }, []);
}

export function openSaveContact(phone: string): void {
  saveContact(phone).catch(() =>
    Toast.show({ type: "error", text1: "Couldn't open your contacts app" }),
  );
}
