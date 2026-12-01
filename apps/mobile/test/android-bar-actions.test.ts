import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/*
 * Android's top bar actions, title and docked bar as Material 3 draws them (iOS keeps its own): icon buttons with no
 * container and the overflow last, menus from their button, the conversation's title with no pill, counts as badges,
 * and no app toast after a copy where the system confirms it itself.
 */
const src = (path: string) => readFileSync(join(import.meta.dir, "../src", path), "utf8");
/** A function's text, from its signature to the next top-level declaration. */
const body = (source: string, start: string, end: string) => {
  const from = source.indexOf(start);
  expect(from).toBeGreaterThan(-1);
  return source.slice(from, source.indexOf(end, from + start.length));
};

describe("a bar button's menu on Android is Material 3's, from the button itself", () => {
  const bar = src("ui/headerActions.tsx");
  const menu = body(bar, "function BarMenu(", "\n}\n");

  test("Jetpack Compose's DropdownMenu, loaded only on Android, anchored to the whole button", () => {
    expect(bar).toContain(
      'Platform.OS === "android" ? (require("@expo/ui/jetpack-compose") as typeof import("@expo/ui/jetpack-compose")) : null;',
    );
    expect(bar).toContain("const ANCHOR = composeModifiers ? [composeModifiers.fillMaxSize()] : [];");
    // A menu action is the menu's button; the others stay plain icon buttons.
    expect(bar).toMatch(/a\.menu \? \(\s*<BarMenu key=\{.+?\} action=\{a\} onPick=\{\(j\) => pick\(i, j\)\(\)\} \/>/);
    expect(menu).toContain("<Host colorScheme={scheme} style={StyleSheet.absoluteFill}>");
    expect(menu).toMatch(
      /expanded=\{open\}\s+onDismissRequest=\{\(\) => setOpen\(false\)\}\s+color=\{colors\.chrome\}/,
    );
    expect(menu).toContain("modifiers={ANCHOR}");
    // The Compose view lies under the button and takes no touch: the button opens it.
    expect(menu).toContain('<View style={StyleSheet.absoluteFill} pointerEvents="none">');
    expect(menu.indexOf("</Host>")).toBeLessThan(menu.indexOf("<IconButton"));
    expect(menu).toContain("onPress={() => setOpen(true)}");
  });

  test("its rows: a 24-point icon and Label Large, the choice in effect selectable, a destructive one in danger", () => {
    expect(bar).toContain("const MENU_ICON = 24;");
    expect(menu).toContain('style={{ typography: "labelLarge" }}');
    expect(menu).toContain("m.checked !== undefined ? (");
    expect(menu).toContain("selected={m.checked}");
    expect(menu).toContain("colors={{ containerColor: colors.chrome, selectedContainerColor: colors.tonal }}");
    expect(menu).toContain('{glyph("check", m.destructive ? colors.danger : colors.ink)}');
    expect(menu).toContain("<DropdownMenuItem key={m.label} onClick={choose(j)}>");
    expect(menu).toContain("(m.destructive ? colors.danger : colors.muted)");
    // A pick closes the menu, then does its thing.
    expect(menu).toMatch(/const choose = \(j: number\) => \(\) => \{\s*setOpen\(false\);\s*onPick\(j\);/);
  });
});

test("a word beside a bar's icon buttons comes before them on Android: the overflow (…) is the bar's last", () => {
  const parts = src("features/shared/parts.tsx");
  const word = body(parts, "function withWord(", "\n}\n");
  const android = word.slice(word.indexOf("const buttons = opts.headerRight;"));
  expect(android.indexOf("<Button")).toBeGreaterThan(-1);
  expect(android.indexOf("<Button")).toBeLessThan(android.indexOf("{buttons?.(props)}"));
});

describe("the conversation's and a computer's title on Android is Material 3's app bar title", () => {
  const pill = src("features/chat/HeaderPill.tsx");
  const title = body(pill, "function BarTitle(", "\n}\n");

  test("no glass, sky or shadow: the 32-point face, 16 of room, Title Large over Label Medium", () => {
    for (const gone of ["Glass", "Dither", "boxShadow", "PressScale"]) {
      expect({ gone, there: title.includes(gone) }).toEqual({ gone, there: false });
    }
    expect(pill).toContain("const LEAD = 32;");
    expect(pill).toContain('bar: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 48 },');
    expect(title).toContain(
      '<Text variant="title2" numberOfLines={1} maxFontSizeMultiplier={PILL_MAX} style={styles.barName}>',
    );
    expect(pill).toContain('barName: { fontWeight: "400", letterSpacing: 0 },');
    expect(title).toMatch(/variant="caption"\s+tone="muted"\s+numberOfLines=\{1\}/);
    expect(pill).toContain('barLine: { fontWeight: "500", letterSpacing: 0.5 },');
  });

  test("one ripple over the whole block; a hold ticks as the system's long press, a tap doesn't", () => {
    expect(title).toContain("android_ripple={rippleOf(colors.ripple)}");
    expect(body(title, "onLongPress: () => {", "}")).toContain("haptics.medium();");
    expect(title).not.toContain("haptics.light");
  });
});

test("an agent's tasks and the computer's line are icon buttons with Material 3's badge on Android", () => {
  const bar = src("ui/headerActions.tsx");
  const badge = body(bar, "export function BadgedBarButton(", "\n}\n");
  expect(badge).toContain('<View pointerEvents="none" style={[styles.badge, { backgroundColor: colors.danger }]}>');
  expect(badge).toContain("style={[styles.badgeText, { color: colors.bg }]}");
  // BadgedBox's place on a 24-point icon centred in the button: its start on the icon's middle, 2 over its top.
  expect(bar).toMatch(
    /left: "50%",\s+top: "50%",\s+marginTop: -14,\s+minWidth: 16,\s+minHeight: 16,\s+paddingHorizontal: 4,/,
  );
  expect(bar).toContain(
    'badgeText: { fontSize: 11, lineHeight: 16, fontWeight: "500", letterSpacing: 0.5, textAlign: "center" },',
  );
  const tasks = src("features/task-manager/AgentTasksButton.tsx");
  expect(tasks).toContain("<BadgedBarButton count={badge.count}>");
  expect(tasks).toContain("mark={<TaskMark state={badge.mark} color={color} size={BAR_MARK} />}");
  const queue = src("features/queue/QueueSheet.tsx");
  expect(queue).toMatch(
    /<BadgedBarButton count=\{queue\.waiting\.length\} max=\{99\}>\s*<IconButton icon=\{icon\} label=\{label\} onPress=\{onPress\} \/>/,
  );
});

test("a docked action bar on Android: 16 at the sides, 12 above and under, in the bars' tone, no hairline", () => {
  const parts = src("features/shared/parts.tsx");
  expect(parts).toContain('const BAR_ROOM = Platform.OS === "android" ? 12 : 10;');
  const bar = body(parts, "export function BottomBar(", "\n}\n");
  expect(bar).toContain(
    "IOS ? { backgroundColor: c.grouped, borderTopColor: c.line2 } : { backgroundColor: c.chrome },",
  );
  expect(bar).toContain("{ paddingHorizontal: 16 + side, paddingBottom: bottom + BAR_ROOM },");
  expect(parts).toContain("bar: { paddingTop: BAR_ROOM, borderTopWidth: IOS ? StyleSheet.hairlineWidth : 0 },");
});

describe("a copy on Android 13 and later is the system's to confirm", () => {
  const parts = src("features/shared/parts.tsx");

  test("copyText says it only where the system doesn't, and keeps a sensitive text out of its preview", () => {
    expect(parts).toContain(
      'const SYSTEM_SAYS_COPIED = Platform.OS === "android" && typeof Platform.Version === "number" && Platform.Version >= 33;',
    );
    const copy = body(parts, "export function copyText(", "\n}\n");
    expect(copy).toContain("sensitive ? { android: { isSensitive: true } } : undefined");
    expect(copy).toContain("if (copied && !SYSTEM_SAYS_COPIED) confirm?.();");
  });

  test("a message's text and link, an audit entry's id and a connector's address leave their word to copyText", () => {
    const sheets = src("features/chat/sheets.tsx");
    expect(sheets).toContain('void copyText(text, { confirm: () => toast({ title, icon: "copy" }) }).then(');
    // A refusal is still said, everywhere.
    expect(sheets).toContain('(ok) => ok || toast({ title: t("mobile.app.failed"), icon: "x" }),');
    expect(src("features/settings/AuditScreen.tsx")).toContain(
      'copyText(row.id, { confirm: () => toast({ title: t("audit.panel.copied"), icon: "check" }) });',
    );
    expect(src("features/connectors/OwnClient.tsx")).toContain(
      'copyText(redirectUri, { confirm: () => toast({ title: t("connectFlow.ownClient.copied") }) })',
    );
  });
});
