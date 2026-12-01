import { createContext, type ReactNode } from "react";

/**
 * A search that answers in a tab root's own list (the iPhone's toolbar field, `features/dock/SectionBar`): while it is
 * on, `LargeTitleScreen` shows `body` in place of the root's content, in the same scroll view, with the large title
 * folded away and the root's art and foot set aside, so the bar's title, its scroll edge and the tap on the status bar
 * follow what is in view. No slot, or an inactive one: the root as it is.
 */
export interface SearchSlotValue {
  active: boolean;
  body: ReactNode;
}

export const SearchSlot = createContext<SearchSlotValue | null>(null);
