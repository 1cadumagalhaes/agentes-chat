import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { routineTileFit } from "../../src/features/chat/routine-head";
import { variantMetrics } from "../../src/ui/type-scale";

const src = (file: string) => readFileSync(join(import.meta.dir, "../../src", file), "utf8");
const line = (os: "ios" | "android", variant: "cardTitle" | "footnote", k = 1) => {
  const { fontSize = 0, lineHeight = 0 } = variantMetrics(os, variant);
  return { fontSize: fontSize * k, lineHeight: lineHeight * k };
};

describe("a routine's message opens with its head", () => {
  test("the tile spans the two lines: from the name's capitals to the baseline of the word under it", () => {
    // iOS: the name 15/20, "Rotina" 13/18. Capitals centre in their line (0.705 of the size, SF Pro): the name's
    // start 4.7 down, the second line's baseline at 33.6.
    expect(routineTileFit(line("ios", "cardTitle"), line("ios", "footnote"))).toEqual({ top: 4.5, size: 29 });
    // Android: title small 14/20 over body small 12/16.
    expect(routineTileFit(line("android", "cardTitle"), line("android", "footnote"))).toEqual({ top: 5, size: 27 });
    // It grows with the text size, still from the capitals to the baseline.
    const large = routineTileFit(line("ios", "cardTitle", 1.3), line("ios", "footnote", 1.3));
    expect(large).toEqual({ top: 6, size: 38 });
  });

  test("its name and its kind are one line each, the chevron on their middle, a hairline over the words", () => {
    const head = src("features/chat/RoutineHead.tsx");
    expect(head.match(/numberOfLines=\{1\}/g)?.length).toBe(3);
    expect(head).toContain('<IconTile icon="clock" size={tile.size} />');
    expect(head).toContain("<View style={{ marginTop: tile.top }}>");
    expect(head).toContain('chevron: { alignSelf: "center" },');
    expect(head).toContain("line: { height: StyleSheet.hairlineWidth, marginVertical: 12 },");
    // "Ver relatório" unfolds the report by touch, and as an action of the whole head for a screen reader.
    expect(head).toContain('accessibilityActions={report ? [{ name: "report", label: reportWord }] : undefined}');
    // The word is the task manager's, said before a routine's run there.
    expect(head).toContain('t("mobile.taskManager.routine")');
  });

  test("wherever its words stand in a column; compact's one line and a card alone keep the tag", () => {
    const row = src("features/chat/MessageRow.tsx");
    expect(row).toContain("const headed = Boolean(routine) && !compact && Boolean(inBubble || words);");
    expect(row).toContain("{routine && !headed ? (");
    expect(row).toContain("{routine && report && !headed ? (");
    // In a bubble under its name line (a channel's), else first; in the other looks under the name line.
    expect(row).toContain("<View style={styles.headUnderName}>{routineHead}</View>");
    expect(row).toMatch(/\{nameLine && !askAlone \? who\(false\) : null\}\s+\{routineHead\}/);
    // A head of its own is no tag: a DM's bubble with nothing else to say opens with no name line.
    expect(row).toContain("(routine && !headed)");
  });
});
