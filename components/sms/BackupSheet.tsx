import ConfirmDialog from "@/components/common/ConfirmDialog";
import { SettingsSheet, Section } from "@/components/settings/SettingsParts";
import { Button, ButtonSpinner, ButtonText } from "@/components/ui/button";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { VStack } from "@/components/ui/vstack";
import { formatFullDateTime } from "@/src/api/utils/date";
import { useAllSms } from "@/src/hooks/useAllSms";
import { useAppColors } from "@/src/hooks/useAppColors";
import {
  setBackupPrefs,
  useArchiveStats,
  useBackup,
  useCleanupPlan,
  useDisconnectBackup,
  useEraseArchive,
  useFreeUpSpace,
  useSyncNow,
} from "@/src/hooks/useSmsBackup";
import {
  CLEANUP_START,
  CLEANUP_TARGET,
  KEEP_PER_CONVERSATION,
} from "@/src/sms/cleanup";
import { useState } from "react";
import { backupSummary } from "./BackupCard";
import BackupSetup from "./BackupSetup";
import ChangePassword from "./ChangePassword";
import { CopyablePassword } from "./PasswordField";
import ToggleRow from "./ToggleRow";

function ActionRow({
  label,
  onPress,
  destructive = false,
}: {
  label: string;
  onPress: () => void;
  destructive?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      className="py-3 data-[active=true]:opacity-70"
    >
      <Text
        className={
          destructive ? "text-sm text-destructive" : "text-sm text-foreground"
        }
      >
        {label}
      </Text>
    </Pressable>
  );
}

function FreeUpSpace() {
  const colors = useAppColors();
  const { data: plan } = useCleanupPlan();
  const free = useFreeUpSpace();
  const [confirming, setConfirming] = useState(false);
  const count = plan?.length ?? 0;
  const oldest = plan?.[0];
  const newest = plan?.at(-1);

  return (
    <VStack className="gap-3 py-2.5">
      <VStack>
        <Text className="text-sm text-foreground">
          {count > 0
            ? `${count} old messages can leave the MiFi`
            : "Nothing to remove from the MiFi"}
        </Text>
        <Text className="text-xs text-muted-foreground">
          {oldest && newest
            ? `${formatFullDateTime(oldest.time)} to ${formatFullDateTime(newest.time)}. They stay in the app.`
            : `Backed-up messages can go once more than ${CLEANUP_TARGET} are stored. Unread ones and the last ${KEEP_PER_CONVERSATION} of each conversation stay.`}
        </Text>
      </VStack>
      {free.error && (
        <Text className="text-xs text-destructive">{free.error.message}</Text>
      )}
      {free.data !== undefined && !free.isPending && (
        <Text className="text-xs text-muted-foreground">
          Removed {free.data} from the MiFi.
        </Text>
      )}
      {(count > 0 || free.isPending) && (
        <Button
          variant="outline"
          className="rounded-full"
          isDisabled={free.isPending}
          onPress={() => setConfirming(true)}
        >
          {free.isPending && <ButtonSpinner color={colors.foreground} />}
          <ButtonText>
            {free.isPending ? "Checking and removing…" : "Free up space"}
          </ButtonText>
        </Button>
      )}
      <ConfirmDialog
        isOpen={confirming}
        onClose={() => setConfirming(false)}
        title={`Remove ${count} messages from the MiFi?`}
        message="Each one is first checked against its cloud copy. You can still read them here, but not on the MiFi's web page."
        confirmLabel="Remove"
        onConfirm={() => free.mutate()}
      />
    </VStack>
  );
}

function TurnOffBackup() {
  const disconnect = useDisconnectBackup();
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <ActionRow
        label="Turn off backup"
        destructive
        onPress={() => setConfirming(true)}
      />
      <ConfirmDialog
        isOpen={confirming}
        onClose={() => setConfirming(false)}
        title="Turn off backup?"
        message="The cloud copy stays on your server. Turning the backup on again needs its current password, so make sure you have it."
        confirmLabel="Turn off"
        onConfirm={() => disconnect.mutate()}
      />
    </>
  );
}

function ConnectedBackup({ password, url }: { password: string; url: string }) {
  const { data: stats } = useArchiveStats();
  const autoCleanup = useBackup((s) => s.prefs.autoCleanup);
  const syncNow = useSyncNow();
  const [showingPassword, setShowingPassword] = useState(false);
  const [changing, setChanging] = useState(false);

  return (
    <>
      <Section title={url.replace("https://", "")}>
        <Text className="py-2.5 text-sm text-foreground">
          {backupSummary(stats, true)}
        </Text>
        <ActionRow
          label={syncNow.isPending ? "Backing up…" : "Back up now"}
          onPress={() => syncNow.mutate()}
        />
        <ActionRow
          label={showingPassword ? "Hide password" : "Show password"}
          onPress={() => setShowingPassword((shown) => !shown)}
        />
        {showingPassword && <CopyablePassword password={password} />}
        <ActionRow
          label={changing ? "Keep the current password" : "Change password"}
          onPress={() => setChanging((open) => !open)}
        />
        {changing && <ChangePassword onDone={() => setChanging(false)} />}
        <TurnOffBackup />
      </Section>

      <Section title="Space on the MiFi">
        <FreeUpSpace />
        <ToggleRow
          label="Free up space automatically"
          detail={`When ${CLEANUP_START} messages are stored, while the app is open`}
          value={autoCleanup}
          onChange={(next) => void setBackupPrefs({ autoCleanup: next })}
        />
      </Section>
    </>
  );
}

export default function BackupSheet() {
  const config = useBackup((s) => s.config);
  const background = useBackup((s) => s.prefs.background);
  const syncError = useBackup((s) => s.error);
  const passwordChanged = useBackup((s) => s.passwordChanged);
  const archiveError = useAllSms().data?.archiveError;
  const { data: stats } = useArchiveStats();
  const eraseArchive = useEraseArchive();
  const [erasing, setErasing] = useState(false);
  const error =
    archiveError?.message ?? eraseArchive.error?.message ?? syncError;

  return (
    <SettingsSheet title="Backup">
      {error && <Text className="text-sm text-destructive">{error}</Text>}
      {config && passwordChanged ? (
        <>
          <Text className="px-1 text-sm text-muted-foreground">
            The backup password or encryption key was changed on another phone.
            Enter the current password to go on backing up.
          </Text>
          <BackupSetup
            initialMode="existing"
            initialAddress={config.url.replace("https://", "")}
          />
          <Section>
            <TurnOffBackup />
          </Section>
        </>
      ) : config ? (
        <ConnectedBackup password={config.password} url={config.url} />
      ) : (
        <>
          <Text className="px-1 text-sm text-muted-foreground">
            {backupSummary(stats, false)}
          </Text>
          <BackupSetup />
        </>
      )}
      <Section>
        <ToggleRow
          label="Check while the app is closed"
          detail="Every 15 minutes at best, on the MiFi's Wi-Fi. Signs you out of its web page."
          value={background}
          onChange={(next) => void setBackupPrefs({ background: next })}
        />
        <ActionRow
          label={
            eraseArchive.isPending ? "Erasing…" : "Erase the copy on this phone"
          }
          destructive
          onPress={() => setErasing(true)}
        />
      </Section>
      <ConfirmDialog
        isOpen={erasing}
        onClose={() => setErasing(false)}
        title="Erase the copy on this phone?"
        message={
          config
            ? "Anything not backed up yet is uploaded first, then the backup turns off. The cloud copy stays, and your password brings it back. Messages still on the MiFi are saved here again."
            : "Messages that are no longer on the MiFi are lost for good, unless a cloud backup already has them."
        }
        confirmLabel="Erase"
        onConfirm={() => eraseArchive.mutate()}
      />
    </SettingsSheet>
  );
}
