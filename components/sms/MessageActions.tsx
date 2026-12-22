import { HStack } from "@/components/ui/hstack";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { VStack } from "@/components/ui/vstack";
import type { SmsMessage } from "@/src/api/types/sms";
import { formatFullDateTime } from "@/src/api/utils/date";
import { useAppColors } from "@/src/hooks/useAppColors";
import * as Clipboard from "expo-clipboard";
import { Copy, ListChecks } from "@/components/icons";
import { ScrollView } from "react-native";
import ActionSheet, { ActionItem } from "./ActionSheet";
import { RemovalItems, type RemovalRequest } from "./RemovalActions";
import { PLACE_LABEL, PlaceMarks, usePlaceOf } from "./StoredIn";
import { copyableNumbers } from "./threads";

export default function MessageActions({
  message,
  onClose,
  onRemove,
  onSelect,
}: {
  message: SmsMessage | null;
  onClose: () => void;
  onRemove: (request: RemovalRequest) => void;
  onSelect: (message: SmsMessage) => void;
}) {
  const colors = useAppColors();
  const content = message?.Content.trim() ?? "";
  const placeOf = usePlaceOf();
  const place = message && placeOf(message);
  const numbers = copyableNumbers(content);

  const copy = (text: string) => {
    void Clipboard.setStringAsync(text);
    onClose();
  };

  return (
    <ActionSheet isOpen={message !== null} onClose={onClose}>
      {message && (
        <>
          <VStack className="gap-1.5">
            <Text className="text-xs text-muted-foreground">
              {formatFullDateTime(message.time)}
            </Text>
            {place && (
              <HStack className="items-center gap-2">
                <PlaceMarks place={place} scale={1.4} />
                <Text className="text-sm text-foreground">
                  {PLACE_LABEL[place]}
                </Text>
              </HStack>
            )}
          </VStack>
          {content ? (
            <ScrollView
              className="rounded-2xl bg-background"
              style={{ maxHeight: 220 }}
              contentContainerClassName="p-3.5"
            >
              <Text
                selectable
                className="text-[15px] leading-5 text-foreground"
              >
                {content}
              </Text>
            </ScrollView>
          ) : null}

          {numbers.length > 0 && (
            <HStack className="flex-wrap gap-2">
              {numbers.map((value) => (
                <Pressable
                  key={value}
                  onPress={() => copy(value)}
                  accessibilityRole="button"
                  accessibilityLabel={`Copy ${value}`}
                  className="flex-row items-center gap-1.5 rounded-full bg-background px-3.5 py-2 data-[active=true]:opacity-70"
                >
                  <Copy size={14} color={colors.accent} />
                  <Text className="text-sm font-medium text-foreground">
                    {value}
                  </Text>
                </Pressable>
              ))}
            </HStack>
          )}

          <VStack>
            {content ? (
              <ActionItem
                icon={Copy}
                label="Copy text"
                onPress={() => copy(content)}
              />
            ) : null}
            {message.Index > 0 && (
              <>
                <ActionItem
                  icon={ListChecks}
                  label="Select messages"
                  onPress={() => {
                    onClose();
                    onSelect(message);
                  }}
                />
                <RemovalItems
                  messages={[message]}
                  onChoose={(request) => {
                    onClose();
                    onRemove(request);
                  }}
                />
              </>
            )}
          </VStack>
        </>
      )}
    </ActionSheet>
  );
}
