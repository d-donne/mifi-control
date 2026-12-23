import { Eye, EyeOff } from "@/components/icons";
import { Input, InputField, InputSlot } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { VStack } from "@/components/ui/vstack";
import { useAppColors } from "@/src/hooks/useAppColors";

export default function SecretInput({
  label,
  value,
  onChange,
  visible,
  onVisibleChange,
  creating,
  placeholder,
  error,
  editable = true,
  onSubmit,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  visible: boolean;
  onVisibleChange: (visible: boolean) => void;
  /** Choosing a new password rather than entering an existing one. */
  creating: boolean;
  placeholder?: string;
  error?: string | null;
  editable?: boolean;
  onSubmit?: () => void;
}) {
  const colors = useAppColors();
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
          placeholder={placeholder}
          aria-label={label}
          editable={editable}
          onSubmitEditing={onSubmit}
        />
        <InputSlot
          onPress={() => onVisibleChange(!visible)}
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
      {error && <Text className="text-xs text-destructive">{error}</Text>}
    </VStack>
  );
}
