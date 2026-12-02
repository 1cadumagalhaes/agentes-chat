import { describe, expect, test } from "bun:test";
import { BAR_VARIANTS, barLayout, isBarVariant } from "../src/features/chat/bar-layout";
import { centredRoom } from "../src/features/chat/pill-room";

/*
 * An agent's DM bar, laid out four ways (`barLayout`): where its tasks and its computer stand, and how many items each
 * side holds, which sets the room the bar centres the conversation's pill in (`centredRoom`).
 */

/** Four tasks in line, a computer free. */
const REST = { tasks: 4, working: 0, you: 0, queue: 0, computer: true };
const PHONES = [375, 390, 393, 402, 420, 440];

describe("an agent's DM bar", () => {
  test("today: the drawn tasks first in the right group, then the computer and '…'; the pill beside them", () => {
    expect(barLayout("today", REST, 393)).toEqual({
      lead: ["tasks"],
      leading: [],
      right: ["computer"],
      menu: [],
      systemMenu: false,
      moreBadge: 0,
      sides: null,
      extraActions: 1,
      orbit: false,
    });
    // Turns waiting for the computer: its line takes the computer's place.
    expect(barLayout("today", { ...REST, tasks: 0, queue: 3 }, 393)).toMatchObject({
      lead: ["queue"],
      right: [],
      extraActions: 0,
    });
  });

  test("menu: back · pill · '…' on every phone, the tasks and the computer first in its menu", () => {
    for (const w of PHONES)
      expect(barLayout("menu", REST, w)).toMatchObject({
        leading: [],
        right: [],
        menu: ["tasks", "computer"],
        systemMenu: true,
        sides: { left: 1, right: 1 },
      });
    // Only what waits on you rides on "…" (in amber); work shows as the rings on the face.
    expect(barLayout("menu", { ...REST, you: 1 }, 393).moreBadge).toBe(1);
    expect(barLayout("menu", { ...REST, working: 1 }, 393)).toMatchObject({ moreBadge: 0, orbit: true });
    // No tasks: the computer alone in it.
    expect(barLayout("menu", { ...REST, tasks: 0, queue: 3 }, 393).menu).toEqual(["computer"]);
  });

  test("two: one item before '…', the tasks while there are any, else the computer; it folds under 388 points", () => {
    expect(barLayout("two", REST, 393)).toMatchObject({
      right: ["tasks"],
      menu: ["computer"],
      sides: { left: 1, right: 2 },
      moreBadge: 0,
    });
    expect(barLayout("two", { ...REST, tasks: 0, queue: 3 }, 393)).toMatchObject({ right: ["computer"], menu: [] });
    expect(barLayout("two", REST, 388).right).toEqual(["tasks"]);
    expect(barLayout("two", REST, 387).right).toEqual([]);
    // A 375-point phone: all of it in "…", which carries what waits on you.
    expect(barLayout("two", { ...REST, you: 1 }, 375)).toMatchObject({
      right: [],
      menu: ["tasks", "computer"],
      sides: { left: 1, right: 1 },
      moreBadge: 1,
    });
  });

  test("split: the tasks beside the back button, the computer and '…' on the right; even sides", () => {
    expect(barLayout("split", REST, 393)).toMatchObject({
      leading: ["tasks"],
      right: ["computer"],
      menu: [],
      sides: { left: 2, right: 2 },
    });
    // No tasks: the left is the back button again, and the room follows the right.
    expect(barLayout("split", { ...REST, tasks: 0, queue: 3 }, 393)).toMatchObject({
      leading: [],
      right: ["computer"],
      sides: { left: 1, right: 2 },
    });
    expect(barLayout("split", REST, 375)).toMatchObject({
      leading: [],
      right: [],
      menu: ["tasks", "computer"],
      sides: { left: 1, right: 1 },
    });
  });

  test("whatever stands on the bar, the centred room it leaves is never under the pill's face and a few letters", () => {
    const facts = [REST, { ...REST, tasks: 0 }, { ...REST, computer: false }, { ...REST, tasks: 0, computer: false }];
    const short: string[] = [];
    for (const v of BAR_VARIANTS.filter((x) => x !== "today"))
      for (const w of PHONES)
        for (const f of facts) {
          const { sides } = barLayout(v, f, w);
          const room = sides ? centredRoom(w, sides.left, sides.right) : 0;
          if (room < 96) short.push(`${v} at ${w}, ${f.tasks} tasks, computer ${f.computer}: ${room}`);
        }
    expect(short).toEqual([]);
  });

  test("a link's variant is one of the four", () => {
    expect(BAR_VARIANTS.every(isBarVariant)).toBe(true);
    expect(isBarVariant("three")).toBe(false);
    expect(isBarVariant(undefined)).toBe(false);
  });
});
