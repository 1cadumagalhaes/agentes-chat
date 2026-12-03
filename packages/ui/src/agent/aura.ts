import { type AgentColorName, bodyTones } from "./engine.js";

/**
 * The aura an agent at work wears (web `Avatar`, phone `AuraFace`): a soft light in its own body tones behind its
 * face, reaching a few pixels past the tile and following its corners, that breathes, with a brighter light circling
 * the face once a `lap` (seconds). One sign of work on every surface, the face's own outline grown by `workAuraSize`,
 * so it reads at a glance without taking room or crossing the words beside it.
 * - `tail`: the share of the turn the circling light's fading trail covers.
 * - `glow`: the soft light's opacity; `stillGlow` with reduced motion, where the circling light and the breathing go.
 * - `breathe`: the opacities the whole aura goes between, once a lap.
 */
export const WORK_AURA = { lap: 2.8, tail: 0.53, glow: 0.34, stillGlow: 0.5, breathe: [0.75, 1] } as const;

/** How far past a face of `side` px the aura reaches, and how soft its edge is (a blur's radius), in px. */
export function workAuraSize(side: number): { reach: number; blur: number } {
  const gap = Math.max(2, Math.round(side * 0.08 * 2) / 2);
  const width = side > 36 ? 2.5 : 2;
  return { reach: gap + width, blur: width / 2 };
}

/**
 * How far the aura drawn for a face of `side` px reaches from the face's centre: its outline is the tile grown by
 * `reach` (corners 30% of its side, as the tile's), the farthest point a corner's, plus its soft edge.
 */
export function workAuraReach(side: number): number {
  const { reach, blur } = workAuraSize(side);
  const box = side + reach * 2;
  const corner = box * 0.3;
  return (box / 2 - corner) * Math.SQRT2 + corner + blur;
}

/**
 * The aura's colours, all the agent's own body tones: the soft light, and the circling light from the end of its trail
 * to its head. On a dark ground the light runs to white past the lightest tone; on a light one to the deepest, so the
 * head always stands out from the ground it moves on.
 */
export function workAuraColors(
  color?: AgentColorName | string,
  dark = false,
): { glow: string; tail: string; mid: string; head: string } {
  // Five tones, deep (0) to light (4).
  const t = bodyTones(color) as [string, string, string, string, string];
  return dark
    ? { glow: t[3], tail: t[3], mid: t[4], head: "#ffffff" }
    : { glow: t[1], tail: t[1], mid: t[1], head: t[0] };
}

/**
 * The circling light as a sweep round the face's centre, clockwise from where it starts: positions in turns (0..1)
 * with the colour and opacity at each, nothing before the trail, the head last. Web `conic-gradient`, phone Skia sweep
 * shader.
 */
export function workAuraStops(
  c: ReturnType<typeof workAuraColors>,
): readonly { at: number; color: string; alpha: number }[] {
  const start = 1 - WORK_AURA.tail;
  return [
    { at: 0, color: c.tail, alpha: 0 },
    { at: start, color: c.tail, alpha: 0 },
    { at: start + WORK_AURA.tail * 0.47, color: c.tail, alpha: 0.65 },
    { at: 0.92, color: c.mid, alpha: 1 },
    { at: 1, color: c.head, alpha: 1 },
  ];
}
