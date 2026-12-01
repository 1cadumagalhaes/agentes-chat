import { StyleSheet, type ViewStyle } from "react-native";
import type { AppColors } from "@/ui/palette";

/**
 * Android's surface for the bar's two shapes: Material's raised container, a step off the page's color in both themes,
 * with a hairline and a low elevation (a floating control, not a sheet). iOS draws the system's glass instead.
 */
export function dockSurface(colors: AppColors): ViewStyle {
  return {
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line2,
    elevation: 3,
  };
}
