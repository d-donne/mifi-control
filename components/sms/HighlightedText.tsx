import { Text } from "react-native";
import { splitMatches } from "./threads";

/** Renders inside a parent `Text`, which sets the font. */
export default function HighlightedText({
  text,
  query,
  matchClassName = "bg-accent text-accent-foreground",
}: {
  text: string;
  query: string;
  matchClassName?: string;
}) {
  return splitMatches(text, query).map((part, i) =>
    i % 2 === 1 ? (
      <Text key={i} className={matchClassName}>
        {part}
      </Text>
    ) : (
      part
    ),
  );
}
