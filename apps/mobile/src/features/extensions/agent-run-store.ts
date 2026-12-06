import type { AgentRunRequest } from "@agenteschat/ato/runtime";
import type { AgentRunHandle, AgentRunPick, ExtensionSummary } from "@agenteschat/client";
import { useSyncExternalStore } from "react";

/**
 * An agent working in place on an extension's screen (ADR 0275), held in memory while its sheet shows: the handle (the
 * work, its steps and its answer), the screen's request, and what the screen waits on. The sheet's address carries only
 * the key, never the request, so a link can't put words in it or reach someone's work; a key this doesn't hold (the
 * app restarted with the sheet in its history) closes the sheet. As `held-ask.ts` holds an ask's words while access is
 * given.
 */
export interface HeldRun {
  key: string;
  /** The running screen it came from (its session's id): its runs close with it. */
  owner: string;
  extension: Pick<ExtensionSummary, "id" | "name" | "agentLevels">;
  handle: AgentRunHandle;
  request: AgentRunRequest;
  /**
   * "Give access" took the person to the extension's agents screen (for this agent, or none suggested): the sheet
   * stepped away, and the request waits for that screen to go.
   */
  granting: { agentId: string | null } | null;
  /** Who the request goes to now, read again (access changed): what `resumeGranted` starts it with. */
  repick: () => Promise<AgentRunPick | null>;
  /** The screen hears how it ended: true once its answer was applied. */
  settle: (applied: boolean) => void;
}

const runs = new Map<string, HeldRun>();
const listeners = new Set<() => void>();
let made = 0;

function changed() {
  for (const listener of [...listeners]) listener();
}

/** Holds a new request; its key, the only thing the sheet's address carries. */
export function holdRun(run: Omit<HeldRun, "key" | "granting">): string {
  made += 1;
  const key = `r${made}`;
  runs.set(key, { ...run, key, granting: null });
  changed();
  return key;
}

export const heldRun = (key: string): HeldRun | null => runs.get(key) ?? null;

/**
 * Closes it for good: work still under way stops (nobody would see its answer, ADR 0275), it hears nothing more, and
 * the screen learns whether the answer was applied. Closed already: nothing.
 */
export function closeRun(key: string, applied: boolean): void {
  const run = runs.get(key);
  if (!run) return;
  runs.delete(key);
  changed();
  run.handle.dispose();
  run.settle(applied);
}

/** The screen it came from is gone: its runs close with it, unapplied. */
export function closeRunsOf(owner: string): void {
  for (const run of [...runs.values()]) if (run.owner === owner) closeRun(run.key, false);
}

/** "Give access": the sheet steps away to the extension's agents screen, and the request waits for it, held. */
export function startGranting(key: string, agentId: string | null): void {
  const run = runs.get(key);
  if (!run) return;
  runs.set(key, { ...run, granting: { agentId } });
  changed();
}

/**
 * The agents screen went, saved or not: the request no longer waits on it, and starts once someone can take it (who
 * reads the extension read again: the agent just given access, or whoever reads it now); else it still says why. The
 * run, for its sheet to show again; null when it closed meanwhile or wasn't waiting.
 */
export function resumeGranted(key: string): HeldRun | null {
  const run = runs.get(key);
  if (!run?.granting) return null;
  const back: HeldRun = { ...run, granting: null };
  runs.set(key, back);
  changed();
  void run
    .repick()
    .catch(() => null)
    .then((pick) => {
      // Not closed meanwhile; `begin` starts only a request still blocked, once.
      if (pick?.agentId && !pick.blocked && runs.get(key)?.handle === run.handle) run.handle.begin(pick.agentId);
    });
  return back;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A held run as it changes: null once it closed, or for a key never held. */
export function useHeldRun(key: string): HeldRun | null {
  return useSyncExternalStore(subscribe, () => runs.get(key) ?? null);
}
