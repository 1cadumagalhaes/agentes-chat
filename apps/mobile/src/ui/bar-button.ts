/**
 * The system's bar button on iOS 26 and later: the glass circle a native bar draws around a button's symbol (a section
 * sheet's close, a pushed screen's back), as measured in the Simulator (iPhone 17, iOS 26.5 and 27.2): 44 points
 * across, 16 under a sheet's top edge and 16 from its side, its symbol drawn at 17 points at the large scale (an xmark
 * 17 points across, its strokes 2.07 wide: medium; the back's chevron 11 by 18.7, 2.55 wide: semibold) in the bar's
 * tint, the theme's ink. Pure data, so the tests read it.
 */
export const BAR_BUTTON = {
  /** The glass circle's diameter, and the button's target. */
  size: 44,
  /** From a sheet's top edge and from its side to the circle. */
  edge: 16,
  /** A bar button's symbol (the close's xmark): its point size, its scale beside text of that size, its weight. */
  symbol: { size: 17, scale: "large", weight: "medium" },
  /** The back button's chevron, the system's back indicator: as heavy as a semibold symbol of the same size. */
  back: { size: 17, scale: "large", weight: "semibold" },
} as const;

/** The configuration a bar draws `icon`'s symbol at: the back's chevron, or any other bar button's. */
export const barSymbolOf = (icon: string) => (icon === "back" ? BAR_BUTTON.back : BAR_BUTTON.symbol);
