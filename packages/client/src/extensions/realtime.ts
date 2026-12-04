import type { QueryClient } from "@tanstack/react-query";
import { keys } from "../api/keys";

/** An install changed (ADR 0275): installed, updated, turned on or off, an agent's access, removed (`deleted`). */
export const EXTENSION_CHANGED = "extension.changed";
/** Records of one of an install's tables changed: the screens showing that table read it again. */
export const EXTENSION_RECORDS = "extension.records";

type RecordsListener = (table: string) => void;
const listeners = new Map<string, Set<RecordsListener>>();
const listenKey = (orgId: string, extensionId: string) => `${orgId}:${extensionId}`;
const isString = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** An open screen of an install hears its records change (`useAtoController`). Returns how to stop. */
export function onExtensionRecords(orgId: string, extensionId: string, listener: RecordsListener): () => void {
  const key = listenKey(orgId, extensionId);
  const set = listeners.get(key) ?? new Set<RecordsListener>();
  set.add(listener);
  listeners.set(key, set);
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(key);
  };
}

/**
 * An extension event from the workspace's broadcast: only ids come, so what it touches is read again (only what is
 * on screen refetches). True when it was one. The web (`realtime/context.tsx`) and the phone
 * (`features/shared/userEvents.ts`) call it with every event, like `applyDashboardEvent`.
 */
export function applyExtensionEvent(qc: QueryClient, orgId: string, event: { type: string }): boolean {
  const e = event as { type: string; extensionId?: unknown; table?: unknown; deleted?: unknown };
  if (e.type === EXTENSION_RECORDS) {
    if (isString(e.extensionId) && isString(e.table)) {
      const table = e.table;
      for (const listener of listeners.get(listenKey(orgId, e.extensionId)) ?? []) listener(table);
    }
    return true;
  }
  if (e.type !== EXTENSION_CHANGED) return false;
  void qc.invalidateQueries({ queryKey: [...keys.extensions(orgId), "list"] });
  void qc.invalidateQueries({ queryKey: [...keys.extensions(orgId), "agent"] });
  if (isString(e.extensionId)) {
    if (e.deleted === true) qc.removeQueries({ queryKey: keys.extensionAll(orgId, e.extensionId) });
    else void qc.invalidateQueries({ queryKey: keys.extensionAll(orgId, e.extensionId) });
    void qc.invalidateQueries({ queryKey: keys.extensionAgents(orgId, e.extensionId) });
  }
  return true;
}
