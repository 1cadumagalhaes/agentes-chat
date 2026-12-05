import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A doc comment documents the declaration right under it: a block with another block under it documents nothing, and
 * an editor shows the second one's words for the declaration. The limiter's had gone astray once, when `RateRule` was
 * put between it and `RateLimiter`.
 */

/** Each exported declaration's doc block by its name, and the blocks that have another block right under them. */
function docBlocks(src: string): { docs: Map<string, string>; stranded: string[] } {
  const lines = src.split("\n");
  const docs = new Map<string, string>();
  const stranded: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]?.trimStart().startsWith("/**")) continue;
    let end = i;
    while (end < lines.length && !lines[end]?.includes("*/")) end++;
    const block = lines.slice(i, end + 1).join("\n");
    const next = lines[end + 1] ?? "";
    if (next.trimStart().startsWith("/**")) stranded.push(block);
    const name = /^export (?:interface|type|const|function|class) (\w+)/.exec(next)?.[1];
    if (name) docs.set(name, block);
    i = end;
  }
  return { docs, stranded };
}

test("the rate limiter's doc comments each sit on what they describe", () => {
  const { docs, stranded } = docBlocks(readFileSync(join(import.meta.dir, "../src/rate-limiter.ts"), "utf8"));
  expect(stranded).toEqual([]);
  expect(docs.get("RateLimiter")).toContain("Throttling for our own endpoints");
  expect(docs.get("RateRule")).toContain("A window's limit and length");
  expect(docs.get("RateRule")).not.toContain("Throttling");
});

test("a block with another block under it is found", () => {
  const { docs, stranded } = docBlocks("/** Lost. */\n/** Mine. */\nexport interface Mine {}\n");
  expect(stranded).toEqual(["/** Lost. */"]);
  expect(docs.get("Mine")).toBe("/** Mine. */");
});
