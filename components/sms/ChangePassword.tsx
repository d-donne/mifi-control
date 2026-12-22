import { Button, ButtonSpinner, ButtonText } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { VStack } from "@/components/ui/vstack";
import { useAppColors } from "@/src/hooks/useAppColors";
import { useChangePassword } from "@/src/hooks/useSmsBackup";
import { useState } from "react";
import PasswordField, { isNewPassword } from "./PasswordField";
import ToggleRow from "./ToggleRow";

export default function ChangePassword({ onDone }: { onDone: () => void }) {
  const colors = useAppColors();
  const change = useChangePassword();
  const [password, setPassword] = useState("");
  const [replaceDataKey, setReplaceDataKey] = useState(false);

  return (
    <VStack className="gap-3 pt-1 pb-4">
      <PasswordField
        label="New password"
        value={password}
        onChange={setPassword}
        creating
      />
      <ToggleRow
        label="Replace the encryption key too"
        detail="Use this if someone may have had access to your phone. Uploads every message again."
        value={replaceDataKey}
        onChange={setReplaceDataKey}
      />
      <Text className="text-xs text-muted-foreground">
        Other phones stop backing up until you enter the new password on them.
      </Text>
      {change.error && (
        <Text className="text-sm text-destructive">{change.error.message}</Text>
      )}
      <Button
        className="rounded-full"
        isDisabled={!isNewPassword(password) || change.isPending}
        onPress={() =>
          change.mutate({ password, replaceDataKey }, { onSuccess: onDone })
        }
      >
        {change.isPending && <ButtonSpinner color={colors.primaryForeground} />}
        <ButtonText>
          {!change.isPending
            ? "Change password"
            : replaceDataKey
              ? "Uploading everything again…"
              : "Changing…"}
        </ButtonText>
      </Button>
    </VStack>
  );
}
