import { useAllSms } from "@/src/hooks/useAllSms";
import { useNotificationPrefs } from "@/src/notifications/prefs";
import { useEffect } from "react";
import { checkStorage } from "./storage";

export function StorageNotifier() {
  const storage = useAllSms().data?.storage;

  useEffect(() => {
    if (!storage) return undefined;
    const check = () => void checkStorage(storage).catch(() => undefined);
    check();
    return useNotificationPrefs.subscribe(check);
  }, [storage]);

  return null;
}
