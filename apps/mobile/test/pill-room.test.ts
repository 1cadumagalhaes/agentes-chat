import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { materialPanePill, pillRoom } from "../src/features/chat/pill-room";

test("iOS 26: the pill stops before the right buttons' glass group, as measured on a 430-point iPhone", () => {
  // An agent's DM with its tasks counted (a 57-point view), its computer and "…": the group measured 179 points (231 to
  // 410; 177 by the sum), and the pill starts at 84 (20 + 44 + 20). It gets 129 points; the old sum gave it 190, so it
  // ran under the group.
  expect(pillRoom(430, 1, 57, true)).toBe(129);
  // The computer and "…" only, and "…" alone.
  expect(pillRoom(430, 1, 0, true)).toBe(202);
  expect(pillRoom(430, 0, 0, true)).toBe(262);
  // A narrow phone with everything in the bar: never below its face and a few letters.
  expect(pillRoom(375, 1, 57, true)).toBe(96);
});

test("iOS before 26: 44-point buttons side by side, the counted views as wide as they measure", () => {
  expect(pillRoom(400, 1, 0, false)).toBe(204);
  expect(pillRoom(400, 1, 60, false)).toBe(144);
});

test("Android's title in the native bar sizes itself in the room the bar gives a title: no pill room to work out there", () => {
  const pill = readFileSync(join(import.meta.dir, "../src/features/chat/HeaderPill.tsx"), "utf8");
  expect(pill).toContain('return Platform.OS === "android" ? <BarTitle {...props} /> : <GlassPill {...props} />;');
  const bar = pill.slice(pill.indexOf("function BarTitle("), pill.indexOf("const styles = StyleSheet.create("));
  expect(bar).not.toContain("pillRoom(");
  // A drawn title on Android fills the bar's span from the back arrow to the buttons: no width kept for iOS's centring,
  // only Material's 4 after the title (`titleEnd`).
  const parts = readFileSync(join(import.meta.dir, "../src/features/shared/parts.tsx"), "utf8");
  expect(parts).toContain(
    "<View style={[styles.headerTitle, IOS ? { maxWidth: width - 2 * side } : styles.titleEnd]}>",
  );
  expect(parts).toContain("titleEnd: { marginRight: 4 },");
});

test("Android's title in a pane stands in the pane's middle, by Material's numbers, and clear of the buttons when short of room", () => {
  // "…" alone (a 48-point button 4 from the edge, the title's 4 before it: 56 at the end): 368 wide, 40 past the
  // 16-point keyline, so 56 from either edge.
  expect(materialPanePill(480, 0, 0)).toEqual({ room: 368, shift: 40 });
  // The computer and "…", then with the agent's tasks counted first (a 57-point view).
  expect(materialPanePill(480, 1, 0)).toEqual({ room: 272, shift: 88 });
  expect(materialPanePill(480, 1, 57)).toEqual({ room: 158, shift: 145 });
  // A narrow pane with everything in the bar: its face and a few letters, ending where the buttons' room starts
  // (360 - 161) rather than centred under them.
  expect(materialPanePill(360, 1, 57)).toEqual({ room: 96, shift: 87 });
  const pill = readFileSync(join(import.meta.dir, "../src/features/chat/HeaderPill.tsx"), "utf8");
  const bar = pill.slice(pill.indexOf("function BarTitle("), pill.indexOf("const styles = StyleSheet.create("));
  expect(bar).toContain("const box = pane ? materialPanePill(pane.width, extraActions, leadRoom) : null;");
  expect(bar).toContain("style={box ? [styles.centred, { width: box.room, marginLeft: box.shift }] : null}");
});
