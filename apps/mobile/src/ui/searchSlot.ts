import { createContext, type ReactNode } from "react";
import type { HeaderAction } from "./headerActions";

/**
 * A search that answers in a tab root's own list (the iPhone's toolbar field, `features/dock/SectionBar`): while it is
 * on, `LargeTitleScreen` shows `body` in the root's own scroll view, the one the bar follows (its scroll edge, the tap on
 * the status bar), crossfading with the root's content (its art and large title with it), which stays mounted and
 * scrolled where it was for when the search ends (`SearchSwap`); the root's foot and pull step aside. No slot, or an
 * inactive one: the root as it is.
 */
export interface SearchSlotValue {
  /** The search's content is in view, in place of the root's. */
  active: boolean;
  body: ReactNode;
  /** While the search is on, the bar is its own (`SearchSlotBar`); null: the root's. */
  bar: SearchSlotBar | null;
}

/**
 * The bar while the search is on: the search's title, folded, and a single close at its leading side (where iOS puts
 * a mode's close), which ends the search as the X beside the field does. None of the root's own items.
 */
export interface SearchSlotBar {
  title: string;
  close: HeaderAction;
}

export const SearchSlot = createContext<SearchSlotValue | null>(null);
