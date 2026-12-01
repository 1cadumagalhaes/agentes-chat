import { type NativeStackNavigationOptions, Stack } from "expo-router";
import { useEffect, useMemo } from "react";
import { holdConnectorsSheet } from "@/features/connectors/nav";
import { coverBarOptions, usePushedOptions, useScrollUnderPushedOptions, useTheme } from "@/ui";

/**
 * Conectores as a sheet, from the bar at the tabs' foot (presentation set in `../_layout`): the system's sheet with a
 * stack of its own inside, as the system's own sheets that lead further. The gallery is its first screen; a service,
 * a connection, a category and a connection's tools push inside the sheet with the system's bar and back, and the
 * sheets they open (connecting, a mailbox) present over it. The screens are the ones pushed under `/connectors`.
 */
export default function ConnectorsSheetStack() {
  const { colors } = useTheme();
  const pushed = usePushedOptions();
  const scrollUnder = useScrollUnderPushedOptions();
  useEffect(holdConnectorsSheet, []);
  const screenOptions = useMemo(() => {
    const page: NativeStackNavigationOptions = {
      contentStyle: { backgroundColor: colors.grouped },
      gestureEnabled: true,
      ...pushed,
      ...scrollUnder,
    };
    // A connection and a service's own page: their sky under a clear bar.
    const cover = { ...page, ...coverBarOptions };
    return ({ route }: { route: { name: string } }) =>
      route.name === "[id]" || route.name === "service/[id]" ? cover : page;
  }, [colors, pushed, scrollUnder]);
  return <Stack screenOptions={screenOptions} />;
}
