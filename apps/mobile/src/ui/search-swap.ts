/**
 * A search at a tab root's foot answers in the root's own scroll view (`SearchSlot`, `SearchSwap`), the one the bar
 * follows: its content takes the list's place while the root's is set aside, still mounted, until the search ends.
 * Where the list goes at each swap, and how far the content leaving is shifted so it stays where it was on the screen
 * as it fades. Pure, so the tests read the rule; worklets, as the swap runs on the UI thread.
 */

/** How far the search's content rises as it comes in, and sinks as it leaves, in points: a few at most. */
export const SEARCH_RISE = 6;

/** A list within this of its top is at its top. */
const AT_TOP = 0.5;

/**
 * The search comes in. `offset` is the list's offset now, `rest` the offset at which the content's top meets the bar's
 * foot. A list scrolled down goes to its top for the search (`to`); one already there stays. The root's content, set
 * aside, is shifted by as much the other way (`shift`), so it fades where it was.
 */
export function searchIn(offset: number, rest: number): { to: number; shift: number } {
  "worklet";
  const to = offset > rest + AT_TOP ? rest : offset;
  return { to, shift: to - offset };
}

/**
 * The search leaves. The list goes back to where the root was when the search came in (`kept`), and the search's
 * content, fading, is shifted by as much the other way, so it stays where it was.
 */
export function searchOut(offset: number, kept: number): { to: number; shift: number } {
  "worklet";
  return { to: kept, shift: kept - offset };
}

/** The root's content fades as the search's comes in (`k`: 0 the root's, 1 the search's), and back: a crossfade. */
export function rootOpacity(k: number): number {
  "worklet";
  return 1 - k;
}

/** The search's content rises by `rise` as it comes in, and sinks by as much as it leaves. */
export function searchLift(k: number, rise: number): number {
  "worklet";
  return (1 - k) * rise;
}
