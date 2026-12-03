/**
 * Where the iPhone's bottom toolbar (`features/dock/SectionBar`: the places button and the system's search field, in
 * Liquid Glass) stands at a tab root's foot, for what is laid out against it: the fade over the list under it
 * (`ToolbarFade`), the work line's capsule over it and the team that peeks past Chats' end. A root's bottom safe
 * area doesn't hold the toolbar (it is the home indicator's room alone: the tab bar the toolbar stands in for is
 * hidden), so each of them stands on that inset by these numbers. Pure (no React Native import), so it is unit-tested.
 */

/**
 * The toolbar's glass items, measured in the Simulator's pictures (iPhone 17 and the largest iPhone, on iOS 26.5 and
 * 27.2): 48 points tall, their top edge 42 over the bottom safe area's inset (their foot 6 under it).
 */
export const TOOLBAR_ITEMS = 48;
export const TOOLBAR_TOP = 42;

/** The top edge of the toolbar's glass, in points over the screen's bottom edge, for the bottom safe area's inset. */
export const toolbarTop = (safeBottom: number) => safeBottom + TOOLBAR_TOP;
