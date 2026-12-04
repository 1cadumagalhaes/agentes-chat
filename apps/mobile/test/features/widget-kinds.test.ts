import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { resources } from "@agenteschat/i18n";
import {
  daysGrid,
  funnelSteps,
  MOSAIC_STEP,
  mosaicRuns,
  noteOf,
  parseDay,
  rankShares,
  shareParts,
  shareSegments,
  snapHeight,
  statColumns,
  statSize,
  tickOf,
  weeksThatFit,
} from "../../src/features/dashboards/kinds";
import { featureKeysEn } from "../../src/features/i18n/keys.en";
import { featureKeysPtBR } from "../../src/features/i18n/keys.pt-BR";

/** A dotted key's value in a nested strings object. */
const at = (strings: unknown, key: string): unknown =>
  key
    .split(".")
    .reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), strings);

const src = (path: string) => readFileSync(join(import.meta.dir, "../../src/features/dashboards", path), "utf8");

describe("the newer widget kinds on the phone (ADR 0135)", () => {
  test("every kind may carry the agent's one line; none, or blank, says nothing", () => {
    expect(noteOf({ kind: "rank", rows: [], note: " Up this week. " })).toBe("Up this week.");
    expect(noteOf({ kind: "text", items: ["a"] })).toBe("");
    expect(noteOf({ kind: "kpi", value: 1, note: "  " })).toBe("");
    expect(noteOf(null)).toBe("");
  });

  test("a ranking's bars: each a share of the largest; nothing to show, none", () => {
    expect(rankShares([7867, 937, 87])).toEqual([1, 937 / 7867, 87 / 7867]);
    expect(rankShares([0, 0])).toEqual([0, 0]);
    expect(rankShares([-3, 6])).toEqual([0, 1]);
  });

  test("a funnel: kept and lost as shares of the first step, and how many of the step before went on", () => {
    const steps = funnelSteps([
      { label: "Visited", value: 5295 },
      { label: "Signed up", value: 612 },
      { label: "Connected", value: 389 },
      { label: "Paid", value: 74 },
    ]);
    expect(steps.map((s) => s.went)).toEqual([null, 12, 64, 19]);
    expect(steps[0]?.kept).toBe(1);
    expect(steps[0]?.lost).toBe(0);
    // The second step kept 612 of 5295 and lost the rest of the first.
    expect(steps[1]?.kept).toBeCloseTo(612 / 5295, 6);
    expect(steps[1]?.lost).toBeCloseTo((5295 - 612) / 5295, 6);
    // Kept and lost never run past the track.
    for (const s of steps) expect(s.kept + s.lost).toBeLessThanOrEqual(1 + 1e-9);
    // A step that grows (a bad count) loses nothing and keeps the whole track at most.
    const odd = funnelSteps([
      { label: "a", value: 10 },
      { label: "b", value: 15 },
    ]);
    expect(odd[1]).toMatchObject({ kept: 1, lost: 0, went: 150 });
    expect(funnelSteps([{ label: "a", value: 0 }])[0]).toMatchObject({ kept: 0, lost: 0, went: null });
  });

  test("parts of a whole: whole percents that add up to 100, the largest remainders rounding up", () => {
    const parts = shareParts([
      { label: "Team", value: 41 },
      { label: "Personal", value: 33 },
      { label: "Company", value: 12 },
      { label: "Free", value: 14 },
    ]);
    expect(parts.map((p) => p.pct)).toEqual([41, 33, 12, 14]);
    const thirds = shareParts([
      { label: "a", value: 1 },
      { label: "b", value: 1 },
      { label: "c", value: 1 },
    ]);
    expect(thirds.map((p) => p.pct)).toEqual([34, 33, 33]);
    expect(thirds.reduce((s, p) => s + p.pct, 0)).toBe(100);
    expect(shareParts([{ label: "a", value: 0 }]).map((p) => p.pct)).toEqual([0]);
  });

  test("parts on their bar: a part of nothing takes no room, the others share what the gaps leave", () => {
    expect(shareSegments([{ share: 0.5 }, { share: 0 }, { share: 0.5 }], 203, 3)).toEqual([
      { i: 0, at: 0, w: 100 },
      { i: 2, at: 103, w: 100 },
    ]);
    // A sliver at the least, so a tiny part still shows.
    expect(shareSegments([{ share: 0.999 }, { share: 0.001 }], 100, 3)[1]?.w).toBe(4);
    expect(shareSegments([{ share: 0 }], 100, 3)).toEqual([]);
  });

  test("a calendar of days: a column a week, Monday on top, levels by quarters of the busiest day, the last marked", () => {
    expect(parseDay("2026-12-02")?.getUTCDay()).toBe(3);
    expect(parseDay("02/12/2026")).toBeNull();
    // 14 days to Wednesday 2026-12-02: from Thursday 2026-11-19.
    const values = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 16];
    const grid = daysGrid(values, "2026-12-02");
    expect(grid.weeks).toBe(3);
    const first = grid.cells[0];
    expect(first).toMatchObject({ week: 0, day: 3, level: 0, value: 0 });
    const last = grid.cells.at(-1);
    expect(last).toMatchObject({ week: 2, day: 2, level: 4, today: true });
    expect(grid.cells.filter((c) => c.today)).toHaveLength(1);
    // 4 of 16 is a quarter: level 2; just under a quarter: level 1.
    expect(daysGrid([4, 16], "2026-12-02").cells[0]?.level).toBe(2);
    expect(daysGrid([3, 16], "2026-12-02").cells[0]?.level).toBe(1);
    // Fewer weeks than the values span: the latest ones.
    const late = daysGrid(values, "2026-12-02", 1);
    expect(late.weeks).toBe(1);
    expect(late.cells.map((c) => c.day)).toEqual([0, 1, 2]);
    // Months where a week starts in them (and the first column), spaced so their words never touch.
    const half = daysGrid(Array(182).fill(1), "2026-12-02");
    expect(half.months[0]?.week).toBe(0);
    for (let i = 1; i < half.months.length; i++)
      expect((half.months[i]?.week ?? 0) - (half.months[i - 1]?.week ?? 0)).toBeGreaterThanOrEqual(3);
    expect(daysGrid([], "2026-12-02")).toEqual({ weeks: 0, cells: [], months: [] });
  });

  test("as many weeks as fit cells of 9 points: a whole row holds half a year, a half-width card a couple of months", () => {
    expect(weeksThatFit(311)).toBe(27);
    expect(weeksThatFit(130)).toBe(10);
    expect(weeksThatFit(0)).toBe(1);
  });

  test("a check as a tick: passed, slow or down", () => {
    expect([1, 0.5, 0, 1.2].map(tickOf)).toEqual(["ok", "slow", "down", "ok"]);
  });

  test("numbers side by side: one row on a wide card, two by two on a half one; smaller the more there are", () => {
    expect(statColumns(3, true)).toBe(3);
    expect(statColumns(3, false)).toBe(2);
    expect(statColumns(2, false)).toBe(2);
    expect([2, 3, 4].map(statSize)).toEqual([28, 24, 20]);
  });

  test("the mosaic: heights in steps of 24 with the gap counted in, so near neighbors end on one line", () => {
    expect(MOSAIC_STEP).toBe(24);
    // 255 and 262 tall: both 278 with a gap of 10 (288 a step).
    expect(snapHeight(255, 10)).toBe(278);
    expect(snapHeight(262, 10)).toBe(278);
    // A card a step taller is taller by a whole step.
    expect(snapHeight(280, 10)).toBe(302);
    expect(snapHeight(0, 10)).toBe(0);
  });

  test("the mosaic: half widgets in two columns in order, a wide one closing the run and taking its row", () => {
    const runs = mosaicRuns([
      { id: "a", w: 1 },
      { id: "b", w: 1 },
      { id: "c", w: 1 },
      { id: "d", w: 2 },
      { id: "e", w: 1 },
    ]);
    expect(runs).toEqual([
      {
        left: [
          { id: "a", w: 1 },
          { id: "c", w: 1 },
        ],
        right: [{ id: "b", w: 1 }],
      },
      { wide: { id: "d", w: 2 } },
      { left: [{ id: "e", w: 1 }], right: [] },
    ]);
  });
});

describe("the card's new parts", () => {
  test("each new kind is drawn in one canvas per chart, never one native surface per bar, tick or cell", () => {
    const kinds = src("WidgetKinds.tsx");
    for (const part of ["export function Rank(", "export function Funnel(", "export function Status("]) {
      const from = kinds.indexOf(part);
      const body = kinds.slice(from, kinds.indexOf("\n}\n", from));
      // Their bars, ticks or cells in the one `SlotCanvas` under the list.
      expect({ part, canvases: body.match(/<(SlotCanvas|Canvas)\b/g)?.length }).toEqual({ part, canvases: 1 });
    }
    // A calendar's days as a shape per level, never a shape per day.
    expect(kinds).toContain("byLevel[d.level]?.push(");
  });

  test("the loading edge turns only its shader, on the UI thread, from the drawing clock; still with reduced motion", () => {
    const edge = src("LoadingEdge.tsx");
    expect(edge).toContain("useDrawingClock(moving)");
    expect(edge).toContain("const moving = !reduced && !paused && box.width > 0;");
    expect(edge).toContain("transform={turn}");
    // No React state per frame.
    expect(edge).not.toMatch(/setInterval|requestAnimationFrame|scheduleOnRN|runOnJS/);
    expect(edge).toContain("{reduced ? null : (");
  });

  test("the card: the agent's foot one height on a board, one on the strip; the trend over it; the note not twice", () => {
    const view = src("WidgetView.tsx");
    expect(view).toContain("const FOOT_HEIGHT = 48;");
    expect(view).toContain("const FOOT_HEIGHT_COMPACT = 40;");
    // The trend comes first, then the foot, both out to the card's edges.
    expect(view.indexOf("{trend}\n          {foot}")).toBeGreaterThan(0);
    // With the foot the body leaves the note to it.
    expect(view).toContain("showNote={!agentFoot}");
    // While it updates the data stays legible: only a failure dims it.
    expect(view).toContain('const dim = compact ? 1 : status === "failed" ? 0.5 : 1;');
    // The light round the edge only while the agent works and nothing waits.
    expect(view).toContain('const working = agentFoot && !waits && (status === "building" || status === "updating");');
    // The foot on the card itself (no band of its own), its face with the same room over, under and beside it.
    expect(view).not.toMatch(/FOOT_TINT|FOOT_WELL/);
    expect(view).toContain("{ paddingLeft: (tall - size) / 2, paddingRight: padX, borderTopColor: c.line2 }");
    // On a board a trend over the foot takes the card's free height and ends 10 over its hairline.
    expect(view).toContain("const grows = agentFoot && Boolean(bleed) && !compact;");
    expect(view).toContain("const TREND_GAP = 10;");
    // What it waits for, or why it failed, on one line as what the agent says ("…" past it; whole on its screen).
    expect(view).not.toContain("numberOfLines={whole ? undefined : 2}");
    expect(view).toContain('<Text variant="caption" tone="muted" numberOfLines={lines} style={styles.grow}>');
    // On the strip, with nothing to say, the foot says when the data was read, and the title line leaves it out.
    expect(view).toContain(
      'agentFoot && compact && !working && !waits && status === "ok" && w.refreshedAt && !noteOf(w.spec)',
    );
    expect(view).toContain("&& !unitEnd && !footTime");
    expect(view).toContain("{said || !time ? (");
    // Its dither cut on the curve, as the chat's line's.
    expect(view).toContain("areaClip(points, width, height)");
    expect(src("../chat/ChartCard.tsx")).toContain("areaClip(points, width, h)");
  });

  test("the funnel's, the calendar's and the working foot's words are the web's own, in both languages", () => {
    const kinds = src("WidgetKinds.tsx");
    const view = src("WidgetView.tsx");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the source's own template, read as text
    expect(kinds).toContain('t("widgets.kindWords.went", { pct: `${s.went}%` })');
    expect(kinds).toContain('t("widgets.kindWords.fewer")');
    expect(kinds).toContain('t("widgets.kindWords.more")');
    expect(view).toContain('t(status === "building" ? "widgets.doing.building" : "widgets.doing.updating")');
    for (const lang of ["en", "pt-BR"] as const) {
      const strings = resources[lang].translation;
      for (const key of [
        "widgets.kindWords.went",
        "widgets.kindWords.fewer",
        "widgets.kindWords.more",
        "widgets.doing.building",
        "widgets.doing.updating",
      ])
        expect({ lang, key, value: Boolean(at(strings, key)) }).toEqual({ lang, key, value: true });
    }
    // New widget's preview of the newer kinds: the phone's own example names, in both languages.
    for (const keys of [featureKeysEn.dashboards.example, featureKeysPtBR.dashboards.example])
      expect(Object.values(keys).every(Boolean)).toBe(true);
  });
});
