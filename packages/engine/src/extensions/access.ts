import type { PubSub } from "@agenteschat/adapters";
import { and, type Database, eq, inArray, like, schema } from "@agenteschat/db";
import { getAgent, requireAgentManager } from "../agents";
import { recordAudit } from "../audit";
import { caches } from "../cache";
import { NotFoundError, ValidationError } from "../errors";
import { requirePermission } from "../organizations";
import { publishExtensionChanged } from "./events";
import { extensionRow, orgExtensions } from "./store";

const { agentScopes } = schema;

/**
 * Which agents may use an extension's tools (ADR 0275 §7): `agent_scopes` rows whose connection is the install, as
 * a database's (ADR 0039). `read` finds records; `write` also creates and changes them (and deletes them where the
 * table lets agents delete). "All tools" never covers an extension (`toolAccess`), and replacing an agent's other
 * grants keeps these (`notMailGrant`): only this API changes them.
 */

export const EXTENSION_READ = "extension:read";
export const EXTENSION_WRITE = "extension:write";

export type ExtensionLevel = "none" | "read" | "write";

const LEVELS: readonly ExtensionLevel[] = ["none", "read", "write"];

function levelOf(scopes: ReadonlySet<string>): ExtensionLevel {
  if (scopes.has(EXTENSION_WRITE)) return "write";
  if (scopes.has(EXTENSION_READ)) return "read";
  return "none";
}

/** Each agent's level on one install, for the agents that have one. */
async function levelsByAgent(db: Database, orgId: string, extensionId: string) {
  const rows = await db
    .select({ agentId: agentScopes.agentId, scope: agentScopes.scope })
    .from(agentScopes)
    .where(
      and(
        eq(agentScopes.orgId, orgId),
        eq(agentScopes.connectionId, extensionId),
        like(agentScopes.scope, "extension:%"),
      ),
    );
  const scopes = new Map<string, Set<string>>();
  for (const r of rows) {
    const set = scopes.get(r.agentId) ?? new Set<string>();
    set.add(r.scope);
    scopes.set(r.agentId, set);
  }
  return new Map([...scopes].map(([agentId, s]) => [agentId, levelOf(s)] as const));
}

/** `GET …/extensions/{id}/agents`: the agents with access to the install. */
export async function getExtensionAgents(
  db: Database,
  actorId: string,
  orgId: string,
  extensionId: string,
): Promise<{ agentId: string; level: ExtensionLevel }[]> {
  await requirePermission(db, actorId, orgId, "read");
  const row = await extensionRow(db, orgId, extensionId);
  const levels = await levelsByAgent(db, orgId, row.id);
  return [...levels]
    .filter(([, level]) => level !== "none")
    .map(([agentId, level]) => ({ agentId, level }))
    .sort((a, b) => (a.agentId < b.agentId ? -1 : 1));
}

/** `GET …/agents/{agentId}/extensions`: the agent's level on each of the workspace's installs. */
export async function getAgentExtensions(
  db: Database,
  actorId: string,
  orgId: string,
  agentId: string,
): Promise<{ extensionId: string; level: ExtensionLevel }[]> {
  await requirePermission(db, actorId, orgId, "read");
  const agent = await getAgent(db, orgId, agentId);
  if (!agent) throw new NotFoundError("Agent not found");
  const installs = await orgExtensions(db, orgId);
  if (installs.length === 0) return [];
  const rows = await db
    .select({ connectionId: agentScopes.connectionId, scope: agentScopes.scope })
    .from(agentScopes)
    .where(
      and(
        eq(agentScopes.orgId, orgId),
        eq(agentScopes.agentId, agentId),
        inArray(
          agentScopes.connectionId,
          installs.map((i) => i.id),
        ),
      ),
    );
  return installs.map((i) => ({
    extensionId: i.id,
    level: levelOf(new Set(rows.filter((r) => r.connectionId === i.id).map((r) => r.scope))),
  }));
}

/**
 * `PUT …/agents/{agentId}/extensions/{extensionId}` (who manages the agent, as its databases): `read` grants
 * `extension:read`; `write` both scopes; `none` neither.
 */
export async function setAgentExtension(
  db: Database,
  deps: { pubsub?: PubSub },
  actorId: string,
  orgId: string,
  agentId: string,
  extensionId: string,
  level: ExtensionLevel,
): Promise<{ extensionId: string; level: ExtensionLevel }> {
  if (!LEVELS.includes(level)) throw new ValidationError(`No level "${String(level)}"`, "extension.bad_level");
  await requireAgentManager(db, actorId, orgId, agentId);
  const row = await extensionRow(db, orgId, extensionId);
  const before = (await levelsByAgent(db, orgId, row.id)).get(agentId) ?? "none";
  if (before === level) return { extensionId: row.id, level };
  caches.scopes.delete(`${orgId}:${agentId}`);
  await db.transaction(async (tx) => {
    await tx
      .delete(agentScopes)
      .where(and(eq(agentScopes.orgId, orgId), eq(agentScopes.agentId, agentId), eq(agentScopes.connectionId, row.id)));
    const scopes = level === "write" ? [EXTENSION_READ, EXTENSION_WRITE] : level === "read" ? [EXTENSION_READ] : [];
    if (scopes.length > 0) {
      await tx
        .insert(agentScopes)
        .values(scopes.map((scope) => ({ orgId, agentId, connectionId: row.id, scope, grantedByUserId: actorId })));
    }
    await recordAudit(tx, {
      orgId,
      actor: { type: "person", id: actorId },
      action: "agent.extension_access_changed",
      target: { type: "agent", id: agentId },
      details: { extensionId: row.id, key: row.key, from: before, level },
    });
  });
  caches.scopes.delete(`${orgId}:${agentId}`);
  await publishExtensionChanged(deps.pubsub, orgId, row.id);
  return { extensionId: row.id, level };
}
