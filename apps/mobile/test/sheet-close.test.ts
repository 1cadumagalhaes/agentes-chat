import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
// React Native as the tests run it (iOS), mocked before the rhythm loads.
import "./app-state";

const { BAR_BUTTON, barSymbolOf } = await import("../src/ui/bar-button");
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

  test("the drawn one is the system's own control: SwiftUI's round glass button at the bar's 44, the bar's symbol", () => {
    const button = src("ui/BarButton.tsx");
    // SwiftUI's symbol at the bar's configuration: the close's xmark medium, the back's chevron semibold.
    expect(button).toContain("const symbol = barSymbolOf(icon);");
    expect(button).toContain("font({ size: symbol.size, weight: symbol.weight }), mods.imageScale(symbol.scale)");
    // iOS 26: the system's glass button, round, its label sized so the button is the bar's 44 (the style keeps 7 around
    // it at the regular size); its content in the color the system gives a glass button's, as a bar's.
    expect(button).toContain("const GLASS_ROOM = 7;");
    expect(button).toContain("const LABEL = BAR_BUTTON.size - 2 * GLASS_ROOM;");
    expect(button).toContain('buttonStyle("glass"),');
    expect(button).toContain('buttonBorderShape("circle"),');
    expect(button).toContain('controlSize("regular"),');
    expect(button).toContain("frame({ width: LABEL, height: LABEL })");
    expect(button).toContain("{liquidHere ? (");
    // Before iOS 26 the symbol alone in the bar's tint (the native bars' `headerTintColor`), fading while pressed.
    expect(button).toContain('modifiers={[buttonStyle("plain"), mods.disabled(disabled), accessibilityLabel(label)]}');
    expect(button).toContain("foregroundStyle(colors.ink),");
    expect(src("ui/navigation.tsx")).toContain("headerTintColor: colors.ink,");
    expect(button).toContain("frame({ width: BAR_BUTTON.size, height: BAR_BUTTON.size }),");
    // No second answer to a press on top of the system's: no scale of ours, no haptic. Said with our words.
    expect(button).not.toContain("PressScale");
    expect(button).not.toContain("haptics");
    expect(button).toContain("accessibilityLabel(label),");
    expect(BAR_BUTTON.size - 2 * 7).toBe(30);
  });

  test("a sheet's bar and a floating plate draw that button; a small plate keeps the toolbar's 32 in its glass", () => {
    const icon = src("ui/IconButton.tsx");
    expect(icon).toContain("if ((bar || (plate && liquidHere)) && !small && !mark && drawsBarButton(icon)) {");
    expect(icon).toContain("return <BarButton icon={icon} label={label} onPress={onPress} disabled={disabled} />;");
    // A card's tool over a picture: the same glass answering the press alone (no scale), the bars' tint and weight.
    const small = icon.slice(icon.indexOf("if (plate && small && liquidHere) {"));
    expect(small).toContain("<Glass liquid style={styles.smallGlass}>");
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
