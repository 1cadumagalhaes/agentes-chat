/**
 * Measuring builds only (`PERF_BENCH`): what the scripted preview (`app/preview`) reaches on the screens under the
 * bar. The first tab's list hands its scroll view here, so the script can take it to its end.
 */
interface Scrolls {
  scrollToEnd(options?: { animated?: boolean }): void;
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
