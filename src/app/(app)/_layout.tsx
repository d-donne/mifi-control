import { HiLinkProvider } from "@/src/hooks/HiLinkProvider";
import { useAppColors } from "@/src/hooks/useAppColors";
import { useContactsRefresh } from "@/src/hooks/useContactNames";
import { useBackupRunner } from "@/src/hooks/useSmsBackup";
import { BackgroundChecks } from "@/src/notifications/BackgroundChecks";
import { BatteryNotifier } from "@/src/notifications/BatteryNotifier";
import { SmsNotifier } from "@/src/notifications/SmsNotifier";
import { StorageNotifier } from "@/src/notifications/StorageNotifier";
import { Stack, type NativeStackNavigationOptions } from "expo-router";

function BackupRunner() {
  useBackupRunner();
  return null;
}

function ContactsRefresh() {
  useContactsRefresh();
  return null;
}

export default function AppLayout() {
  const colors = useAppColors();
  const sheet: NativeStackNavigationOptions = {
    presentation: "formSheet",
    sheetAllowedDetents: "fitToContents",
    sheetCornerRadius: 28,
    contentStyle: { backgroundColor: colors.background },
  };

  return (
    <HiLinkProvider>
      <SmsNotifier />
      <BatteryNotifier />
      <StorageNotifier />
      <BackgroundChecks />
      <BackupRunner />
      <ContactsRefresh />
      <Stack
        screenOptions={{ headerShown: false, animation: "slide_from_right" }}
      >
        <Stack.Screen name="data-plan" options={sheet} />
        <Stack.Screen name="device/[mac]" options={sheet} />
        <Stack.Screen name="sms-settings" options={sheet} />
        <Stack.Screen name="sms-backup" options={sheet} />
        <Stack.Screen name="signal" options={sheet} />
        <Stack.Screen name="usage" options={sheet} />
        <Stack.Screen name="settings/device" options={sheet} />
        <Stack.Screen name="settings/network" options={sheet} />
        <Stack.Screen name="settings/wifi" options={sheet} />
        <Stack.Screen name="settings/notifications" options={sheet} />
        <Stack.Screen name="settings/appearance" options={sheet} />
        <Stack.Screen name="settings/app" options={sheet} />
        <Stack.Screen name="settings/account" options={sheet} />
        <Stack.Screen name="settings/admin-password" options={sheet} />
      </Stack>
    </HiLinkProvider>
  );
}
