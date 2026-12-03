import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { PERF_BENCH } from "@/lib/perf-bench";

/**
 * Measuring builds only (`PERF_BENCH`): what the scripted preview (`app/preview`) reaches on the screens under the
 * bar. The first tab's list hands its scroll view here, so the script can take it to its end; a page in front hands
 * its own (`useStageScroll`), so the script can take it under the bar.
 */
interface Scrolls {
  scrollToEnd(options?: { animated?: boolean }): void;
  scrollTo(options: { x?: number; y?: number; animated?: boolean }): void;
}

/** The search in the bar at a tab root's foot, as the preview drives it. */
interface Search {
  focus(): void;
  type(text: string): void;
  /** What the top bar's close does while the search is on, the same as the X beside the field. */
  cancel(): void;
}

export const stage: { scroll: { current: Scrolls | null } | null; v: string; search: Search | null } = {
  scroll: null,
  v: "",
  search: null,
};

/**
 * Measuring builds only: a page hands its scroll view to the preview's walk (`stage.scroll`) while it is in front, and
 * takes it back as it leaves. Nothing in any other build.
 */
export function useStageScroll(ref: { current: unknown }) {
  useFocusEffect(
    useCallback(() => {
      if (!PERF_BENCH) return;
      const scroll = ref as { current: Scrolls | null };
      stage.scroll = scroll;
      return () => {
        if (stage.scroll === scroll) stage.scroll = null;
      };
    }, [ref]),
  );
}
