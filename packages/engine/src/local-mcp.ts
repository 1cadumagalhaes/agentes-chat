import {
  type AgentScope,
  type BrainTurnRequest,
  LOCAL_MCP_PROTOCOL,
  type LocalMcpTurn,
  PERMISSION_TIMEOUT_MESSAGE,
  PERMISSION_WAIT_MS,
  sealSecret,
  VAULT_PROTOCOL,
  vaultAad,
} from "@agenteschat/adapters";
import { and, type Database, eq, gt, like, schema, sql } from "@agenteschat/db";
import { coveringRules } from "./approval-rules";
import { NO_OWNER, OWNER_COLUMNS } from "./audience";
import { fedByRoutine, fromApp, isScreenRun, runAuthorityById } from "./authority";
import { cutMarked } from "./format";
import type { MachineCaller } from "./machine-hub";
import { requestVaultKey } from "./machine-provider";
import { routineKeysAllowed, routineKeysLent } from "./routine-keys";
import { postPauseCards, publishPauseCards } from "./run-tools";
import { agentOwnMcp } from "./sandbox";
import { APPROVAL_DETAIL_CHARS, actionHash } from "./tools/gateway";
import { canonicalJson } from "./tools/json-schema";
import { approvalsLevelOf } from "./tools/run-policy";
import { grantedScopeKeys, isAllowed, toolAccess, VAULT_LIST_TOOL, VAULT_READ_SCOPE } from "./tools/scopes";
import { recordVaultUse, releaseVaultKeys, type VaultDeps } from "./vault";

const { agentRuns, agents, approvals } = schema;

/**
 * The computer owner's MCP servers a Claude Code turn loads (ADR 0032, addendum 2026-12-02), as the turn's request
 * carries them: `personalMcp` for a runner before `LOCAL_MCP_PROTOCOL`, else `localMcp` by name. A server with Vault
 * keys gets them sealed to a one-use key of the computer, each bound to that server and variable (`vaultAad` use
 * `mcp`), released for the person behind the run like a command's (ADR 0144). A server whose picked keys can't be
 * released (not shared, "See the Vault" off, a routine that doesn't lend them) is left out of the turn; one linked by
 * name only (`auto`) loads without the keys it can't have; the others load.
 * `warm`: nothing is released, and a turn with keys is not warmed (null): its process starts with the keys.
 */
export async function ownMcpFields(
  deps: { db: Database; vault?: VaultDeps; hub?: MachineCaller },
  turn: {
    orgId: string;
    agentId: string;
    runId: string;
    session?: { machineId: string };
    account?: unknown;
  },
  agent: AgentScope,
  warm: boolean,
  signal?: AbortSignal,
): Promise<Pick<BrainTurnRequest, "personalMcp" | "localMcp"> | null> {
  // A run an app's message started (ADR 0252) loads none, whatever the approvals level: a person outside the workspace
  // never drives the owner's servers. Nor does a screen's run (ADR 0275), which reads only its extension's records.
  const authority = await runAuthorityById(deps.db, turn.orgId, turn.runId);
  if (fromApp(authority) || isScreenRun(authority)) return {};
  const own = await agentOwnMcp(deps.db, turn);
  if (!own) return {};
  if ("personal" in own) return { personalMcp: true };
  const hiding = (name: string) => {
    const hidden = own.servers.find((s) => s.name === name)?.hidden;
    return hidden?.length ? { hidden } : {};
  };
  const keyed = own.servers.filter((s) => s.keys?.length || s.auto?.length);
  const plain = own.servers.filter((s) => !keyed.includes(s)).map((s) => ({ name: s.name }));
  if (keyed.length && warm) return null;
  const sealed = keyed.length ? await sealKeys(deps, turn, agent, keyed, signal).catch(() => null) : null;
  // A server whose keys are only linked by name loads without the ones this turn can't have, as it did before.
  const linkedOnly = keyed
    .filter((s) => !s.keys?.length && !sealed?.servers.some((x) => x.name === s.name))
    .map((s) => ({ name: s.name }));
  const servers = [...plain, ...linkedOnly, ...(sealed?.servers ?? [])].map((s) => ({ ...s, ...hiding(s.name) }));
  return { localMcp: { servers, ...(sealed ? { keyId: sealed.keyId } : {}) } };
}

async function sealKeys(
  deps: { db: Database; vault?: VaultDeps; hub?: MachineCaller },
  turn: { orgId: string; agentId: string; runId: string; session?: { machineId: string } },
  agent: AgentScope,
  keyed: { name: string; keys?: string[]; auto?: string[] }[],
  signal?: AbortSignal,
): Promise<{ keyId: string; servers: NonNullable<LocalMcpTurn["servers"]> } | null> {
  const { vault, hub } = deps;
  const machineId = turn.session?.machineId;
  if (!vault || !hub || !machineId) return null;
  const status = await hub.status(machineId);
  if (!status || status.protocol < Math.max(VAULT_PROTOCOL, LOCAL_MCP_PROTOCOL)) return null;
  const granted = await grantedScopeKeys(deps.db, turn.orgId, turn.agentId);
  if (!isAllowed(toolAccess(granted, { name: VAULT_LIST_TOOL, scope: VAULT_READ_SCOPE }))) return null;
  const run = { orgId: turn.orgId, agentId: turn.agentId, runId: turn.runId };
  const lent = await routineLends(deps.db, run);
  const released: { server: string; keys: { name: string; value: string; itemId: string }[] }[] = [];
  for (const s of keyed) {
    const names = s.keys ?? [];
    if (names.length && !(await lent(names))) continue;
    const keys = names.length ? await releaseVaultKeys(vault, run, names).catch(() => null) : [];
    if (!keys) continue;
    // A key linked by its name only is the server's if this turn may have it: without it the server loads as before.
    for (const name of s.auto ?? []) {
      if (await lent([name])) keys.push(...(await releaseVaultKeys(vault, run, [name]).catch(() => [])));
    }
    if (keys.length) released.push({ server: s.name, keys });
  }
  if (released.length === 0) return null;
  const key = await requestVaultKey(hub, machineId, agent, "give Vault keys to MCP servers", signal);
  const servers = await Promise.all(
    released.map(async (r) => ({
      name: r.server,
      keys: await Promise.all(
        r.keys.map(async (k) => ({
          name: k.name,
          box: await sealSecret(
            key.publicKey,
            k.value,
            vaultAad({ keyId: key.keyId, agentId: agent.id, use: { kind: "mcp", server: r.server, name: k.name } }),
          ),
        })),
      ),
    })),
  );
  const items = new Set(released.flatMap((r) => r.keys.map((k) => k.itemId)));
  await Promise.all([...items].map((itemId) => recordVaultUse(vault, run, itemId, { action: "key" }).catch(() => {})));
  return { keyId: key.keyId, servers };
}

/**
 * A run that a routine feeds gets only the keys that routine lends (ADR 0144 §2): its own run the keys its creator
 * listed, a run its work or report woke the keys listed for it. Text from outside may have woken it, and a local server
 * holding a key could send it anywhere.
 */
async function routineLends(db: Database, run: { orgId: string; agentId: string; runId: string }) {
  const authority = await runAuthorityById(db, run.orgId, run.runId);
  if (!fedByRoutine(authority)) return async (_names: string[]) => true;
  const brief = authority.kind === "person" ? null : authority.brief;
  if (!brief) return async (_names: string[]) => false;
  const at = { orgId: run.orgId, agentId: run.agentId, routineId: brief.routineId };
  return (names: string[]) =>
    authority.kind === "routine" ? routineKeysAllowed(db, at, names) : routineKeysLent(db, at, names);
}

// ── Approvals for their tools ─────────────────────────────────────────────────

/** A tool of a server other than our bridge, as Claude Code names it (`mcp__<server>__<tool>`). */
const LOCAL_TOOL = /^mcp__(.+?)__(.+)$/;

/** The server and tool of a local MCP server's tool name; null for ours (`mcp__agentes__…`) and any other tool. */
export function localMcpTool(name: string): { server: string; tool: string } | null {
  const m = LOCAL_TOOL.exec(name);
  if (!m?.[1] || !m[2] || m[1] === "agentes") return null;
  return { server: m[1], tool: m[2] };
}

/** Claude Code's name for a server in its tools' names: each character outside `[A-Za-z0-9_-]` becomes `_`. */
const toolServerName = (server: string) => server.replace(/[^A-Za-z0-9_-]/g, "_");

/**
 * Whether whoever manages the agent hid this tool of the owner's server from it (`OwnMcpPick.hidden`). The runner
 * already keeps it out of the model's tools (`OWN_MCP_TOOLS_PROTOCOL`); this refuses a call that reaches us anyway.
 */
async function hiddenTool(
  db: Database,
  ctx: { orgId: string; agentId: string },
  local: { server: string; tool: string },
) {
  const [row] = await db
    .select({ servers: agents.ownMcpServers })
    .from(agents)
    .where(and(eq(agents.orgId, ctx.orgId), eq(agents.id, ctx.agentId)));
  return (row?.servers ?? []).some(
    (s) => toolServerName(s.name) === local.server && (s.hidden ?? []).includes(local.tool),
  );
}

/** Most cards a run opens for these tools in 10 minutes: past it the agent is told to go on with what it may do. */
export const LOCAL_TOOL_CARDS = 10;

const allow = () => JSON.stringify({ behavior: "allow" });
const deny = (message: string, code: string) => JSON.stringify({ behavior: "deny", message, code });
const pending = (id: string) => JSON.stringify({ status: "pending", request_id: id });

/**
 * The permission prompt for a tool of the owner's own MCP servers in a run outside a mission (ADR 0032, addendum
 * 2026-12-02). It follows the agent's approvals level (ADR 0173): "Nunca perguntar" runs it; "Só o que é arriscado"
 * runs a tool someone approved for good ("Aprovar sempre", a rule on the tool's full name) and asks for any other;
 * "Sempre perguntar" asks every time. Asking posts an approval card in the run's conversation and answers `pending`:
 * the runner asks again with the `request_id` until a person decides or its wait ends, so the call runs right after
 * the approval with no second call. Null: not such a tool, or a `request_id` that isn't one of these.
 */
export async function localToolPrompt(
  deps: { db: Database; pubsub?: Parameters<typeof publishPauseCards>[0]["pubsub"] },
  ctx: { orgId: string; agentId: string; runId: string },
  args: Record<string, unknown>,
  now = new Date(),
): Promise<string | null> {
  const { db } = deps;
  const requestId = typeof args.request_id === "string" ? args.request_id : "";
  if (requestId) return answerOf(db, ctx, requestId, now);
  const name = typeof args.tool_name === "string" ? args.tool_name.slice(0, 64) : "";
  const local = localMcpTool(name);
  if (!local || !ctx.runId) return null;
  if (await hiddenTool(db, ctx, local)) {
    return deny(
      `${local.tool} of ${local.server} is hidden from you: whoever manages you turned it off in your tools. Don't call it; go on with the tools you have, or say what you need.`,
      "hidden",
    );
  }
  const level = await approvalsLevelOf(db, ctx.orgId, ctx.agentId);
  if (level === "never") return allow();
  const rule = { orgId: ctx.orgId, agentId: ctx.agentId, connectionId: null };
  if (level === "risky" && (await coveringRules(db, rule, { tool: name, actions: [] }))) return allow();
  const input =
    typeof args.input === "object" && args.input !== null && !Array.isArray(args.input)
      ? (args.input as Record<string, unknown>)
      : {};
  const hash = actionHash({ tool: name, scope: "", connectionId: null, params: input });
  const [open] = await db
    .select({ id: approvals.id })
    .from(approvals)
    .where(
      and(
        eq(approvals.runId, ctx.runId),
        eq(approvals.actionHash, hash),
        eq(approvals.status, "pending"),
        gt(approvals.expiresAt, now),
      ),
    );
  // Asked again while its card is open (Claude Code retries): the same card.
  if (open) return pending(open.id);
  const [{ recent = 0 } = {}] = await db
    .select({ recent: sql<number>`count(*)::int` })
    .from(approvals)
    .where(
      and(
        eq(approvals.runId, ctx.runId),
        like(approvals.tool, "mcp\\_\\_%"),
        gt(approvals.createdAt, new Date(now.getTime() - 10 * 60_000)),
      ),
    );
  if (recent >= LOCAL_TOOL_CARDS) {
    return deny(
      `Too many calls to approve in a row (at most ${LOCAL_TOOL_CARDS} in 10 minutes). Go on with what you may do, or say what you need and stop.`,
      "tooMany",
    );
  }
  const [[run], [owner = NO_OWNER] = []] = await Promise.all([
    db.select().from(agentRuns).where(eq(agentRuns.id, ctx.runId)),
    db
      .select(OWNER_COLUMNS)
      .from(agents)
      .where(and(eq(agents.orgId, ctx.orgId), eq(agents.id, ctx.agentId))),
  ]);
  if (run?.status !== "running") return deny("This run isn't working right now.", "unknown");
  const toolUseId = typeof args.tool_use_id === "string" && args.tool_use_id ? args.tool_use_id : crypto.randomUUID();
  const posted = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(approvals)
      .values({
        orgId: ctx.orgId,
        runId: ctx.runId,
        agentId: ctx.agentId,
        channelId: run.channelId,
        threadRootId: run.threadRootId,
        toolUseId: `local:${toolUseId}`.slice(0, 200),
        tool: name,
        scope: "",
        params: input,
        actionHash: hash,
        title: cutMarked(`${local.tool} (${local.server})`, 300),
        detail: cutMarked(canonicalJson(input), APPROVAL_DETAIL_CHARS),
        ownerUserId: owner.ownerUserId,
        ownerRoleId: owner.ownerRoleId,
        expiresAt: new Date(now.getTime() + PERMISSION_WAIT_MS),
        // "Aprovar sempre" keeps the whole tool; an agent that always asks keeps nothing for good (ADR 0173).
        approveAlways: level === "risky" ? { tool: name, actions: [] } : null,
        highRisk: false,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) return null;
    return { row, cards: await postPauseCards(tx, run, { approvals: [row], questions: [], secretRequestIds: [] }) };
  });
  if (!posted) return deny("This call is already waiting for a person.", "unknown");
  await publishPauseCards(deps, run, posted.cards).catch(() => {});
  return pending(posted.row.id);
}

/** A card's answer, read again by the runner while it waits. Approved, it is marked done: the call runs on the computer. */
async function answerOf(
  db: Database,
  ctx: { orgId: string; agentId: string; runId: string },
  id: string,
  now: Date,
): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id) || !ctx.runId) return null;
  const [row] = await db
    .select()
    .from(approvals)
    .where(and(eq(approvals.id, id), eq(approvals.runId, ctx.runId), eq(approvals.agentId, ctx.agentId)));
  if (!row || !localMcpTool(row.tool)) return null;
  if (row.status === "approved") {
    if (!row.executedAt) {
      await db
        .update(approvals)
        .set({ executedAt: now, result: { content: "Run on the computer." } })
        .where(eq(approvals.id, row.id));
    }
    return allow();
  }
  if (row.status === "refused") {
    const why = row.reason ? ` They said: ${row.reason}` : "";
    return deny(`A person said no.${why} Don't call it again; go on another way or say what you need.`, "person");
  }
  if (row.status === "pending" && row.expiresAt > now) return pending(row.id);
  return deny(PERMISSION_TIMEOUT_MESSAGE, "expired");
}
