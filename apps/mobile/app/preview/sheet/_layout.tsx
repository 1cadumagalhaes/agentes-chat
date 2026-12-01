import { Sheet } from "@lodev09/react-native-true-sheet/navigation/expo-router";
import { useMemo } from "react";
import { PERF_BENCH } from "@/lib/perf-bench";
import { LandOn } from "@/ui/navigation";
import { useRouteSheetOptions } from "@/ui/Sheet";

/**
 * Measuring builds only: a sheet with a stack of its own inside, as Conectores opens from the bar
 * (`app/(app)/connectors-sheet`), over a plain screen, walked by a script (`-perfOpen agenteschat://preview/sheet`).
 */
export default function PreviewSheets() {
  return PERF_BENCH ? <Sheets /> : <LandOn href="/" />;
}

function Sheets() {
  const sheet = useRouteSheetOptions();
  const full = useMemo(() => sheet([1]), [sheet]);
  return (
    <Sheet screenOptions={full}>
      <Sheet.Screen name="index" />
      <Sheet.Screen name="stack" options={full} />
    </Sheet>
  );
}
