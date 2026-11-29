import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LAUNCH, LOGO, waitLine } from "../../src/features/launch/logic";

const source = (path: string) => readFileSync(join(import.meta.dir, "../..", path), "utf8");

describe("launch splash", () => {
  test("starts on the native image: the app's agent (its body 400 of 512 px at 120 pt) on the app's background", () => {
    expect(LOGO).toBeCloseTo(93.75, 5);
    const config = source("app.config.ts");
    expect(config).toContain('image: "./assets/images/splash-icon.png",');
    expect(config).toContain('backgroundColor: "#ffffff",');
    expect(config).toContain('dark: { image: "./assets/images/splash-icon.png", backgroundColor: "#0f0f0e" },');
    // Its twin: the same agent, still, where the image draws it.
    const splash = source("src/features/launch/LaunchSplash.tsx");
    expect(splash).toContain(
      "drawAgent(asCtx(rec), PAD, PAD, LOGO, { color: LOGO_LOOK.color, eyes: LOGO_LOOK.eyes, pose });",
    );
    expect(splash).toContain("style={[styles.mark, { left: width / 2 - BOX / 2, top: height / 2 - BOX / 2 }, mark]}");
  });

  test("one line only once it's late: why it waits", () => {
    expect(waitLine(false, true)).toBeNull();
    expect(waitLine(true, false)).toBe("slow");
    expect(waitLine(true, true)).toBe("offline");
  });

  test("it leaves the moment the app is ready, with a short fade; the app in view from its first frame", () => {
    expect(LAUNCH.exit).toBeLessThanOrEqual(0.25);
    const splash = source("src/features/launch/LaunchSplash.tsx");
    expect(splash).toContain("if (ready && !leaving) setLeaving(true);");
    const exit = splash.slice(splash.indexOf("if (!leaving) return;"));
    expect(exit.indexOf("markRevealed();")).toBeLessThan(exit.indexOf("shown.set(withTiming(0"));
    expect(splash).toContain("shown.set(withTiming(0, { duration: LAUNCH.exit * 1000 }, end));");
    // Back on the JS thread only through a function of that thread (never one made on the UI thread).
    expect(splash).toContain("if (finished) scheduleOnRN(finish);");
    expect(splash).not.toContain("scheduleOnRN(() =>");
    // Touches reach the app as soon as it leaves.
    expect(splash).toContain('pointerEvents={leaving ? "none" : "auto"}');
    expect(source("src/features/launch/launched.ts")).toMatch(
      /markRevealed\(\): void \{\s*if \(revealed\) return;[^}]*markInView\(\);/,
    );
    // Nothing waits for the brand fonts: they are in the app's build.
    const root = source("app/_layout.tsx");
    expect(root).toContain("const ready = !session.pending && (!signedIn || !org.loading) && down === null;");
    expect(root).not.toContain("useAppFonts");
    // Conversas is in place under the splash: nothing arrives over it; the right hand still wakes once in view.
    expect(source("src/features/chats/ChatsScreen.tsx")).not.toContain("<Arrive");
    expect(source("src/features/chats/HomeEntrance.tsx")).toContain("const inView = useRevealed();");
  });

  test("waiting on the person the agent goes up and the panel comes in; nothing happening, its eyes close", () => {
    const splash = source("src/features/launch/LaunchSplash.tsx");
    expect(splash).toContain("const asking = Boolean(waiting) && !leaving;");
    expect(splash).toContain("const face = eyesClosed || (late && offline) ? faces.closed : faces.still;");
    expect(splash).toContain('pointerEvents={asking ? "auto" : "none"}');
  });
});
