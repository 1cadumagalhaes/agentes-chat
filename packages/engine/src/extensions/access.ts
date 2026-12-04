import type { PubSub } from "@agenteschat/adapters";
import { cleanLabel } from "@agenteschat/ato";
import { and, type Database, type Executor, eq, inArray, like, schema } from "@agenteschat/db";
import { getAgent, requireAgentManager } from "../agents";
import { recordAudit } from "../audit";
import { caches } from "../cache";
import { NotFoundError, ValidationError } from "../errors";
import { requirePermission } from "../organizations";
import { grantedScopeKeys, grantKey } from "../tools/scopes";
import { publishExtensionChanged } from "./events";
import { agentLevelsOf } from "./install";
import { type ActiveExtensionRow, activeExtensionRows, capabilitiesOfRow, extensionRow, orgExtensions } from "./store";

const { agentScopes } = schema;

/**
 * Which agents may use an extension's tools (ADR 0275 §7): `agent_scopes` rows whose connection is the install, as
 * a database's (ADR 0039). `read` finds records; `write` also creates and changes them (and deletes them where the
 * table lets agents delete). "All tools" never covers an extension (`toolAccess`), and replacing an agent's other
 * grants keeps these (`notMailGrant`): only this API changes them, for the agent's page, the extension's agents and an
 * approved access request (`request_permission`) alike, and never above what the package lets agents do
 * (`agentLevelsOf`). An agent with none still knows the active installs it could be given (`extensionsNotGiven`).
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
  // The package caps what any agent may have there (ADR 0275 §7), whoever sets it: the agent's page, the extension's
  // agents or an approved access request. Taking access away always works.
  if (level !== "none" && !agentLevelsOf(capabilitiesOfRow(row)).includes(level)) {
    throw new ValidationError(`${row.name} doesn't let agents have ${level} access`, "extension.level_not_offered", {
      level,
    });
  }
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

/** An agent's standing on one install that is on (ADR 0275 §7): its level, what the package caps it at, its tables. */
export interface ExtensionStanding {
  id: string;
  /** In the package's default language (`extensions.name`), `cleanLabel`ed: quoted wherever a model reads it. */
  name: string;
  level: ExtensionLevel;
  /** What the package lets agents have (`agentLevelsOf`): no grant goes above it. */
  offered: ("read" | "write")[];
  /** Its write level also deletes records, in a table that lets agents delete: what asks for it says so. */
  deletes: boolean;
  /** The tables agents may use, by their names in the package (at most `TABLES_NAMED`): what it holds. */
  tables: string[];
}

/** How many of an extension's tables its line in a prompt names. */
const TABLES_NAMED = 4;

function standingsOf(rows: ActiveExtensionRow[], granted: ReadonlySet<string>): ExtensionStanding[] {
  return rows.map((r) => {
    const capabilities = capabilitiesOfRow(r);
    return {
      id: r.id,
      name: cleanLabel(r.name) || r.key,
      level: levelOf(new Set([EXTENSION_READ, EXTENSION_WRITE].filter((s) => granted.has(grantKey(r.id, s))))),
      offered: agentLevelsOf(capabilities),
      deletes: capabilities.tables.some((t) => t.agents.delete),
      tables: capabilities.tables
        .filter((t) => t.agents.read || t.agents.write || t.agents.delete)
        .slice(0, TABLES_NAMED)
        .map((t) => cleanLabel(t.name, 40)),
    };
  });
}

/**
 * The agent's standing on each of the workspace's installs that are on, by name, from its grants (`granted`, the
 * `grantedScopeKeys` the caller holds) and the installs as kept per process (`activeExtensionRows`).
 */
export async function extensionStandings(
  db: Executor,
  orgId: string,
  granted: ReadonlySet<string>,
): Promise<ExtensionStanding[]> {
  return standingsOf(await activeExtensionRows(db, orgId), granted);
}

/** An install that is on and gives agents something, which this agent can't use at all (`describeCapabilities`). */
export interface ExtensionNotGiven {
  name: string;
  tables: string[];
}

/**
 * The workspace's extensions that are on and give agents tools, which this agent has no access to (ADR 0275 §7): its
 * prompt names them, so a question about one is answered (and access asked for) instead of searched for elsewhere.
 */
export async function extensionsNotGiven(db: Executor, orgId: string, agentId: string): Promise<ExtensionNotGiven[]> {
  const rows = await activeExtensionRows(db, orgId);
  // Most workspaces have none: then the agent's grants aren't read for this.
  if (rows.length === 0) return [];
  return standingsOf(rows, await grantedScopeKeys(db, orgId, agentId))
    .filter((s) => s.level === "none" && s.offered.length > 0)
    .map(({ name, tables }) => ({ name, tables }));
}
