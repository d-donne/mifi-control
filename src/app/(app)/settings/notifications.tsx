import {
  Section,
  Segmented,
  SettingsSheet,
} from "@/components/settings/SettingsParts";
import ToggleRow from "@/components/sms/ToggleRow";
import { Text } from "@/components/ui/text";
import { VStack } from "@/components/ui/vstack";
import { MifiWatch } from "@/modules/mifi-watch";
import {
  CHECK_MINUTES,
  FASTEST_CHECK,
  setNotificationPrefs,
  SLOWEST_CHECK,
  STORAGE_LEFT,
  useCheckMinutes,
  useNotificationPrefs,
  type CheckMinutes,
} from "@/src/notifications/prefs";

function setCheckMinutes(checkMinutes: CheckMinutes) {
  void setNotificationPrefs({ checkMinutes });
  if (checkMinutes < SLOWEST_CHECK && !MifiWatch?.isUnrestricted()) {
    MifiWatch?.requestUnrestricted();
  }
}

function checkCost(checkMinutes: CheckMinutes): string {
  switch (checkMinutes) {
    case FASTEST_CHECK:
      return "Every 3 minutes while the screen is off. Uses the most of this phone's battery.";
    case 1:
      return "Every 3 minutes while the screen is off. Uses more of this phone's battery.";
    case SLOWEST_CHECK:
      return "Android may wait longer while this phone is idle. Faster checks need its permission to run in the background.";
    default:
      return "Uses a little more of this phone's battery.";
  }
}

export default function NotificationsSheet() {
  const { texts, battery, storage, storageLeft, background } =
    useNotificationPrefs();
  const checkMinutes = useCheckMinutes();

  return (
    <SettingsSheet title="Notifications">
      <Section title="Alerts">
        <ToggleRow
          label="New texts"
          detail="One notification per sender"
          value={texts}
          onChange={(next) => void setNotificationPrefs({ texts: next })}
        />
        <ToggleRow
          label="MiFi battery low"
          detail="At 25%, unless it's charging"
          value={battery}
          onChange={(next) => void setNotificationPrefs({ battery: next })}
        />
        <ToggleRow
          label="Message storage nearly full"
          detail="When the MiFi is full, new texts stop arriving"
          value={storage}
          onChange={(next) => void setNotificationPrefs({ storage: next })}
        />
        {storage && (
          <VStack className="gap-2 pb-3">
            <Text className="text-xs text-muted-foreground">
              Alert when there&apos;s room for
            </Text>
            <Segmented
              options={STORAGE_LEFT.map((value) => ({
                value,
                label: `${value} more`,
              }))}
              value={storageLeft}
              onChange={(next) =>
                void setNotificationPrefs({ storageLeft: next })
              }
            />
          </VStack>
        )}
      </Section>
      <Section title="While the app is closed">
        <ToggleRow
          label="Check the MiFi"
          detail="For all alerts, and to back up texts. Only on the MiFi's Wi-Fi, and it signs you out of the MiFi's web page."
          value={background}
          onChange={(next) => void setNotificationPrefs({ background: next })}
        />
        {background && MifiWatch && (
          <VStack className="gap-2 pb-3">
            <Text className="text-xs text-muted-foreground">
              Look for new texts about every
            </Text>
            <Segmented
              options={CHECK_MINUTES.map((value) => ({
                value,
                label: value === FASTEST_CHECK ? "10 sec" : `${value} min`,
              }))}
              value={checkMinutes}
              onChange={setCheckMinutes}
            />
            <Text className="text-xs text-muted-foreground">
              {checkCost(checkMinutes)}
            </Text>
          </VStack>
        )}
      </Section>
    </SettingsSheet>
  );
}
