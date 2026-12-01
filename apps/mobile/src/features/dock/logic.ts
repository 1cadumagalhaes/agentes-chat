/**
 * The bar at the foot of the tab roots: one round button for the section last chosen, which opens into a strip of
 * the sections, and the search field beside it. What it shows and where it stands, apart from React Native so it can be tested.
 */

/** The sections the round button moves between, in the order its menu lists them. Search is the field's own. */
export const DOCK_SECTIONS = ["chats", "drive", "agents", "activity"] as const;
export type DockSection = (typeof DOCK_SECTIONS)[number];

/** Where the tabs can be: one of the button's sections, or the search. */
export type DockPlace = DockSection | "search";

/** Each section's tab root. */
export const DOCK_HREF = {
  chats: "/",
  drive: "/drive",
  agents: "/agents",
  activity: "/activity",
} as const satisfies Record<DockSection, string>;

export const SEARCH_HREF = "/search";

/** Each section's label, the tab's own. */
export const DOCK_LABEL = {
  chats: "mobile.tabs.chats",
  drive: "mobile.drive.title",
  agents: "mobile.tabs.agents",
  activity: "mobile.tabs.activity",
} as const satisfies Record<DockSection, string>;

/** The tab's route segment for each place (Conversas is a group: its segment keeps the parentheses). */
const SEGMENT: Record<string, DockPlace> = {
  "(chats)": "chats",
  drive: "drive",
  agents: "agents",
  activity: "activity",
  search: "search",
};

/**
 * The place in view, from the route's segments (expo-router's `useSegments`): the one after `(tabs)`. Null while a
 * screen outside the tabs is in view (it covers the bar).
 */
export function dockPlace(segments: readonly string[]): DockPlace | null {
  const at = segments.indexOf("(tabs)");
  if (at < 0) return null;
  // The tabs' own index is Conversas: its group's segment may be all there is.
  const next = segments[at + 1];
  if (next === undefined) return "chats";
  return SEGMENT[next] ?? null;
}

/** The section the button shows as the app opens: the one kept on this phone, Conversas before any was chosen. */
export function sectionOf(stored: string | null | undefined): DockSection {
  return (DOCK_SECTIONS as readonly string[]).includes(stored ?? "") ? (stored as DockSection) : "chats";
}

/**
 * The count on the round button: what is new in the sections out of sight (everything but the place in view, whose
 * rows show their own). In the search, every section is out of sight.
 */
export function dockCount(counts: Partial<Record<DockSection, number>>, place: DockPlace | null): number {
  return DOCK_SECTIONS.reduce((sum, section) => {
    const count = counts[section] ?? 0;
    return section === place || !Number.isFinite(count) || count <= 0 ? sum : sum + Math.floor(count);
  }, 0);
}

/** The bar's measures, in points: the button's diameter and the field's height, the gap between them, the sides. */
export const DOCK = {
  height: 48,
  gap: 10,
  side: 24,
  /** The clear room a list keeps over the bar, so its last row never touches it. */
  air: 12,
  /** How far over the keyboard the bar rides. */
  overKeyboard: 8,
  /** The work line's capsule over the bar, and its gap to it. */
  line: 44,
} as const;

/**
 * How far over the screen's bottom the bar stands. iOS: just into the home indicator's room, as the system's own
 * floating bars; Android: clear of the gesture bar. Never closer than 12 to the edge (a phone with a home button).
 */
export function dockBottom(os: string, safeBottom: number): number {
  return os === "ios" ? Math.max(safeBottom - 6, 12) : safeBottom + 8;
}

/**
 * The room the tab roots' lists keep at their end for the bar (and the work line over it). iOS's scroll views already
 * end at the home indicator's room, so only what stands over it counts; Android's end at the screen's edge.
 */
export function dockRoom(os: string, safeBottom: number, line: boolean): number {
  const over = dockBottom(os, safeBottom) + DOCK.height + DOCK.air + (line ? DOCK.line + DOCK.gap : 0);
  return os === "ios" ? over - safeBottom : over;
}

/** A count worth showing on a section's cell: whole and above zero, else none. */
export function dockRowCount(count: number | undefined): number {
  return count !== undefined && Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
}

/** What the open strip lists: the sections, then what opens over the tabs. */
export const STRIP_CELLS = [...DOCK_SECTIONS, "connectors"] as const;
export type StripCell = (typeof STRIP_CELLS)[number];

/**
 * The strip's measures: the room around its cells and a cell's height; a glyph's size, and in the cell of the section
 * in view the room before the glyph, between it and the name, and after the name; the least a glyph's cell is wide.
 */
export const STRIP = { inset: 4, cell: DOCK.height - 8, glyph: 23, lead: 12, gap: 7, trail: 14, least: 32 } as const;

/**
 * How wide the open strip's cells are, in a strip this wide. The section in view shows its name beside its glyph
 * (`label`: the name's width as drawn) and takes what that needs; the others, glyphs alone, share the rest evenly,
 * never under `STRIP.least` (the name gives way first). With no section in view (the search) all are equal. Worked
 * out here and set as widths, so the row never depends on how a flex row sizes a cell by its content.
 */
export function stripCells(strip: number, cells: number, label: number | null): { chosen: number; other: number } {
  const inner = Math.max(0, strip - STRIP.inset * 2);
  if (cells <= 0) return { chosen: 0, other: 0 };
  if (label === null || cells === 1) return { chosen: inner / cells, other: inner / cells };
  const want = STRIP.lead + STRIP.glyph + STRIP.gap + label + STRIP.trail;
  const other = Math.max(STRIP.least, Math.floor((inner - want) / (cells - 1)));
  return { chosen: Math.max(0, inner - other * (cells - 1)), other };
}

/** The open strip's width in a row this wide: all of it but the search's circle and the gap. */
export function stripWidth(row: number): number {
  "worklet";
  return Math.max(DOCK.height, row - DOCK.height - DOCK.gap);
}

/**
 * The cell under a finger at (x, y) in the strip, -1 outside every one. The cells are as wide as they were laid out
 * (the one in view shows its name, the others only their glyph): `frames` holds each one's left and width, in order.
 * A finger that slid a little over or under the bar still counts (a thumb never tracks a 48-point band): only far
 * above it lets go of every cell.
 */
export function cellAt(x: number, y: number, frames: readonly number[]): number {
  "worklet";
  if (y < -DOCK.height || y > DOCK.height * 2) return -1;
  for (let i = 0; i + 1 < frames.length; i += 2) {
    const left = frames[i] ?? 0;
    const width = frames[i + 1] ?? 0;
    if (width > 0 && x >= left && x < left + width) return i / 2;
  }
  return -1;
}

/** How long the round button is held before its strip opens under the finger. */
export const HOLD_MS = 220;
/** How far a held finger slides before it starts choosing a cell (a hold that only opened the strip chooses none). */
export const SLIDE_SLOP = 10;
