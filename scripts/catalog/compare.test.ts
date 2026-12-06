import { describe, expect, test } from "bun:test";
import type { Manifest, Shot } from "./capture";
import { compare, incomparable, merge, names, summary } from "./compare";

const ENV = { chrome: "HeadlessChrome/140.0.0.0", os: "linux-x64", fonts: "abc" };

function manifest(stories: Record<string, Record<string, Shot>>, environment = ENV): Manifest {
  return {
    version: 1,
    commit: "c0ffee",
    environment,
    modes: [{ id: "light-1280", theme: "light", width: 1280, scale: 1, locale: "en" }],
    stories: Object.entries(stories).map(([id, shots]) => {
      const [title, name] = id.split("--") as [string, string];
      return { id, title: `Kit/${title}`, name, file: `./${title}.stories.tsx`, tags: [], shots };
    }),
  };
}
const h = (hash: string) => ({ hash, width: 10, height: 10 });

const base = manifest({
  "Button--Primary": { "light-1280": h("a1"), "dark-1280": h("a2") },
  "Button--Loading": { "light-1280": h("b1") },
  "Menu--Open": { "light-1280": h("c1") },
  "Old--Gone": { "light-1280": h("d1") },
});
const head = manifest({
  "Button--Primary": { "light-1280": h("a1"), "dark-1280": h("A2") },
  "Button--Loading": { "light-1280": h("B1") },
  "Menu--Open": { "light-1280": h("C1") },
  "Chip--New": { "light-1280": h("e1") },
  "Spinner--Spin": { "light-1280": { unstable: true } },
  "Broken--Throws": { "light-1280": { error: "storyThrewException: boom\nat x" } },
});

describe("compare", () => {
  test("by hash: changed, added, removed, unstable and broken", () => {
    const d = compare(head, base, null, false);
    expect(d.base_commit).toBe("c0ffee");
    expect(d.changed).toEqual([
      { story: "Button--Primary", mode: "dark-1280", before: "a2", after: "A2" },
      { story: "Button--Loading", mode: "light-1280", before: "b1", after: "B1" },
      { story: "Menu--Open", mode: "light-1280", before: "c1", after: "C1" },
    ]);
    expect(d.added).toEqual([{ story: "Chip--New", mode: "light-1280", after: "e1" }]);
    expect(d.removed).toEqual([{ story: "Old--Gone", mode: "light-1280", before: "d1" }]);
    expect(d.unstable).toEqual([{ story: "Spinner--Spin", mode: "light-1280" }]);
    expect(d.errors).toEqual([
      { story: "Broken--Throws", mode: "light-1280", message: "storyThrewException: boom\nat x" },
    ]);
  });

  test.each([
    ["nothing listed", null, false, "unlisted", 3],
    ["all listed by title", ["Kit/Button", "Kit/Menu/*"], false, "listed", 0],
    ["some listed", ["Kit/Button/*"], false, "unlisted", 1],
    ["none listed", [], false, "unlisted", 3],
    ["the kit changed, listed or not", ["Kit/**"], true, "needs_person", 0],
  ] as const)("%s: %s", (_, listed, kit, state, unlisted) => {
    const d = compare(head, base, listed ? [...listed] : null, kit);
    expect(d.state).toBe(state);
    expect(d.unlisted).toHaveLength(unlisted);
    expect(d.listed).toEqual(listed ? [...listed] : null);
  });

  test("nothing changed is none, even in the kit and with pictures added", () => {
    const same = manifest({
      ...Object.fromEntries(base.stories.map((s) => [s.id, s.shots])),
      "New--One": { x: h("n") },
    });
    expect(compare(same, base, null, true).state).toBe("none");
  });

  test.each([
    ["no base", null, "no pictures from main"],
    [
      "another Chrome",
      manifest({ "Button--Primary": { "light-1280": h("a1") } }, { ...ENV, chrome: "HeadlessChrome/141" }),
      "chrome HeadlessChrome/141 → HeadlessChrome/140.0.0.0",
    ],
  ])("%s: everything added, nothing changed, and the summary says why", (_, other, why) => {
    const d = compare(head, other, null, true);
    expect(d.changed).toEqual([]);
    expect(d.removed).toEqual([]);
    expect(d.added).toHaveLength(5);
    expect(d.state).toBe("none");
    const text = summary(d, head, incomparable(head, other));
    expect(text).toContain(why);
    expect(text).not.toContain("Compared with main at");
  });

  test("the summary: titles people can paste into a Pictures line, and how to", () => {
    const d = compare(head, base, null, false);
    const text = summary(d, head, null);
    expect(text).toContain("3 changed, 3 of them not listed by the author.");
    expect(text).toContain(
      "3 pictures changed, 1 added, 1 removed, 1 unstable, 1 broken, 0 blank.\n\nCompared with main at `c0ffee`.",
    );
    expect(text).not.toContain("Blank");
    expect(text).toContain("- Kit/Button/Primary\n- Kit/Button/Loading\n- Kit/Menu/Open");
    expect(text).toContain("- Kit/Spinner/Spin (light-1280)");
    expect(text).toContain("- Kit/Broken/Throws (light-1280): storyThrewException: boom\n");
    expect(text).toContain("`Pictures: Kit/Inputs/Button/*`");
    expect(text).not.toContain("<img");
  });

  test("blank pictures are listed after the broken ones, but for stories meant to draw nothing; nothing fails", () => {
    const flat = { "light-1280": { hash: "f", width: 1280, height: 56, flat: true as const } };
    const meant = manifest({
      ...Object.fromEntries(head.stories.map((s) => [s.id, s.shots])),
      "Glow--Soft": flat,
      "Gap--Empty": flat,
    });
    (meant.stories.at(-1) as Manifest["stories"][number]).tags = ["renders-nothing"];
    const d = compare(meant, base, ["Kit/**"], false);
    expect(d.state).toBe("listed");
    const text = summary(d, meant, null);
    expect(text).toContain("1 broken, 1 blank.");
    expect(text).toEndWith(
      "Broken:\n- Kit/Broken/Throws (light-1280): storyThrewException: boom\n\nBlank (one flat colour, the story draws nothing):\n- Kit/Glow/Soft (light-1280)\n",
    );
  });

  test("at most 20 names, then how many more", () => {
    const list = Array.from({ length: 23 }, (_, i) => `S${i}`);
    expect(names(list)).toHaveLength(21);
    expect(names(list).at(-1)).toBe("- and 3 more");
    expect(names(["a", "a", "b"])).toEqual(["- a", "- b"]);
  });

  test("shards read as one run; shards of two environments don't", () => {
    const a = manifest({ "A--x": { m: h("1") } });
    const b = manifest({ "B--y": { m: h("2") } });
    expect(merge([b, a]).stories.map((s) => s.id)).toEqual(["A--x", "B--y"]);
    expect(() => merge([a, manifest({}, { ...ENV, fonts: "other" })])).toThrow();
  });
});
