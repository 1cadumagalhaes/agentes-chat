import type { PubSub } from "@agenteschat/adapters";
import { publishOrgEvent } from "../events";

/**
 * Live updates of extensions (ADR 0275 §9), to the whole workspace: only ids go out, and the apps read again through
 * the extensions' own endpoints, which check who may see what.
 */

/** An install changed: installed, updated, turned on or off, an agent's access changed, removed (`deleted`). */
export const EXTENSION_CHANGED = "extension.changed";
/** Records of one of an extension's tables changed: the screens showing that table read it again. */
export const EXTENSION_RECORDS = "extension.records";

export type ExtensionEvent =
  | { type: typeof EXTENSION_CHANGED; orgId: string; extensionId: string; deleted?: true }
  | { type: typeof EXTENSION_RECORDS; orgId: string; extensionId: string; table: string };

export function publishExtensionChanged(
  pubsub: PubSub | undefined,
  orgId: string,
  extensionId: string,
  options: { deleted?: boolean } = {},
) {
  const event: ExtensionEvent = {
    type: EXTENSION_CHANGED,
    orgId,
    extensionId,
    ...(options.deleted ? { deleted: true as const } : {}),
  };
  return publishOrgEvent(pubsub, { type: "org.broadcast", orgId, event });
}

export function publishExtensionRecords(pubsub: PubSub | undefined, orgId: string, extensionId: string, table: string) {
  const event: ExtensionEvent = { type: EXTENSION_RECORDS, orgId, extensionId, table };
  return publishOrgEvent(pubsub, { type: "org.broadcast", orgId, event });
}
