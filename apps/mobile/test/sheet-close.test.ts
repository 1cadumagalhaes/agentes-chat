import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
// React Native as the tests run it (iOS), mocked before the rhythm loads.
import "./app-state";

const { BAR_BUTTON, BAR_GLASS_TINT_26, barGlassTint, barSymbolOf } = await import("../src/ui/bar-button");
const { SHEET_BAR, SHEET_X } = await import("../src/ui/rhythm");
const { SF_SYMBOLS } = await import("../src/ui/icons.sf");

const src = (path: string) => readFileSync(join(import.meta.dir, "../src", path), "utf8");

describe("a sheet's close is the system's bar button, wherever the bar is drawn", () => {
  test("the bar button as the system draws it in a sheet: a 44 circle 16 from the top and side, a 17 large symbol", () => {
    // Measured in the Simulator (iPhone 17, iOS 26.5 and 27.2) on a section sheet's close and a pushed screen's back,
    // the native bar's: the xmark's strokes as wide as a medium symbol's, the back's chevron as a semibold one's.
    expect(BAR_BUTTON).toEqual({
      size: 44,
      edge: 16,
      symbol: { size: 17, scale: "large", weight: "medium" },
      back: { size: 17, scale: "large", weight: "semibold" },
    });
    expect(barSymbolOf("x")).toBe(BAR_BUTTON.symbol);
    expect(barSymbolOf("plus")).toBe(BAR_BUTTON.symbol);
    expect(barSymbolOf("back")).toBe(BAR_BUTTON.back);
    // A task sheet's bar is that row: the circle's top 16 under the sheet's edge, its side the sheet's 16.
    expect(SHEET_BAR).toEqual({ height: BAR_BUTTON.size, top: BAR_BUTTON.edge });
    expect(SHEET_X).toBe(BAR_BUTTON.edge);
    // The same symbols as the native bar's close and back.
    expect(SF_SYMBOLS.x?.sf).toBe("xmark");
    expect(SF_SYMBOLS.back?.sf).toBe("chevron.left");
    expect(src("features/dock/SectionSheet.tsx")).toContain(
      '{ icon: "x", sf: "xmark", label: t("mobile.common.close")',
    );
  });

  test("the drawn one is the system's own pieces: the bar's symbol on the system's glass, its answer the only one", () => {
    const button = src("ui/BarButton.tsx");
    // SwiftUI's symbol at the bar's configuration: the close's xmark medium, the back's chevron semibold.
    expect(button).toContain("const symbol = barSymbolOf(icon);");
    expect(button).toContain(
      "const symbolAt = [font({ size: symbol.size, weight: symbol.weight }), imageScale(symbol.scale)];",
    );
    // iOS 26: a 44 circle of the system's interactive glass, tinted as a bar's is on iOS 26; the symbol in the color the
    // system gives what stands on glass (no color of ours), as a bar's.
    expect(button).toContain("const target = frame({ width: BAR_BUTTON.size, height: BAR_BUTTON.size });");
    expect(button).toContain("{liquidHere ? (");
    expect(button).toContain(
      'glass: { variant: "regular", interactive: !disabled, ...(GLASS_TINT ? { tint: GLASS_TINT } : {}) },',
    );
    expect(button).toContain('shape: "circle",');
    expect(button).toContain("const GLASS_TINT = barGlassTint(Platform.OS, Platform.Version);");
    const glass = button.slice(button.indexOf("{liquidHere ? ("), button.indexOf(") : ("));
    expect(glass).not.toContain("foregroundStyle");
    expect(glass).toContain("...(disabled ? [] : [onTapGesture(onPress)]),");
    // Before iOS 26 the symbol alone in the bar's tint (the native bars' `headerTintColor`), fading while pressed.
    expect(button).toContain('modifiers={[buttonStyle("plain"), mods.disabled(disabled), accessibilityLabel(label)]}');
    expect(button).toContain("modifiers={[...symbolAt, foregroundStyle(colors.ink), target]}");
    expect(src("ui/navigation.tsx")).toContain("headerTintColor: colors.ink,");
    // No second answer to a press on top of the glass's: no scale of ours, no haptic. Said as a button, with our words.
    expect(button).not.toContain("PressScale");
    expect(button).not.toContain("haptics");
    expect(button).toContain("accessibilityLabel(label),");
    expect(button).toContain('accessibilityAddTraits(["isButton"]),');
  });

  test("iOS 26's bar glass draws a little lighter than a view's: a 4% white tint there, none on iOS 27 or elsewhere", () => {
    expect(BAR_GLASS_TINT_26).toBe("#ffffff0a");
    expect(Math.round((0x0a / 255) * 1000) / 10).toBe(3.9);
    expect(barGlassTint("ios", "26.5")).toBe(BAR_GLASS_TINT_26);
    expect(barGlassTint("ios", "26.0")).toBe(BAR_GLASS_TINT_26);
    expect(barGlassTint("ios", "27.2")).toBeUndefined();
    expect(barGlassTint("ios", "18.6")).toBeUndefined();
    expect(barGlassTint("android", 36)).toBeUndefined();
    // The small plate's glass is the bar buttons', tinted the same.
    const icon = src("ui/IconButton.tsx");
    expect(icon).toContain("const GLASS_TINT = barGlassTint(Platform.OS, Platform.Version);");
    expect(icon).toContain("<Glass liquid tint={GLASS_TINT} style={styles.smallGlass}>");
    expect(src("ui/Glass.tsx")).toContain("{...(tint ? { tintColor: tint } : {})}");
  });

  test("a sheet's bar and a floating plate draw that button; a small plate keeps the toolbar's 32 in its glass", () => {
    const icon = src("ui/IconButton.tsx");
    expect(icon).toContain("if ((bar || (plate && liquidHere)) && !small && !mark && drawsBarButton(icon)) {");
    expect(icon).toContain("return <BarButton icon={icon} label={label} onPress={onPress} disabled={disabled} />;");
    // A card's tool over a picture: the same glass answering the press alone (no scale), the bars' tint and weight.
    const small = icon.slice(icon.indexOf("if (plate && small && liquidHere) {"));
    expect(small).toContain("<Glass liquid tint={GLASS_TINT} style={styles.smallGlass}>");
    expect(small).toContain("color={colors.ink} weight={BAR_BUTTON.symbol.weight}");
    expect(small.slice(0, small.indexOf("</Pressable>"))).not.toContain("PressScale");
    const bar = src("ui/SheetBar.tsx");
    const ios = bar.slice(bar.lastIndexOf("\n  return (\n"));
    expect(ios).toMatch(/<IconButton\s+icon=\{icon\}\s+bar\s+label=/);
    expect(ios).not.toContain("plate");
    // The title's side balances the button's 44.
    expect(bar).toContain('side: { minWidth: BAR_BUTTON.size, alignItems: "flex-end" },');
  });

  test("every bar puts its close where the system does: at the sheet's top edge, or drawn up out of a padded body", () => {
    const bar = src("ui/SheetBar.tsx");
    expect(bar).toContain("edge: { paddingTop: SHEET_BAR.top, paddingHorizontal: SHEET_X },");
    expect(bar).toContain("insetEdge: { marginTop: SHEET_BAR.top - SHEET_TOP },");
    // A padded body brings `SHEET_TOP` above the bar: the inset bar's circle lands 16 under the sheet's edge too.
    expect(src("ui/Sheet.tsx")).toContain("const body = useSheetBody(header ? 8 : SHEET_TOP);");
    expect(src("ui/SheetScreen.tsx")).toContain("const body = useSheetBody();");
    // The zones sheet's header is such a body on both systems (on iOS it had no room over its bar).
    expect(src("features/me/AccountPage.tsx")).toContain("paddingTop: SHEET_TOP,");
    // Every task sheet's close goes through the bar: none draws a plate of its own.
    for (const file of [
      "features/new/NewScreen.tsx",
      "features/share/ShareScreen.tsx",
      "features/chat/CodeCard.tsx",
      "features/chat/ChartCard.tsx",
      "features/shared/PickerSheet.tsx",
      "features/right-hand/TeamCard.tsx",
      "features/files/ShareSheet.tsx",
      "features/new/parts.tsx",
      "features/me/AccountPage.tsx",
    ]) {
      expect({ file, own: /<IconButton[^>]*\bplate\b/.test(src(file)) }).toEqual({ file, own: false });
    }
  });
});
