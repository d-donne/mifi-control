import { Text } from "@/components/ui/text";
import { VStack } from "@/components/ui/vstack";
import { useAppColors } from "@/src/hooks/useAppColors";
import { User } from "@/components/icons";

/** Latin and other alphabets; not digits, punctuation or half of an emoji. */
const LETTER = /[a-z\u00C0-\u1FFF\u3040-\uD7FF]/i;

/**
 * Initial for contacts and named senders ("MTN", "ABSA"); a person icon for
 * phone numbers and short codes, where a digit would mean nothing.
 */
export default function SenderAvatar({
  name,
  size = 44,
}: {
  name: string;
  size?: number;
}) {
  const colors = useAppColors();
  const letter = LETTER.exec(name)?.[0]?.toUpperCase();

  return (
    <VStack
      className="items-center justify-center rounded-full bg-accent/15"
      style={{ width: size, height: size }}
    >
      {letter ? (
        <Text
          className="font-semibold text-accent"
          style={{ fontSize: size * 0.4 }}
        >
          {letter}
        </Text>
      ) : (
        <User size={size * 0.45} color={colors.accent} />
      )}
    </VStack>
  );
}
