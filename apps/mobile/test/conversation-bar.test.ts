import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ORBIT_LIGHT, ORBIT_RINGS } from "@agenteschat/ui/agent/orbit";

/*
 * The conversation's bar on iOS (ADR 0128 addendum of 2026-12-02): the system's back button, the pill in the middle of
 * the screen and "…" alone, in every conversation; "…" the system's menu with what had a button of its own first. On
 * Android and in a pane's bar (ADR 0212) the buttons stay as they were.
 */
const src = (file: string) => readFileSync(join(import.meta.dir, "../src", file), "utf8");
const body = (source: string, start: string, end: string) => {
  const from = source.indexOf(start);
  expect(from).toBeGreaterThan(-1);
  return source.slice(from, source.indexOf(end, from + start.length));
};

describe("iOS's conversation bar: back · pill · '…', whatever the conversation", () => {
  const header = src("features/chat/screen/ChatHeader.tsx");

  test("outside a pane every conversation's pill gets the centred room; Android and a pane keep their buttons", () => {
    expect(header).toContain("const menuBar = IOS && pane === null;");
    expect(header).toContain("const sides = menuBar ? (layout.sides ?? undefined) : undefined;");
    // A DM's, a channel's (and a personal group conversation's) and a thread's pill alike.
    expect(header.match(/ {10}sides=\{sides\}/g)).toHaveLength(3);
    // One bar component whatever it lists, so the pill isn't made anew as a thread or a code session loads.
    expect(header).toMatch(/\{menuBar \? \(\s*<MenuBar\s/);
    // The drawn counts stay on Android's bar and a pane's, never on iOS's own.
    expect(header).toContain("hasBar && !menuBar && (tasksButton || queueButton) ? (");
    const pills = src("features/chat/screen/pills.tsx");
    // Every pill hands the bar's sides on (`PillHands`), the room `HeaderPill` takes from them.
    expect(body(pills, "interface PillHands {", "\n}\n")).toContain(
      "sides?: { left: number; right: number } | undefined;",
    );
    expect(src("features/chat/HeaderPill.tsx")).toContain(
      "centredRoom(screen - inset.left - inset.right, sides.left, sides.right, LIQUID)",
    );
  });

  test("'…' is the system's menu: what had a button first, then the options its sheet lists, or a session's own", () => {
    const bar = body(header, "export function MenuBar(", "\n}\n");
    expect(bar).toContain('useThreadOptionRows(options.kind === "thread" ? options : null)');
    expect(bar).toContain('useChannelOptionRows(options.kind === "conversation" ? options : null)');
    expect(bar).toContain('session.map((m) => ({ ...m, section: "session" }))');
    expect(bar).toContain("const more = moreMenu({ t, label, work, options: listed, waiting, onPress });");
    expect(bar).toContain("{...(shown ? { actions: [more] } : {})}");
    // What had a button: the agent's tasks and its computer (or its line), a channel's search, a session's computer.
    expect(header).toContain("search: Boolean(searchPlace && !dm),");
    expect(header).toContain("computer: Boolean((dmAgentId && !isThread && computerWords) || codeComputer),");
    expect(header).toContain("if (queueMachineId) openQueue(queueMachineId, dmComputer);");
    // "…" carries what waits on the reader; the menu's computer row says how it stands, asked for only there.
    expect(header).toContain("waiting={layout.moreBadge}");
    expect(header).toContain("onLine={menuBar ? setComputerLine : undefined}");
    expect(header).toContain("onLine={menuBar ? setCodeComputerLine : undefined}");
  });

  test("the sheet and the menu list a conversation's options from one list, so both offer the same", () => {
    const sheets = src("features/chat/sheets.tsx");
    expect(sheets).toContain("const [first, second] = useThreadOptionRows(of);");
    expect(sheets).toContain("<ActionList items={first.map(sheetItem)} />");
    expect(sheets).toContain("<ActionList items={second.map(sheetItem)} />");
    expect(sheets).toContain("const rows = useChannelOptionRows(of);");
    expect(sheets).toContain("<ActionList items={rows.map(sheetItem)} />");
    // A row in the system's menu: its symbol, what it holds under it (never what it does), its checkmark.
    const item = body(sheets, "export const optionMenuItem = ", "});");
    expect(item).toContain("...(row.sub ? { sub: row.sub } : {}),");
    expect(item).not.toContain("hint");
    const actions = src("features/chat/screen/useConversationActions.tsx");
    expect(actions).toContain('options.kind === "thread"');
    expect(actions).toContain("onMembers={options.onMembers}");
    expect(actions).toContain("onSearch={options.onSearch}");
  });
});

describe("a bar button's count and its menu's rows", () => {
  const bar = src("ui/headerActions.tsx");

  test("a count only where the bar draws one (iOS 26 and Android): before iOS 26 the menu's rows say it", () => {
    expect(bar).toContain("const BADGES = !IOS || !needsHeaderBlur(Platform.OS, Platform.Version);");
    expect(bar).toContain("BADGES && badge && badge.count > 0");
    // Amber, never the tab bar's red, and the item keeps its identity as the bar is set again.
    expect(bar).toContain('fill: badge.tone === "amber" ? colors.amberInk : undefined,');
    expect(bar).toContain("...(a.id ? { identifier: a.id } : {}),");
  });

  test("a row still being saved shows in the system's menu, not pickable", () => {
    expect(bar).toContain("...(m.disabled ? { disabled: true } : {}),");
  });
});

describe("the agent's face on the pill", () => {
  test("its rings stay inside the pill's curve, and the face is never made anew as they come and go", () => {
    // How far the rings reach from the face's centre, in the sides they are drawn for: the wider ring and its dot.
    const reach = Math.max(...ORBIT_RINGS.map((r) => r.r)) / 2 + ORBIT_LIGHT.dot / 100;
    const rings = Math.floor((44 / 2 - 1) / reach);
    expect(rings).toBe(28);
    // A point inside the pill's 22-point curve (the face's middle is the curve's), where a 32-point face's own rings
    // reached past it.
    expect(rings * reach).toBeLessThanOrEqual(21);
    expect(32 * reach).toBeGreaterThan(22);
    expect(src("features/chat/HeaderPill.tsx")).toContain("export const LEAD_RINGS = ringsWithin(HEIGHT / 2 - 1);");
    expect(src("agent/OrbitFace.tsx")).toContain(
      "export const ringsWithin = (radius: number) => Math.floor(radius / ORBIT_REACH);",
    );
    const pills = src("features/chat/screen/pills.tsx");
    expect(pills).toContain("orbitSize={LEAD_RINGS}");
    expect(pills).toContain("return <LivePause paused={!inView}>{face}</LivePause>;");
    expect(
      src("features/shared/Face.tsx").match(/<OrbitFace color=\{look\.color\} size=\{size\} rings=\{orbitSize\}>/g),
    ).toHaveLength(2);
  });
});
