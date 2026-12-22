import type { LucideIcon } from "@/components/icons";
import { Box } from "@/components/ui/box";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { VStack } from "@/components/ui/vstack";
import { useAppColors } from "@/src/hooks/useAppColors";
import type { ReactNode } from "react";
import { Modal } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export function ActionItem({
  icon: Icon,
  label,
  detail,
  destructive = false,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  detail?: string;
  destructive?: boolean;
  onPress: () => void;
}) {
  const colors = useAppColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      className="flex-row items-center gap-3 rounded-2xl px-2 py-3.5 data-[active=true]:bg-background"
    >
      <Icon
        size={20}
        color={destructive ? colors.destructive : colors.foreground}
      />
      <VStack className="flex-1">
        <Text
          className={
            destructive
              ? "text-base text-destructive"
              : "text-base text-foreground"
          }
        >
          {label}
        </Text>
        {detail && (
          <Text className="text-xs text-muted-foreground">{detail}</Text>
        )}
      </VStack>
    </Pressable>
  );
}

export default function ActionSheet({
  isOpen,
  onClose,
  children,
}: {
  isOpen: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={isOpen}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <Box className="flex-1 justify-end">
        <Pressable
          className="absolute inset-0 bg-black/50"
          onPress={onClose}
          accessibilityLabel="Close"
        />
        <VStack
          className="gap-4 rounded-t-3xl bg-card px-5 pt-3"
          style={{ paddingBottom: insets.bottom + 16 }}
        >
          <Box className="h-1 w-10 self-center rounded-full bg-muted-foreground/40" />
          {children}
        </VStack>
      </Box>
    </Modal>
  );
}
