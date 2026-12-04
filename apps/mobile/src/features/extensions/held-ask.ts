/**
 * The words an extension's screen asked an agent that can't read its records yet (ADR 0275 §8), kept while the person
 * gives it access on the extension's agents screen: once that saves, they go on to the agent's conversation, as the
 * web's "Give access" does. Kept in memory and never in the screen's address, so a link can't put words in a field.
 * One at a time: a newer one takes its place.
 */
export interface HeldAsk {
  extensionId: string;
  agentId: string;
  text: string;
}

let held: HeldAsk | null = null;

export function holdAsk(ask: HeldAsk): void {
  held = ask;
}

/** The words held for this extension and agent, if any. */
export function heldAskFor(extensionId: string, agentId: string | null | undefined): string | null {
  return held && agentId && held.extensionId === extensionId && held.agentId === agentId ? held.text : null;
}

/** The agents screen that took them is gone: they go with it. */
export function dropHeldAsk(extensionId: string, agentId: string): void {
  if (held?.extensionId === extensionId && held.agentId === agentId) held = null;
}
