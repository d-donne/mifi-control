import AdminPasswordForm from "@/components/settings/AdminPasswordForm";
import { Section, SettingsSheet } from "@/components/settings/SettingsParts";

export default function AdminPasswordSheet() {
  return (
    <SettingsSheet title="Admin password">
      <Section>
        <AdminPasswordForm />
      </Section>
    </SettingsSheet>
  );
}
