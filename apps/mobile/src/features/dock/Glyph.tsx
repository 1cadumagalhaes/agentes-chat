import { Image, type ImageStyle } from "expo-image";
import { Platform, type TextStyle } from "react-native";
import Svg, { Path } from "react-native-svg";
import { Icon, type IconWeight } from "@/ui/Icon";
import { ICONS } from "@/ui/icons.data";
import { MATERIAL_VIEWBOX, materialTabPathOf } from "@/ui/icons.material";
import { SF_POINT_SCALE, type SFSymbolName } from "@/ui/icons.sf";
import type { StripCell } from "./logic";

/**
 * The system's symbols on iOS, outline and filled when chosen, the ones the system's own tab bar drew here. Agentes
 * has no drawing there: ours stands for it.
 */
const SF: Partial<Record<StripCell, { off: SFSymbolName; on: SFSymbolName }>> = {
  chats: { off: "bubble.left.and.bubble.right", on: "bubble.left.and.bubble.right.fill" },
  drive: { off: "folder", on: "folder.fill" },
  activity: { off: "tray", on: "tray.fill" },
  connectors: { off: "powerplug", on: "powerplug.fill" },
};

const WEIGHTS = { regular: "400", medium: "500", semibold: "600", bold: "700" } as const;
/** Our line icon's stroke beside a system symbol of each weight (in its 24-point box). */
const STROKES = { regular: 1.7, medium: 1.9, semibold: 2.1, bold: 2.3 } as const;

type SymbolStyle = ImageStyle & { fontSize: number; fontWeight: TextStyle["fontWeight"] };
const boxes = new Map<string, SymbolStyle>();
/** A symbol's box, point size and weight (expo-image reads the size and weight off the style for `sf:`). */
function boxOf(size: number, weight: IconWeight): SymbolStyle {
  const key = `${size}|${weight}`;
  let box = boxes.get(key);
  if (!box) {
    box = {
      width: size,
      height: size,
      fontSize: Math.round(size * SF_POINT_SCALE * 2) / 2,
      fontWeight: WEIGHTS[weight],
    };
    boxes.set(key, box);
  }
  return box;
}

/**
 * A cell's glyph: the system's symbol on iOS, Google's on Android (as its navigation bar drew them), ours for the
 * agent and wherever the system has none.
 */
export function DockGlyph({
  cell,
  size,
  color,
  chosen = false,
  weight = "medium",
}: {
  cell: StripCell;
  size: number;
  color: string;
  chosen?: boolean;
  /** How heavy it is drawn: the system symbol's weight on iOS, our line's stroke to match it. */
  weight?: IconWeight;
}) {
  if (cell === "connectors") return <Icon name="plug" size={size} color={color} filled={chosen} weight={weight} />;
  if (Platform.OS === "android") {
    const path = materialTabPathOf(cell, chosen);
    if (path)
      return (
        <Svg width={size} height={size} viewBox={MATERIAL_VIEWBOX} accessible={false}>
          <Path d={path} fill={color} />
        </Svg>
      );
  }
  const symbol = Platform.OS === "ios" ? SF[cell] : undefined;
  if (symbol)
    return (
      <Image
        source={`sf:${chosen ? symbol.on : symbol.off}`}
        tintColor={color}
        contentFit="scale-down"
        style={boxOf(size, weight)}
        accessible={false}
      />
    );
  // Agentes is ours on every platform: drawn here so its line is as heavy as the symbols beside it.
  if (cell === "agents")
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" accessible={false}>
        {ICONS.agent.map((shape) =>
          shape.t === "path" ? (
            <Path
              key={shape.d}
              d={shape.d}
              stroke={color}
              strokeWidth={STROKES[weight]}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null,
        )}
      </Svg>
    );
  return <Icon name={cell === "drive" ? "drive" : "chat"} own size={size} color={color} />;
}
