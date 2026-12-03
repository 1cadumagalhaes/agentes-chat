import { expect, test } from "bun:test";
import { setupDom } from "../testing/dom";

setupDom();

import { render } from "@testing-library/react";
import { type AgentState, Avatar } from "../src";
import { WORK_AURA, workAuraColors, workAuraReach, workAuraSize, workAuraStops } from "../src/agent/aura";

/** An agent's face in `state`, and the aura it wears, if any. */
function face(state: AgentState) {
  const { container } = render(<Avatar kind="agent" name="Ada" appearance={{ color: "indigo" }} state={state} />);
  const el = container.querySelector(".ac-avatar") as HTMLElement;
  return { el, aura: el.querySelector(":scope > .ac-aura") as HTMLElement | null };
}

test("an agent at work wears one aura behind its face, in its own colours in each theme, each at its own point", () => {
  const { el, aura: a } = face("thinking");
  if (!a) throw new Error("no aura");
  expect(el.className).toContain("ac-avatar--running");
  expect(a.querySelectorAll(":scope > .ac-aura__light")).toHaveLength(1);
  // The aura is decoration: the face and its line say who works.
  expect(a.getAttribute("aria-hidden")).toBe("true");
  expect(a.textContent).toBe("");
  expect(a.style.getPropertyValue("--aura-lap")).toBe(`${WORK_AURA.lap}s`);
  for (const theme of ["l", "d"]) {
    const dark = theme === "d";
    expect(a.style.getPropertyValue(`--aura-glow-${theme}`)).toBe(workAuraColors("indigo", dark).glow);
    expect(a.style.getPropertyValue(`--aura-sweep-${theme}`)).toContain(workAuraColors("indigo", dark).head);
  }
  // Faces side by side never move in step (a random start in the lap).
  const phases = new Set(
    [a, face("writing").aura, face("thinking").aura].map((x) => x?.style.getPropertyValue("--aura-phase")),
  );
  expect(phases.size).toBeGreaterThan(1);
});

test("only at work: writing and thinking wear it; idle, waiting on a person or asleep never do", () => {
  for (const state of ["thinking", "writing"] as const) expect(face(state).aura).not.toBeNull();
  for (const state of ["idle", "waiting", "sleeping"] as const) {
    const { el, aura } = face(state);
    expect(aura).toBeNull();
    expect(el.className).not.toContain("ac-avatar--running");
  }
  // `running` alone is thinking; a person never wears one.
  const running = render(<Avatar kind="agent" name="Ada" running />).container;
  expect(running.querySelector(".ac-avatar > .ac-aura")).not.toBeNull();
  const person = render(<Avatar name="João" running />).container;
  expect(person.querySelector(".ac-aura")).toBeNull();
});

test("the light fades in from nothing behind its trail to the head, and the head stands out from either ground", () => {
  for (const dark of [false, true]) {
    const c = workAuraColors("violet", dark);
    const stops = workAuraStops(c);
    expect(stops[0]?.alpha).toBe(0);
    expect(stops.at(-1)).toEqual({ at: 1, color: c.head, alpha: 1 });
    // Positions only move forward; the trail covers its share of the turn.
    expect(stops.map((s) => s.at)).toEqual([...stops.map((s) => s.at)].sort((x, y) => x - y));
    expect(1 - (stops.find((s, i) => i > 0 && s.alpha === 0)?.at ?? 0)).toBeCloseTo(WORK_AURA.tail);
  }
  // The head runs to white on a dark ground and to the deepest tone on a light one.
  expect(workAuraColors("violet", true).head).not.toBe(workAuraColors("violet").head);
});

test("a few pixels past the face at every size, the web's sizes the shared ones", async () => {
  for (const side of [18, 24, 32, 36, 56, 112]) {
    const { reach, blur } = workAuraSize(side);
    expect(reach).toBeGreaterThanOrEqual(4);
    expect(reach).toBeLessThanOrEqual(Math.max(5, side * 0.125));
    expect(blur).toBeLessThan(reach / 2);
    // From the centre, its farthest point is a corner's, past the face's own.
    expect(workAuraReach(side)).toBeGreaterThan(side / 2 + reach);
  }
  // The stylesheet's reach and blur per avatar size are `workAuraSize`'s: 36 by default, 24 and 18, 56, 112.
  const css = await Bun.file(new URL("../src/styles/components.css", import.meta.url).pathname).text();
  const px = (side: number) => workAuraSize(side);
  expect(css).toContain(
    `--aura-reach: ${px(36).reach}px;\n  --aura-blur: ${px(36).blur}px;\n  position: absolute;\n  inset: calc(-1 * var(--aura-reach));`,
  );
  expect(px(18)).toEqual(px(24));
  expect(css).toContain(`:is(.ac-avatar--xs, .ac-avatar--sm) > .ac-aura {\n  --aura-reach: ${px(24).reach}px;\n}`);
  expect(css).toContain(
    `.ac-avatar--lg > .ac-aura {\n  --aura-reach: ${px(56).reach}px;\n  --aura-blur: ${px(56).blur}px;`,
  );
  expect(css).toContain(
    `.ac-avatar--xl > .ac-aura {\n  --aura-reach: ${px(112).reach}px;\n  --aura-blur: ${px(112).blur}px;`,
  );
});
