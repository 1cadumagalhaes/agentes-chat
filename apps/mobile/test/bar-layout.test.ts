import { describe, expect, test } from "bun:test";
import {
  BAR_VARIANTS,
  type BarFacts,
  barLayout,
  isBarVariant,
  moreMenu,
  ONE_A_SIDE,
  tasksLine,
  workRows,
} from "../src/features/chat/bar-layout";
import { centredRoom, PILL_MIN } from "../src/features/chat/pill-room";
import { translator } from "./features/fixtures";

/*
 * A conversation's bar on iOS (`barLayout`): the back button, the pill and "…", one item a side, so UIKit centres the
 * pill (`centredRoom`); what had a button of its own leads "…"'s menu, each saying how it stands (`workRows`), and "…"
 * carries what waits on the reader (`moreMenu`). The bar before it (`today`) is kept for the preview to compare.
 */

/** Four tasks in line, a computer free. */
const REST: BarFacts = { tasks: 4, working: 0, you: 0, queue: 0, computer: true };
const PHONES = [375, 390, 393, 402, 420, 440];
const noop = () => {};
const PRESSES = { search: noop, tasks: noop, computer: noop, queue: noop };

describe("a conversation's bar on iOS: back · pill · '…'", () => {
  test("one item a side whatever the conversation has, so the pill gets the centred room on every phone", () => {
    const facts: BarFacts[] = [
      REST,
      { ...REST, working: 2, you: 1, queue: 3 },
      { ...REST, tasks: 0 },
      { ...REST, computer: false },
      { tasks: 0, working: 0, you: 0, queue: 0, computer: false },
      { tasks: 0, working: 0, you: 0, queue: 4, computer: false, search: true },
    ];
    for (const f of facts) expect(barLayout("menu", f).sides).toEqual(ONE_A_SIDE);
    // Room for a face, a name and its line whole on every phone, never under the pill's face and a few letters.
    const rooms = PHONES.map((w) => centredRoom(w, ONE_A_SIDE.left, ONE_A_SIDE.right));
    expect(rooms).toEqual([203, 218, 221, 230, 248, 268]);
    expect(rooms.every((room) => room >= PILL_MIN)).toBe(true);
  });

  test("'…' lists first what has no room on the bar: a channel's search, the agent's tasks, its computer", () => {
    expect(barLayout("menu", REST)).toEqual({
      lead: [],
      right: [],
      menu: ["tasks", "computer"],
      systemMenu: true,
      moreBadge: 0,
      sides: ONE_A_SIDE,
      extraActions: 0,
      orbit: false,
    });
    // Turns waiting for a computer the person may not open: its line still leads the menu (the line's sheet).
    expect(barLayout("menu", { ...REST, tasks: 0, computer: false, queue: 3 }).menu).toEqual(["computer"]);
    // A channel: its search, then its computer's line while turns wait.
    expect(barLayout("menu", { tasks: 0, working: 0, you: 0, queue: 2, computer: false, search: true }).menu).toEqual([
      "search",
      "computer",
    ]);
    // A person's DM, a thread: nothing but the options.
    expect(barLayout("menu", { tasks: 0, working: 0, you: 0, queue: 0, computer: false }).menu).toEqual([]);
  });

  test("only what waits on the reader rides on '…' (in amber); work shows as the rings on the face", () => {
    expect(barLayout("menu", { ...REST, you: 1 }).moreBadge).toBe(1);
    expect(barLayout("menu", { ...REST, working: 1 })).toMatchObject({ moreBadge: 0, orbit: true });
    // Turns waiting for the computer wait on no person: said in the menu, not on "…".
    expect(barLayout("menu", { ...REST, queue: 3 })).toMatchObject({ moreBadge: 0, orbit: false });
  });
});

describe("the bar before it, kept for the preview to compare", () => {
  test("today: the drawn tasks first in the right group, then the computer and '…'; the pill beside them", () => {
    expect(barLayout("today", REST)).toEqual({
      lead: ["tasks"],
      right: ["computer"],
      menu: [],
      systemMenu: false,
      moreBadge: 0,
      sides: null,
      extraActions: 1,
      orbit: false,
    });
    // Turns waiting for the computer: its line takes the computer's place.
    expect(barLayout("today", { ...REST, tasks: 0, queue: 3 })).toMatchObject({
      lead: ["queue"],
      right: [],
      extraActions: 0,
    });
    // Tasks and turns waiting at once: both drawn counts side by side.
    expect(barLayout("today", { ...REST, queue: 3 }).lead).toEqual(["tasks", "queue"]);
  });

  test("a link's layout is one of the two, the bar's own by default in the preview", () => {
    expect(BAR_VARIANTS).toEqual(["today", "menu"]);
    expect(BAR_VARIANTS.every(isBarVariant)).toBe(true);
    for (const gone of ["two", "split", undefined]) expect(isBarVariant(gone)).toBe(false);
  });
});

describe("'…''s menu", () => {
  test("what had a button leads it, each in the person's words under its name, in a section of its own", async () => {
    const t = await translator("en");
    const words = {
      agent: "Atlas",
      tasks: { total: 4, working: 1, you: 1 },
      computer: "Available · nobody's using it",
      queue: 0,
    };
    const rows = workRows(t, ["search", "tasks", "computer"], words, PRESSES);
    expect(rows.map((r) => [r.label, r.sub ?? null, r.sf, r.section])).toEqual([
      ["Search in this conversation", null, "magnifyingglass", "work"],
      ["Tasks of Atlas", "4 tasks · 1 waits for you · 1 working", "checklist", "work"],
      ["Computer", "Available · nobody's using it", "laptopcomputer", "work"],
    ]);
    // While turns wait for the computer its row is the line, which opens the line's sheet (the way on to it inside).
    let opened = "";
    const line = workRows(t, ["computer"], { ...words, queue: 3 }, { ...PRESSES, queue: () => (opened = "line") });
    expect(line.map((r) => [r.label, r.sub])).toEqual([["Computer", "3 in line"]]);
    line[0]?.onPress();
    expect(opened).toBe("line");
    // The tasks' line counts what waits on the reader, never on someone else; all in line: only how many.
    expect(tasksLine(t, { total: 4, working: 0, you: 0 })).toBe("4 tasks");
    expect(tasksLine(await translator("pt-BR"), { total: 1, working: 1, you: 0 })).toBe("1 tarefa · 1 trabalhando");
  });

  test("'…' keeps its identity, carries what waits on the reader in amber and says it to a screen reader", async () => {
    const t = await translator("en");
    const work = workRows(
      t,
      ["tasks"],
      { agent: "Atlas", tasks: { total: 2, working: 0, you: 1 }, computer: null, queue: 0 },
      PRESSES,
    );
    const more = moreMenu({ t, label: "Options", work, options: [], waiting: 1, onPress: noop });
    expect(more).toMatchObject({
      id: "more",
      sf: "ellipsis",
      label: "Options",
      badge: { count: 1, tone: "amber" },
      accessibilityLabel: "Options, 1 waits for you",
    });
    expect(more.menu?.map((m) => m.label)).toEqual(["Tasks of Atlas"]);
    // Nothing waits: no badge, its own name.
    const calm = moreMenu({ t, label: "Options", work, options: [], waiting: 0, onPress: noop });
    expect(calm.badge).toBeUndefined();
    expect(calm.accessibilityLabel).toBeUndefined();
  });
});
