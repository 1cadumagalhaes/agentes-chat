import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../../../", import.meta.url).pathname;
const css = readFileSync(join(ROOT, "packages/ui/src/styles/widgets.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The body of the rule for exactly `selector`, wherever it stands in a selector list. */
const rule = (selector: string) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => (m[1] ?? "").split(",").some((s) => s.trim() === selector))
    .map((m) => m[2])
    .join("\n");

test("a bar keeps its share of the height: its number never squeezes it", () => {
  // A bar's height is a share of its column, which also holds its number: if either shrank, the tallest bar would
  // lose its number's height and 120 would read as barely more than 53.
  expect(rule(".wk-bar")).toContain("flex-direction: column;");
  expect(rule(".wk-bar__b")).toContain("flex-shrink: 0;");
  expect(rule(".wk-bar__v")).toContain("flex-shrink: 0;");
  // The tallest bar's number stands in the room kept above the bars.
  expect(rule(".wk-bars")).toMatch(/padding-top: \d+px;/);
});
