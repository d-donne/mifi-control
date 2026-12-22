import { Copy, Eye, EyeOff } from "@/components/icons";
import { Input, InputField, InputSlot } from "@/components/ui/input";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { VStack } from "@/components/ui/vstack";
import { useAppColors } from "@/src/hooks/useAppColors";
import { generateRecoveryCode, MIN_PASSWORD_LENGTH } from "@/src/sms/keys";
import * as Clipboard from "expo-clipboard";
import { useState } from "react";

export function isNewPassword(password: string): boolean {
  return password.length >= MIN_PASSWORD_LENGTH;
}

export function CopyablePassword({ password }: { password: string }) {
  const colors = useAppColors();
  const [copied, setCopied] = useState(false);
  return (
    <Pressable
      onPress={() => {
        void Clipboard.setStringAsync(password).then(() => setCopied(true));
      }}
      accessibilityRole="button"
      accessibilityLabel="Copy password"
      className="gap-3 rounded-2xl bg-background p-4 data-[active=true]:opacity-70"
    >
      <Text className="font-mono text-base leading-6 text-foreground">
        {password}
      </Text>
      <Text className="text-xs font-medium text-accent">
        <Copy size={12} color={colors.accent} />{" "}
        {copied ? "Copied" : "Tap to copy"}
      </Text>
    </Pressable>
  );
}

export default function PasswordField({
  label,
  value,
  onChange,
  creating,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Choosing a new password rather than entering an existing one. */
  creating: boolean;
}) {
  const colors = useAppColors();
  const [visible, setVisible] = useState(false);

  const generate = async () => {
    onChange(await generateRecoveryCode());
    setVisible(true);
  };

  return (
    <VStack className="gap-1.5">
      <Text className="text-sm text-foreground">{label}</Text>
      <Input>
        <InputField
          value={value}
          onChangeText={onChange}
          secureTextEntry={!visible}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete={creating ? "new-password" : "current-password"}
          placeholder={
            creating ? `At least ${MIN_PASSWORD_LENGTH} characters` : ""
          }
        />
        <InputSlot
          onPress={() => setVisible((shown) => !shown)}
          accessibilityLabel={visible ? "Hide password" : "Show password"}
          className="pr-1"
        >
          {visible ? (
            <EyeOff size={18} color={colors.mutedForeground} />
          ) : (
            <Eye size={18} color={colors.mutedForeground} />
          )}
        </InputSlot>
      </Input>
      {creating && (
        <>
          <Pressable
            onPress={() => void generate()}
            accessibilityRole="button"
            className="self-start py-1.5 data-[active=true]:opacity-70"
          >
            <Text className="text-sm font-medium text-accent">
              Generate one for me
            </Text>
          </Pressable>
          <Text className="text-xs text-muted-foreground">
            Save it in your password manager. If you lose both this phone and
            the password, the backup can&apos;t be opened.
          </Text>
        </>
      )}
    </VStack>
  );
}
