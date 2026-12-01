import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { connectorsBase, connectorsHref, holdConnectorsSheet } from "../../src/features/connectors/nav";
import { DOCK_HREF, DOCK_LABEL, DOCK_SECTIONS, sectionOf } from "../../src/features/dock/logic";
import { ALONG_LINE, ALONG_OVER_TOOLBAR } from "../../src/features/work-along/logic";

const APP = join(import.meta.dir, "../..");
const read = (path: string) => readFileSync(join(APP, path), "utf8");

describe("the iPhone's bar: the system's bottom toolbar at each tab root's foot", () => {
  test("its menu lists the sections in order, each to its root under the tab's own name", () => {
    expect([...DOCK_SECTIONS]).toEqual(["chats", "drive", "agents", "activity"]);
    expect(DOCK_HREF).toEqual({ chats: "/", drive: "/drive", agents: "/agents", activity: "/activity" });
    expect(DOCK_LABEL.drive).toBe("mobile.drive.title");
    expect(DOCK_LABEL.activity).toBe("mobile.tabs.activity");
    // The search's own page shows the section last in view; Conversas before any was, or for a name it doesn't know.
    expect(sectionOf(null)).toBe("chats");
    expect(sectionOf("drive")).toBe("drive");
    expect(sectionOf("search")).toBe("chats");
    expect(sectionOf("threads")).toBe("chats");
  });

  test("it stands in the tab bar's place only on an iPhone with Liquid Glass; elsewhere the system's tab bar stays", () => {
    const here = read("src/features/dock/here.ts");
    expect(here).toContain("export const DOCK_HERE = liquidHere;");
    expect(here).toContain("return DOCK_HERE && !wide;");
    const layout = read("app/(app)/(main)/(tabs)/_layout.tsx");
    expect(layout).toContain("const docked = DOCK_HERE && !wide;");
    expect(layout).toContain(
      "<SystemTabBar chats={bar.chats} waiting={bar.waiting} along={along && !docked} hidden={docked} />",
    );
    expect(layout).toContain("<DockCounts.Provider value={counts}>");
    // The bar hides as a whole, its tabs still holding their screens; Material's navigation bar and UIKit's stay.
    const bar = read("src/features/tabs/SystemTabBar.tsx");
    expect(bar).toContain("hidden={hidden}");
    expect(bar).toContain('labelVisibilityMode="labeled"');
    // Each root sits in it; the toolbar comes after the root's screen, so the list stays the screen's first view.
    for (const [dir, section] of [
      ["(chats)", "chats"],
      ["drive", "drive"],
      ["agents", "agents"],
      ["activity", "activity"],
      ["search", "search"],
    ])
      expect(read(`app/(app)/(main)/(tabs)/${dir}/index.tsx`)).toContain(`<SectionRoot section="${section}">`);
    const root = read("src/features/dock/SectionBar.tsx");
    expect(root.indexOf("{children}")).toBeLessThan(root.indexOf("<Stack.SearchBar"));
  });

  test("it is the system's own: the toolbar, its menu and its search field, nothing drawn by hand", () => {
    const bar = read("src/features/dock/SectionBar.tsx");
    expect(bar).toContain('<Stack.Toolbar placement="bottom">');
    expect(bar).toContain("<Stack.Toolbar.SearchBarSlot />");
    expect(bar).toContain("<Stack.SearchBar");
    expect(bar).toContain('placement="integrated"');
    expect(bar).toContain("hideWhenScrolling={false}");
    // The menu: the sections, the one in view checked, the counts under their names, then Conectores.
    expect(bar).toContain("isOn={to === shown}");
    expect(bar).toContain('t("mobile.chats.unreadLabel", { count: counts.chats })');
    expect(bar).toContain('t("mobile.mission.waitingYou", { count: counts.waiting })');
    expect(bar).toContain("<Stack.Toolbar.Menu inline>");
    expect(bar).toContain("router.push(CONNECTORS_SHEET as never)");
    // Agentes is our agent's glyph, drawn at the screen's scale for the bar to tint.
    expect(bar).toContain('rasterize(tabGlyphSvg("agents", false, "#000000", false), AGENT_GLYPH_PT)');
    // No glass, gesture or animation of ours.
    for (const own of ["GestureDetector", "withSpring", "<Glass", "haptics"]) expect(bar).not.toContain(own);
  });

  test("the search answers in the root's own list: its title folds, its art and foot step aside, and leaving gives it back", () => {
    const bar = read("src/features/dock/SectionBar.tsx");
    expect(bar).toContain('const slot = useMemo(() => ({ active: model.active || section === "search", body })');
    expect(bar).toContain("<SearchSlot.Provider value={slot}>");
    expect(bar).toContain("const onCancelButtonPress = useLatest(() => model.cancel());");
    // Closed by the system with nothing typed, the search is over; with words, the results stay.
    expect(bar).toContain("if (!model.hasWords) model.cancel();");
    // The field's handlers keep one identity, so its options are not registered anew on every render.
    expect(bar).toContain("onChangeText={onChangeText}");
    // Another section from the menu ends the search left on this one.
    expect(bar).toContain("if (model.active) model.cancel();");
    const shell = read("src/ui/LargeTitleScreen.tsx");
    expect(shell).toContain("const slot = useContext(SearchSlot);");
    expect(shell).toContain("children: slot.body,");
    expect(shell).toContain("collapsed: true,");
    expect(shell).toContain("pastEnd: undefined,");
    expect(shell.match(/\{searching \? null : foot\?\.node\}/g)).toHaveLength(2);
    // The Drive's own field gives way to the toolbar's at its root.
    expect(read("src/features/drive/DriveScreen.tsx")).toContain("{toolbarSearch ? null : (");
    // Every search on the phone shares one copy of the recent searches.
    expect(read("src/features/search/hooks.ts")).toContain("const recentStores = new Map<");
    // What the search rewrites (a chip taken out of the words, a recent search) goes back into the system's field.
    expect(bar).toContain("bar.current?.setText(next);");
    // The search's own page draws no field of its own there: the toolbar's is the field.
    const screen = read("src/features/search/SearchScreen.tsx");
    expect(screen).toContain('if (docked) return <LargeTitleScreen title={t("mobile.find.title")} />;');
    const model = read("src/features/search/model.ts");
    expect(model).toContain("active: searching || hasWords,");
  });

  test("the work line rides over the toolbar in a capsule, and the lists keep its room", () => {
    expect(ALONG_LINE).toBe(44);
    expect(ALONG_OVER_TOOLBAR).toBe(ALONG_LINE + 12);
    const line = read("src/features/work-along/WorkAlong.tsx");
    expect(line).toContain("export function AlongOverToolbar() {");
    expect(line).toContain("bottom: safe.bottom + TOOLBAR_RISE");
    // The system's glass is not drawn under a view that starts at no opacity: the capsule has no fade.
    expect(line.slice(line.indexOf("export function AlongOverToolbar"))).not.toMatch(/^.*entering=/m);
  });

  test("Conectores opens from the bar as a sheet with its own stack; its screens push inside it", () => {
    const sheets = read("app/(app)/_layout.tsx");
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
      const route = read(`app/(app)/connectors-sheet/${name}.tsx`);
      expect(route).toContain("(main)/connectors/");
    }
    expect(read("src/features/connectors/ConnectorsScreen.tsx")).toContain(
      "const inSheet = usePathname().startsWith(CONNECTORS_SHEET);",
    );
  });
});
