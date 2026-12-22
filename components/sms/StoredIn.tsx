import { HStack } from "@/components/ui/hstack";
import type { SmsMessage } from "@/src/api/types/sms";
import { useAppColors, withAlpha } from "@/src/hooks/useAppColors";
import { useBackedUpKeys } from "@/src/hooks/useSmsBackup";
import { useCallback, useEffect } from "react";
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { messageKey } from "./threads";

export type Place = "mifi" | "both" | "cloud" | "phone";

export const PLACE_LABEL: Record<Place, string> = {
  mifi: "On the MiFi only, not backed up",
  both: "On the MiFi and backed up",
  cloud: "Backed up, no longer on the MiFi",
  phone: "On this phone only",
};

/** Null while unknown, and for a message that is still being sent. */
export function usePlaceOf(): (message: SmsMessage) => Place | null {
  const backedUp = useBackedUpKeys();
  return useCallback(
    (message) => {
      if (!backedUp || message.Index <= 0) return null;
      if (backedUp.has(messageKey(message))) {
        return message.archived ? "cloud" : "both";
      }
      return message.archived ? "phone" : "mifi";
    },
    [backedUp],
  );
}

const FOLD_MS = 320;
const ICON = { width: 15, height: 11 };
const DASH = { width: 6, height: 2.5 };

const WIFI = {
  viewBox: "0 4 24 17",
  path: "M12 4C7.31 4 3.07 5.9 0 8.98L12 21 24 8.98C20.93 5.9 16.69 4 12 4Z",
};
const CLOUD = {
  viewBox: "2 5 20 14",
  path: "M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z",
};

/** An icon that folds into a dash when the message leaves that place. */
function PlaceMark({
  shape,
  present,
  color,
  dashColor,
  scale,
}: {
  shape: typeof WIFI;
  present: boolean;
  color: string;
  dashColor: string;
  scale: number;
}) {
  const open = useSharedValue(present ? 1 : 0);
  useEffect(() => {
    open.set(withTiming(present ? 1 : 0, { duration: FOLD_MS }));
  }, [present, open]);

  const box = useAnimatedStyle(() => ({
    width: scale * interpolate(open.get(), [0, 1], [DASH.width, ICON.width]),
  }));
  const icon = useAnimatedStyle(() => ({
    opacity: open.get(),
    transform: [{ scaleX: open.get() }],
  }));
  const dash = useAnimatedStyle(() => ({ opacity: 1 - open.get() }));

  return (
    <Animated.View
      style={[
        {
          height: ICON.height * scale,
          alignItems: "center",
          justifyContent: "center",
        },
        box,
      ]}
    >
      <Animated.View
        style={[
          {
            position: "absolute",
            width: DASH.width * scale,
            height: DASH.height * scale,
            borderRadius: DASH.height * scale,
            backgroundColor: dashColor,
          },
          dash,
        ]}
      />
      <Animated.View style={[{ position: "absolute" }, icon]}>
        <Svg
          width={ICON.width * scale}
          height={ICON.height * scale}
          viewBox={shape.viewBox}
        >
          <Path d={shape.path} fill={color} />
        </Svg>
      </Animated.View>
    </Animated.View>
  );
}

export function PlaceMarks({
  place,
  scale = 1,
  onPrimary = false,
}: {
  place: Place;
  scale?: number;
  /** On a bubble filled with the primary colour. */
  onPrimary?: boolean;
}) {
  const colors = useAppColors();
  const dashColor = withAlpha(
    onPrimary ? colors.primaryForeground : colors.mutedForeground,
    0.45,
  );
  return (
    <HStack className="items-center" style={{ gap: 3 * scale }}>
      <PlaceMark
        shape={WIFI}
        present={place === "mifi" || place === "both"}
        color={onPrimary ? colors.primaryForeground : colors.primary}
        dashColor={dashColor}
        scale={scale}
      />
      <PlaceMark
        shape={CLOUD}
        present={place === "cloud" || place === "both"}
        color={onPrimary ? colors.primaryForeground : colors.batteryRing}
        dashColor={dashColor}
        scale={scale}
      />
    </HStack>
  );
}
