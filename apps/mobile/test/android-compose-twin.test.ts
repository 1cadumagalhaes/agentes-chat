import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { appColors } from "../src/ui/palette";

const read = (path: string) => readFileSync(join(import.meta.dir, "..", path), "utf8");
/** A piece of a file, from where `start` is to where `end` is after it. */
const between = (source: string, start: string, end: string) => {
  const from = source.indexOf(start);
  expect(from).toBeGreaterThan(-1);
  const to = source.indexOf(end, from + start.length);
  expect(to).toBeGreaterThan(from);
  return source.slice(from, to);
};
const count = (source: string, pattern: RegExp) => source.match(pattern)?.length ?? 0;

describe("the kit's controls twin: the app's Material 3 restyle beside Compose's own (measuring builds)", () => {
  const page = read("app/preview/kit/controls.tsx");
  const entry = between(page, "export default function PreviewKitControls()", "\n}\n");
  const kit = between(page, "function KitControls()", "\nconst styles = StyleSheet.create(");
  const roles = between(page, "function m3Roles(", "\n}\n");
  const host = between(page, "function M3Host(", "\n}\n");
  const words = between(page, "const VIEWS = [", "\ntype RowKey");
  const twin = between(page, "function ControlsTwin(", "\nconst twinStyles = StyleSheet.create(");
  const twinStyles = between(page, "const twinStyles = StyleSheet.create(", "\n});");
  const compose = twin.slice(twin.indexOf("if (!compose || !mod) return null;"));

  test("a look only on Android, from the link; any other link, and every one on iOS, keeps the kit's page", () => {
    expect(entry).toContain(
      'const twin: Look | null = Platform.OS === "android" && (look === "rn" || look === "compose") ? look : null;',
    );
    expect(entry).toContain("if (!twin) return <KitControls />;");
    expect(entry).toContain("<ControlsTwin look={twin} />");
    // The page as it was: its grouped bar with two buttons, its rows and controls, and the toast its tour shows.
    expect(kit).toContain('useTour([{ name: "controls-toast", ms: 2200, run: () => toast(');
    expect(kit).toContain("grouped\n        actions={[");
    expect(kit).toContain(
      '<ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.body}>',
    );
  });

  test("Compose's views load only on Android, and each group of them sits in one Host of the app's colors", () => {
    expect(page).toContain(
      'Platform.OS === "android" ? (require("@expo/ui/jetpack-compose") as typeof import("@expo/ui/jetpack-compose")) : null;',
    );
    expect(page).toMatch(
      /const mod =\n {2}Platform\.OS === "android"\n {4}\? \(require\("@expo\/ui\/jetpack-compose\/modifiers"\)/,
    );
    // Only types come from Expo UI at the top: iOS never evaluates the Compose module.
    expect(page).not.toMatch(/^import (?!type )[^;]*from "@expo\/ui/m);
    // One Host in the file, in the app's scheme, a fixed seed (so no role comes from the wallpaper) and the app's roles.
    expect(count(page, /<Host\b/g)).toBe(1);
    expect(host).toContain(
      "<Host colorScheme={scheme} seedColor={M3_SEED} colorOverrides={roles} matchContents={matchContents} style={style}>",
    );
    expect(host).toContain(
      "const roles = useMemo(() => m3Roles(colors, scheme) as unknown as Partial<MaterialColors>,",
    );
    expect(page).toContain(`const M3_SEED = "${appColors("light", "android").agent}";`);
    // The choice, the search bar, the chips, the switch rows, the snackbar and the FAB: a Host each, none per row.
    expect(count(compose, /<M3Host\b/g)).toBe(6);
  });

  test("the roles the controls read are the app's colors, and the snackbar's are the React Native snackbar's", () => {
    for (const [role, color] of [
      ["primary", "colors.ink"],
      ["onPrimary", "colors.bg"],
      ["primaryContainer", "colors.ink"],
      ["onPrimaryContainer", "colors.bg"],
      ["secondaryContainer", "colors.tonal"],
      ["onSecondaryContainer", "colors.ink"],
      ["surface", "colors.bg"],
      ["onSurface", "colors.ink"],
      ["onSurfaceVariant", "colors.muted"],
      ["surfaceTint", '"transparent"'],
      ["surfaceContainerHigh", "colors.tonal"],
      ["surfaceContainerHighest", "colors.tonal"],
      ["outline", "colors.lineStrong"],
      ["outlineVariant", "colors.separator"],
      ["error", "colors.danger"],
      ["onError", "colors.bg"],
      ["inverseSurface", 'scheme === "dark" ? colors.ink : colors.ink2'],
      ["inverseOnSurface", "colors.bg"],
      ["inversePrimary", 'scheme === "dark" ? otherAgent : colors.agent2'],
    ] as const) {
      expect({ role, set: roles.includes(`\n    ${role}: ${color},\n`) }).toEqual({ role, set: true });
    }
    // On dark's light snackbar, the light theme's own accent, with the workspace's accent on it, as the toast's.
    expect(roles).toContain('const other: Scheme = scheme === "dark" ? "light" : "dark";');
    expect(roles).toContain('const otherAgent = withAccent(appColors(other, "android"), other, skyAccent()).agent;');
    const snackbar = between(read("src/ui/Toast.tsx"), "function useSnackbarColors()", "\n}\n");
    expect(snackbar).toContain('surface: scheme === "dark" ? colors.ink : colors.ink2,');
    expect(snackbar).toContain('action: scheme === "dark" ? inside.agent : colors.agent2,');
    // What those are in the pictures.
    const light = appColors("light", "android");
    const dark = appColors("dark", "android");
    expect([light.ink, light.bg, light.tonal, light.ink2, light.agent2]).toEqual([
      "#000000",
      "#ffffff",
      "rgba(120, 120, 128, 0.14)",
      "#1c1c1e",
      "#3d8bff",
    ]);
    expect([dark.ink, dark.bg, dark.tonal, light.agent]).toEqual([
      "#efefec",
      "#0f0f0e",
      "rgba(127, 127, 127, 0.24)",
      "#0063d1",
    ]);
  });

  test("Compose's text in a slot sets its own Material type style (it takes none from its control)", () => {
    const labels = count(compose, /<Label\b/g);
    expect(labels).toBeGreaterThan(0);
    expect(count(compose, /<Label style=\{\{ typography: "(labelLarge|bodyLarge)" \}\}>/g)).toBe(labels);
    expect(compose).toContain("Text: Label,");
  });

  test("both looks walk the same tour and keep the same places", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the page's source
    const look = "${look}";
    for (const step of ["rest", "snackbar", "changed"]) expect(twin).toContain(`name: \`${look}-${step}\`,`);
    expect(twin).toContain('{ name: "done", ms: 0 },');
    // The first picture once the Hosts' sizes have reached React Native.
    expect(twin).toContain("    2500,\n  );");
    // The FAB 16 over the system's navigation, the snackbar 12 over the FAB in both looks.
    expect(twin).toContain("const foot = FAB_MARGIN + insets.bottom;");
    expect(twin).toContain('useToastAnchor(look === "rn" ? { height: foot + FAB_SIZE } : null);');
    expect(twin).toContain("{ paddingBottom: foot + FAB_SIZE }");
    expect(twin).toContain("<M3Host matchContents style={[twinStyles.fab, { bottom: foot }]}>");
    expect(twinStyles).toContain('fab: { position: "absolute", right: FAB_MARGIN },');
    // The Compose chips are spaced as `Filters` spaces the app's: the 32 chips with 4 under them.
    expect(read("src/ui/Filters.tsx")).toContain("marginTop: -SLOP, marginBottom: 4 - SLOP");
    expect(page).toContain("const CHIP_SLOP = (TOUCH - TOOL_H) / 2;");
    expect(twinStyles).toContain(
      'chips: { alignSelf: "stretch", marginTop: -CHIP_SLOP, marginBottom: 4 - CHIP_SLOP },',
    );
  });

  test("every word on the twin is a stand-in the kit already shows", () => {
    const shown = [
      ...`${words}${twin}${entry}`.matchAll(
        /(?:label|title|message|actionLabel|placeholder|contentDescription)(?:=|: )"([^"]+)"/g,
      ),
      ...twin.matchAll(/<Label style=\{\{ typography: "\w+" \}\}>([^<{]+)<\/Label>/g),
    ].map((m) => m[1] ?? "");
    expect(shown.length).toBeGreaterThan(10);
    const kitWords = `${read("app/preview/kit/index.tsx")}${kit}`;
    for (const word of shown) expect({ word, inKit: kitWords.includes(word) }).toEqual({ word, inKit: true });
  });
});
