import type { ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { Glass } from "./Glass";
import { Icon, type IconName } from "./Icon";
import { PressScale } from "./PressScale";
import { TOOL_H, TOUCH } from "./rhythm";
import { useTheme } from "./theme";

const ANDROID = Platform.OS === "android";

export interface IconButtonProps {
  icon: IconName;
  /** Drawn in place of the icon (a maker's logo). */
  mark?: ReactNode;
  onPress: () => void;
  /** For screen readers (always required: the button has no visible text). */
  label: string;
  /** A floating button (close, back, more over a sheet or the sky): a glass circle. */
  plate?: boolean;
  /** In a row or a list's heading: the toolbar's 32, its target still a finger's (`TOUCH`). */
  small?: boolean;
  disabled?: boolean;
}

/** The round button's circle: 40, Material 3's icon button container on Android too (32 `small`, its extra small). */
const CIRCLE = 40;
/**
 * Its side: a bar that holds more of them on one side than the other balances with an empty one this wide. On Android
 * the 48 target Material lays every icon button out in, its circle in the middle; on iOS the circle itself.
 */
export const ICON_BUTTON_SIZE = ANDROID ? TOUCH : CIRCLE;

/**
 * A 40-point icon button (32 in a row, `small`): transparent, or a floating glass circle (`plate`), round like the
 * system's own sheet and bar buttons: Liquid Glass on iOS 26, the blur before it, an opaque plate on Android. One press
 * on every system: the kit's scale on iOS, never the glass's own answer on top of it. On Android it is Material 3's
 * standard icon button: laid out in its 48 target (no slop for a clipping parent to cut), a 24 glyph (20 `small`) in
 * Material's icon color, the press a ripple circle as wide as the button, and a disabled glyph at 38%.
 */
export function IconButton({
  icon,
  mark,
  onPress,
  label,
  plate = false,
  small = false,
  disabled = false,
}: IconButtonProps) {
  const { colors, scheme } = useTheme();
  const side = small ? TOOL_H : CIRCLE;
  if (ANDROID) {
    // Material's icon color (OnSurfaceVariant), the theme's nearest: `muted` in light, `ink2` in dark.
    const glyph = mark ?? (
      <Icon name={icon} size={small ? 20 : 24} color={scheme === "dark" ? colors.ink2 : colors.muted} />
    );
    const content = disabled ? <View style={styles.off}>{glyph}</View> : glyph;
    return (
      <PressScale
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={label}
        ripple={{ borderless: true, radius: side / 2 }}
        style={styles.target}
        contentStyle={styles.middle}
      >
        {plate ? (
          <Glass
            liquid
            interactive={false}
            style={[styles.middle, { width: side, height: side, borderRadius: side / 2 }]}
          >
            {content}
          </Glass>
        ) : (
          content
        )}
      </PressScale>
    );
  }
  const glyph = small ? 18 : 20;
  return (
    <PressScale
      to={0.9}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={small ? (TOUCH - TOOL_H) / 2 : 4}
      style={{ width: side, height: side, borderRadius: side / 2 }}
    >
      {plate ? (
        <Glass
          liquid
          interactive={false}
          intensity={40}
          style={{ flexGrow: 1, borderRadius: side / 2, alignItems: "center", justifyContent: "center" }}
        >
          {mark ?? <Icon name={icon} size={glyph} color={colors.ink2} />}
        </Glass>
      ) : (
        <View style={{ flexGrow: 1, alignItems: "center", justifyContent: "center" }}>
          {mark ?? <Icon name={icon} size={glyph} color={colors.ink2} />}
        </View>
      )}
    </PressScale>
  );
}

/**
 * The edge of an opaque plate on Android (a hairline and a short shadow); nothing on iOS, where it is glass. Bars'
 * capsules use it; the icon button's own plate on Android has none, as Material's filled icon buttons have none.
 */
export function usePlateEdge() {
  const { colors, shadows } = useTheme();
  if (Platform.OS === "ios") return null;
  return { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line2, boxShadow: shadows.e1 };
}

/**
 * Room around a plate for its edge, which `usePlateEdge` draws outside it: e1's one-point ring and its two-point blur,
 * one point down. Android hosts a native bar's React views in a view that clips each to its own box, so a plate in a
 * bar wrapped in this keeps its ring and shadow whole instead of cut flat at its top, bottom and sides.
 */
export const PLATE_EDGE_ROOM = { paddingHorizontal: 2, paddingVertical: 3 } as const;

const styles = StyleSheet.create({
  target: { width: TOUCH, height: TOUCH },
  middle: { alignItems: "center", justifyContent: "center" },
  // Material's disabled icon (DisabledOpacity 0.38).
  off: { opacity: 0.38 },
});
