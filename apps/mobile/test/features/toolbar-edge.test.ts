import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const APP = join(import.meta.dir, "../..");
const REPO = join(APP, "../..");
const read = (path: string) => readFileSync(join(APP, path), "utf8");
const root = (path: string) => readFileSync(join(REPO, path), "utf8");

/** One file's part of a patch: from its `diff --git` line to the next file's. */
function patchOf(patch: string, file: string): string {
  const start = patch.indexOf(`diff --git a/${file} b/${file}\n`);
  expect(start).toBeGreaterThan(-1);
  const end = patch.indexOf("\ndiff --git", start + 1);
  return patch.slice(start, end === -1 ? undefined : end);
}

/** The lines a patch adds, without their `+`. */
const addedLines = (part: string) =>
  part
    .split("\n")
    .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
    .map((line) => line.slice(1))
    .join("\n");

describe("the system's soft edge under the iPhone's bottom toolbar (iOS 26)", () => {
  const patch = root("patches/react-native-screens@4.30.0.patch");
  const screen = patchOf(patch, "ios/RNSScreen.mm");
  const added = addedLines(screen);

  test("react-native-screens carries the change at the version installed", () => {
    expect(JSON.parse(root("package.json")).patchedDependencies["react-native-screens@4.30.0"]).toBe(
      "patches/react-native-screens@4.30.0.patch",
    );
    expect(root("bun.lock")).toContain('"react-native-screens": ["react-native-screens@4.30.0"');
  });

  test("a screen given toolbar items sets its list as the scroll view under the toolbar, where the system draws the edge", () => {
    // The toolbar's items go on the screen's view controller (expo-router's `Stack.Toolbar` host): once they are set,
    // the screen names the scroll view for the bottom edge instead of leaving it to UIKit's own search.
    expect(added).toMatch(
      /- \(void\)setToolbarItems:\(nullable NSArray<__kindof UIBarButtonItem \*> \*\)toolbarItems animated:\(BOOL\)animated\n\{\n {2}\[super setToolbarItems:toolbarItems animated:animated\];\n {2}\[self updateToolbarContentScrollView\];\n\}/,
    );
    // The list the top edge finds: the end of the screen's first-subview chain.
    expect(added).toContain("[RNSScrollViewFinder findScrollViewInFirstDescendantChainFrom:self.view]");
    expect(added).toContain("[self setContentScrollView:scrollView forEdge:NSDirectionalRectEdgeBottom];");
    // The bottom edge only: the top stays the system's own find, the one the large title folds with.
    expect(added).not.toMatch(/NSDirectionalRectEdge(Top|All|Leading|Trailing)\b/);
  });

  test("without toolbar items the choice goes back to the system, so a screen without a toolbar stays as it was", () => {
    expect(added).toContain("self.toolbarItems.count > 0 ? [RNSScrollViewFinder");
    expect(added).toContain("} else if (_setsToolbarContentScrollView) {");
    expect(added).toContain("[self setContentScrollView:nil forEdge:NSDirectionalRectEdgeBottom];");
    // Only what the screen set itself is taken back.
    expect(added).toContain("_setsToolbarContentScrollView = YES;");
    expect(added).toContain("_setsToolbarContentScrollView = NO;");
  });

  test("it is set again once the screen has appeared, a precaution as the toolbar's items can land mid-transition", () => {
    const hunks = screen.split("\n@@ ");
    const appear = hunks.find((hunk) => hunk.split("\n")[0]?.includes("- (void)viewDidAppear:(BOOL)animated"));
    expect(appear).toBeDefined();
    expect(appear).toContain("\n+  [self updateToolbarContentScrollView];\n");
  });

  test("only where the system has Liquid Glass: iOS 26 on, never tvOS nor visionOS", () => {
    expect(added).toContain("if (@available(iOS 26.0, *)) {");
    expect(added.match(/^#if !TARGET_OS_TV && !TARGET_OS_VISION$/gm)).toHaveLength(2);
    expect(added.match(/^#endif \/\/ !TARGET_OS_TV && !TARGET_OS_VISION$/gm)).toHaveLength(2);
  });

  test("its hunks count their lines and start where the ones before leave off, so the patch applies", () => {
    // This part of the patch is edited by hand, and a hunk whose counts are off makes the whole patch corrupt.
    const hunks = screen.split("\n@@ ").slice(1);
    expect(hunks.length).toBeGreaterThan(0);
    let shift = 0;
    for (const hunk of hunks) {
      const [header = "", ...body] = hunk.split("\n");
      const counts = /^-(\d+),(\d+) \+(\d+),(\d+) @@/.exec(header);
      expect(counts).not.toBeNull();
      const from = Number(counts?.[1]);
      const before = Number(counts?.[2]);
      const to = Number(counts?.[3]);
      const after = Number(counts?.[4]);
      expect({
        before: body.filter((line) => line.startsWith(" ") || line.startsWith("-")).length,
        after: body.filter((line) => line.startsWith(" ") || line.startsWith("+")).length,
      }).toEqual({ before, after });
      expect(to).toBe(from + shift);
      shift += after - before;
    }
  });

  test("the list is each docked root's first view, so the chain reaches it; the toolbar and the foot come after it", () => {
    // The root's screen first, then the search field's options and the toolbar's host (a 1×1 view of its own).
    const bar = read("src/features/dock/SectionBar.tsx");
    expect(bar.lastIndexOf("{children}")).toBeGreaterThan(-1);
    expect(bar.lastIndexOf("{children}")).toBeLessThan(bar.indexOf('<Stack.Toolbar placement="bottom">'));
    const shell = read("src/ui/LargeTitleScreen.tsx");
    const system = shell.slice(
      shell.indexOf("function SystemTitleScreen("),
      shell.indexOf("function DrawnTitleScreen("),
    );
    const drawn = shell.slice(shell.indexOf("function DrawnTitleScreen("), shell.indexOf("function KeyboardRoom("));
    // Agents, Inbox, Drive and the search's own page: the scroll view straight away (the options and the pause draw
    // no view).
    expect(system).toMatch(
      /return \(\s*<>\s*<Stack\.Screen options=\{options\} \/>\s*<LivePause paused=\{!focused\}>\s*<Animated\.ScrollView\b/,
    );
    // Chats, its title drawn over the sky: the scroll view first in the screen's view.
    expect(drawn).toMatch(
      /<View style=\{\[styles\.screen, \{ backgroundColor: grouped \? colors\.grouped : colors\.bg \}\]\}>\s*\{pane \? null : <Stack\.Screen options=\{options\} \/>\}\s*<LivePause paused=\{!focused\}>\s*<Animated\.ScrollView\b/,
    );
    // What stands at the foot (the team past the end, the work line's capsule over the toolbar) is laid after it.
    expect(system.indexOf("</Animated.ScrollView>")).toBeLessThan(system.indexOf("{searching ? null : foot?.node}"));
    expect(drawn.indexOf("</Animated.ScrollView>")).toBeLessThan(drawn.indexOf("{pastEnd?.(scroll.ref)}"));
    expect(drawn.indexOf("</Animated.ScrollView>")).toBeLessThan(drawn.indexOf("{searching ? null : foot?.node}"));
    // The search answers inside the same scroll view (`SearchSwap`, beside the root's own content), so the edge stays on
    // it while the search is on.
    expect(shell.match(/<SearchSwap active=\{searching\} body=\{slot\.body\}/g)).toHaveLength(2);
  });

  test("the edge is the system's own: nothing at the tabs' foot draws a fade or a blur of ours", () => {
    const files = ["src/ui/LargeTitleScreen.tsx", "src/features/dock/SectionBar.tsx"];
    for (const file of files)
      for (const own of ["LinearGradient", "MaskedView", "BlurView", "expo-blur"])
        expect({ file, own, there: read(file).includes(own) }).toEqual({ file, own, there: false });
  });

  test("the preview's toolbar walk pictures it: a long list at rest under the toolbar, first as Chats", () => {
    const layout = read("app/preview/(dock)/(tabs)/_layout.tsx");
    const walk = layout.slice(layout.indexOf("toolbar: ["), layout.indexOf("],", layout.indexOf("toolbar: [")));
    // Its first step rests on Chats as it opens; Agents comes later in the walk.
    expect(walk).toMatch(/^toolbar: \[\s*\{ name: "tb-chats", ms: \d+ \},/);
    expect(walk).toContain('name: "tb-agents"');
    // Chats' 24 rows with the title drawn, as the app's; Agents' 30 under the system's large title.
    expect(read("app/preview/(dock)/(tabs)/(chats)/index.tsx")).toContain(
      '<PreviewRows title="Conversas" count={24} lead section="chats" />',
    );
    expect(read("app/preview/(dock)/(tabs)/agents/index.tsx")).toContain(
      '<PreviewRows title="Agentes" count={30} section="agents" />',
    );
    // Each preview root sits in the app's own root with its toolbar, over the real large-title screen.
    const rows = read("src/features/preview/PreviewScreens.tsx");
    expect(rows).toContain(
      'return stage.v === "toolbar" ? <SectionRoot section={section}>{screen}</SectionRoot> : screen;',
    );
    expect(rows).toContain("drawnTitle: true,");
  });
});
