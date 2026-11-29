import type { AgentGroup, AgentSetup, AgentSetupResult } from "../api/types";
import { groupOf } from "./agent-groups";
import type { AgentOwnerLike } from "./agent-owner";

/*
 * Many agents changed at once from Equipe's list (web) or Agentes (phone): their sector, who answers for them or their
 * AI, each agent by its own rules, with one Desfazer that puts every one back where it was.
 */

/** Who answers for an agent: a person, a role, or nobody (both null). */
export interface OwnerChange {
  agentId: string;
  ownerUserId: string | null;
  ownerRoleId: string | null;
}

/** An agent's sector (null: none), at `index` among its agents (the end without one). */
export interface SectorChange {
  agentId: string;
  groupId: string | null;
  index?: number;
}

/** An agent's AI as a setup. */
export interface SetupChange {
  agentId: string;
  setup: AgentSetup;
}

export type AgentsBulkAction =
  | { type: "owner"; changes: OwnerChange[] }
  | { type: "sector"; changes: SectorChange[] }
  /** Desfazer after "Mudar IA": each agent back on its own setup, what new agents start with left as it is. */
  | { type: "setups"; changes: SetupChange[] };

/** The agents a change reached, and the ones it didn't (refused, or gone meanwhile). */
export interface AgentsBulkResult {
  done: string[];
  failed: string[];
  /** The first refusal, for its words. */
  error?: unknown;
}

/** Splits the picked agents into the ones the viewer may change and the others, keeping their order. */
export function splitByRight<T>(agents: readonly T[], may: (a: T) => boolean): { can: T[]; cannot: T[] } {
  return { can: agents.filter(may), cannot: agents.filter((a) => !may(a)) };
}

/** What puts each agent back on who answered for it. */
export const ownersBefore = (agents: readonly (AgentOwnerLike & { id: string })[]): OwnerChange[] =>
  agents.map((a) => ({ agentId: a.id, ownerUserId: a.ownerUserId ?? null, ownerRoleId: a.ownerRoleId ?? null }));

/**
 * What puts each agent back in its sector, at its place there: lowest places first, so each lands where it was once
 * the ones before it are back.
 */
export function sectorsBefore(groups: readonly AgentGroup[], agentIds: readonly string[]): SectorChange[] {
  return agentIds
    .map((agentId) => {
      const group = groupOf(groups, agentId);
      return group
        ? { agentId, groupId: group.id, index: group.agentIds.indexOf(agentId) }
        : { agentId, groupId: null };
    })
    .sort((a, b) => (a.index ?? -1) - (b.index ?? -1));
}

/** The agents a "Mudar IA" changed (its AI, or only its Autonomia), each with the setup that puts it back. */
export const setupsBefore = (results: readonly AgentSetupResult[]): SetupChange[] =>
  results.flatMap((r) => (r.before ? [{ agentId: r.agentId, setup: r.before }] : []));

/** Agents that go back to the same setup, in one call each. */
export function sameSetups(changes: readonly SetupChange[]): { setup: AgentSetup; agentIds: string[] }[] {
  const by = new Map<string, { setup: AgentSetup; agentIds: string[] }>();
  for (const c of changes) {
    const key = JSON.stringify(c.setup);
    const group = by.get(key) ?? { setup: c.setup, agentIds: [] };
    group.agentIds.push(c.agentId);
    by.set(key, group);
  }
  return [...by.values()];
}

/** The owner patch an agent's PATCH takes: a role clears the person on the server, a person (or nobody) the role. */
export const ownerInput = (c: OwnerChange) =>
  c.ownerRoleId ? { ownerRoleId: c.ownerRoleId } : { ownerUserId: c.ownerUserId };
