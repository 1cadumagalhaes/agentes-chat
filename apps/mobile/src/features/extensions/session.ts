import type { AtoController, RFrame } from "@agenteschat/ato/runtime";
import { useSyncExternalStore } from "react";

/**
 * A running extension screen's frames, shared by the phone's screens that show them (ADR 0275 §8): the page's screen
 * runs the screen (`useAtoController`) and opens it here; each sheet pushed over it, and each dialog presented as a
 * sheet, reads its own frame from here by the session's id, as a route can't carry the runtime. The page's screen
 * ends it when it goes, and the frames' screens then leave too.
 */
export interface ExtensionSession {
  id: string;
  controller: AtoController;
  /** The install whose screen it runs: its sheets' and dialogs' covers ask under it (ADR 0275 §11). */
  extensionId: string;
  /** The frames over the page that have a screen already (pushed, or presented as a sheet). */
  presented: Set<string>;
  /**
   * Where the screen goes next once the page is in front again: a view opened as a page from a sheet or a dialog waits
   * for their screens to leave, or it would be pushed under a sheet or between screens about to go.
   */
  queued: (() => void) | null;
}

const sessions = new Map<string, ExtensionSession>();
const listeners = new Set<() => void>();
let nextId = 1;

const changed = () => {
  for (const listener of [...listeners]) listener();
};

/** A new session's id, for a page's screen that is about to run one. */
export const newSessionId = () => `x${nextId++}`;

export function openSession(id: string, controller: AtoController, extensionId: string): ExtensionSession {
  const session: ExtensionSession = { id, controller, extensionId, presented: new Set(), queued: null };
  sessions.set(id, session);
  changed();
  return session;
}

/** The page's screen is gone (or runs another screen): its frames' screens find nothing and leave. */
export function endSession(id: string, controller: AtoController) {
  if (sessions.get(id)?.controller !== controller) return;
  sessions.delete(id);
  changed();
}

export const sessionOf = (id: string | null | undefined): ExtensionSession | null =>
  (id ? sessions.get(id) : undefined) ?? null;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function useSession(id: string | null | undefined): ExtensionSession | null {
  return useSyncExternalStore(
    subscribe,
    () => sessionOf(id),
    () => sessionOf(id),
  );
}

const NO_FRAMES: readonly RFrame[] = [];
const noSubscribe = () => () => {};
const noFrames = () => NO_FRAMES;

/** The session's frames as they are now: the page first, the sheets and dialogs over it after. */
export function useSessionFrames(session: ExtensionSession | null): readonly RFrame[] {
  const controller = session?.controller;
  return useSyncExternalStore(
    controller ? controller.subscribe : noSubscribe,
    controller ? controller.getSnapshot : noFrames,
    controller ? controller.getSnapshot : noFrames,
  );
}
