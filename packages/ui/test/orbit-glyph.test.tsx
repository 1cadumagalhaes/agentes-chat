import { expect, test } from "bun:test";
import { setupDom } from "../testing/dom";

setupDom();

import { render } from "@testing-library/react";
import { OrbitGlyph } from "../src";
import { WORK_RING, workRingColors, workRingSize, workRingStops } from "../src/agent/orbit-rings";

test("one ring round the face, its light a sweep in the agent's own colours for each theme, each face at its own point", () => {
  const glyph = () =>
    render(
      <OrbitGlyph appearance={{ color: "indigo" }}>
        <span />
      </OrbitGlyph>,
    ).container.querySelector(".ac-orbit") as HTMLElement;
  const a = glyph();
  expect(a.querySelectorAll(":scope > .ac-orbit__ring > .ac-orbit__light")).toHaveLength(1);
  // The ring is decoration: the face and its line say who works.
  expect(a.querySelector(".ac-orbit__ring")?.getAttribute("aria-hidden")).toBe("true");
  expect(a.style.getPropertyValue("--orbit-lap")).toBe(`${WORK_RING.lap}s`);
  for (const theme of ["l", "d"]) {
    const dark = theme === "d";
    expect(a.style.getPropertyValue(`--orbit-track-${theme}`)).toBe(workRingColors("indigo", dark).track);
    expect(a.style.getPropertyValue(`--orbit-sweep-${theme}`)).toContain(workRingColors("indigo", dark).head);
  }
  // Faces side by side never move in step (a random start in the lap).
  const phases = new Set([a, glyph(), glyph()].map((el) => el.style.getPropertyValue("--orbit-phase")));
  expect(phases.size).toBeGreaterThan(1);
});

test("the light fades in from nothing behind its trail to the head, and the head stands out from either ground", () => {
  for (const dark of [false, true]) {
    const c = workRingColors("violet", dark);
    const stops = workRingStops(c);
    expect(stops[0]?.alpha).toBe(0);
    expect(stops.at(-1)).toEqual({ at: 1, color: c.head, alpha: 1 });
    // Positions only move forward; the trail covers its share of the turn.
    expect(stops.map((s) => s.at)).toEqual([...stops.map((s) => s.at)].sort((x, y) => x - y));
    expect(1 - (stops.find((s, i) => i > 0 && s.alpha === 0)?.at ?? 0)).toBeCloseTo(WORK_RING.tail);
  }
  // The head runs to the light end on a dark ground and to the deep end on a light one.
  expect(workRingColors("violet", true).head).not.toBe(workRingColors("violet").head);
});

test("the gap keeps the ring off the face at every size, and the ring stays within a few pixels of it", () => {
  for (const side of [18, 24, 32, 36, 56]) {
    const { gap, width } = workRingSize(side);
    expect(gap).toBeGreaterThanOrEqual(2);
    expect(gap + width).toBeLessThanOrEqual(Math.max(5, side * 0.14));
  }
});
