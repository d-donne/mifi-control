import { MifiWatch } from "@/modules/mifi-watch";
import { useSession } from "@/src/hooks/useSession";
import { setBackgroundChecks } from "@/src/sms/background";
import { useEffect } from "react";
import { SLOWEST_CHECK, useCheckMinutes, useNotificationPrefs } from "./prefs";

export function BackgroundChecks() {
  const background = useNotificationPrefs((s) => s.background);
  const minutes = useCheckMinutes();
  const baseUrl = useSession((s) => s.credentials?.baseUrl);

  useEffect(() => {
    setBackgroundChecks(background).catch(() => undefined);
  }, [background]);

  useEffect(() => {
    if (background && minutes < SLOWEST_CHECK && baseUrl) {
      MifiWatch?.start(baseUrl, minutes);
    } else {
      MifiWatch?.stop();
    }
  }, [background, minutes, baseUrl]);

  return null;
}
