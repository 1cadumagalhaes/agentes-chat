/** A navigator's state as far as the lightbox reads it: which route is in front, and what that route holds. */
export interface NavState {
  index?: number;
  routes: readonly { key: string; state?: NavState | undefined }[];
}

/**
 * The key of the screen in front: the focused route of each navigator, down to the last one. A screen pushed over
 * another, even at the same address (a conversation's thread is `/chat/<id>?thread=…`), has a key of its own.
 */
export function focusedScreenKey(state: NavState | undefined): string | null {
  let at: NavState | undefined = state;
  let key: string | null = null;
  while (at && at.routes.length > 0) {
    const route = at.routes[Math.min(Math.max(at.index ?? at.routes.length - 1, 0), at.routes.length - 1)];
    if (!route) break;
    key = route.key;
    at = route.state;
  }
  return key;
}

/** A screen asked for from the lightbox (its conversation, the Drive) that hasn't come in by then didn't open. */
export const LEAVE_WAIT_MS = 8_000;
