import { describe, expect, test } from "bun:test";
import { generate } from "../scripts/generate";
import * as generated from "../src/generated";
import * as tokens from "../src/index";

const SOURCE = new URL("../../ui/src/styles/tokens.css", import.meta.url).pathname;
const GENERATED = new URL("../src/generated.ts", import.meta.url).pathname;

describe("@agenteschat/tokens from tokens.css", () => {
  test("the generated file is current (run `bun run tokens` in packages/tokens)", async () => {
    expect(generate(await Bun.file(SOURCE).text())).toBe(await Bun.file(GENERATED).text());
  });

  test("the generated values equal the hand-written ones", () => {
    for (const name of [
      "light",
      "dark",
      "shadows",
      "radius",
      "agentRadius",
      "space",
      "text",
      "tracking",
      "motion",
      "durations",
    ] as const)
      expect<unknown>(generated[name]).toEqual(tokens[name]);
    expect<unknown>(generated.fonts.sans).toBe(tokens.fonts.sans);
    expect<unknown>(generated.fonts.mono).toBe(tokens.fonts.mono);
  });

  // The phone, the emails and the error page have no pictures: every value they read is pinned here, so a change to
  // one shows in this snapshot's diff (`bun test --update-snapshots packages/tokens` after a deliberate change).
  test("every exported value", () => {
    const { light, dark, shadows, radius, agentRadius, space, text, tracking, fonts, motion, durations } = tokens;
    expect({
      light,
      dark,
      shadows,
      radius,
      agentRadius,
      space,
      text,
      tracking,
      fonts,
      motion,
      durations,
    }).toMatchSnapshot();
  });

  test("UI motion stays short", () => {
    const { durations } = tokens;
    // Presses, menus and arrivals within 120 to 200ms, a panel's slide at most 260ms.
    for (const ms of [durations.fast, durations.base]) expect(ms >= 120 && ms <= 200).toBe(true);
    expect(durations.panel).toBeLessThanOrEqual(260);
    // Nothing over 300ms but a celebration.
    expect(durations.morph).toBeLessThanOrEqual(300);
  });
});
