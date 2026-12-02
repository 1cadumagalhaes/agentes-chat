import type { TFunction } from "i18next";
import type { HeaderAction, HeaderMenuItem } from "@/ui/headerActions";

/**
 * A conversation's bar on iOS, pure, so the bar (`ChatHeader`), its preview (`app/preview/kit/header.tsx`) and a test
 * lay it out alike.
 *
 * - `menu`, the bar: the system's back button, the conversation's pill and "…", one item a side, so UIKit stands the
 *   pill in the middle of the screen (`centredRoom` for `ONE_A_SIDE`) in every conversation. "…" is the system's menu:
 *   first what has no room on the bar (an agent's tasks and its computer, a channel's search and its computer's line),
 *   each saying how it stands, then the conversation's options. While something waits on the reader it carries their
 *   count in amber (iOS 26). An agent's work shows on its face, which wears the rings (a bar item's image holds still).
 * - `today`, the bar before it, kept for the preview to compare: the agent's tasks and its computer's line drawn by us
 *   first in the right group (`lead`), its computer and "…" (the app's sheet) after them, and the pill in the room left
 *   beside them (`pillRoom`), which UIKit lays after the back button, off the middle.
 */
export type BarVariant = "today" | "menu";

export const BAR_VARIANTS: readonly BarVariant[] = ["today", "menu"];

export const isBarVariant = (value: unknown): value is BarVariant => BAR_VARIANTS.includes(value as BarVariant);

/** The bar's items on each side, the back button and "…": the pill's slot is the room UIKit centres a title in. */
export const ONE_A_SIDE = { left: 1, right: 1 } as const;

/** What has no room on the bar and leads "…"'s menu: a channel's search, an agent's tasks, a computer. */
export type BarThing = "search" | "tasks" | "computer";

/** What the bar knows of the conversation. */
export interface BarFacts {
  /** An agent's tasks, here and elsewhere (none: 0). */
  tasks: number;
  /** How many of them work now. */
  working: number;
  /** How many wait on the reader (`taskSection` "you"). */
  you: number;
  /** Turns waiting for the computer the conversation's agents share (none: 0). */
  queue: number;
  /** A computer this person may open (an agent's, a code session's agent's). */
  computer: boolean;
  /** A channel's search (a DM searches from its options). */
  search?: boolean | undefined;
}

export interface BarLayout {
  /** `today`: our drawn views first in the right group: the tasks' count, then the computer's line (`queue`). */
  lead: ("tasks" | "queue")[];
  /** `today`: the system's buttons before "…". */
  right: BarThing[];
  /** `menu`: what "…"'s menu lists first, in a section of its own. */
  menu: BarThing[];
  /** "…" is the system's menu (`menu`), else the app's options sheet (`today`). */
  systemMenu: boolean;
  /** The count "…" carries in amber: what waits on the reader. */
  moreBadge: number;
  /** The items on each side (`centredRoom`); null: `today`'s room beside the buttons (`pillRoom`). */
  sides: { left: number; right: number } | null;
  /** `today`: the system's buttons besides "…" (`pillRoom`). */
  extraActions: number;
  /** The agent's face wears the rings for its tasks at work, here or elsewhere. */
  orbit: boolean;
}

/** Where the conversation's things stand on its bar, laid out as `variant`. */
export function barLayout(variant: BarVariant, facts: BarFacts): BarLayout {
  if (variant === "today") {
    // The computer's line, while turns wait for it, takes the computer's place.
    const queue = facts.queue > 0;
    const right: BarThing[] = [
      ...(facts.computer && !queue ? (["computer"] as const) : []),
      ...(facts.search ? (["search"] as const) : []),
    ];
    return {
      lead: [...(facts.tasks > 0 ? (["tasks"] as const) : []), ...(queue ? (["queue"] as const) : [])],
      right,
      menu: [],
      systemMenu: false,
      moreBadge: 0,
      sides: null,
      extraActions: right.length,
      orbit: false,
    };
  }
  return {
    lead: [],
    right: [],
    // The computer while one may be opened or turns wait for it: its row is the line then.
    menu: [
      ...(facts.search ? (["search"] as const) : []),
      ...(facts.tasks > 0 ? (["tasks"] as const) : []),
      ...(facts.computer || facts.queue > 0 ? (["computer"] as const) : []),
    ],
    systemMenu: true,
    moreBadge: facts.you,
    sides: ONE_A_SIDE,
    extraActions: 0,
    orbit: facts.working > 0,
  };
}

/** The words of what leads "…"'s menu (`workRows`). */
export interface WorkWords {
  /** The agent whose tasks they are: its tasks' row is named as its tasks' screen is ("Tasks of Atlas"). */
  agent: string;
  /** Its tasks: how many, how many work, how many wait on the reader. */
  tasks: { total: number; working: number; you: number };
  /** How the computer stands, in its entry's words (`entryLine`); null while that isn't known. */
  computer: string | null;
  /** Turns waiting for the computer: its row is the line while there are some. */
  queue: number;
}

/** What each of those rows opens. */
export interface WorkPresses {
  search: () => void;
  tasks: () => void;
  computer: () => void;
  /** The computer's line (the queue's sheet, which leads on to the computer). */
  queue: () => void;
}

/** The section of "…"'s menu that lists what has no room on the bar. */
const WORK = "work";

/**
 * An agent's tasks in one line, its menu row's: how many, how many wait on the reader, how many work ("4 tasks ·
 * 1 waits for you · 1 working").
 */
export const tasksLine = (t: TFunction, tasks: WorkWords["tasks"]) =>
  [
    t("taskManager.tasks", { count: tasks.total }),
    tasks.you > 0 ? t("taskManager.waiting", { count: tasks.you }) : null,
    tasks.working > 0 ? t("taskManager.working", { count: tasks.working }) : null,
  ]
    .filter(Boolean)
    .join(" · ");

/**
 * The rows that lead "…"'s menu, in `things`' order, each saying how it stands under its name: a channel's search, the
 * agent's tasks ("4 tasks · 1 working"), its computer ("Available · nobody's using it") or, while turns wait for it,
 * its line ("3 in line", opening the line's sheet, which leads on to the computer).
 */
export function workRows(t: TFunction, things: readonly BarThing[], words: WorkWords, presses: WorkPresses) {
  return things.map(
    (thing): HeaderMenuItem =>
      thing === "search"
        ? {
            label: t("searchPage.searchHere"),
            icon: "search",
            sf: "magnifyingglass",
            section: WORK,
            onPress: presses.search,
          }
        : thing === "tasks"
          ? {
              label: t("taskManager.agentTasks", { name: words.agent }),
              icon: "list",
              sf: "checklist",
              sub: tasksLine(t, words.tasks),
              section: WORK,
              onPress: presses.tasks,
            }
          : words.queue > 0
            ? {
                label: t("agentComputer.button"),
                icon: "laptop",
                sf: "laptopcomputer",
                sub: t("taskManager.queue.inLine", { count: words.queue }),
                section: WORK,
                onPress: presses.queue,
              }
            : {
                label: t("agentComputer.button"),
                icon: "laptop",
                sf: "laptopcomputer",
                ...(words.computer ? { sub: words.computer } : {}),
                section: WORK,
                onPress: presses.computer,
              },
  );
}

/**
 * "…" on iOS's bar, alone on its side: the system's menu with `work` first (what has no room on the bar) and then the
 * conversation's `options`, each list a section. While something waits on the reader (`waiting`) it carries that count
 * in amber, the system's badge (iOS 26; before it there is none, and the menu's rows say the counts), and says it to a
 * screen reader. It keeps its identity (`more`) as the bar is set again, which happens only when what it shows changes.
 * `onPress`: what it opens where the bar draws its own buttons (a pane, ADR 0212): the app's sheet.
 */
export function moreMenu({
  t,
  label,
  work,
  options,
  waiting,
  onPress,
}: {
  t: TFunction;
  label: string;
  work: HeaderMenuItem[];
  options: HeaderMenuItem[];
  waiting: number;
  onPress: () => void;
}): HeaderAction {
  return {
    id: "more",
    icon: "more",
    sf: "ellipsis",
    label,
    ...(waiting > 0
      ? {
          badge: { count: waiting, tone: "amber" as const },
          accessibilityLabel: `${label}, ${t("taskManager.waiting", { count: waiting })}`,
        }
      : {}),
    menu: [...work, ...options],
    onPress,
  };
}
