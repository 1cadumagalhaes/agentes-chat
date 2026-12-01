import { Image, type ImageStyle } from "expo-image";
import { Platform, type TextStyle } from "react-native";
import Svg, { Path } from "react-native-svg";
import { Icon } from "@/ui/Icon";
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

type SymbolStyle = ImageStyle & { fontSize: number; fontWeight: TextStyle["fontWeight"] };
const boxes = new Map<number, SymbolStyle>();
/** A symbol's box and point size, one per size (expo-image reads the size and weight off the style for `sf:`). */
function boxOf(size: number): SymbolStyle {
  let box = boxes.get(size);
  if (!box) {
    box = { width: size, height: size, fontSize: Math.round(size * SF_POINT_SCALE * 2) / 2, fontWeight: "500" };
    boxes.set(size, box);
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
}: {
  cell: StripCell;
  size: number;
  color: string;
  chosen?: boolean;
}) {
  if (cell === "connectors") return <Icon name="plug" size={size} color={color} filled={chosen} />;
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
        style={boxOf(size)}
        accessible={false}
      />
    );
  return (
    <Icon name={cell === "agents" ? "agent" : cell === "drive" ? "drive" : "chat"} own size={size} color={color} />
  );
}
