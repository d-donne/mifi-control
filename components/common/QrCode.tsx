import { utf8ToBytes } from "@noble/hashes/utils.js";
import createQr from "qrcode-generator";
import Svg, { Path, Rect } from "react-native-svg";

// Its own version drops everything but the low byte of each character.
createQr.stringToBytes = (text) => [...utf8ToBytes(text)];

const QUIET_ZONE = 4;

function draw(text: string) {
  const code = createQr(0, "M");
  code.addData(text);
  code.make();
  const count = code.getModuleCount();
  let path = "";
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (code.isDark(row, col)) path += `M${col} ${row}h1v1h-1z`;
    }
  }
  return { path, count };
}

export default function QrCode({
  text,
  size,
  label,
}: {
  text: string;
  size: number;
  label: string;
}) {
  const { path, count } = draw(text);
  const side = count + QUIET_ZONE * 2;
  return (
    <Svg
      width={size}
      height={size}
      viewBox={`${-QUIET_ZONE} ${-QUIET_ZONE} ${side} ${side}`}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
    >
      {/* Black on white in every theme: many scanners can't read inverted codes. */}
      <Rect
        x={-QUIET_ZONE}
        y={-QUIET_ZONE}
        width={side}
        height={side}
        rx={2}
        fill="#fff"
      />
      <Path d={path} fill="#000" />
    </Svg>
  );
}
