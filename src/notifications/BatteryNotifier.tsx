import { useStatus } from "@/src/hooks/useDeviceStatus";
import { useNotificationPrefs } from "@/src/notifications/prefs";
import { useEffect } from "react";
import { checkBattery } from "./battery";

const POLL_MS = 60_000;

export function BatteryNotifier() {
  const { data: status } = useStatus(POLL_MS);

  useEffect(() => {
    if (!status) return undefined;
    const check = () => void checkBattery(status).catch(() => undefined);
    check();
    return useNotificationPrefs.subscribe(check);
  }, [status]);

  return null;
}
