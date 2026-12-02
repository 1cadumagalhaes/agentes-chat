import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { connectorsBase, connectorsHref, holdConnectorsSheet } from "../../src/features/connectors/nav";
import { DOCK_HREF, DOCK_LABEL, DOCK_SECTIONS, sectionOf } from "../../src/features/dock/logic";
import { featureKeysEn } from "../../src/features/i18n/keys.en";
import { featureKeysPtBR } from "../../src/features/i18n/keys.pt-BR";
import { ALONG_LINE, ALONG_OVER_TOOLBAR } from "../../src/features/work-along/logic";
import { mobileEn } from "../../src/i18n/keys.en";
import { mobilePtBR } from "../../src/i18n/keys.pt-BR";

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

  test("the search answers in the root's own list: the root's content and its foot step aside, a pull is the search's", () => {
    const bar = read("src/features/dock/SectionBar.tsx");
    expect(bar).toMatch(
      /const slot = useMemo\(\s*\(\) => \(\{ active: model\.active \|\| section === "search", body, bar: searchBar, pull \}\),/,
    );
    // A pull while it is in view asks for the search's results again, as the search tab's own page does.
    expect(bar).toContain("const pull = useSearchPull(model);");
    expect(read("src/ui/searchSlot.ts")).toContain("pull: PullRefresh;");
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
    // The search's content is never swapped in for the root's: both are in the list, the root's kept (`SearchSwap`).
    expect(shell).not.toContain("children: slot.body");
    expect(shell.match(/<SearchSwap active=\{searching\} body=\{slot\.body\}/g)).toHaveLength(2);
    // What it draws past the list's end steps aside while the search's content is in view; its pull is the search's,
    // and the list keeps its refresh control (never `pull: undefined`: on iOS that remounted the root's content).
    expect(shell).toMatch(
      /const props: ScreenProps = slot\?\.active\s*\?\s*\{ \.\.\.base, slot, pull: pullWhileSearching\(base\.pull, slot\.pull\), pastEnd: undefined \}\s*:\s*\{ \.\.\.base, slot \};/,
    );
    expect(shell).not.toContain("pull: undefined");
    // Under the system's large title, it folds away for the search's content.
    expect(shell).toContain("const collapsed = folded || searching;");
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

  test("the top bar stays while the search is on, and is the search's: its title, and one close at its leading side", () => {
    const bar = read("src/features/dock/SectionBar.tsx");
    // UISearchController hides the navigation bar while the field is active, by default: here it stays.
    expect(bar).toContain("hideNavigationBar={false}");
    // Its title is the tab's own name (the field's placeholder too), its close the system's xmark, named Close.
    expect(bar).toContain('const searchTitle = t("mobile.tabs.search");');
    expect(bar).toContain('placeholder={t("mobile.tabs.search")}');
    expect(bar).toContain('const closeLabel = t("mobile.common.close");');
    expect(bar).toContain('close: { icon: "x", sf: "xmark", label: closeLabel, onPress: end }');
    expect([featureKeysEn.tabs.search, featureKeysPtBR.tabs.search]).toEqual(["Search", "Buscar"]);
    expect([mobileEn.common.close, mobilePtBR.common.close]).toEqual(["Close", "Fechar"]);
    // Only while the search is on, and set as it comes and as it goes, never while typing.
    expect(bar).toContain("model.active ? { title: searchTitle, close:");
    expect(bar).toContain("[model.active, searchTitle, closeLabel, end]");
    // The screen gives the bar to the search: its title, its close alone at the leading side (where iOS puts a mode's
    // close), none of the root's buttons nor its mark.
    const shell = read("src/ui/LargeTitleScreen.tsx");
    expect(shell).toContain("return search ? { leftActions: [search.close] } : null;");
    expect(shell.match(/useHeaderActionOptions\(searchItems\(search\) \?\? \{/g)).toHaveLength(2);
    const system = shell.slice(
      shell.indexOf("function SystemTitleScreen("),
      shell.indexOf("function DrawnTitleScreen("),
    );
    expect(system).toContain("const barTitle = search?.title ?? title;");
    expect(system).toMatch(/title: barTitle,\s*headerTitle: barTitle,/);
    // Folded while the search's content is in view: the bar keeps one height under it.
    expect(system).toContain("headerLargeTitleEnabled: !collapsed,");
    const drawn = shell.slice(shell.indexOf("function DrawnTitleScreen("));
    // Over Conversas' drawn title the bar's plain title is the search's, never the root's fading one.
    expect(drawn).toContain("const plainTitle = search?.title ?? (collapsed || searching ? title : null);");
    expect(drawn).toContain(
      "headerTitle: plainTitle ?? (() => <FadingHeaderTitle y={y} from={FOLD.barFrom} to={FOLD.barTo} text={title} />),",
    );
    // The slot says the bar's shape: a title and one close.
    const slot = read("src/ui/searchSlot.ts");
    expect(slot).toContain("bar: SearchSlotBar | null;");
    expect(slot).toMatch(/export interface SearchSlotBar \{\s*title: string;\s*close: HeaderAction;\s*\}/);
  });

  test("the close ends the search exactly as the X beside the field does: words cleared, keyboard down, search over", () => {
    const bar = read("src/features/dock/SectionBar.tsx");
    // The field's own cancel (react-native-screens' `cancelSearch`: the text cleared, the system's search deactivated,
    // its cancel and its empty text reported), and the model's cancel at once (words, chips, focus, keyboard).
    expect(bar).toMatch(
      /const end = useLatest\(\(\) => \{\s*bar\.current\?\.cancelSearch\(\);\s*model\.cancel\(\);\s*\}\);/,
    );
    // The field's X reports its cancel to the same model, so both ways end alike.
    expect(bar).toContain("onCancelButtonPress={onCancelButtonPress}");
    const model = read("src/features/search/model.ts");
    expect(model).toMatch(
      /const cancel = \(\) => \{\s*setQ\(""\);\s*setChips\(\[\]\);\s*setSearching\(false\);\s*words\.blur\(\);\s*Keyboard\.dismiss\(\);\s*\};/,
    );
    // The preview leaves the search the same way, by the close's own action.
    expect(bar).toContain("cancel: end,");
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
