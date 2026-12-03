import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PEEK_AT, PEEK_RISE, PEEK_SIZE } from "../../src/features/chat/peek";
import {
  TEAM_PEEK_MAX,
  TEAM_PEEK_STEP,
  teamFacePose,
  teamPeekers,
  teamPeekFloor,
  teamRow,
} from "../../src/features/chats/team-peek";
import { alongInAccessory } from "../../src/features/work-along/logic";
import { TOOLBAR_ITEMS, TOOLBAR_TOP, toolbarTop } from "../../src/ui/toolbar-glass";

const src = (file: string) => readFileSync(join(import.meta.dir, "../../src", file), "utf8");
const app = (file: string) => readFileSync(join(import.meta.dir, "../..", file), "utf8");

const dm = (id: string, type = "agent") => ({ kind: "dm", with: { type, id } });
const channel = { kind: "channel" };

describe("who peeks at the end of Conversas", () => {
  test("the right hand first, then the agents of the latest conversations, each once", () => {
    const rows = [dm("ada"), channel, dm("ana", "person"), dm("bia"), dm("ada"), dm("cris")];
    expect(teamPeekers("rh", rows, new Set())).toEqual(["rh", "ada", "bia", "cris"]);
  });

  test("never a hidden agent, at most five, nobody without agents", () => {
    const rows = ["a", "b", "c", "d", "e", "f", "g"].map((id) => dm(id));
    expect(teamPeekers(null, rows, new Set(["b"]))).toEqual(["a", "c", "d", "e", "f"]);
    expect(teamPeekers(null, rows, new Set())).toHaveLength(TEAM_PEEK_MAX);
    expect(teamPeekers(null, [channel, dm("ana", "person")], new Set())).toEqual([]);
  });
});

describe("the row", () => {
  test("the first face in the middle, the next ones out from it, the left side first", () => {
    expect(teamRow(["rh", "a", "b", "c", "d"])).toEqual([
      { id: "c", rank: 2 },
      { id: "a", rank: 1 },
      { id: "rh", rank: 0 },
      { id: "b", rank: 1 },
      { id: "d", rank: 2 },
    ]);
    expect(teamRow(["rh", "a", "b", "c"]).map((f) => f.id)).toEqual(["b", "rh", "a", "c"]);
    expect(teamRow(["rh"])).toEqual([{ id: "rh", rank: 0 }]);
    expect(teamRow([])).toEqual([]);
  });
});

describe("where each face stands", () => {
  const down = PEEK_SIZE;
  const up = PEEK_SIZE - PEEK_RISE;

  test("out of sight at rest; the middle starts first, each step out later", () => {
    expect(teamFacePose(0, 0, 2, false)).toEqual({ y: down, opacity: 0 });
    expect(teamFacePose(TEAM_PEEK_STEP, 0, 2, false).y).toBeLessThan(down);
    expect(teamFacePose(TEAM_PEEK_STEP, 1, 2, false).y).toBe(down);
  });

  test("the outermost arrives exactly as the pull reaches the tap's line, whatever the row's size", () => {
    for (const last of [0, 1, 2]) {
      expect(teamFacePose(PEEK_AT, last, last, false).y).toBe(up);
      expect(teamFacePose(PEEK_AT - 1, last, last, false).y).toBeGreaterThan(up);
    }
    // Past the line it stays up.
    expect(teamFacePose(PEEK_AT + 40, 2, 2, false)).toEqual({ y: up, opacity: 1 });
  });

  test("reduced motion: none moves, each only fades in where it arrives", () => {
    expect(teamFacePose(0, 0, 2, true)).toEqual({ y: up, opacity: 0 });
    expect(teamFacePose(PEEK_AT, 2, 2, true)).toEqual({ y: up, opacity: 1 });
  });
});

describe("where the row stands at the foot", () => {
  /** An iPhone's bottom safe area under the toolbar (the iPhone 17's): the home indicator's room, nothing more. */
  const INDICATOR = 34;
  /** Where a face shows, over the screen's bottom edge, for a pull: from the box's bottom edge up to the face's top. */
  const shown = (floor: number, pull: number, rank: number) => ({
    from: floor,
    to: floor + PEEK_SIZE - teamFacePose(pull, rank, 2, false).y,
  });

  test("inside a tab, on the tab bar's top, where the tab's bottom safe area ends; over the work-along strip", () => {
    expect(teamPeekFloor(83, 0, false)).toBe(83);
    expect(teamPeekFloor(83, 48, false)).toBe(131);
  });

  test("on the iPhone's bottom toolbar, on the top of its glass, which the root's safe area doesn't hold", () => {
    // The glass items in the Simulator's pictures (iOS 26.5 and 27.2): 48 tall, their top 42 over the inset.
    expect(TOOLBAR_ITEMS).toBe(48);
    expect(TOOLBAR_TOP).toBe(42);
    const floor = teamPeekFloor(INDICATOR, 0, true);
    expect(floor).toBe(toolbarTop(INDICATOR));
    expect(floor).toBe(76);
    // At the safe area's edge the faces stood inside the glass's band, seen through the field and cut by the button.
    const glass = { from: toolbarTop(INDICATOR) - TOOLBAR_ITEMS, to: toolbarTop(INDICATOR) };
    const before = shown(INDICATOR, PEEK_AT, 0);
    expect(before.from).toBeGreaterThan(glass.from);
    expect(before.to).toBeLessThan(glass.to);
    // Now every face, at every pull, shows only over the glass's top: whole, and none of it under the glass.
    for (let pull = 0; pull <= PEEK_AT + 40; pull += 4)
      for (const rank of [0, 1, 2]) expect(shown(floor, pull, rank).from).toBeGreaterThanOrEqual(glass.to);
    expect(shown(floor, PEEK_AT, 2)).toEqual({ from: glass.to, to: glass.to + PEEK_RISE });
  });

  test("nothing else stands over the toolbar while the team peeks: a work line's capsule keeps the peek off", () => {
    // The toolbar's iPhone has Liquid Glass (iOS 26 on), where a work line goes in the tab bar's accessory or in a
    // capsule over the toolbar; Chats has no peek while one goes along.
    expect(alongInAccessory("ios", "26.5")).toBe(true);
    expect(alongInAccessory("ios", "27.2")).toBe(true);
    expect(src("features/chats/ChatsScreen.tsx")).toContain(
      "PEEK && !(ACCESSORY && along) && !list.loading && !failed",
    );
  });
});

describe("the wiring", () => {
  const home = src("features/chats/ChatsScreen.tsx");
  const peek = src("features/chats/TeamPeek.tsx");
  const math = src("features/chats/team-peek.ts");

  test("iOS only, never under the work-along accessory, and no archived link left at the list's end", () => {
    expect(home).toContain('const PEEK = Platform.OS === "ios";');
    expect(home).toContain("PEEK && !(ACCESSORY && along) && !list.loading && !failed");
    expect(home).toContain("pastEnd: (scroll) => <TeamPeek scroll={scroll} agents={peekers} />");
    expect(home).not.toContain("archivedCount");
  });

  test("the conversation's pull and tap, transform and opacity only, still faces taking no touch", () => {
    expect(peek).toContain("const pull = usePullPastEnd(scroll, row.length > 0);");
    expect(peek).toContain("const next = armedAfter(was, now);");
    expect(peek).toContain("if (next) scheduleOnRN(tap);");
    expect(peek).not.toMatch(/withSpring|withTiming|entering=|layout=|useState/);
    expect(peek).toContain("return { opacity: pose.opacity, transform: [{ translateY: pose.y }] };");
    expect(peek).toContain('<AgentFace agentId={agentId} size={PEEK_SIZE} live={false} framed={false} gaze="up" />');
    expect(peek).toContain('pointerEvents="none"');
    expect(peek).toContain('overflow: "hidden",');
    // The box stands on what stands at the foot: the tab bar (where a tab's bottom safe area ends, so nothing is added
    // for it) with the strip on it, or the iPhone's toolbar, known by its search's slot, as the fade under it is.
    expect(peek).toContain("const toolbar = useContext(SearchSlot) !== null;");
    expect(peek).toContain("bottom: teamPeekFloor(safe.bottom, foot?.height ?? 0, toolbar)");
    expect(src("ui/LargeTitleScreen.tsx")).toContain(
      "{slot ? <ToolbarFade color={grouped ? colors.grouped : colors.bg} /> : null}",
    );
    expect(math.match(/"worklet";/g)?.length).toBe(1);
  });

  test("the preview pictures it under the toolbar: Chats held past its end, the whole team up", () => {
    const tabs = app("app/preview/(dock)/(tabs)/_layout.tsx");
    const walk = tabs.slice(tabs.indexOf("  peek: ["), tabs.indexOf("  ],", tabs.indexOf("  peek: [")));
    expect([...walk.matchAll(/name: "([^"]+)"/g)].map((m) => m[1])).toEqual([
      "peek-rest",
      "peek-end",
      "peek-pulled",
      "peek-held",
      "done",
    ]);
    expect(walk).toContain(
      '{ name: "peek-end", ms: PEEK_STEP_MS, run: () => stage.scroll?.current?.scrollToEnd({ animated: false }) },',
    );
    expect(walk).toContain('{ name: "peek-pulled", ms: PEEK_STEP_MS, run: () => stage.pullPastEnd?.(TEAM_UP) },');
    // Past the line where the outermost face is up, each step long enough for the slower runner's pictures.
    expect(tabs).toContain("const TEAM_UP = PEEK_AT + 24;");
    expect(tabs).toContain("const PEEK_STEP_MS = 20000;");
    const screens = src("features/preview/PreviewScreens.tsx");
    expect(screens).toContain("<TeamPeek scroll={scroll} agents={TEAM} />");
    expect(screens).toContain("stage.hold?.(true);");
    // Held as a finger holds it, which only a measuring build lends.
    const hold = src("features/chat/ChatPeek.tsx");
    expect(hold).toContain("if (!PERF_BENCH || !enabled) return;");
    expect(hold).toContain("const hold = (on: boolean) => dragging.set(on);");
  });

  test("the screen hands its list's scroll view over, drawn fixed under the bar's band", () => {
    const screen = src("ui/LargeTitleScreen.tsx");
    expect(screen).toContain("{pastEnd?.(scroll.ref)}");
    expect(screen.indexOf("{pastEnd?.(scroll.ref)}")).toBeLessThan(screen.indexOf("<CoverBarBackdrop y={y}"));
    expect(src("ui/LargeTitleHead.tsx")).toContain("const ref = useAnimatedRef<Animated.ScrollView>();");
  });
});
