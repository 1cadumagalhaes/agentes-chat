import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bayerAt } from "@agenteschat/ui/sky/math";
import {
  BRAND_LOOK,
  CLOUD_COUNT,
  cloudCell,
  cloudsAt,
  EXIT,
  EXIT_TOTAL,
  enterOf,
  exitCell,
  exitClose,
  exitOpen,
  flyerFade,
  LAUNCH,
  landing,
  lookFrom,
  NATIVE_SKY,
  PUFFS,
  waitLine,
} from "../../src/features/launch/logic";

const source = (path: string) => readFileSync(join(import.meta.dir, "../..", path), "utf8");

describe("launch splash: the dive", () => {
  test("one line only once it's late: why it waits", () => {
    expect(waitLine(false, true)).toBeNull();
    expect(waitLine(true, false)).toBe("slow");
    expect(waitLine(true, true)).toBe("offline");
  });

  test("the native image is the sky's color alone, in step with the dive's first frame", () => {
    const config = source("app.config.ts");
    expect(config).toContain(`backgroundColor: "${NATIVE_SKY.light}",`);
    expect(config).toContain(
      `dark: { image: "./assets/images/splash-sky.png", backgroundColor: "${NATIVE_SKY.dark}" },`,
    );
    // No agent in it: the dive flies with the workspace's own, which the native image can't know.
    expect(config).not.toContain("splash-icon.png");
  });

  test("it flies with the right hand's look Conversas last showed, else the app's own agent", () => {
    expect(lookFrom(null)).toEqual(BRAND_LOOK);
    expect(lookFrom("not json")).toEqual(BRAND_LOOK);
    expect(lookFrom(JSON.stringify({ color: 3 }))).toEqual(BRAND_LOOK);
    expect(lookFrom(JSON.stringify({ color: "#7a3cff", eyes: "dots", accessory: "crown" }))).toEqual({
      color: "#7a3cff",
      eyes: "dots",
      accessory: "crown",
    });
    expect(lookFrom(JSON.stringify({ color: "teal", eyes: "happy", accessory: "none" }))).toEqual({
      color: "teal",
      eyes: "happy",
    });
    const splash = source("src/features/launch/LaunchSplash.tsx");
    expect(splash).toContain("const [look] = useState(launchLook);");
    // Its accessory flies with it, drawn by the shared engine in the face's own framed layout.
    expect(splash).toContain("if (accessory) drawAccessory(ctx, side, accessory, body, 0);");
    expect(splash).toContain("const box = framedLayout(FLYER, Boolean(accessory));");
    // The look is kept by the right hand's face on Conversas, and forgotten on sign-out with every stored value.
    const seat = source("src/features/launch/LaunchSeat.tsx");
    expect(seat).toContain("if (lookKey) rememberLaunchLook(JSON.parse(lookKey));");
    expect(source("src/lib/storage.ts")).toContain('launchLook: "launch-look",');
    expect(source("src/features/right-hand/Pin.tsx")).toContain(
      "<LaunchSeat agentId={row.with.id}>\n        <AgentFace agentId={row.with.id} size={FACE} mode={faceMode} />",
    );
  });

  test("the agent flies up into view while the sky's pixels come in, and may leave once it has arrived", () => {
    expect(enterOf(0)).toBe(0);
    expect(enterOf(LAUNCH.enter)).toBe(1);
    expect(enterOf(LAUNCH.enter / 2)).toBeGreaterThan(0.5);
    expect(LAUNCH.skyIn).toBeLessThan(LAUNCH.enter);
    expect(LAUNCH.min).toBeLessThan(LAUNCH.enter);
    const splash = source("src/features/launch/LaunchSplash.tsx");
    expect(splash).toContain("if (ready && arrived && !leaving) setLeaving(true);");
    // Nothing waits for the brand fonts: they are in the app's build.
    const root = source("app/_layout.tsx");
    expect(root).toContain("const ready = !session.pending && (!signedIn || !org.loading) && down === null;");
    expect(root).not.toContain("useAppFonts");
    // Light status bar text over the sky while it is up.
    expect(root).toContain('<StatusBar style={launching || scheme === "dark" ? "light" : "dark"} />');
  });

  test("the clouds come at the camera: farthest drawn first, growing as they near", () => {
    const at = (t: number) => {
      const cl = cloudsAt(t, 390, 844);
      expect(cl).toHaveLength(CLOUD_COUNT * 4);
      return Array.from({ length: CLOUD_COUNT }, (_, i) => cl.slice(i * 4, i * 4 + 4));
    };
    for (const t of [0, 0.3, 1.1, 2.7, 9.4]) {
      const clouds = at(t);
      // Farthest first: their pixels only grow down the list.
      for (let i = 1; i < clouds.length; i++)
        expect(clouds[i]?.[2] as number).toBeGreaterThanOrEqual(clouds[i - 1]?.[2] as number);
      for (const cloud of clouds) {
        expect(cloud[2] as number).toBeGreaterThan(0);
        expect(cloud[3] as number).toBeGreaterThanOrEqual(0);
        expect(cloud[3] as number).toBeLessThanOrEqual(1);
      }
    }
    // The nearest has pixels far bigger than the farthest's.
    const now = at(1);
    expect(now[CLOUD_COUNT - 1]?.[2] as number).toBeGreaterThan((now[0]?.[2] as number) * 4);
  });

  test("a cloud is the same puffs in the shader as here, its underside every other pixel", () => {
    expect(cloudCell(0, 0)).toBe(1);
    expect(cloudCell(0, 2)).toBe(2);
    expect(cloudCell(20, 0)).toBe(0);
    const shader = source("src/features/launch/dive-shader.ts");
    const f = (n: number) => (Number.isInteger(n) ? `${n}.0` : `${n}`);
    for (const [x, y, r] of PUFFS) expect(shader).toContain(`inPuff(gx, gy, ${f(x)}, ${f(y)}, ${f(r)})`);
  });

  test("leaving, the last cloud closes from the edges, then opens on the app from the middle", () => {
    expect(exitClose(0)).toBe(0);
    expect(exitClose(EXIT.close)).toBe(1);
    expect(exitOpen(EXIT.openAt)).toBe(0);
    expect(exitOpen(EXIT_TOTAL)).toBe(1);
    expect(EXIT.openAt).toBeGreaterThanOrEqual(EXIT.close);
    const cells = (close: number, open: number, d: number) =>
      Array.from({ length: 16 }, (_, i) => exitCell(d, bayerAt(i % 4, i >> 2), close, open));
    const count = (list: string[], kind: string) => list.filter((c) => c === kind).length;
    // Not leaving: all sky. Half closed: the edges first.
    expect(count(cells(0, 0, 1), "sky")).toBe(16);
    expect(count(cells(0.5, 0, 1), "cloud")).toBeGreaterThan(count(cells(0.5, 0, 0.1), "cloud"));
    // Closed: all cloud. Opening: the middle first. Open: all app, to the corners.
    expect(count(cells(1, 0, 0.5), "cloud")).toBe(16);
    expect(count(cells(1, 0.3, 0.1), "app")).toBeGreaterThan(count(cells(1, 0.3, 0.9), "app"));
    expect(count(cells(1, 1, 1), "app")).toBe(16);
  });

  test("the agent glides down to its face and gives way to it there before the cloud is all open", () => {
    expect(landing(0)).toBe(0);
    expect(landing(EXIT.landAt)).toBe(0);
    expect(landing(EXIT.landAt + EXIT.land)).toBeCloseTo(1, 6);
    expect(EXIT.landAt + EXIT.land).toBeLessThanOrEqual(EXIT_TOTAL);
    expect(flyerFade(EXIT.landAt + EXIT.land - EXIT.fade)).toBeCloseTo(1, 6);
    expect(flyerFade(EXIT.landAt + EXIT.land)).toBeCloseTo(0, 6);
    const splash = source("src/features/launch/LaunchSplash.tsx");
    // The face waits hidden while it lands, then takes over as it fades; measured again as the splash leaves.
    expect(splash).toContain("if (measureSeat()) {");
    expect(splash).toContain("withDelay(landed, withTiming(1, { duration: EXIT.fade * 1000 }))");
    // With no face to land on it flies on through the cloud.
    expect(splash).toContain("y -= height * 0.55 * k;");
    const seat = source("src/features/launch/LaunchSeat.tsx");
    expect(seat).toContain("const shown = useAnimatedStyle(() => ({ opacity: seatShown.get() }));");
    expect(seat).toContain("if (launched) return;");
  });

  test("the exit runs on one clock on the UI thread; the app in view from its start; reduced motion fades", () => {
    const splash = source("src/features/launch/LaunchSplash.tsx");
    expect(splash).toContain(
      "exit.set(withTiming(EXIT_TOTAL, { duration: EXIT_TOTAL * 1000, easing: Easing.linear }, end));",
    );
    // Back on the JS thread only through a function of that thread (never one made on the UI thread).
    expect(splash).toContain("if (finished) scheduleOnRN(finish);");
    expect(splash).not.toContain("scheduleOnRN(() =>");
    const exit = splash.slice(splash.indexOf("if (!leaving) return;"));
    expect(exit.indexOf("markRevealed();")).toBeLessThan(exit.indexOf("if (reduced || !effect) {"));
    expect(splash).toContain("shown.set(withTiming(0, { duration: LAUNCH.reducedExit * 1000 }, end));");
    // Touches reach the app as soon as it leaves.
    expect(splash).toContain('pointerEvents={leaving ? "none" : "auto"}');
    expect(source("src/features/launch/launched.ts")).toMatch(
      /markRevealed\(\): void \{\s*if \(revealed\) return;[^}]*markInView\(\);/,
    );
    // The app grows into place under the cloud, around the whole navigator.
    expect(source("app/_layout.tsx")).toContain("style={[{ flex: 1 }, settleStyle]}");
    // Conversas is in place under the splash: nothing arrives over it; the right hand still wakes once in view.
    expect(source("src/features/chats/ChatsScreen.tsx")).not.toContain("<Arrive");
    expect(source("src/features/chats/HomeEntrance.tsx")).toContain("const inView = useRevealed();");
  });

  test("without the shader the splash is the sky's flat color and leaves with the fade", () => {
    const shader = source("src/features/launch/dive-shader.ts");
    expect(shader).toContain("effect = Skia.RuntimeEffect.Make(SOURCE);");
    expect(shader).toContain("effect = null;");
    expect(source("src/features/launch/LaunchSplash.tsx")).toContain("<Fill color={flat} />");
  });
});
