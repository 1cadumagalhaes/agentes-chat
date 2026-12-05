/**
 * Charts in messages, C · Traço + trama: clean shapes (rounded bars, a smooth line,
 * a round ring) filled with a fine dither in the agent's tones. DOM-free: these return which tone each cell
 * takes; the web paints them on a canvas, the phone app on Skia. Cells are 2 points.
 */
import { type AgentColorName, gradientOf, type SkyPair } from "../agent/engine.js";
import { bayerAt, mix } from "./math";

/** Points per dither cell. */
export const CHART_CELL = 2;

/** The fill ramp, light to deep (6 tones). */
export function chartRamp(color: AgentColorName = "sky"): string[] {
  const [top, bottom] = gradientOf(color);
  return [
    mix(top, "#ffffff", 0.55),
    mix(top, "#ffffff", 0.25),
    top,
    mix(top, bottom, 0.5),
    bottom,
    mix(bottom, "#000000", 0.35),
  ];
}

/** The line's stroke and its points. */
export function chartInk(color: AgentColorName = "sky", dark = false): string {
  const [top, bottom] = gradientOf(color);
  return dark ? top : bottom;
}

/** The two tones of the area under a line (near the line, then farther down). */
export function chartAreaTones(color: AgentColorName = "sky", dark = false): [string, string] {
  const r = chartRamp(color);
  return dark ? [r[4] as string, r[5] as string] : [r[1] as string, r[0] as string];
}

/** A pie's slices, strongest first (and the legend's swatches). */
export function chartSlices(color: AgentColorName | SkyPair = "sky", dark = false): string[] {
  const [top, bottom] = gradientOf(color);
  return dark
    ? [
        top,
        mix(top, bottom, 0.5),
        bottom,
        mix(bottom, "#000000", 0.25),
        mix(bottom, "#000000", 0.45),
        mix(bottom, "#000000", 0.6),
      ]
    : [
        bottom,
        mix(bottom, top, 0.5),
        top,
        mix(top, "#ffffff", 0.35),
        mix(top, "#ffffff", 0.55),
        mix(top, "#ffffff", 0.72),
      ];
}

/**
 * A bar's cells (`cols` × `rows`), as ramp indexes: light at its start, deeper toward its tip; the top
 * value (`lead`) runs deeper than the rest.
 */
export function barCells(cols: number, rows: number, lead: boolean): Uint8Array {
  const out = new Uint8Array(cols * rows);
  const n = 5;
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const f = 0.12 + (x / Math.max(1, cols - 1)) * (lead ? 0.8 : 0.5);
      const k = f * n;
      const lo = Math.floor(k);
      out[y * cols + x] = Math.min(n, lo + (k - lo > bayerAt(x, y) ? 1 : 0));
    }
  return out;
}

/** How many cells under the line the area stays solid in the near tone before it starts thinning out. */
const AREA_SOLID = 3;

/**
 * The area under a line: `tops[x]` is the line's height at each column, in cells (NaN where there is none).
 * 0 = empty, 1 = the near tone, 2 = the far tone. It starts in the line's own cell, solid for a few cells, then thins
 * out going down to nothing at the last row: drawn clipped by the curve (`areaClip`), it meets the stroke with no gap
 * and no steps.
 */
export function areaCells(cols: number, rows: number, tops: readonly number[]): Uint8Array {
  const out = new Uint8Array(cols * rows);
  for (let x = 0; x < cols; x++) {
    const top = tops[x];
    if (top === undefined || Number.isNaN(top)) continue;
    const y0 = Math.floor(top);
    for (let y = Math.max(0, y0); y < rows; y++) {
      const d = y - y0;
      if (d < AREA_SOLID) {
        out[y * cols + x] = 1;
        continue;
      }
      const f = 1 - (d - AREA_SOLID) / Math.max(1, rows - y0 - 2);
      if (f * 0.85 > bayerAt(x, y) + 0.1) out[y * cols + x] = f > 0.6 ? 1 : 2;
    }
  }
  return out;
}

/**
 * What clips a line's area, as SVG path data in the box's points (a CSS `clip-path: path()` on the web, a Skia clip on
 * the phone): along the curve `smoothPath` draws, level out to the box's sides, then round its bottom. The area's
 * cells start in the line's own cell (`areaCells`); this cuts them on the curve itself.
 */
export function areaClip(points: readonly (readonly [number, number])[], width: number, height: number): string {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return "";
  return `M0,${first[1]} L${smoothPath(points).slice(1)} L${width},${last[1]} L${width},${height} L0,${height} Z`;
}

/**
 * A ring of `size` × `size` cells split by `shares` (0..1, in order, clockwise from the top), swept up to
 * `sweep`. Each cell is the slice index to paint (the outer band dithers into the next slice), or -1.
 */
export function ringCells(size: number, shares: readonly number[], sweep = 1): Int8Array {
  const out = new Int8Array(size * size).fill(-1);
  const ends: number[] = [];
  let acc = 0;
  for (const s of shares) {
    acc += s;
    ends.push(acc);
  }
  const c = size / 2;
  const outer = size / 2;
  const inner = outer * 0.57;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - c;
      const dy = y + 0.5 - c;
      const d = Math.hypot(dx, dy);
      if (d > outer || d < inner) continue;
      const a = ((Math.atan2(dy, dx) + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI)) / (2 * Math.PI);
      if (a > sweep) continue;
      let i = ends.findIndex((e) => a < e);
      if (i < 0) i = ends.length - 1;
      const t = (d - inner) / (outer - inner);
      out[y * size + x] = t > 0.62 && t - 0.62 > bayerAt(x, y) * 0.5 ? (i + 1) % shares.length : i;
    }
  return out;
}

/**
 * Each point's slope for a monotone cubic (Steffen's, as d3's `curveMonotoneX`): between two points the curve never
 * goes above or under them, so counts never dip under zero or peak between two months the way a free spline does.
 */
function monotoneSlopes(points: readonly (readonly [number, number])[]): number[] {
  const n = points.length;
  const secant = (i: number) => {
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) return 0;
    const h = b[0] - a[0];
    return h ? (b[1] - a[1]) / h : 0;
  };
  const slopes = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const h0 = (points[i]?.[0] ?? 0) - (points[i - 1]?.[0] ?? 0);
    const h1 = (points[i + 1]?.[0] ?? 0) - (points[i]?.[0] ?? 0);
    const s0 = secant(i - 1);
    const s1 = secant(i);
    const p = h0 + h1 ? (s0 * h1 + s1 * h0) / (h0 + h1) : 0;
    slopes[i] = (Math.sign(s0) + Math.sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p)) || 0;
  }
  if (n === 2) {
    slopes[0] = secant(0);
    slopes[1] = secant(0);
  } else if (n > 2) {
    // The ends lean toward their neighbour's slope, never past the segment's own rise.
    slopes[0] = (3 * secant(0) - (slopes[1] ?? 0)) / 2;
    slopes[n - 1] = (3 * secant(n - 2) - (slopes[n - 2] ?? 0)) / 2;
  }
  return slopes;
}

interface CurveSegment {
  from: readonly [number, number];
  c1: [number, number];
  c2: [number, number];
  to: readonly [number, number];
}

/** The cubic Bézier segments of the curve through `points` (the monotone cubic `monotoneSlopes` gives). */
function curveSegments(points: readonly (readonly [number, number])[]): CurveSegment[] {
  const slopes = monotoneSlopes(points);
  const out: CurveSegment[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i];
    const to = points[i + 1];
    if (!from || !to) continue;
    const dx = (to[0] - from[0]) / 3;
    out.push({
      from,
      c1: [from[0] + dx, from[1] + dx * (slopes[i] ?? 0)],
      c2: [to[0] - dx, to[1] - dx * (slopes[i + 1] ?? 0)],
      to,
    });
  }
  return out;
}

/**
 * A smooth path through points (a monotone cubic as cubic Béziers: never above or under its points between two of
 * them), as SVG `d` (the web's SVG and Skia read it).
 */
export function smoothPath(points: readonly (readonly [number, number])[]): string {
  const first = points[0];
  if (!first) return "";
  let d = `M${first[0]},${first[1]}`;
  for (const { c1, c2, to } of curveSegments(points)) d += ` C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${to[0]},${to[1]}`;
  return d;
}

/**
 * Where each point sits in a `width` × `height` box (padding `pad`), with a little room above and below. Values that
 * are never negative keep zero on the bottom (a count of 0 is the floor, not a third of the way up).
 */
export function linePoints(values: readonly number[], width: number, height: number, pad = 8): [number, number][] {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || Math.abs(hi) || 1;
  const bottom = lo >= 0 ? Math.max(0, lo - span * 0.15) : lo - span * 0.15;
  const top = hi + span * 0.08;
  return values.map((v, i) => [
    pad + (i * (width - 2 * pad)) / Math.max(1, values.length - 1),
    pad + (1 - (v - bottom) / (top - bottom)) * (height - 2 * pad),
  ]);
}

/**
 * Several lines' points on one shared scale, so they compare against the same axis: `linePoints` over every value,
 * then split back per series, each series spread across the width (`inset` from each side, 0 for edge to edge).
 */
export function seriesLinePoints(
  series: readonly (readonly number[])[],
  width: number,
  height: number,
  inset = 8,
): [number, number][][] {
  const flat = linePoints(series.flat(), width, height);
  let at = 0;
  return series.map((values) =>
    values.map((_, i): [number, number] => [
      inset + (i * (width - 2 * inset)) / Math.max(1, values.length - 1),
      flat[at++]?.[1] ?? 0,
    ]),
  );
}

/**
 * Series `k`'s tone among `n` (from `chartSlices`): every other slice while they fit, so neighbours read apart, then
 * every slice, so no two series share one. Series 0 gets the first slice, the line's own ink.
 */
export function seriesTone(slices: readonly string[], k: number, n: number): string {
  const step = n * 2 <= slices.length ? 2 : 1;
  return slices[(k * step) % slices.length] ?? slices[0] ?? "";
}

/** The index of the point nearest `x` across (the one a pointer or a tap is on); -1 with no points. */
export function nearestPoint(points: readonly (readonly [number, number])[], x: number): number {
  let best = -1;
  points.forEach(([px], i) => {
    if (best < 0 || Math.abs(px - x) < Math.abs((points[best]?.[0] ?? 0) - x)) best = i;
  });
  return best;
}

/**
 * The line's height at each column (in cells), from the same curve `smoothPath` draws (its cubic segments
 * sampled), NaN where the line doesn't reach: the area's tops, without measuring a DOM path.
 */
export function lineTops(points: readonly (readonly [number, number])[], cols: number, cell = CHART_CELL): number[] {
  const tops = new Array<number>(cols).fill(Number.NaN);
  const put = (x: number, y: number) => {
    const col = Math.round(x / cell);
    if (col >= 0 && col < cols && Number.isNaN(tops[col] as number)) tops[col] = y / cell;
  };
  for (const { from: p1, c1, c2, to: p2 } of curveSegments(points)) {
    const steps = Math.max(8, Math.ceil((p2[0] - p1[0]) / cell) * 3);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const u = 1 - t;
      const x = u * u * u * p1[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p2[0];
      const y = u * u * u * p1[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p2[1];
      put(x, y);
    }
  }
  return tops;
}

/** Points along the curve `smoothPath` draws, about every `step` px across: what a box is tested against. */
export function curveSamples(points: readonly (readonly [number, number])[], step = 2): [number, number][] {
  const out: [number, number][] = [];
  const only = points.length === 1 ? points[0] : undefined;
  if (only) out.push([only[0], only[1]]);
  for (const { from: p1, c1, c2, to: p2 } of curveSegments(points)) {
    const steps = Math.max(8, Math.ceil(Math.abs(p2[0] - p1[0]) / step));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const u = 1 - t;
      out.push([
        u * u * u * p1[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p2[0],
        u * u * u * p1[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p2[1],
      ]);
    }
  }
  return out;
}

/** A chart number's width in px at `size`, guessed (bold tabular figures, narrow separators): no DOM to measure. */
export function markWidth(text: string, size = 12): number {
  let em = 0;
  for (const ch of text) em += /[.,:;'\s]/.test(ch) ? 0.3 : /[%MWmw@]/.test(ch) ? 0.86 : 0.6;
  return Math.ceil(em * size) + 2;
}

/** Where a point's number goes (`markPlaces`): its box's top left corner, and on which side of the point it sits. */
export interface MarkPlace {
  left: number;
  top: number;
  side: "above" | "below" | "beside";
}

type MarkSpot = "above" | "aboveLeft" | "aboveRight" | "below" | "belowLeft" | "belowRight" | "left" | "right";

/** Free space kept between a number's box and the stroke, or another number. */
const MARK_CLEAR = 2;
/** How far a number may rise over its point, past its usual place, before it reads as nobody's. */
const MARK_LIFT = 24;

/**
 * Where each point's number goes so that no number crosses the line or another number (a page's line shows its
 * numbers, ADR 0275). Over the point where the line stays under it (a peak, a level stretch); where the line climbs
 * or falls through the point, over it on the side the line leaves free; at a valley or a steep end, under it or
 * beside it, else lifted a little higher over it. Every candidate box is tested against the curve `smoothPath` draws
 * and the numbers placed before it: the first one free wins, else the one crossed least. `widths[i]` is point i's
 * number's width (null: it has none), `line` the numbers' line height; boxes stay inside the `width` × `height` box.
 */
export function markPlaces(
  points: readonly (readonly [number, number])[],
  widths: readonly (number | null)[],
  width: number,
  height: number,
  line = 14,
  gap = 5,
): (MarkPlace | null)[] {
  const curve = curveSamples(points);
  const placed: { l: number; t: number; r: number; b: number }[] = [];
  const crossings = (l: number, t: number, r: number, b: number) => {
    let n = 0;
    for (const [x, y] of curve) {
      if (x >= l - MARK_CLEAR && x <= r + MARK_CLEAR && y >= t - MARK_CLEAR && y <= b + MARK_CLEAR) n++;
    }
    // Another number is worse than any stroke.
    for (const o of placed) if (l < o.r + 2 * MARK_CLEAR && r > o.l - 2 * MARK_CLEAR && t < o.b && b > o.t) n += 1e4;
    return n;
  };
  return points.map(([x, y], i) => {
    const w = widths[i];
    if (w === null || w === undefined) return null;
    // Screen y grows downward: a neighbor over the point has a smaller y.
    const over = (p: readonly [number, number] | undefined) => p !== undefined && p[1] < y - 0.5;
    const climbs = over(points[i + 1]) && !over(points[i - 1]);
    const falls = over(points[i - 1]) && !over(points[i + 1]);
    const first: MarkSpot = climbs ? "aboveLeft" : falls ? "aboveRight" : "above";
    const order: MarkSpot[] = [
      first,
      "above",
      climbs ? "belowRight" : falls ? "belowLeft" : "below",
      "aboveLeft",
      "aboveRight",
      "below",
      "belowRight",
      "belowLeft",
      "left",
      "right",
    ];
    const box = (spot: MarkSpot, lift = 0): MarkPlace | null => {
      const overTop = y - gap - line - lift;
      const underTop = y + gap;
      const [rawLeft, top, side]: [number, number, MarkPlace["side"]] =
        spot === "above"
          ? [x - w / 2, overTop, "above"]
          : spot === "aboveLeft"
            ? [x - w - MARK_CLEAR, overTop, "above"]
            : spot === "aboveRight"
              ? [x + MARK_CLEAR, overTop, "above"]
              : spot === "below"
                ? [x - w / 2, underTop, "below"]
                : spot === "belowLeft"
                  ? [x - w - MARK_CLEAR, underTop, "below"]
                  : spot === "belowRight"
                    ? [x + MARK_CLEAR, underTop, "below"]
                    : spot === "left"
                      ? [x - gap - w, Math.max(0, Math.min(height - line, y - line / 2)), "beside"]
                      : [x + gap, Math.max(0, Math.min(height - line, y - line / 2)), "beside"];
      if (top < 0 || top + line > height) return null;
      return { left: Math.max(0, Math.min(width - w, rawLeft)), top, side };
    };
    const candidates: MarkPlace[] = [];
    for (const spot of order) {
      const at = box(spot);
      if (at) candidates.push(at);
    }
    for (let lift = 2; lift <= MARK_LIFT; lift += 2) {
      for (const spot of [first, "above", "aboveLeft", "aboveRight"] as const) {
        const at = box(spot, lift);
        if (at) candidates.push(at);
      }
    }
    let best: MarkPlace | null = null;
    let fewest = Number.POSITIVE_INFINITY;
    for (const at of candidates) {
      const n = crossings(at.left, at.top, at.left + w, at.top + line);
      if (n < fewest) {
        best = at;
        fewest = n;
        if (n === 0) break;
      }
    }
    if (best) placed.push({ l: best.left, t: best.top, r: best.left + w, b: best.top + line });
    return best;
  });
}

/**
 * Cells as SVG path data, one string per value (runs along a row merged into one rectangle): what Skia
 * draws on the phone (`Skia.Path.MakeFromSVGString`). Values below 0, and 0 when `skipZero`, are empty.
 */
export function cellPaths(
  cells: ArrayLike<number>,
  cols: number,
  rows: number,
  cell = CHART_CELL,
  skipZero = false,
): Map<number, string> {
  const out = new Map<number, string>();
  const add = (v: number, x0: number, x1: number, y: number) => {
    const d = `M${x0 * cell} ${y * cell}h${(x1 - x0) * cell}v${cell}h${-(x1 - x0) * cell}Z`;
    out.set(v, (out.get(v) ?? "") + d);
  };
  for (let y = 0; y < rows; y++) {
    let start = 0;
    let run = cells[y * cols] ?? -1;
    for (let x = 1; x <= cols; x++) {
      const v = x < cols ? (cells[y * cols + x] ?? -1) : Number.NaN;
      if (v === run) continue;
      if (run >= 0 && !(skipZero && run === 0)) add(run, start, x, y);
      start = x;
      run = v;
    }
  }
  return out;
}
