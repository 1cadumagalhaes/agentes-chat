import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chatScreenSource } from "./chat-screen-source";

const src = (path: string) => readFileSync(join(import.meta.dir, "../../src", path), "utf8");

test("the '+' in a circle beside the capsule, the quiet buttons inside it on the neutral fill, send in ink", () => {
  const composer = src("ui/Composer.tsx");
  // The "+" beside the field in its row, a circle of the capsule's height on the same raised surface.
  const row = composer.slice(composer.indexOf("<View style={styles.row}>"), composer.indexOf("styles.field,"));
  expect(row).toContain('{onPlus ? <PlusButton label={t("mobile.a11y.attach")} onPress={onPlus} /> : null}');
  const field = composer.slice(composer.indexOf("styles.field,"), composer.indexOf("<View style={styles.inputBox}>"));
  expect(field).not.toContain("PlusButton");
  expect(field).toContain("paddingLeft: 16,");
  expect(composer).toContain("plus: { width: FIELD, height: FIELD, borderRadius: FIELD / 2 },");
  expect(composer).toContain(
    "style={[styles.plus, { backgroundColor: colors.raised, boxShadow: FIELD_SHADOW(colors.separator) }]}",
  );
  // The quiet buttons inside the capsule: the send button's size, the neutral fill.
  expect(composer).toContain("style={[styles.media, { backgroundColor: colors.chip }]}");
  expect(src("features/voice/useVoiceComposer.tsx")).toContain(
    'style={[styles.button, { backgroundColor: phase === "hold" ? c.ink : c.chip }, micStyle]}',
  );
  // A raised capsule whose edge reads on any ground (the system's separator), as a take's bar; no glass.
  expect(composer.match(/boxShadow: FIELD_SHADOW\(colors\.separator\)/g)).toHaveLength(3);
  expect(composer).not.toContain("<Glass");
});

test("the capsule sits 16 from the screen's sides, and what lines up with it follows", () => {
  const chat = chatScreenSource();
  expect(chat).toContain("const DOCK_SIDE = 16;");
  expect(chat).toContain("composer: { paddingHorizontal: DOCK_SIDE, paddingTop: 6 },");
  expect(chat).toContain("float: { paddingHorizontal: DOCK_SIDE },");
  // The way back to the latest messages, centered over the capsule's last button.
  expect(chat).toContain('jumpAt: { alignSelf: "flex-end", marginRight: DOCK_SIDE + 4, marginBottom: 10 },');
});
