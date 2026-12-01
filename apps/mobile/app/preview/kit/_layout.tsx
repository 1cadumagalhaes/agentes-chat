import { type NativeStackNavigationOptions, Redirect, Stack } from "expo-router";
import { useMemo } from "react";
import { PERF_BENCH } from "@/lib/perf-bench";
import { useLargeTitleOptions, usePushedOptions, useScrollUnderPushedOptions } from "@/ui/navigation";
import { useTheme } from "@/ui/theme";

/**
 * Measuring builds only: the app's own pieces on stand-in words, set up as the app sets its screens up (a tab root
 * under its large title, pages pushed over it with the system's bar), so a script can picture them on a real system
 * (`-perfOpen agenteschat://preview/kit`). A store build has none of this: the route leaves for the app's start.
 */
export default function PreviewKitStack() {
  return PERF_BENCH ? <KitStack /> : <Redirect href="/" />;
}

function KitStack() {
  const { colors } = useTheme();
  const large = useLargeTitleOptions();
  const pushed = usePushedOptions();
  const scrollUnder = useScrollUnderPushedOptions();
  const page = useMemo(
    (): NativeStackNavigationOptions => ({
      contentStyle: { backgroundColor: colors.bg },
      gestureEnabled: true,
      ...pushed,
      ...scrollUnder,
    }),
    [colors, pushed, scrollUnder],
  );
  const grouped = useMemo(() => ({ ...page, contentStyle: { backgroundColor: colors.grouped } }), [page, colors]);
  return (
    <Stack screenOptions={page}>
      <Stack.Screen name="index" options={{ ...large, title: "Ajustes" }} />
      <Stack.Screen name="controls" options={grouped} />
      <Stack.Screen name="chat" options={page} />
    </Stack>
  );
}
