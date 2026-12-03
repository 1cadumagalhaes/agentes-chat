import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dockGroundTop } from "../../src/features/chat/dock-height";

const src = (path: string) => readFileSync(join(import.meta.dir, "../../src", path), "utf8");

/** A one-line field (48) under the box's 6, over the home indicator's 34: the dock with nothing over the field. */
const BOX = { top: 6, line: 48, pad: 34 };
const ground = (box: number, row: number) => dockGroundTop(box, row, BOX.pad, BOX.top, BOX.line);

describe("the message field is the system's Liquid Glass on iOS 26 and later", () => {
  test("where the system has the glass, in a phone's window: wide windows, older iOS and Android keep their field", () => {
    const composer = src("ui/Composer.tsx");
    expect(composer).toContain("const LIQUID = liquidHere;");
    expect(composer).toMatch(
      /export function useFieldGlass\(\): boolean \{\s*const wide = useWide\(\);\s*return LIQUID && !wide;/,
    );
    // The field, the voice take's row and the dock read it once each; the "+" is told by the field.
    expect(composer).toContain("const glass = useFieldGlass();");
    expect(src("features/voice/useVoiceComposer.tsx")).toContain("const glass = useFieldGlass();");
    expect(src("features/chat/screen/ChatDock.tsx")).toContain("const glass = useFieldGlass();");
    expect(src("features/chat/screen/parts.tsx")).toContain("const glass = useFieldGlass();");
  });

  test("the field, the '+', a voice take's bar and the formatting bar stand on the glass there, and nowhere else", () => {
    const composer = src("ui/Composer.tsx");
    // One glass for them all: the system's (`Glass liquid`), its own press off (the "+" keeps the kit's), as round as
    // what it is under, and nothing at all off the glass.
    const glass = composer.slice(composer.indexOf("function FieldGlass("), composer.indexOf("const DRAFTS = new Map"));
    expect(glass).toContain("if (!on) return null;");
    expect(glass).toMatch(/<Glass\s+liquid\s+interactive=\{false\}/);
    // Not clipped to its box: the glass's own shadow sets it off a plain page.
    expect(glass).toContain('{ borderRadius: radius, overflow: "visible", pointerEvents: "none" }');
    expect(composer.match(/<FieldGlass on=\{glass\} radius=\{FIELD \/ 2\} \/>/g)).toHaveLength(3);
    expect(composer).toContain("<FieldGlass on={glass} radius={(SEND + 8) / 2} />");
    // On the glass the field has no surface of its own; Android's tonal fill and the raised capsule stay elsewhere.
    expect(composer).toMatch(
      /ANDROID\s+\? \{ backgroundColor: colors\.chrome \}\s+: glass\s+\? GLASS_SURFACE\s+: \{ backgroundColor: colors\.raised, boxShadow: FIELD_SHADOW\(colors\.separator\) \};/,
    );
    expect(composer).toContain("const GLASS_SURFACE: ViewStyle = {};");
    expect(composer).toMatch(
      /glass \? null : \{ backgroundColor: colors\.raised, boxShadow: `\$\{shadows\.e1\}, \$\{shadows\.top\}` \},/,
    );
  });

  test("on the glass the quiet buttons are plain glyphs, and send and stop the one filled circle", () => {
    const composer = src("ui/Composer.tsx");
    const voice = src("features/voice/useVoiceComposer.tsx");
    expect(composer).toContain(
      'export const quietFill = (colors: AppColors, glass: boolean): string => (glass ? "transparent" : colors.chip);',
    );
    expect(composer).toContain("style={[styles.media, { backgroundColor: quietFill(colors, glass) }]}");
    expect(voice).toContain('{ backgroundColor: phase === "hold" ? c.ink : quietFill(c, glass) }');
    // Send and stop: in ink on every system.
    expect(composer.match(/style=\{\[styles\.send, \{ backgroundColor: colors\.ink \}/g)).toHaveLength(2);
    // Each keeps its finger's target and its label.
    const media = composer.slice(composer.indexOf("{mediaButton ? ("), composer.indexOf("{button ? ("));
    expect(media).toContain("hitSlop={INSET}");
    expect(media).toContain("accessibilityLabel={mediaButton.label}");
    expect(voice).toContain("hitSlop={MIC_SLOP}");
    expect(voice).toContain('accessibilityLabel={t("voice.holdToRecord")}');
  });

  test("a take held on the glass has no surface: the field's words go out of sight under it and its wave fades out", () => {
    const composer = src("ui/Composer.tsx");
    const voice = src("features/voice/useVoiceComposer.tsx");
    expect(composer).toContain("ANDROID ? colors.chrome : glass ? null : colors.raised;");
    expect(voice).toContain("const surface = takeSurface(c, glass);");
    expect(composer).toContain("const veiled = holding && glass;");
    for (const part of [
      "<View style={[styles.attachRow, veiled && styles.veiled]}>",
      "<View style={[styles.inputBox, veiled && styles.veiled]}>",
      "style={[styles.sendBox, veiled && styles.veiled]}",
      "veiled={veiled}",
    ])
      expect(composer).toContain(part);
    expect(composer).toContain("veiled: { opacity: 0 },");
    // No color to fade into: the wave itself fades along its left end.
    const bars = src("features/voice/VoiceBars.tsx");
    expect(bars).toContain("fade === null ? (");
    expect(bars).toContain('const CLEAR_TO_WHOLE = ["rgba(0,0,0,0)", "rgba(0,0,0,1)"];');
  });

  test("the way back to the latest messages is a glass circle over the conversation there too", () => {
    const parts = src("features/chat/screen/parts.tsx");
    expect(parts).toMatch(
      /glass \? null : \{ backgroundColor: colors\.raised, boxShadow: `\$\{shadows\.e2\}, \$\{shadows\.top\}` \},/,
    );
    expect(parts).toMatch(/<Glass liquid interactive=\{false\} style=\{styles\.jumpGlass\}>\s*\{glyph\}\s*<\/Glass>/);
  });
});

describe("the conversation passes under the glass", () => {
  test("nothing over the field: the box's ground fades in down the field's last line", () => {
    // 6 + 48 + 34: from the box's top, the field's top; solid at its bottom, over the home indicator.
    expect(ground(88, 48)).toBe(6);
    // A field of three lines (92): its last line, the rows passing behind its first lines.
    expect(ground(132, 92)).toBe(50);
    // Files over the words (a taller field) count as the field.
    expect(ground(150, 110)).toBe(68);
  });

  test("a line, a bar or a banner over the field, or no field measured yet: the ground from the box's top", () => {
    // Someone typing (20) over a one-line field.
    expect(ground(108, 48)).toBe(0);
    // The reply bar (38) over a two-line field.
    expect(ground(150, 72)).toBe(0);
    expect(ground(88, 0)).toBe(0);
  });

  test("the dock lays its ground from the field on the glass only, and the list's end room stays the dock's height", () => {
    const dock = src("features/chat/screen/ChatDock.tsx");
    expect(dock).toContain(
      "() => (glass && field ? dockGroundTop(boxHeight.get(), field.get(), bottomPad, BOX_TOP, COMPOSER_FIELD) : 0),",
    );
    expect(dock).toContain("field={fieldShown ? fieldRow : null}");
    expect(dock).toContain("onFieldHeight={onFieldHeight}");
    expect(dock).toContain(
      "const fieldShown = !org?.deletion && member && !(dmAgent && !canTalk(dmAgent)) && channel?.can?.post !== false;",
    );
    // The page's fade and the background's own both start where the box says.
    expect(dock).toContain('<Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, ground]}>');
    expect(dock).toContain("from={from}");
    expect(dock).toContain("const length = now > 0 ? COMPOSER_FIELD : DOCK_FADE;");
    expect(dock).toContain("fade={fade}");
    expect(src("ui/Composer.tsx")).toContain(
      "onLayout={onFieldHeight ? (e) => onFieldHeight(e.nativeEvent.layout.height) : undefined}",
    );
    // The list still ends where the box starts: nothing about following the end, the place or the keyboard changes.
    const screen = readFileSync(join(import.meta.dir, "../../src/features/chat/ChatScreen.tsx"), "utf8");
    expect(screen).toContain("useListEnd({ keyboard: keyboardAt, box: boxHeight, lift, freeze })");
    expect(src("features/chat/screen/ChatList.tsx")).toContain("contentInsetEndAdjustment={listEnd}");
  });
});
