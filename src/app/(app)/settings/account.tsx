import {
  InfoRow,
  Section,
  SettingsSheet,
} from "@/components/settings/SettingsParts";
import SignOutButton from "@/components/settings/SignOutButton";
import { hostOf, useSession } from "@/src/hooks/useSession";

export default function AccountSheet() {
  const credentials = useSession((s) => s.credentials);
  const deviceName = useSession((s) => s.deviceName);

  return (
    <SettingsSheet title="Account">
      <Section>
        <InfoRow label="Signed in as" value={credentials?.username} />
        <InfoRow
          label="MiFi"
          value={deviceName ? `HUAWEI ${deviceName}` : undefined}
        />
        <InfoRow
          label="Address"
          value={credentials ? hostOf(credentials.baseUrl) : undefined}
        />
      </Section>
      <SignOutButton />
    </SettingsSheet>
  );
}
