/**
 * The sections the system's bottom toolbar moves between on the iPhone (`SectionBar`): what its menu lists and where
 * each one is, apart from React Native so it can be tested.
 */

/** The sections the toolbar's button moves between, in the order its menu lists them. Search is the field's own. */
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

/** Each section's label, the tab's own. */
export const DOCK_LABEL = {
  chats: "mobile.tabs.chats",
  drive: "mobile.drive.title",
  agents: "mobile.tabs.agents",
  activity: "mobile.tabs.activity",
} as const satisfies Record<DockSection, string>;

/** The section the search's own page shows on its button: the one last in view, Conversas before any was. */
export function sectionOf(stored: string | null | undefined): DockSection {
  return (DOCK_SECTIONS as readonly string[]).includes(stored ?? "") ? (stored as DockSection) : "chats";
}
