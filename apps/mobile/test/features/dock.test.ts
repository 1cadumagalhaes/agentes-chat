import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { connectorsBase, connectorsHref, holdConnectorsSheet } from "../../src/features/connectors/nav";
import {
  cellAt,
  DOCK,
  DOCK_HREF,
  DOCK_LABEL,
  DOCK_SECTIONS,
  dockBottom,
  dockCount,
  dockPlace,
  dockRoom,
  dockRowCount,
  STRIP,
  STRIP_CELLS,
  sectionOf,
  stripCells,
  stripWidth,
} from "../../src/features/dock/logic";
import { searchField } from "../../src/features/search/field";

const src = (path: string) => readFileSync(join(import.meta.dir, "../../src", path), "utf8");

describe("the bar at the tabs' foot", () => {
  test("the place in view is the segment after the tabs; a screen outside them has none", () => {
    expect(dockPlace(["(app)", "(main)", "(tabs)", "(chats)"])).toBe("chats");
    expect(dockPlace(["(app)", "(main)", "(tabs)"])).toBe("chats");
    expect(dockPlace(["(app)", "(main)", "(tabs)", "drive"])).toBe("drive");
    expect(dockPlace(["(app)", "(main)", "(tabs)", "agents"])).toBe("agents");
    expect(dockPlace(["(app)", "(main)", "(tabs)", "activity"])).toBe("activity");
    expect(dockPlace(["(app)", "(main)", "(tabs)", "search"])).toBe("search");
    expect(dockPlace(["(app)", "(main)", "chat", "[channelId]"])).toBeNull();
    expect(dockPlace(["(app)", "(main)", "(tabs)", "elsewhere"])).toBeNull();
  });

  test("the button shows the section kept on this phone, Conversas before any was chosen", () => {
    expect(sectionOf(null)).toBe("chats");
    expect(sectionOf(undefined)).toBe("chats");
    expect(sectionOf("drive")).toBe("drive");
    expect(sectionOf("activity")).toBe("activity");
    // The search is the field's, never the button's; a name from another version falls back.
    expect(sectionOf("search")).toBe("chats");
    expect(sectionOf("threads")).toBe("chats");
    for (const section of DOCK_SECTIONS) expect(DOCK_HREF[section].startsWith("/")).toBe(true);
  });

  test("its count is what is new out of sight: every section but the one in view", () => {
    const counts = { chats: 3, activity: 2 };
    expect(dockCount(counts, "chats")).toBe(2);
    expect(dockCount(counts, "activity")).toBe(3);
    expect(dockCount(counts, "drive")).toBe(5);
    expect(dockCount(counts, "search")).toBe(5);
    expect(dockCount(counts, null)).toBe(5);
    expect(dockCount({}, "chats")).toBe(0);
    expect(dockCount({ chats: Number.NaN, activity: -1, drive: 1.9 }, "agents")).toBe(1);
    expect(dockRowCount(undefined)).toBe(0);
    expect(dockRowCount(0)).toBe(0);
    expect(dockRowCount(4.2)).toBe(4);
  });

  test("it stands just into the home indicator's room, and the lists keep its room at their end", () => {
    expect(dockBottom(34)).toBe(28);
    // A phone with a home button: never closer than 12 to the edge.
    expect(dockBottom(0)).toBe(12);
    // What stands over the bottom safe area, which the scroll views already end at.
    expect(dockRoom(34, false)).toBe(28 + DOCK.height + DOCK.air - 34);
    expect(dockRoom(34, true)).toBe(dockRoom(34, false) + DOCK.line + DOCK.gap);
  });

  test("it stands in the system tab bar's place only where the system has Liquid Glass", () => {
    expect(src("features/dock/here.ts")).toContain("export const DOCK_HERE = liquidHere;");
    const layout = readFileSync(join(import.meta.dir, "../../app/(app)/(main)/(tabs)/_layout.tsx"), "utf8");
    // Elsewhere the system's own bar stays as it was: Material's navigation bar, UIKit's tab bar.
    expect(layout).toContain("return DOCK_HERE ? <DockTabs /> : <SystemTabs />;");
    expect(layout).toContain('labelVisibilityMode="labeled"');
    // With ours, the system's tabs still hold the screens, their bar hidden.
    expect(layout).toContain("<NativeTabs hidden ");
    expect(layout).toContain("<Dock counts={sections} along={along} />");
    expect(layout).toContain("height: dockRoom(safe.bottom, along), own: true }");
    // No animation and no haptic of ours on a tab change.
    expect(layout).not.toContain("haptics");
    const dock = src("features/dock/Dock.tsx");
    // It rides the keyboard only in the search, where its field is the one typed in.
    expect(dock).toContain("enabled={searching}");
    expect(dock).toContain("offset={{ opened: bottom - DOCK.overKeyboard }}");
    // The lists' room: the system tab bar's, unless ours stands in its place.
    const shell = src("ui/LargeTitleScreen.tsx");
    expect(shell).toContain("const tabBar = foot?.own ? 0 : TAB_BAR;");
    // The search keeps its own field under its title wherever the system's bar stays.
    const search = src("features/search/SearchScreen.tsx");
    expect(search).toContain("const useWords = DOCK_HERE ? useBarWords : useOwnWords;");
    expect(search).toContain("{DOCK_HERE ? null : (");
    // The work line: a capsule of the system's glass over the bar, there at once (no fade under the glass).
    expect(dock).toContain("{along ? <AlongCapsule /> : null}");
    expect(src("features/work-along/WorkAlong.tsx")).toContain(
      "<Glass liquid interactive={false} style={styles.capsule}>",
    );
  });

  test("its glyphs are the system's symbols, Agentes ours at the same weight", () => {
    const glyph = src("features/dock/Glyph.tsx");
    expect(glyph).toContain('chats: { off: "bubble.left.and.bubble.right", on: "bubble.left.and.bubble.right.fill" },');
    expect(glyph).toContain('drive: { off: "folder", on: "folder.fill" },');
    expect(glyph).toContain('activity: { off: "tray", on: "tray.fill" },');
    expect(glyph).not.toContain("agents: {");
    expect(glyph).toContain('if (cell === "agents")');
    expect(glyph).toContain("ICONS.agent.map(");
    expect(DOCK_LABEL.drive).toBe("mobile.drive.title");
    expect(DOCK_HREF.drive).toBe("/drive");
  });

  test("the open strip: its width, its cells, and the cell under a finger", () => {
    // A 350-point row: the strip takes all of it but the magnifier's circle and the gap.
    expect(stripWidth(350)).toBe(350 - DOCK.height - DOCK.gap);
    expect(stripWidth(0)).toBe(DOCK.height);
    expect([...STRIP_CELLS]).toEqual(["chats", "drive", "agents", "activity", "connectors"]);
    // The cell in view is wide (it shows its name), the others share the rest: each as it was laid out.
    const frames = [4, 120, 124, 40, 164, 40, 204, 40, 244, 40];
    expect(cellAt(5, 20, frames)).toBe(0);
    expect(cellAt(123, 20, frames)).toBe(0);
    expect(cellAt(124, 20, frames)).toBe(1);
    expect(cellAt(283, 20, frames)).toBe(4);
    // Past either end, or far above the bar: no cell. A thumb a little over or under it still counts.
    expect(cellAt(2, 20, frames)).toBe(-1);
    expect(cellAt(285, 20, frames)).toBe(-1);
    expect(cellAt(100, -DOCK.height - 1, frames)).toBe(-1);
    expect(cellAt(100, -20, frames)).toBe(0);
    // Before the cells are laid out there is none to choose.
    expect(cellAt(100, 20, [])).toBe(-1);
    expect(cellAt(100, 20, [0, 0, 0, 0])).toBe(-1);
    expect(STRIP.cell).toBe(DOCK.height - STRIP.inset * 2);
    // The cells' widths are worked out, never left to the row: the section in view takes what its name needs (12 +
    // the glyph + 7 + the name + 14), the others share the rest, and together they fill the strip.
    const wide = stripCells(324, 5, 70);
    expect(wide).toEqual({ chosen: 128, other: 47 });
    expect(wide.chosen + wide.other * 4).toBe(324 - STRIP.inset * 2);
    // A narrow strip: the glyphs keep their least and the name gives way.
    expect(stripCells(200, 5, 90)).toEqual({ chosen: 64, other: 32 });
    // No section in view (the search): all equal.
    expect(stripCells(308, 5, null)).toEqual({ chosen: 60, other: 60 });
    expect(stripCells(308, 0, 70)).toEqual({ chosen: 0, other: 0 });
    const dock = src("features/dock/Dock.tsx");
    expect(dock).toContain("? [styles.cellOn, { width: sizes.chosen, backgroundColor: colors.plate }]");
    expect(dock).toContain(": { width: sizes.other },");
  });

  test("everything that moves comes from one value on the UI thread, and nothing starts from no opacity in glass", () => {
    const dock = src("features/dock/Dock.tsx");
    // One spring for the two shapes; with Reduce Motion they change places at once.
    expect(dock).toContain("p.set(reduced ? (open ? 1 : 0) : withSpring(open ? 1 : 0, MORPH));");
    // Held, then slid: a pan that only starts after the hold, and chooses nothing until the finger has moved.
    expect(dock).toContain("activateAfterLongPress: HOLD_MS,");
    expect(dock).toContain("if (Math.abs(e.x - from.get()) < SLIDE_SLOP) return;");
    expect(dock).toContain("if (sliding.get() && at >= 0) scheduleOnRN(pickAt, at);");
    // What crosses to React is a function of React's own, never one made inside a worklet.
    expect(dock).not.toContain("scheduleOnRN(() =>");
    // The helpers the worklets call are worklets themselves.
    const logic = src("features/dock/logic.ts");
    for (const name of ["stripWidth", "cellAt"]) {
      const at = logic.indexOf(`export function ${name}(`);
      expect(logic.slice(at, logic.indexOf("}", at))).toContain('"worklet";');
    }
    // The two shapes are sampled together in one glass container, and the glass answers the touch itself.
    expect(dock).toContain("<GlassContainer spacing={DOCK.gap - 2}");
    expect(dock).not.toContain("android_ripple");
  });
});

describe("the search field's words, shared by the bar and the search screen", () => {
  test("before the screen reads typing, the words are just kept; a cancel clears them", () => {
    searchField.handle(null);
    searchField.setText("");
    searchField.type("relat");
    expect(searchField.get().q).toBe("relat");
    searchField.setFocused(true);
    searchField.cancel();
    expect(searchField.get()).toEqual({ q: "", focused: false });
  });

  test("the screen's own reading of typing, submitting and cancelling is what the field calls", () => {
    const calls: string[] = [];
    searchField.handle({
      type: (text) => calls.push(`type:${text}`),
      submit: () => calls.push("submit"),
      cancel: () => calls.push("cancel"),
    });
    searchField.type("de:");
    searchField.submit();
    searchField.cancel();
    expect(calls).toEqual(["type:de:", "submit", "cancel"]);
    searchField.handle(null);
  });

  test("listeners hear a change once, and nothing when nothing changed", () => {
    let heard = 0;
    const stop = searchField.subscribe(() => {
      heard += 1;
    });
    searchField.setText("a");
    searchField.setText("a");
    searchField.setFocused(false);
    expect(heard).toBe(1);
    stop();
    searchField.setText("");
    expect(heard).toBe(1);
  });

  test("Conectores opens from the bar as a sheet with its own stack; its screens push inside it", () => {
    expect(src("features/dock/Dock.tsx")).toContain("router.push(CONNECTORS_SHEET as never);");
    const sheets = readFileSync(join(import.meta.dir, "../../app/(app)/_layout.tsx"), "utf8");
    expect(sheets).toContain('<Sheet.Screen name="connectors-sheet" options={full} />');
    // Pushed over the app's screens, its routes are under /connectors.
    expect(connectorsBase()).toBe("/connectors");
    expect(connectorsHref("/category", { c: "dev", personal: undefined })).toBe("/connectors/category?c=dev");
    expect(connectorsHref("/a b")).toBe("/connectors/a b");
    // While the sheet is up, every way between its screens stays inside it.
    const release = holdConnectorsSheet();
    expect(connectorsHref("/tools", { id: "c 1" })).toBe("/connectors-sheet/tools?id=c%201");
    expect(connectorsHref("")).toBe("/connectors-sheet");
    release();
    expect(connectorsBase()).toBe("/connectors");
    // The sheet's stack holds the same screens, and its first one closes the sheet from its bar.
    for (const name of ["index", "category", "tools", "rename", "[id]", "service/[id]"]) {
      const route = readFileSync(join(import.meta.dir, `../../app/(app)/connectors-sheet/${name}.tsx`), "utf8");
      expect(route).toContain("(main)/connectors/");
    }
    expect(src("features/connectors/ConnectorsScreen.tsx")).toContain(
      "const inSheet = usePathname().startsWith(CONNECTORS_SHEET);",
    );
  });
});
