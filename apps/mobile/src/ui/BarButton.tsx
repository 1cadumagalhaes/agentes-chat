import { Platform, StyleSheet } from "react-native";
import { BAR_BUTTON, barSymbolOf } from "./bar-button";
import { liquidHere } from "./Glass";
import type { IconName } from "./Icon";
import { sfSymbolOf } from "./icons.sf";
import { useTheme } from "./theme";

/**
 * SwiftUI through Expo UI, for the system's own symbol and glass in a button of ours (iOS only: Android draws Material
 * 3's icon buttons).
 */
const swift = Platform.OS === "ios" ? (require("@expo/ui/swift-ui") as typeof import("@expo/ui/swift-ui")) : null;
const mods =
  Platform.OS === "ios"
    ? (require("@expo/ui/swift-ui/modifiers") as typeof import("@expo/ui/swift-ui/modifiers"))
    : null;

/** Whether the system's bar button can be drawn for `icon` here: iOS, and a symbol of the system's for it. */
export const drawsBarButton = (icon: IconName): boolean => swift !== null && sfSymbolOf(icon) !== null;

export interface BarButtonProps {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}

/**
 * The system's bar button where no native bar stands (a task sheet's bar, a button floating over a sheet or the sky),
 * drawn by the system rather than imitated: SwiftUI's symbol at a bar's configuration (`BAR_BUTTON`: the close's xmark
 * medium, the back's chevron semibold, both 17 at the large scale) in the bar's tint (the theme's ink, a native bar's
 * `headerTintColor`), in a 44-point circle of the system's interactive glass on iOS 26, which is the press's only answer
 * (no scale of ours, no haptic: a bar button gives none). Before iOS 26 a bar draws its buttons with no glass: the
 * symbol alone in the same 44 target. Said as a button, with its label.
 */
export function BarButton({ icon, label, onPress, disabled = false }: BarButtonProps) {
  const { colors, scheme } = useTheme();
  const sf = sfSymbolOf(icon);
  if (!swift || !mods || !sf) return null;
  const symbol = barSymbolOf(icon);
  const { accessibilityAddTraits, accessibilityLabel, accessibilityRemoveTraits, contentShape, font, frame } = mods;
  const { foregroundStyle, glassEffect, imageScale, onTapGesture, opacity, shapes } = mods;
  return (
    <swift.Host style={styles.box} alignment="center" colorScheme={scheme}>
      <swift.Image
        systemName={sf as never}
        modifiers={[
          font({ size: symbol.size, weight: symbol.weight }),
          imageScale(symbol.scale),
          foregroundStyle(colors.ink),
          ...(disabled ? [opacity(0.35)] : []),
          frame({ width: BAR_BUTTON.size, height: BAR_BUTTON.size }),
          contentShape(shapes.circle()),
          ...(liquidHere
            ? [glassEffect({ glass: { variant: "regular", interactive: !disabled }, shape: "circle" })]
            : []),
          ...(disabled ? [] : [onTapGesture(onPress)]),
          accessibilityLabel(label),
          accessibilityAddTraits(["isButton"]),
          accessibilityRemoveTraits(["isImage"]),
        ]}
      />
    </swift.Host>
  );
}

const styles = StyleSheet.create({
  box: { width: BAR_BUTTON.size, height: BAR_BUTTON.size },
});
