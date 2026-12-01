import { materialCentredTitle, paneCapsuleWidth, paneTitleRoom } from "@/ui/pane-bar";

/**
 * iOS 26's bar as it lays out (measured on a device): 20 from each side, the back button 44 wide, the title 20 from what
 * stands beside it, and the right buttons 44 each and 16 apart in one glass group (our counted views first, as wide as
 * they measure).
 */
const GLASS_BAR = { side: 20, button: 44, gap: 20, between: 16 } as const;
/** The narrowest the pill gets: its face and a few letters, never under the buttons. */
const PILL_MIN = 96;

/**
 * The conversation pill's room between the back button and the right buttons (`HeaderPill` on iOS): `extra` system
 * buttons besides "…" and `lead` points of our own views first in their group. `liquid`: iOS 26's glass bar; otherwise
 * 44-point buttons side by side (iOS before 26). Android's title has no pill to size: it takes the room its native bar
 * gives a title, from the back arrow to the buttons, as Material 3's does (in a pane, `materialPanePill`). Pure, so its
 * numbers are tested.
 */
export function pillRoom(screen: number, extra: number, lead: number, liquid: boolean): number {
  if (liquid) {
    const { side, button, gap, between } = GLASS_BAR;
    const items = extra + 1 + (lead > 0 ? 1 : 0);
    const group = lead + (extra + 1) * button + (items - 1) * between;
    return Math.max(PILL_MIN, screen - (side + button + gap) - (gap + group + side));
  }
  // The bar's margins, the back and "…" circles and a gap on each side; the buttons 44 each, the counted views as wide
  // as they are.
  return Math.max(PILL_MIN, screen - 152 - extra * 44 - lead);
}

/**
 * The pill's room in a pane's bar on iOS (ADR 0212: a conversation beside the list on the iPhone Duo's inner display):
 * centred on the pane, with no back button, kept clear on both sides of the capsule at its end ("…", `extra` buttons
 * besides it and `lead` points of our own views first). Never under the pill's face and a few letters.
 */
export function panePillRoom(pane: number, extra: number, lead: number): number {
  return Math.max(PILL_MIN, paneTitleRoom(pane, paneCapsuleWidth(extra + 1, lead)));
}

/**
 * The conversation's title in a pane's bar on Android (Material 3's small app bar, `BarTitle`): centred on the pane as
 * the pill is on iOS, with Material's numbers (the 16-point keyline, 48-point icon buttons: "…", `extra` buttons
 * besides it and `lead` points of our own views first). `room` is its box's width, `shift` how far past the keyline
 * the box starts; short of room it keeps clear of the buttons. Never under the face and a few letters.
 */
export function materialPanePill(pane: number, extra: number, lead: number): { room: number; shift: number } {
  return materialCentredTitle(pane, extra + 1, lead, PILL_MIN);
}
