import { centredRoom, PILL_MIN } from "./pill-room";

/**
 * An agent's DM bar (the back button, the conversation's pill, the buttons), in the four ways it can be laid out, and
 * where the agent's tasks (ADR 0128) and its computer stand in each. Pure, so the conversation's bar and its preview
 * (`app/preview/kit/header.tsx`) lay it out alike and a test pins it.
 *
 * - `today`: our drawn views (the tasks' count, the computer's line) first in the right group (`lead`), the computer
 *   and "…" (the app's options sheet) after them; the pill in the room beside them (`pillRoom`), which UIKit lays after
 *   the back button.
 * - `two`: one native item before "…" (the tasks while the agent has any, else its computer); "…" is the system's
 *   menu with the rest.
 * - `split`: the tasks beside the back button, the computer and "…" on the right.
 * - `menu`: "…" alone, the system's menu with the tasks and the computer first.
 *
 * In all but `today` the pill's slot is the room UIKit centres a title in (`centredRoom`): each item more on the wider
 * side takes 120 points from it, so where it would leave the pill under `PILL_MIN` the lowest item folds into "…"
 * (the computer first, then the tasks) rather than the pill being laid off centre.
 */
export type BarVariant = "today" | "two" | "split" | "menu";

export const BAR_VARIANTS: readonly BarVariant[] = ["today", "two", "split", "menu"];

export const isBarVariant = (value: unknown): value is BarVariant => BAR_VARIANTS.includes(value as BarVariant);

/** What of the agent's the bar can stand for: its tasks and its computer. */
export type BarThing = "tasks" | "computer";

/** What the bar knows of the agent. */
export interface BarFacts {
  /** Its tasks, here and elsewhere (none: 0). */
  tasks: number;
  /** How many of them work now. */
  working: number;
  /** How many wait on the reader (`taskSection` "you"). */
  you: number;
  /** Turns waiting for its computer (none: 0). */
  queue: number;
  /** It has a computer this person may open. */
  computer: boolean;
}

export interface BarLayout {
  /** `today`: our drawn views first in the right group: the tasks' count, then the computer's line (`queue`). */
  lead: ("tasks" | "queue")[];
  /** Native items beside the back button, in order (`split`). */
  leading: BarThing[];
  /** Native items before "…", in order. */
  right: BarThing[];
  /** What "…" lists first, in a section of its own: what isn't on the bar. */
  menu: BarThing[];
  /** "…" is the system's menu (else the app's options sheet, as `today`). */
  systemMenu: boolean;
  /** The count "…" carries, in amber: what waits on the reader, while the tasks are in its menu. */
  moreBadge: number;
  /** The items on each side, the back button and "…" included (`centredRoom`); null: `today`'s room (`pillRoom`). */
  sides: { left: number; right: number } | null;
  /** The system's buttons besides "…" (`pillRoom`, and a pane's `panePillRoom`). */
  extraActions: number;
  /** Its face wears the rings for work anywhere: a native item's image is a still symbol. */
  orbit: boolean;
}

/** The order items fold into "…" when the pill would get too little room: the computer first, then the tasks. */
const FOLD: readonly BarThing[] = ["computer", "tasks"];

/**
 * Where the agent's things stand on its DM's bar in `variant`, on a window `width` points wide (less its side insets);
 * `liquid`: iOS 26's glass bar.
 */
export function barLayout(variant: BarVariant, facts: BarFacts, width: number, liquid = true): BarLayout {
  const things: BarThing[] = [
    ...(facts.tasks > 0 ? (["tasks"] as const) : []),
    ...(facts.computer ? (["computer"] as const) : []),
  ];
  if (variant === "today") {
    // The computer's line, while turns wait for it, takes the computer's place.
    const queue = facts.computer && facts.queue > 0;
    const right: BarThing[] = facts.computer && !queue ? ["computer"] : [];
    return {
      lead: [...(facts.tasks > 0 ? (["tasks"] as const) : []), ...(queue ? (["queue"] as const) : [])],
      leading: [],
      right,
      menu: [],
      systemMenu: false,
      moreBadge: 0,
      sides: null,
      extraActions: right.length,
      orbit: false,
    };
  }
  let leading: BarThing[] = variant === "split" ? things.filter((x) => x === "tasks") : [];
  let right: BarThing[] =
    variant === "two" ? things.slice(0, 1) : variant === "split" ? things.filter((x) => x === "computer") : [];
  for (const thing of FOLD) {
    if (centredRoom(width, 1 + leading.length, 1 + right.length, liquid) >= PILL_MIN) break;
    leading = leading.filter((x) => x !== thing);
    right = right.filter((x) => x !== thing);
  }
  const shown = new Set([...leading, ...right]);
  const menu = things.filter((x) => !shown.has(x));
  return {
    lead: [],
    leading,
    right,
    menu,
    systemMenu: true,
    moreBadge: menu.includes("tasks") ? facts.you : 0,
    sides: { left: 1 + leading.length, right: 1 + right.length },
    extraActions: right.length,
    orbit: facts.working > 0,
  };
}
