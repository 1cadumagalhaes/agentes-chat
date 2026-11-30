import { expect, test } from "bun:test";
import { setupDom } from "../testing/dom";

setupDom();

import { render } from "@testing-library/react";
import { OrbitGlyph } from "../src";
import { ORBIT_RINGS, WORK_RING, workRingColors, workRingSize, workRingStops } from "../src/agent/orbit-rings";

test("each ring turns round the face itself, at its own pace and way, the same in front of and behind it", () => {
  const { container } = render(
    <OrbitGlyph appearance={{ color: "indigo" }}>
      <span />
    </OrbitGlyph>,
  );
  const layers = [".ac-orbit__back", ".ac-orbit__front"].map((sel) => container.querySelector(sel));
  const rolls = layers.map((layer) =>
    [...(layer?.querySelectorAll(".ac-orbit__ring > .ac-orbit__roll") ?? [])].map((g) => (g as SVGElement).style),
  );
  for (const layer of rolls) {
    expect(layer).toHaveLength(ORBIT_RINGS.length);
    // The ring's line, its light and its dot all ride the turning group.
    ORBIT_RINGS.forEach((ring, i) => {
      expect(layer[i]?.getPropertyValue("--spin")).toBe(`${Math.abs(ring.spin)}s`);
      expect(layer[i]?.animationDirection).toBe(ring.spin < 0 ? "reverse" : "");
    });
  }
  // Behind and in front of the face, one ring is one turn: the same starting point in both layers.
  expect(rolls[0]?.map((s) => s.animationDelay)).toEqual(rolls[1]?.map((s) => s.animationDelay) ?? []);
  const back = container.querySelector(".ac-orbit__back");
  expect(back?.querySelectorAll(".ac-orbit__roll .ac-orbit__path")).toHaveLength(ORBIT_RINGS.length);
  expect(back?.querySelectorAll(".ac-orbit__roll .ac-orbit__spin")).toHaveLength(ORBIT_RINGS.length);
  // Slow and calm beside the light, each ring its own pace, the two turning opposite ways so they keep crossing.
  for (const ring of ORBIT_RINGS) expect(Math.abs(ring.spin)).toBeGreaterThan(ring.turn * 4);
  expect(new Set(ORBIT_RINGS.map((r) => Math.abs(r.spin))).size).toBe(ORBIT_RINGS.length);
  expect(new Set(ORBIT_RINGS.map((r) => Math.sign(r.spin))).size).toBe(2);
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
