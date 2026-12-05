import { describe, expect, test } from "bun:test";
import {
  areaCells,
  areaClip,
  barCells,
  cellPaths,
  chartRamp,
  chartSlices,
  curveSamples,
  linePoints,
  lineTops,
  type MarkPlace,
  markPlaces,
  markWidth,
  nearestPoint,
  ringCells,
  seriesLinePoints,
  seriesTone,
  smoothPath,
} from "../src/sky/chart";

describe("chart cells (C · Traço + trama)", () => {
  test("a bar is light at its start and deeper at its tip; the lead bar runs deeper", () => {
    const lead = barCells(40, 6, true);
    const other = barCells(40, 6, false);
    const avg = (cells: Uint8Array, from: number, to: number) => {
      let sum = 0;
      for (let y = 0; y < 6; y++) for (let x = from; x < to; x++) sum += cells[y * 40 + x] ?? 0;
      return sum / (6 * (to - from));
    };
    expect(avg(lead, 0, 8)).toBeLessThan(avg(lead, 32, 40));
    expect(avg(other, 32, 40)).toBeLessThan(avg(lead, 32, 40));
    expect(Math.max(...lead)).toBeLessThan(chartRamp("amber").length);
  });

  test("the area starts in the line's own cell, solid a few cells deep, then thins out going down", () => {
    const cells = areaCells(10, 20, Array(10).fill(2.6));
    for (let x = 0; x < 10; x++) {
      expect(cells[1 * 10 + x]).toBe(0);
      // No gap under the stroke: the line's own cell and the two under it in the near tone.
      for (const y of [2, 3, 4]) expect(cells[y * 10 + x]).toBe(1);
    }
    const row = (y: number) => Array.from({ length: 10 }, (_, x) => cells[y * 10 + x]).filter((v) => v !== 0).length;
    expect(row(6)).toBeGreaterThan(row(19));
  });

  test("the area's clip runs along the curve, level out to the box's sides, then round its bottom", () => {
    const pts = linePoints([1, 3, 2], 100, 50);
    const clip = areaClip(pts, 100, 50);
    expect(clip.startsWith(`M0,${pts[0]?.[1]} L8,`)).toBe(true);
    expect(clip).toContain(smoothPath(pts).slice(1));
    expect(clip.endsWith(`L100,${pts[2]?.[1]} L100,50 L0,50 Z`)).toBe(true);
    expect(areaClip([], 100, 50)).toBe("");
  });

  test("a ring is empty in the middle and swept clockwise from the top", () => {
    const full = ringCells(40, [0.5, 0.5]);
    expect(full[20 * 40 + 20]).toBe(-1);
    expect(full[2 * 40 + 24]).not.toBe(-1);
    const half = ringCells(40, [0.5, 0.5], 0.25);
    expect(half[20 * 40 + 1]).toBe(-1); // the left side comes last
  });

  test("points span the box; the path starts at the first one", () => {
    const pts = linePoints([1, 3, 2], 100, 50);
    expect(pts[0]?.[0]).toBe(8);
    expect(pts[2]?.[0]).toBe(92);
    expect(pts[1]?.[1]).toBeLessThan(pts[0]?.[1] ?? 0);
    expect(smoothPath(pts).startsWith("M8,")).toBe(true);
  });

  test("the line's tops follow the curve between its points", () => {
    const pts = linePoints([1, 3, 2], 100, 50);
    const tops = lineTops(pts, 50);
    expect(tops[4]).toBeCloseTo((pts[0]?.[1] ?? 0) / 2, 0);
    expect(tops[25]).toBeCloseTo((pts[1]?.[1] ?? 0) / 2, 0);
    expect(Number.isNaN(tops[0] as number)).toBe(true);
  });

  test("cells become one rectangle per run", () => {
    const paths = cellPaths([1, 1, 0, 2, -1, -1], 3, 2, 2, true);
    expect(paths.get(1)).toBe("M0 0h4v2h-4Z");
    expect(paths.get(2)).toBe("M0 2h2v2h-2Z");
    expect(paths.has(0)).toBe(false);
  });
});

describe("the point under a pointer", () => {
  test("the nearest across, whatever its height; none with no points", () => {
    const points: [number, number][] = [
      [0, 40],
      [50, 2],
      [100, 30],
    ];
    expect(nearestPoint(points, -20)).toBe(0);
    expect(nearestPoint(points, 24)).toBe(0);
    expect(nearestPoint(points, 26)).toBe(1);
    expect(nearestPoint(points, 400)).toBe(2);
    expect(nearestPoint([], 10)).toBe(-1);
  });
});

describe("charts of several series", () => {
  test("each series gets its own tone, up to every slice there is", () => {
    const slices = chartSlices("sky");
    const tones = (n: number) => Array.from({ length: n }, (_, k) => seriesTone(slices, k, n));
    // Three fit with a slice between each, so neighbours read apart.
    expect(tones(3)).toEqual([0, 2, 4].map((i) => slices[i] as string));
    for (const n of [4, 5, 6]) expect(new Set(tones(n)).size).toBe(n);
  });

  test("lines share one scale: the same value sits at the same height in every series", () => {
    const [a, b] = seriesLinePoints(
      [
        [1, 5],
        [5, 1, 3],
      ],
      100,
      50,
    );
    expect(a?.[1]?.[1]).toBe(b?.[0]?.[1] as number);
    expect(a?.[0]?.[1]).toBe(b?.[1]?.[1] as number);
    // Each series spans the width on its own.
    expect(a?.map(([x]) => x)).toEqual([8, 92]);
    expect(b?.map(([x]) => x)).toEqual([8, 50, 92]);
    expect(seriesLinePoints([[1, 2]], 100, 50, 0)[0]?.map(([x]) => x)).toEqual([0, 100]);
  });
});

describe("a line's curve", () => {
  test("a count that is never negative keeps 0 on the floor; a line that goes under 0 keeps room below", () => {
    // 50 tall with 8 of padding: the floor is at 42.
    expect(linePoints([0, 0, 5], 100, 50)[0]?.[1]).toBe(42);
    expect(linePoints([0, 3], 100, 50, 0)[0]?.[1]).toBe(50);
    expect(linePoints([-2, 3], 100, 50)[0]?.[1]).toBeLessThan(42);
    // Values far from 0 still use the height for their own spread.
    expect(linePoints([10, 12], 100, 50)[0]?.[1]).toBeLessThan(42);
  });

  test("it passes through every point and never swings under the lowest or over the highest between them", () => {
    const pts = linePoints([0, 0, 0, 1, 0, 1], 200, 60);
    const path = smoothPath(pts);
    for (const [x, y] of pts) expect(path).toContain(`${x},${y}`);
    const floor = pts[0]?.[1] ?? 0;
    const peak = pts[3]?.[1] ?? 0;
    const heights = lineTops(pts, 100).flatMap((y) => (Number.isNaN(y) ? [] : [y * 2]));
    expect(heights.length).toBeGreaterThan(50);
    for (const y of heights) {
      expect(y).toBeLessThanOrEqual(floor + 1e-6);
      expect(y).toBeGreaterThanOrEqual(peak - 1e-6);
    }
    // A run of zeros is drawn flat on the floor, not as a wave dipping under it.
    for (const y of lineTops(pts, 100).slice(10, 40)) expect(y * 2).toBeCloseTo(floor, 6);
  });
});

describe("the numbers by a line's points", () => {
  // A page's line as the web draws it: 20 px kept over the top for the numbers, 6 px of padding.
  const W = 500;
  const H = 200;
  const page = (values: number[]) => linePoints(values, W, H - 20, 6).map(([x, y]): [number, number] => [x, y + 20]);
  const place = (values: number[]) => {
    const points = page(values);
    const widths = values.map((v) => markWidth(String(v)));
    return { points, widths, places: markPlaces(points, widths, W, H) };
  };
  const crossed = (points: [number, number][], at: MarkPlace, w: number) =>
    curveSamples(points).filter(([x, y]) => x >= at.left && x <= at.left + w && y >= at.top && y <= at.top + 14).length;

  test("no number crosses the line, nor another number, nor leaves the box", () => {
    for (const values of [
      [120, 300, 20, 0, 0, 150, 349.9],
      [0, 0, 0, 0, 1, 0],
      [5, 1, 5, 1, 5, 1, 5],
      [1, 2, 4, 8, 16, 32, 64],
      [64, 32, 16, 8, 4, 2, 1],
      [3, 3, 3],
    ]) {
      const { points, widths, places } = place(values);
      const boxes = places.map((at, i) => {
        expect(at).not.toBeNull();
        const p = at as MarkPlace;
        const w = widths[i] as number;
        expect(crossed(points, p, w)).toBe(0);
        expect(p.left).toBeGreaterThanOrEqual(0);
        expect(p.left + w).toBeLessThanOrEqual(W);
        expect(p.top).toBeGreaterThanOrEqual(0);
        expect(p.top + 14).toBeLessThanOrEqual(H);
        return { l: p.left, r: p.left + w, t: p.top, b: p.top + 14 };
      });
      boxes.forEach((a, i) => {
        for (const b of boxes.slice(i + 1)) expect(a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t).toBe(false);
      });
    }
  });

  test("over a peak and a level stretch; beside the point where the line climbs or falls through it", () => {
    const { points, widths, places } = place([120, 300, 20, 0, 0, 150, 349.9]);
    const peak = places[1] as MarkPlace;
    const falling = places[2] as MarkPlace;
    const climbing = places[5] as MarkPlace;
    // The peak's number centers over it.
    expect(peak.side).toBe("above");
    expect(peak.left + (widths[1] as number) / 2).toBeCloseTo(points[1]?.[0] as number, 0);
    // Falling through: over it, to its right. Climbing through: over it, to its left.
    expect(falling.side).toBe("above");
    expect(falling.left).toBeGreaterThan(points[2]?.[0] as number);
    expect(climbing.side).toBe("above");
    expect(climbing.left + (widths[5] as number)).toBeLessThan(points[5]?.[0] as number);
  });

  test("a steep first climb takes its number under the point; one with no number has no place", () => {
    // Off the floor, so there is room under it.
    const points = page([400, 900, 300]);
    const places = markPlaces(points, [markWidth("400"), null, markWidth("300")], W, H);
    expect(places[1]).toBeNull();
    expect(places[0]?.side).toBe("below");
  });
});
