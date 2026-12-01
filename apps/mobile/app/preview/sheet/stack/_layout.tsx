import { type NativeStackNavigationOptions, Stack } from "expo-router";
import { useMemo } from "react";
import { usePushedOptions, useScrollUnderPushedOptions, useTheme } from "@/ui";

/** Measuring builds only: the stack inside the preview's sheet, set up as Conectores' (`connectors-sheet/_layout`). */
export default function PreviewSheetStack() {
  const { colors } = useTheme();
  const pushed = usePushedOptions();
  const scrollUnder = useScrollUnderPushedOptions();
  const screenOptions = useMemo(
    (): NativeStackNavigationOptions => ({
      contentStyle: { backgroundColor: colors.grouped },
      gestureEnabled: true,
      ...pushed,
      ...scrollUnder,
    }),
    [colors, pushed, scrollUnder],
  );
  return <Stack screenOptions={screenOptions} />;
}
