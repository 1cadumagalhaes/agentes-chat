import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { appColors } from "../src/ui/palette";

const src = (path: string) => readFileSync(join(import.meta.dir, "../src", path), "utf8");
/** The text with every run of whitespace as one space (lines the formatter may wrap). */
const flat = (text: string) => text.replace(/\s+/g, " ");
/** A piece of a file, from where `start` is to where `end` is after it. */
const between = (source: string, start: string, end: string) => {
  const from = source.indexOf(start);
  expect(from).toBeGreaterThan(-1);
  const to = source.indexOf(end, from + start.length);
  expect(to).toBeGreaterThan(from);
  return source.slice(from, to);
};

/** WCAG contrast of two "#rrggbb". */
function contrast(a: string, b: string) {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe("Android's toast is Material 3's snackbar", () => {
  const toast = src("ui/Toast.tsx");
  const view = between(toast, "function SnackbarView(", "\nconst styles = StyleSheet.create(");
  const layer = between(toast, "function SnackbarLayer(", "\n/**");

  test("at the bottom: over what sits there (the safe area's bottom by default) and over the keyboard as it moves", () => {
    expect(layer).toContain("const anchor = useSyncExternalStore(onAnchors, topAnchor);");
    expect(layer).toContain("const under = anchor?.height ?? navigation;");
    // keyboard-controller's own value (negative while up, without the navigation bar), read without its hooks' change
    // of the window's keyboard mode.
    expect(layer).toContain("const keyboard = useKeyboardContext().reanimated.height;");
    expect(layer).toContain("const floor = rides ? under + keyboardUp : Math.max(under, navigation + keyboardUp);");
    expect(layer).toContain("return { transform: [{ translateY: -(floor + SNACK_GAP) }] };");
    expect(toast).toContain('snackLayer: { position: "absolute", bottom: 0, alignItems: "center" },');
    // Compose pads its snackbar 12 all round: the toast's sides.
    expect(toast).toContain("const SNACK_GAP = TOAST_SIDE;");
    expect(layer).toContain("<TrueSheetOverlay>");
    expect(layer).toMatch(/<GestureHandlerRootView pointerEvents="box-none" style=\{styles\.snackRoot\}>/);
  });

  test("the bottom's chrome publishes itself; the tallest one published wins and each takes its own back", () => {
    const anchor = between(toast, "export function useToastAnchor(", "\n}\n");
    expect(anchor).toContain("if (!ANDROID || height === undefined) return;");
    expect(anchor).toContain("anchors.push(entry);");
    expect(anchor).toMatch(
      /return \(\) => \{\s*const at = anchors\.indexOf\(entry\);\s*if \(at >= 0\) anchors\.splice\(at, 1\);/,
    );
    // What stands highest, whatever order the effects ran in (a tab root's FAB over the navigation bar): the stored
    // object itself, so the snapshot stays the same until an anchor comes or goes.
    expect(flat(toast)).toContain(
      "const topAnchor = () => anchors.reduce<ToastAnchor | null>((top, e) => (top === null || e.anchor.height > top.height ? e.anchor : top), null);",
    );
    expect(toast).not.toContain("latestAnchor");
    expect(toast).toMatch(/export interface ToastAnchor \{\s*height: number;\s*ridesKeyboard\?: boolean;\s*\}/);
  });

  test("a docked bar is published only while its screen is in view, from the window's bottom (a pane's foot under it)", () => {
    const leaf = between(toast, "export function ToastAnchorInView(", "\n}\n");
    expect(leaf).toContain("const inView = useIsFocused();");
    expect(leaf).toContain("const below = usePane()?.below ?? 0;");
    expect(leaf).toContain("useToastAnchor(inView && height > 0 ? { height: height + below, ridesKeyboard } : null);");
    expect(leaf).toContain("return null;");
  });

  test("its shape and words are SnackbarTokens': inverse surface, 4 at the corners, 48 for a line, Level3, 600 at most", () => {
    const snack = between(toast, "  snack: {", "},");
    for (const part of [
      'width: "100%",',
      "maxWidth: 600,",
      "minHeight: 48,",
      "borderRadius: 4,",
      "elevation: 6,",
      "paddingLeft: 16,",
      "paddingRight: 16,",
      "gap: 8,",
    ])
      expect({ part, there: snack.includes(part) }).toEqual({ part, there: true });
    // 8 to the end past an action; its words 14 above and below, so two lines make the 68.
    expect(toast).toContain("snackBeside: { paddingRight: 8 },");
    expect(toast).toContain("snackText: { flex: 1, minWidth: 0, paddingVertical: 14 },");
    expect(14 + 20 + 20 + 14).toBe(68);
    // Body Medium for its words, Label Large for its action (a text button: 40 tall, 12 at its sides).
    expect(toast).toContain("snackWords: { fontWeight: weights.regular, letterSpacing: 0.25 },");
    expect(toast).toContain(
      'snackAction: { minHeight: 40, paddingHorizontal: 12, borderRadius: 20, justifyContent: "center" },',
    );
    expect(toast).toContain("snackActionWord: { fontWeight: weights.medium, letterSpacing: 0.1 },");
    // A line's message may take two lines; with a second line under it, one each.
    expect(view).toContain('<Text variant="subhead" numberOfLines={item.subtitle ? 1 : 2} style={words}>');
    // No icon and no face.
    expect(view).not.toContain("<Icon");
    expect(view).not.toContain("AgentAvatar");
    expect(view).not.toContain("<Glass");
  });

  test("its colors are the inverse roles: the ink, the page's color, the accent that reads on it (4.5:1 at least)", () => {
    const colors = between(toast, "function useSnackbarColors(", "\n}\n");
    expect(colors).toContain('surface: scheme === "dark" ? colors.ink : colors.ink2,');
    expect(colors).toContain("words: colors.bg,");
    expect(colors).toContain('action: scheme === "dark" ? inside.agent : colors.agent2,');
    expect(colors).toContain("const inside = withAccent(appColors(other), other, skyAccent());");
    const light = appColors("light");
    const dark = appColors("dark");
    expect(contrast(light.agent2, light.ink2)).toBeGreaterThan(4.5);
    expect(contrast(light.agent, dark.ink)).toBeGreaterThan(4.5);
    expect(contrast(light.bg, light.ink2)).toBeGreaterThan(4.5);
    expect(contrast(dark.bg, dark.ink)).toBeGreaterThan(4.5);
  });

  test("it grows in and fades out on Material's motion, stays Material's times as long as accessibility asks", () => {
    expect(toast).toContain("const SNACK_IN = { duration: 300, easing: Easing.bezier(0.05, 0.7, 0.1, 1) };");
    expect(toast).toContain("const SNACK_OUT = { duration: 200, easing: Easing.bezier(0.3, 0, 0.8, 0.15) };");
    expect(toast).toContain("const SNACK_FROM = 0.8;");
    expect(view).toMatch(
      /opacity\.set\(withTiming\(1, SNACK_IN\)\);\s*if \(!reducedMotion\) scale\.set\(withTiming\(1, SNACK_IN\)\);/,
    );
    expect(view).toContain("opacity.set(withTiming(0, SNACK_OUT));");
    // Short 4 s, long 10 s with an action, each the system's recommendation for the person's timeout.
    expect(toast).toContain("const SNACK_MS = 4000;");
    expect(toast).toContain("const SNACK_ACTION_MS = 10000;");
    expect(toast).toContain("AccessibilityInfo.getRecommendedTimeoutMillis(ms)");
    expect(toast).toContain("stays.set(ms, Math.max(ms, recommended));");
    expect(view).toMatch(
      /const time = item\.action \? SNACK_ACTION_MS : SNACK_MS;\s*arm\(stayOf\(time\)\);\s*askStay\(time\);/,
    );
    // No haptic: Material's snackbars don't buzz, on arrival or on their action.
    expect(view).not.toContain("haptics");
    expect(view).not.toContain("toastHaptic");
  });

  test("a swipe toward the end puts it away as Android's own snackbar: half its width, or a fling that way", () => {
    expect(toast).toContain("const SWIPE_AWAY = 0.5;");
    expect(toast).toContain("const SWIPE_FLING = 50;");
    expect(toast).toContain("const SWIPE_FADE_FROM = 0.1;");
    expect(toast).toContain("const SWIPE_FADE_TO = 0.6;");
    expect(view).toContain(".activeOffsetX([-6, 6])");
    expect(view).toContain("x.set(next * TO_END > 0 ? next : 0);");
    expect(view).toMatch(
      /const away =\s*Math\.abs\(e\.velocityX\) >= SWIPE_FLING \? e\.velocityX \* TO_END > 0 : x\.get\(\) \* TO_END >= SWIPE_AWAY \* wide;/,
    );
    expect(view).toContain("scheduleOnRN(leave, true);");
    // Its time holds under a finger as the toast's does, and the tap still runs the action or puts it away.
    expect(view).toMatch(/\.onBegin\(\(\) => \{\s*scheduleOnRN\(hold\);/);
    expect(view).toMatch(/\.onFinalize\(\(\) => \{\s*scheduleOnRN\(release\);/);
    expect(view).toContain("if (e.x >= actionFrom.get() && e.x <= actionTo.get()) scheduleOnRN(act);");
    expect(view).toContain("return Gesture.Exclusive(pan, tap);");
    // The pressed action shows Material's state layer: its color at 10%.
    expect(toast).toContain("const PRESSED_LAYER = 0.1;");
    expect(view).toContain("const pressed = useAnimatedStyle(() => ({ opacity: PRESSED_LAYER * actionDown.get() }));");
  });
});

describe("Android's sheets are Material 3's modal bottom sheet", () => {
  const sheet = src("ui/Sheet.tsx");

  test("28 at the top corners, the scrim at 32%, Level1, a 32 × 4 handle 22 from the top in the muted ink", () => {
    expect(sheet).toMatch(
      /export const ANDROID_SHEET = \{\s*corner: 28,\s*scrim: 0\.32,\s*elevation: 1,\s*handle: \{ width: 32, height: 4, space: 22 \},\s*\} as const;/,
    );
    const look = between(sheet, "function useSheetLook()", "\n}\n");
    expect(look).toMatch(/\.\.\.\(Platform\.OS === "android"\s*\?\s*\{\s*cornerRadius: ANDROID_SHEET\.corner,/);
    expect(look).toContain("dimOpacity: ANDROID_SHEET.scrim,");
    expect(look).toContain("elevation: ANDROID_SHEET.elevation,");
    expect(look).toContain("topMargin: ANDROID_SHEET.handle.space,");
    expect(look).toContain("color: inside.muted,");
    expect(look).toContain("adaptive: false,");
    // iOS keeps the system's sheet: nothing more than before.
    expect(look).toMatch(/: \{\}\),\s*\}\),\s*\[inside, t\],/);
  });

  test("what a sheet holds starts under the handle's band, 48 down (iOS keeps its 24)", () => {
    expect(sheet).toContain(
      'export const SHEET_TOP = Platform.OS === "android" ? ANDROID_SHEET.handle.space * 2 + ANDROID_SHEET.handle.height : 24;',
    );
    expect(22 * 2 + 4).toBe(48);
    expect(sheet).toContain("export function useSheetBody(top = SHEET_TOP): ViewStyle {");
    expect(sheet).toContain("const body = useSheetBody(header ? 8 : SHEET_TOP);");
    expect(src("ui/SheetScreen.tsx")).toContain("const body = useSheetBody();");
  });
});

describe("Android's bot check rises as a modal bottom sheet", () => {
  const check = src("features/auth/HumanCheck.tsx");
  const android = between(check, "function AndroidCheckSheet(", "\nconst ACTIVATE");

  test("attached to the bottom edge with 28 at its top corners, its handle, the scrim black at 32% in both themes", () => {
    const sheet = between(check, "  androidSheet: {", "},");
    for (const part of [
      "left: 0,",
      "right: 0,",
      "bottom: 0,",
      "borderTopLeftRadius: ANDROID_SHEET.corner,",
      "borderTopRightRadius: ANDROID_SHEET.corner,",
      "elevation: ANDROID_SHEET.elevation,",
      "paddingTop: SHEET_TOP,",
    ])
      expect({ part, there: sheet.includes(part) }).toEqual({ part, there: true });
    expect(android).toContain("paddingBottom: insets.bottom + ANDROID_BOTTOM,");
    expect(android).toContain("backgroundColor: inside.grouped,");
    expect(check).toContain('const SCRIM = withAlpha("#000000", ANDROID_SHEET.scrim);');
    const handle = between(check, "  handle: {", "},");
    expect(handle).toContain("top: ANDROID_SHEET.handle.space,");
    expect(handle).toContain("width: ANDROID_SHEET.handle.width,");
    expect(handle).toContain("height: ANDROID_SHEET.handle.height,");
    expect(android).toContain("style={[styles.handle, { backgroundColor: inside.muted }]}");
    // Its title starts at the start, as Material's text does; iOS keeps its card, centered.
    expect(android).toContain('<Text variant="title" accessibilityRole="header">');
    expect(check).toContain('<Text variant="title" accessibilityRole="header" style={CENTER}>');
  });

  test("a drag down, the scrim, back or Cancel takes it down on Material's sheet motion, then calls the check off", () => {
    expect(check).toContain("const SLIDE = { duration: 300, easing: Easing.bezier(0.4, 0, 0.2, 1) };");
    expect(check).toContain("const LET_GO = 56;");
    expect(check).toContain("const FLING = 125;");
    expect(android).toContain(
      "const down = Math.abs(e.velocityY) > FLING ? e.velocityY > 0 : e.translationY > LET_GO;",
    );
    expect(android).toMatch(
      /withTiming\(tall\.get\(\) \|\| screen, SLIDE, \(done\) => \{\s*if \(done\) scheduleOnRN\(cancel\);/,
    );
    expect(android).toContain("onPress={lower}");
    expect(android).toMatch(
      /BackHandler\.addEventListener\("hardwareBackPress", \(\) => \{\s*lower\(\);\s*return true;/,
    );
    // The hook's own back stays iOS's (where it never fires): Android's sheet goes down first.
    expect(check).toMatch(/Keyboard\.dismiss\(\);[\s\S]*if \(ANDROID\) return;\s*const back = BackHandler/);
  });

  test("one WebView hidden or open on both systems: only styles change, never a new page", () => {
    expect(check).toMatch(
      /<AndroidCheckSheet open=\{open\} onCancel=\{stop\}>\s*\{turnstile\}\s*<\/AndroidCheckSheet>/,
    );
    expect(check.match(/\{turnstile\}/g)?.length).toBe(2);
    expect(check.match(/<WebView\s/g)?.length).toBe(1);
    expect(android).toMatch(/\{children\}\s*\{open \? <Button variant="secondary" wide/);
    // Hidden, the one-pixel view isn't moved, and it is drawn only once it is below the edge.
    expect(android).toContain(
      "const slide = useAnimatedStyle(() => ({ opacity: shown.get(), transform: [{ translateY: y.get() }] }));",
    );
    expect(android).toMatch(/if \(!open\) \{\s*shown\.set\(0\);\s*y\.set\(0\);/);
  });
});
