import { expect, test } from "bun:test";
import { cssText, files, ratchet, read } from "./ratchet";

/*
 * Dead CSS and parallel copies of one block (G11), held at today's count (`ratchets/`) until the close-out pass deletes
 * them and turns this into a ban: a class in layout.css that no source names, and a class given a top-level block of its
 * own more than once in one sheet (each copy a place a fix can miss).
 */
const SHEET = "apps/web/src/layout.css";
const SOURCES = [...files("apps/web/src/**/*.{ts,tsx}"), ...files("packages/client/src/**/*.ts")].map(read).join("\n");

/** The selectors of a sheet's top-level rules (outside any at-rule), as written. */
const topLevelSelectors = (css: string) => {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "{") {
      if (depth === 0) out.push(css.slice(start, i).trim());
      depth++;
    } else if (c === "}") {
      depth--;
      if (depth === 0) start = i + 1;
    } else if (c === ";" && depth === 0) start = i + 1;
  }
  return out.filter((s) => !s.startsWith("@"));
};

test("every class layout.css styles is named by some source: the unused only go away", () => {
  const css = cssText(SHEET);
  const classes = new Set([...css.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1] as string));
  const unused = [...classes].filter((c) => !c.startsWith("ac-") && !SOURCES.includes(c));
  expect(ratchet("css-unused", { [SHEET]: unused.length })).toEqual([]);
});

test("one top-level block per class in a sheet: the copies only go away", () => {
  const seen = new Map<string, number>();
  for (const s of topLevelSelectors(cssText(SHEET))) if (/^\.[\w-]+$/.test(s)) seen.set(s, (seen.get(s) ?? 0) + 1);
  const copies = [...seen.values()].reduce((n, k) => n + Math.max(0, k - 1), 0);
  expect(ratchet("css-copies", { [SHEET]: copies })).toEqual([]);
});
