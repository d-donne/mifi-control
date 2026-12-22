import { Segmented } from "@/components/settings/SettingsParts";
import { Button, ButtonSpinner, ButtonText } from "@/components/ui/button";
import { Input, InputField } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { VStack } from "@/components/ui/vstack";
import { useAppColors } from "@/src/hooks/useAppColors";
import { useConnectBackup } from "@/src/hooks/useSmsBackup";
import { normalizeServerUrl } from "@/src/sms/cloud";
import type { ConnectMode } from "@/src/sms/backup";
import { useState } from "react";
import PasswordField, { isNewPassword } from "./PasswordField";

const MODES: { value: ConnectMode; label: string }[] = [
  { value: "new", label: "New backup" },
  { value: "existing", label: "I have a password" },
];

export default function BackupSetup({
  initialMode = "new",
  initialAddress = "",
}: {
  initialMode?: ConnectMode;
  initialAddress?: string;
}) {
  const colors = useAppColors();
  const connect = useConnectBackup();
  const [mode, setMode] = useState<ConnectMode>(initialMode);
  const [address, setAddress] = useState(initialAddress);
  const [password, setPassword] = useState("");
  const creating = mode === "new";

  const url = normalizeServerUrl(address);
  const ready = creating ? isNewPassword(password) : password !== "";

  return (
    <VStack className="gap-4 rounded-3xl bg-card p-5">
      <Text className="text-sm text-muted-foreground">
        Messages are encrypted on this phone before they leave it. Only your
        password can open them.
      </Text>
      <Segmented options={MODES} value={mode} onChange={setMode} />

      <VStack className="gap-1.5">
        <Text className="text-sm text-foreground">Backup server</Text>
        <Input>
          <InputField
            value={address}
            onChangeText={setAddress}
            placeholder="sms-backup.example.com"
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            // Password managers save the address as this login's username.
            autoComplete="username"
          />
        </Input>
      </VStack>

      <PasswordField
        key={mode}
        label="Password"
        value={password}
        onChange={setPassword}
        creating={creating}
      />

      {connect.error && (
        <Text className="text-sm text-destructive">
          {connect.error.message}
        </Text>
      )}
      <Button
        size="lg"
        className="rounded-full"
        isDisabled={!url || !ready || connect.isPending}
        onPress={() => url && connect.mutate({ url, password, mode })}
      >
        {connect.isPending && (
          <ButtonSpinner color={colors.primaryForeground} />
        )}
        <ButtonText>
          {connect.isPending
            ? "Connecting…"
            : creating
              ? "Turn on backup"
              : "Restore and turn on"}
        </ButtonText>
      </Button>
    </VStack>
  );
}
