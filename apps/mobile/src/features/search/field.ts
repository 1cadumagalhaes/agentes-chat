import { useSyncExternalStore } from "react";

/**
 * The search's words and focus, shared by the two that need them: the field stands in the bar at the foot of the tabs
 * (`features/dock`), the search screen reads what is typed there and answers it. The screen owns what typing means
 * (operators become chips, a submit is remembered, a cancel clears the chips too): it hands those in (`handle`), and
 * the field calls them. Before the screen has drawn, typing just keeps the words.
 */
export interface SearchFieldState {
  q: string;
  focused: boolean;
}

interface Handlers {
  type: (text: string) => void;
  submit: () => void;
  cancel: () => void;
}

interface Input {
  focus(): void;
  blur(): void;
}

let state: SearchFieldState = { q: "", focused: false };
let handlers: Handlers | null = null;
let input: Input | null = null;
const listeners = new Set<() => void>();

function set(next: Partial<SearchFieldState>) {
  const merged = { ...state, ...next };
  if (merged.q === state.q && merged.focused === state.focused) return;
  state = merged;
  for (const l of [...listeners]) l();
}

export const searchField = {
  get: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** The words as the screen wants them kept (after its own reading of what was typed). */
  setText: (q: string) => set({ q }),
  setFocused: (focused: boolean) => set({ focused }),
  /** What the person typed, as the field hands it over. */
  type(text: string) {
    if (handlers) handlers.type(text);
    else set({ q: text });
  },
  submit: () => handlers?.submit(),
  /** Out of the search: the words go, the keyboard drops. */
  cancel() {
    input?.blur();
    if (handlers) handlers.cancel();
    else set({ q: "" });
    set({ focused: false });
  },
  /** The screen's reading of typing, submitting and cancelling, while it is drawn. */
  handle(next: Handlers | null) {
    handlers = next;
  },
  /** The field itself, so the screen can hand it the focus (a filter word starts its operator there). */
  attach(next: Input | null) {
    input = next;
  },
  focus: () => input?.focus(),
  blur: () => input?.blur(),
};

/** The words and the focus, redrawn when either changes. */
export function useSearchField(): SearchFieldState {
  return useSyncExternalStore(searchField.subscribe, searchField.get, searchField.get);
}
