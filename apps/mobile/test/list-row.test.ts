import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type LineBox, listRowBand, listRowPlaces } from "../src/ui/list-row";
import { type OS, readingMiddle, type TextVariant, variantMetrics } from "../src/ui/type-scale";

const src = (path: string) => readFileSync(join(import.meta.dir, "../src", path), "utf8");

/** A line of a variant at the text size `k`, as `textLineOf` gives it (`lineHeight`: one set over the variant). */
function line(os: OS, variant: TextVariant, k = 1, lineHeight?: number): LineBox {
  const m = variantMetrics(os, variant);
  const height = (lineHeight ?? m.lineHeight) * k;
  return { height, middle: readingMiddle(m.fontSize * k, height) };
}

/** A `ListRow`'s words on `os` at the text size `k`: the name's line, the faint line over the preview, the preview's. */
function rowWords(os: OS, k = 1) {
  const title = line(os, os === "android" ? "body" : "title", k);
  const over = line(os, "footnote", k).height;
  const preview = line(os, "small", k, 20).height;
  const gap = 2;
  return {
    title,
    twoLine: title.height + gap + preview,
    /** One line, two, three (with the line over the preview) and four (a two-line preview under it). */
    heights: [
      title.height,
      title.height + gap + preview,
      title.height + gap + over + gap + preview,
      title.height + gap + over + gap + 2 * preview,
    ],
  };
}

const FACE = 40;

describe("a list row's face, dot and chevron stand on its words' first line, never in their middle", () => {
  test("iPhone: one line centred on the face; past the face's height, the face's top with the name's line", () => {
    const w = rowWords("ios");
    expect(w.heights).toEqual([22, 44, 64, 84]);
    const [one, two, three, four] = w.heights.map((h, i) =>
      listRowPlaces(FACE, h, listRowBand("ios", FACE, { title: w.title, twoLine: w.twoLine, lines: i + 1 })),
    );
    // One line: the name's line on the face's middle, the dot and the chevron there too.
    expect(one?.lead).toBe(0);
    expect((one?.words ?? 0) + w.title.height / 2).toBe(FACE / 2);
    expect(one?.end).toBe(FACE / 2);
    // The common two-line row (the name over its preview, 44 beside the 40 face): the face 2 points up, no more.
    const centred = (44 - FACE) / 2;
    expect(centred - (two?.lead ?? 0)).toBeLessThanOrEqual(2);
    expect(two?.words).toBe(0);
    // Three and four lines (a place: its name, where and what I did, its last line): the face's top with the name's
    // line, and the dot and the chevron on the face's middle, not on the words' (32 and 42 down).
    for (const [places, height] of [
      [three, 64],
      [four, 84],
    ] as const) {
      expect(places?.lead).toBe(0);
      expect(places?.words).toBe(0);
      expect(places?.end).toBe(FACE / 2);
      expect(places?.end).toBeLessThan(height / 2 - 10);
    }
  });

  test("Android: centred in one- and two-line rows, at the top in three-line ones, as Material 3's list item", () => {
    const w = rowWords("android");
    expect(w.heights).toEqual([24, 46, 64, 84]);
    const [one, two, three, four] = w.heights.map((h, i) =>
      listRowPlaces(FACE, h, listRowBand("android", FACE, { title: w.title, twoLine: w.twoLine, lines: i + 1 })),
    );
    expect(one?.lead).toBe(0);
    expect((one?.words ?? 0) + 12).toBe(FACE / 2);
    // Two lines: the face on the words' middle (3 under their top), its ends too.
    expect(two?.lead).toBe((46 - FACE) / 2);
    expect(two?.end).toBe(46 / 2);
    for (const places of [three, four]) {
      expect(places?.lead).toBe(0);
      expect(places?.end).toBe(FACE / 2);
    }
  });

  test("a large text size keeps the face on the name's line: its middle where the eye reads that line", () => {
    for (const os of ["ios", "android"] as const)
      for (const k of [1.5, 2, 2.5]) {
        const w = rowWords(os, k);
        const words = w.heights[2] ?? 0;
        const places = listRowPlaces(FACE, words, listRowBand(os, FACE, { ...w, lines: 3 }));
        // Never past the first line's middle, never above the words.
        expect(places.words).toBe(0);
        expect(places.lead + FACE / 2).toBeCloseTo(Math.max(FACE / 2, w.title.middle), 6);
        expect(places.lead + FACE / 2).toBeLessThan(w.title.height);
      }
    // One line, however large: centred on the face or the face on it.
    const big = rowWords("ios", 2.5);
    const one = listRowPlaces(FACE, big.title.height, listRowBand("ios", FACE, { ...big, lines: 1 }));
    expect(one.lead + FACE / 2).toBeCloseTo(one.words + big.title.height / 2, 6);
  });

  test("a lead smaller than a face (a task's check) has its middle on the name's line, where the eye reads it", () => {
    const w = rowWords("ios");
    const check = 24;
    const words = 2 * w.title.height + 2 + 20;
    const places = listRowPlaces(check, words, listRowBand("ios", check, { ...w, lines: 3 }));
    expect(places.lead + check / 2).toBeCloseTo(w.title.middle, 6);
  });

  test("ListRow lays it out so: the row centres one line of parts, each lead and end a column down its band", () => {
    const row = src("ui/ListRow.tsx");
    expect(row).toContain("maxHeight: listRowBand(os, leadingSize, {");
    expect(row).toContain("twoLine: titleLine + LINE_GAP + previewLine,");
    // The parts' line, centred in the row's 72; the words centred in it, the face's column stretched down its band.
    expect(row).toMatch(/<View style=\{styles\.line\}>\s*<View style=\{\[styles\.avatar, band\]\}>\{leading\}<\/View>/);
    expect(row).toContain('line: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: GAP },');
    expect(row).toContain(
      'avatar: { width: LIST_AVATAR, alignSelf: "stretch", alignItems: "center", justifyContent: "center" },',
    );
    expect(row).toContain('end: { alignSelf: "stretch", justifyContent: "center" },');
    expect(row).toMatch(/\{dot \? \(\s*<View style=\{\[styles\.end, styles\.dotEnd, band\]\}>/);
    // The face's column no longer stands a fixed 40 in the middle of the row.
    expect(row).not.toContain("height: LIST_AVATAR");
    // Android counts the lines its title and preview take (Material tops a three-line item); iOS needs no count.
    expect(row).toContain("ANDROID && drawn && lines !== 1");
    expect(row).toContain("(over ? 1 : 0) +");
    // The time and the preview's badge stay on their own lines' first rows; the badge, taller than its line, overhangs
    // it, so an unread row's words are as tall as a read one's and its face sits where theirs does.
    expect(row).toContain("styles.time, styles.timeRow, { minHeight: titleLine }");
    expect(row).toContain("styles.trailing, { height: previewLine }");
  });

  test("every lead fills the face column or says how tall it is, so the band keeps it on the first line", () => {
    // The team's and the wiki's tiles were left at the column's old 52, overflowing the 40.
    expect(src("features/team/TeamEntry.tsx")).toContain('leading={<Tile icon="members" size={LIST_AVATAR} />}');
    expect(src("features/team/TeamScreen.tsx")).toContain('leading={<Tile icon="members" size={LIST_AVATAR} />}');
    expect(src("features/wiki/WikiScreen.tsx")).toContain("const ROW_TILE = LIST_AVATAR;");
    // A task's check and who asks to join (their faces side by side) are smaller: they say so.
    expect(src("features/issues/IssuesScreen.tsx")).toMatch(/size=\{CHECK\}[^\n]*\n\s*leadingSize=\{CHECK\}/);
    expect(src("features/activity/ActivityScreen.tsx")).toContain(
      "{...(!who && join ? { leadingSize: JOIN_FACE } : {})}",
    );
  });
});

describe("the app's other rows keep what leads them on the first line of words that take more than one", () => {
  test("a grouped row (settings, members): on iOS a label with its small line, or one that wraps, tops its lead", () => {
    const grouped = src("ui/Grouped.tsx");
    // Two lines keep their room (10 above and below); the lead, the tile and the ends go to the label's first line.
    expect(grouped).toContain("const firstLine = !ANDROID && !flat && !tall && laid.label + (sub ? laid.sub : 0) > 1;");
    expect(grouped).toContain(
      "flat ? styles.media : tall ? (ANDROID ? m3.tall : styles.tall) : firstLine ? styles.firstLine : null,",
    );
    expect(grouped).toContain('firstLine: { alignItems: "flex-start" },');
    // A media row's head with a label that wraps (an invitation's address): on its first line too.
    expect(grouped).toContain("const headFirst = flat && laid.label > (ANDROID ? 2 : 1);");
    // The tile's middle on the label's line, what ends the row there too, whichever made `line`.
    expect(grouped).toContain("<View style={[styles.lead, tileOnLine]}>");
    expect(grouped).toMatch(/\{chevron && !ANDROID \? \(\s*<View style=\{onLine\(ROW_MARK\.disclosure\)\}>/);
  });

  test("a card's row on iOS: a subtitle tops the lead and keeps the meta and the chevron on the title's line", () => {
    const row = src("ui/Row.tsx");
    expect(row).toContain("const tall = subtitleLines > 1 || Boolean(below) || (!ANDROID && Boolean(subtitle));");
    expect(row).toContain('alignItems: tall ? "flex-start" : "center",');
    expect(row).toContain("<View style={line ? leadBox(line, ROW_MARK.disclosure) : null}>");
  });

  test("a sheet's action and a search's result: a hint or a label that wraps puts the lead on the label's line", () => {
    const parts = src("features/shared/parts.tsx");
    expect(parts).toContain("const firstLine = !ANDROID && !tall && (Boolean(it.hint) || labelLines > 1);");
    expect(parts).toContain("const countsLines = !ANDROID && !it.oneLine;");
    expect(parts).toContain(
      "{(tall || firstLine) && !it.leading ? <View style={onLine(ACTION_GLYPH)}>{leading}</View> : leading}",
    );
    expect(parts).toContain('actionFirstLine: { alignItems: "flex-start" },');
  });

  test("a task's row in the task manager and an approval's agent keep their face on the first line", () => {
    const tasks = src("features/task-manager/rows.tsx");
    expect(tasks).toContain("maxHeight: listRowBand(os, FACE, {");
    expect(tasks).toMatch(/<View style=\{styles\.parts\}>\s*\{face \? \(\s*<View style=\{\[styles\.face, band\]\}>/);
    expect(tasks).toContain('face: { alignSelf: "stretch", justifyContent: "center" },');
    const approvals = src("features/approvals/parts.tsx");
    expect(approvals).toMatch(
      /<LineIcon variant="subhead" size=\{20\}>\s*<AgentFace agentId=\{g\.agentId\} size=\{20\} \/>/,
    );
    expect(approvals).toContain('byAgentWho: { flexDirection: "row", alignItems: "flex-start", gap: 8 },');
  });
});
