import { Platform, StyleSheet } from "react-native";
import { BAR_BUTTON, barSymbolOf } from "./bar-button";
import { liquidHere } from "./Glass";
import type { IconName } from "./Icon";
import { sfSymbolOf } from "./icons.sf";
import { useTheme } from "./theme";

/**
 * SwiftUI through Expo UI, for the system's own button, glass and symbol in a bar of ours (iOS only: Android draws
 * Material 3's icon buttons).
 */
const swift = Platform.OS === "ios" ? (require("@expo/ui/swift-ui") as typeof import("@expo/ui/swift-ui")) : null;
const mods =
  Platform.OS === "ios"
    ? (require("@expo/ui/swift-ui/modifiers") as typeof import("@expo/ui/swift-ui/modifiers"))
    : null;

/**
 * The room SwiftUI's glass button keeps around its label at the regular control size (7 on each side, measured on iOS
 * 26.5 and 27.2): its label this wide makes the button the bar's 44.
 */
const GLASS_ROOM = 7;
const LABEL = BAR_BUTTON.size - 2 * GLASS_ROOM;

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
 * the system's own control rather than an imitation: on iOS 26 SwiftUI's glass button, round, at the bar's 44
 * (`BAR_BUTTON`), its symbol at a bar's configuration (the close's xmark medium, the back's chevron semibold, both 17
 * at the large scale) in the color the system gives a glass button's content, as a bar's (in the theme's light or dark,
 * like the native bars' tint); the glass's own answer is the press's only one (no scale of ours, no haptic: a bar
 * button gives none). Before iOS 26 a bar draws its buttons with no glass: the symbol alone, in the bar's tint (the
 * theme's ink), in the same 44 target, fading while pressed (SwiftUI's plain button), as a bar's did. Said as a button,
 * with its label.
 */
export function BarButton({ icon, label, onPress, disabled = false }: BarButtonProps) {
  const { colors, scheme } = useTheme();
  const sf = sfSymbolOf(icon);
  if (!swift || !mods || !sf) return null;
  const symbol = barSymbolOf(icon);
  const { accessibilityLabel, buttonBorderShape, buttonStyle, controlSize, font, foregroundStyle, frame } = mods;
  const symbolAt = [font({ size: symbol.size, weight: symbol.weight }), mods.imageScale(symbol.scale)];
  return (
    <swift.Host style={styles.box} alignment="center" colorScheme={scheme}>
      {liquidHere ? (
        <swift.Button
          onPress={onPress}
          modifiers={[
            buttonStyle("glass"),
            buttonBorderShape("circle"),
            controlSize("regular"),
            mods.disabled(disabled),
            accessibilityLabel(label),
          ]}
        >
          <swift.Image systemName={sf as never} modifiers={[...symbolAt, frame({ width: LABEL, height: LABEL })]} />
        </swift.Button>
      ) : (
        <swift.Button
          onPress={onPress}
          modifiers={[buttonStyle("plain"), mods.disabled(disabled), accessibilityLabel(label)]}
        >
          <swift.Image
            systemName={sf as never}
            modifiers={[
              ...symbolAt,
              foregroundStyle(colors.ink),
              frame({ width: BAR_BUTTON.size, height: BAR_BUTTON.size }),
            ]}
          />
        </swift.Button>
      )}
    </swift.Host>
  );
}

const styles = StyleSheet.create({
  box: { width: BAR_BUTTON.size, height: BAR_BUTTON.size },
});
