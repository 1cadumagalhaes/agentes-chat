import type { PubSub } from "@agenteschat/adapters";
import { and, eq, isNull, schema, sql } from "@agenteschat/db";
import { grantBrowserProfile, onSingleModeMachine } from "../browser/profiles";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import {
  EXTENSION_READ,
  EXTENSION_WRITE,
  type ExtensionStanding,
  extensionStandings,
  setAgentExtension,
} from "../extensions/access";
import type { BlockedExtension } from "./directory";
import {
  ALL_TOOLS,
  BUILTIN_SCOPES,
  CONNECTOR_ALL,
  extensionPermission,
  grantedScopeKeys,
  grantKey,
  grantScopes,
  impliedByWrite,
  mailConnectionIds,
  NOT_IN_ALL,
} from "./scopes";
import type { ToolContext, ToolDefinition, ToolOutput, ToolSource } from "./types";

export const REQUEST_PERMISSION_TOOL = "request_permission";

export interface MissingPermission {
  /** A built-in scope (`browser:use`), `connector:<connectionId>` or `extension:<installId>:read|write`. */
  id: string;
  label: string;
  connectionId: string | null;
  scope: string;
  /** A browser profile of the workspace (ADR 0110): granted on its own, never through "all tools". */
  profileId?: string;
  /**
   * A level of an installed extension (ADR 0275 §7): set as the agent's page sets it (`setAgentExtension`).
   * `deletes`: its write level also deletes records there.
   */
  extension?: { id: string; name: string; level: "read" | "write"; deletes: boolean };
}

/**
 * What each level of an extension lets the agent do there, in the words its access request's title and the model
 * read: write says deleting too where a table lets agents delete (`writeDelete`). The apps take these exact words off
 * the title to say them in the person's language (client `approval-words.ts`, `SERVER_LEVEL_WORDS`).
 */
export const EXTENSION_LEVEL_WORDS = {
  read: "look up its records",
  write: "look up, create and edit its records",
  writeDelete: "look up, create, edit and delete its records",
} as const;

/** What a level of an extension lets the agent do there, deleting included where its tables let agents delete. */
export const extensionLevelWords = (level: "read" | "write", deletes: boolean) =>
  EXTENSION_LEVEL_WORDS[level === "write" && deletes ? "writeDelete" : level];

/**
 * The levels of an extension the agent may still ask for (ADR 0275 §7): only above what it holds, and only those the
 * package lets agents have. "All tools" never covers an extension.
 */
export function extensionAsks(e: ExtensionStanding): MissingPermission[] {
  if (e.level === "write") return [];
  return e.offered
    .filter((level) => !(level === "read" && e.level === "read"))
    .map((level) => ({
      id: extensionPermission(e.id, level),
      label: `"${e.name}" extension: ${extensionLevelWords(level, e.deletes)}`,
      connectionId: e.id,
      scope: level === "write" ? EXTENSION_WRITE : EXTENSION_READ,
      extension: { id: e.id, name: e.name, level, deletes: e.deletes },
    }));
}

/**
 * What the agent could still be given: built-in scopes it doesn't hold (nor
 * through "all tools" or a write scope), the org's connectors it has no
 * grant on at all (mailboxes and databases have their own screens), the browser
 * profiles it isn't given, and the extensions that are on at the levels above
 * what it holds, up to what each package lets agents do (ADR 0275 §7).
 */
export async function missingPermissions(ctx: Pick<ToolContext, "db" | "orgId" | "agentId">) {
  const granted = await grantedScopeKeys(ctx.db, ctx.orgId, ctx.agentId);
  const all = granted.has(grantKey(null, ALL_TOOLS));
  const out: MissingPermission[] = [];
  for (const [scope, info] of Object.entries(BUILTIN_SCOPES)) {
    if (granted.has(grantKey(null, scope))) continue;
    const write = impliedByWrite(scope);
    if (write && granted.has(grantKey(null, write))) continue;
    if (all && !NOT_IN_ALL.has(scope)) continue;
    out.push({ id: scope, label: info.label, connectionId: null, scope });
  }
  const connections = await ctx.db
    .select({ id: schema.connectorConnections.id, label: schema.connectorConnections.label })
    .from(schema.connectorConnections)
    .where(
      and(
        eq(schema.connectorConnections.orgId, ctx.orgId),
        isNull(schema.connectorConnections.revokedAt),
        // A person's own connection reaches an agent only from that person, never through a card.
        isNull(schema.connectorConnections.ownerUserId),
      ),
    );
  const own = await mailConnectionIds(
    ctx.db,
    ctx.orgId,
    connections.map((c) => c.id),
  );
  const held = new Set([...granted].map((k) => k.split("|")[0]));
  for (const c of connections) {
    if (own.has(c.id) || held.has(c.id) || all) continue;
    out.push({ id: `connector:${c.id}`, label: c.label, connectionId: c.id, scope: CONNECTOR_ALL });
  }
  const { browserProfiles: p, browserProfileGrants: g } = schema;
  const profiles = await ctx.db
    .select({ id: p.id, name: p.name })
    .from(p)
    .where(
      and(
        eq(p.orgId, ctx.orgId),
        isNull(p.deletedAt),
        onSingleModeMachine,
        sql`not exists (select 1 from ${g} where ${g.profileId} = ${p.id} and ${g.agentId} = ${ctx.agentId})`,
      ),
    );
  for (const pr of profiles) {
    out.push({
      id: `browser-profile:${pr.id}`,
      label: `Browser profile "${pr.name}"`,
      connectionId: null,
      scope: "",
      profileId: pr.id,
    });
  }
  for (const e of await extensionStandings(ctx.db, ctx.orgId, granted)) out.push(...extensionAsks(e));
  return out;
}

/**
 * The workspace's extensions the agent has no access to at all, with the levels it may ask for (ADR 0275 §7):
 * `find_tools` names those a search is about, since their tools are never listed for it.
 */
export async function extensionsToAsk(ctx: Pick<ToolContext, "db" | "orgId" | "agentId">): Promise<BlockedExtension[]> {
  const granted = await grantedScopeKeys(ctx.db, ctx.orgId, ctx.agentId);
  return (await extensionStandings(ctx.db, ctx.orgId, granted))
    .filter((e) => e.level === "none" && e.offered.length > 0)
    .map((e) => ({
      name: e.name,
      tables: e.tables,
      permissions: extensionAsks(e).map(({ id, label }) => ({ id, label })),
    }));
}

/**
 * `request_permission`: an agent that lacks something a request needs asks
 * for it instead of failing. Always an approval (the existing card, "Esperando
 * você", push); approving turns it on for the agent (a connector: all its
 * tools, sensitive ones still ask every time; an extension: the level asked, as
 * its page sets it). Only those who give it access on the agent's page decide
 * (`decidingKeys` in approvals.ts), and the grant is theirs. Always listed (an
 * approved card still finds it once nothing is missing), with what is.
 * `pubsub`: an extension's level announced as the agent's page announces it.
 */
export function createPermissionToolSource(deps: { pubsub?: PubSub } = {}): ToolSource {
  return {
    name: "permissions",
    async tools(ctx) {
      const missing = await missingPermissions(ctx).catch(() => []);
      const byId = new Map(missing.map((m) => [m.id, m]));
      // An extension's levels share one entry (ADR 0275 §7), so the list stays short with many installs; the enum
      // still holds each id, which is what refuses a level the package doesn't offer.
      const extensions = new Map<string, { name: string; levels: string[] }>();
      for (const m of missing) {
        if (!m.extension) continue;
        const e = extensions.get(m.extension.id) ?? { name: m.extension.name, levels: [] };
        e.levels.push(m.extension.level);
        extensions.set(m.extension.id, e);
      }
      const listed = [
        ...missing.filter((m) => !m.extension).map((m) => `${m.id} (${m.label})`),
        ...[...extensions].map(([id, e]) => `extension:${id}:${e.levels.join("|")} ("${e.name}" extension)`),
      ];
      const levelWords =
        extensions.size > 0
          ? " An extension's :read looks up its records; its :write also creates and edits them (and deletes them where the extension lets agents)."
          : "";
      const tool: ToolDefinition = {
        name: REQUEST_PERMISSION_TOOL,
        description: `Ask a person to turn on something you don't have yet, when the request needs it: instead of giving up, working around it or telling the person to do it themselves. A card asks an admin; your turn pauses until they decide. ${
          missing.length
            ? `Not yet on for you: ${listed.join("; ")}.${levelWords}`
            : "Everything you can be given is already on."
        }${byId.has("issues:write") ? " A task goes on our board: ask for issues:write, never make it in another tool the person didn't name." : ""}`,
        scope: "",
        sensitive: true,
        inputSchema: {
          type: "object",
          properties: {
            permission: missing.length
              ? { type: "string", enum: missing.map((m) => m.id) }
              : { type: "string", maxLength: 200 },
          },
          required: ["permission"],
          additionalProperties: false,
        },
        describe(input) {
          const id = String(input.permission ?? "");
          const m = byId.get(id);
          // An extension's card says it is one and quotes the name its package chose, so it never reads as a
          // connector's of the same name; then the level asked, which the apps say in the person's language.
          const what = m?.extension
            ? `the "${m.extension.name}" extension (${extensionLevelWords(m.extension.level, m.extension.deletes)})`
            : (m?.label ?? id);
          return { title: `Turn on: ${what}` };
        },
        async execute(input, c) {
          const id = String(input.permission ?? "");
          // Read again: it may have been turned on (or the connector removed) while the card waited.
          const wanted = (await missingPermissions(c)).find((m) => m.id === id);
          if (!wanted) {
            const since = await extensionSince(c, id);
            if (since) return since;
            return {
              content: `Nothing to turn on: ${byId.get(id)?.label ?? id} is already on for you, or no longer exists.`,
            };
          }
          // The person who approved the card gave it, as on the agent's page.
          const [approval] = await c.db
            .select({ by: schema.approvals.decidedByUserId })
            .from(schema.approvals)
            .where(and(eq(schema.approvals.runId, c.runId), eq(schema.approvals.toolUseId, c.toolUseId ?? "")));
          const by = approval?.by ?? null;
          if (wanted.profileId) {
            await grantBrowserProfile(
              c.db,
              c.orgId,
              wanted.profileId,
              c.agentId,
              by ? { type: "person", id: by } : { type: "agent", id: c.agentId },
            );
            return {
              content: `Turned on: ${wanted.label}. Switch to it with browser_profile; carry on with the request.`,
            };
          }
          if (wanted.extension) {
            // Given by the person who approved, through the agent page's own call: only who manages the agent, never
            // above the package's cap, recorded and announced as there (ADR 0275 §7).
            if (!by) return { content: `Nothing turned on: no person approved ${wanted.label}.`, isError: true };
            const { id: extensionId, level } = wanted.extension;
            try {
              await setAgentExtension(c.db, deps, by, c.orgId, c.agentId, extensionId, level);
            } catch (error) {
              if (error instanceof ForbiddenError)
                return {
                  content: `Nothing turned on: the person who approved can't give you ${wanted.label} (only someone who manages you can). Say so; don't ask again in this turn.`,
                  isError: true,
                };
              if (error instanceof NotFoundError || error instanceof ValidationError)
                return {
                  content: `Nothing turned on: ${wanted.label} is no longer offered (the extension was removed or changed).`,
                  isError: true,
                };
              throw error;
            }
            return {
              content: `Turned on: ${wanted.label}. Its tools are yours from your next step (find_tools finds them if your list doesn't show them yet); carry on with the request.`,
            };
          }
          await grantScopes(c.db, c.orgId, c.agentId, [{ connectionId: wanted.connectionId, scope: wanted.scope }], by);
          return {
            content: `Turned on: ${wanted.label}. Its tools are yours from your next step; carry on with the request.`,
          };
        },
      };
      return [tool];
    },
  };
}

/**
 * An extension's level approved once nothing is left to turn on (ADR 0275 §7): the agent got it meanwhile, which is
 * good news, or the package stopped letting agents have it, or the install was turned off or removed while the card
 * waited, which change nothing and say so. Null for any other permission.
 */
async function extensionSince(c: ToolContext, id: string): Promise<ToolOutput | null> {
  const asked = /^extension:([^:]+):(read|write)$/.exec(id);
  if (!asked) return null;
  const granted = await grantedScopeKeys(c.db, c.orgId, c.agentId);
  const now = (await extensionStandings(c.db, c.orgId, granted)).find((e) => e.id === asked[1]);
  if (now && (now.level === "write" || now.level === asked[2]))
    return {
      content: `Nothing to turn on: you already have the "${now.name}" extension at that level; carry on with the request.`,
    };
  const gone = now
    ? `the "${now.name}" extension no longer lets agents do that`
    : "that extension was turned off or removed";
  return { content: `Nothing turned on: ${gone} since you asked. Say so in one line; don't ask again.`, isError: true };
}
