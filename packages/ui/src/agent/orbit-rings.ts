import { type AgentColorName, bodyTones } from "./engine.js";

/**
 * The ring an agent at work wears (web `OrbitGlyph`, phone `OrbitFace`): one line that follows its tile's own outline,
 * held off the face by a gap so it reads as its own shape at a glance, with a light running round it. `lap` is one turn
 * of the light in seconds; `tail` the share of the turn its fading trail covers; `track` the opacity of the line the
 * light runs on, always drawn so a face at work shows it even with reduced motion (`stillTrack`).
 */
export const WORK_RING = { lap: 2.8, tail: 0.42, track: 0.3, stillTrack: 0.7 } as const;

/** The gap between the face and the ring, and the ring's width, in px for a face of `side` px. */
export function workRingSize(side: number): { gap: number; width: number } {
  return { gap: Math.max(2, Math.round(side * 0.08 * 2) / 2), width: side > 36 ? 2.5 : 2 };
}

/**
 * How far the ring drawn for a face of `side` px reaches from the face's centre: its outline is the tile grown by the
 * gap and half the width (corners 30% of its side, as the tile's), and the farthest point is a corner's outer edge.
 */
export function workRingReach(side: number): number {
  const { gap, width } = workRingSize(side);
  const ring = side + (gap + width / 2) * 2;
  const corner = ring * 0.3;
  return (ring / 2 - corner) * Math.SQRT2 + corner + width / 2;
}

/**
 * The ring's colours, all the agent's own body tones: the track, and the light from the end of its trail to its head.
 * On a dark ground the light runs to the lightest tone; on a light one to the deepest, so the head always stands out
 * from the ground it moves on.
 */
export function workRingColors(
  color?: AgentColorName | string,
  dark = false,
): { track: string; tail: string; mid: string; head: string } {
  // Five tones, deep (0) to light (4).
  const t = bodyTones(color) as [string, string, string, string, string];
  return dark ? { track: t[2], tail: t[2], mid: t[3], head: t[4] } : { track: t[3], tail: t[2], mid: t[1], head: t[0] };
}

/**
 * The light as a sweep round the face's centre, clockwise from where it starts: positions in turns (0..1) with the
 * colour and opacity at each, nothing before the trail, the head last. Web `conic-gradient`, phone Skia sweep shader.
 */
export function workRingStops(
  c: ReturnType<typeof workRingColors>,
): readonly { at: number; color: string; alpha: number }[] {
  const start = 1 - WORK_RING.tail;
  return [
    { at: 0, color: c.tail, alpha: 0 },
    { at: start, color: c.tail, alpha: 0 },
    { at: start + WORK_RING.tail * 0.55, color: c.tail, alpha: 0.75 },
    { at: 0.94, color: c.mid, alpha: 1 },
    { at: 1, color: c.head, alpha: 1 },
  ];
}
