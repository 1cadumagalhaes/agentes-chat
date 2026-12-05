import { afterEach, describe, expect, test } from "bun:test";
import { OUTBOUND_MESSAGES } from "@agenteschat/adapters";
import type { Capabilities } from "@agenteschat/ato";
import { eq, schema, sql } from "@agenteschat/db";
import {
  agentLevelsOf,
  bindCredential,
  createExtensionToolSource,
  createToolGateway,
  decideApproval,
  isOutsideTool,
  recordRead,
  setAgentExtension,
  setExtensionStatus,
  type ToolContext,
  updateVaultItem,
  type VaultRun,
} from "../src";
import { toolKind } from "../src/tools/run-policy";
import {
  bindingRow,
  type ConnectionFixture,
  connectionDeps,
  installPackage,
  type Reply,
  type Sent,
  servicePackage,
  TOKEN,
} from "./connection-fixtures";
import { routineRun, runAskedBy, type VaultFixture, vaultSetup } from "./vault-fixtures";

/**
 * An extension's outside services as agents' tools (ADR 0276 §6.7): what an agent's level offers, what is checked
 * before a call runs or anyone is asked (the call still declared, values it takes, the address check, the person
 * behind and the Vault's rule for the item it would use), what a sensitive write and a routine's write ask, and what
 * the team's record keeps. The service is a fake socket: nothing reaches a network.
 */

let v: VaultFixture;
let c: ConnectionFixture;
afterEach(async () => {
  await v?.f.close();
  v = undefined as never;
});

const EVERYONE = {
  everyone: true,
  roleIds: [] as string[],
  userIds: [] as string[],
  allAgents: true,
  agentIds: [] as string[],
};

function service(sent: Sent): Reply {
  if (sent.path === "/me") return { status: 200, body: '{"login":"octo"}' };
  if (sent.path === "/notes") return { status: 201, body: '{"id":"n1"}' };
  if (sent.path.startsWith("/items/")) return { status: 200, body: '{"name":"first","note":"ok"}' };
  return { status: 200, body: '[{"id":1,"name":"one"},{"id":2,"name":"two"}]' };
}

async function ready(level: "read" | "write" | null = "write") {
  v = await vaultSetup();
  c = connectionDeps(v, service);
  const { id } = await installPackage(v, servicePackage());
  if (level) await setAgentExtension(v.f.db, { pubsub: v.f.pubsub }, v.ana.id, v.f.org.id, v.dev.id, id, level);
  const gateway = createToolGateway({ sources: [createExtensionToolSource(c.deps)] });
  return { id, gateway };
}

/** What reached the service but the key's own check (`me`, when a key is added). */
const sentCalls = () => c.service.sent.filter((s) => s.path !== "/me");

const addKey = (id: string, access: typeof EVERYONE = EVERYONE) =>
  bindCredential(v.f.db, c.deps, v.carla.id, v.f.org.id, id, "svc", "workspace", {
    create: { parts: { token: TOKEN }, access },
  });

/** A tool context for a run, as the executor gives it. */
async function ctxOf(run: VaultRun): Promise<ToolContext> {
  const [row] = await v.f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.id, run.runId));
  if (!row) throw new Error("no run");
  return {
    db: v.f.db,
    orgId: v.f.org.id,
    agentId: run.agentId,
    runId: run.runId,
    channelId: row.channelId,
    threadRootId: row.threadRootId ?? row.triggerMessageId,
    triggerMessageId: row.triggerMessageId,
  };
}

type Gateway = Awaited<ReturnType<typeof ready>>["gateway"];

const callsOf = async (gateway: Gateway, ctx: ToolContext) =>
  (await gateway.list(ctx))
    .map((t) => t.name)
    .filter((n) => n.includes("_svc_"))
    .sort();

const invoke = (gateway: Gateway, ctx: ToolContext, name: string, input: Record<string, unknown>) =>
  gateway.invoke(ctx, { toolUseId: crypto.randomUUID(), name, input });

/** The tool's output; fails when the call became an approval or anything else. */
async function output(gateway: Gateway, ctx: ToolContext, name: string, input: Record<string, unknown>) {
  const r = await invoke(gateway, ctx, name, input);
  if (r.type !== "result") throw new Error(`not run: ${r.type}`);
  return r.output;
}

describe("what agents are offered", () => {
  test("the calls their level allows, as outside data; `agents: false` never; no keys on the server, no calls", async () => {
    const { id, gateway } = await ready(null);
    const ctx = await ctxOf(await runAskedBy(v, v.dev.id, v.bruno.id));
    expect(await callsOf(gateway, ctx)).toEqual([]);
    await setAgentExtension(v.f.db, { pubsub: v.f.pubsub }, v.ana.id, v.f.org.id, v.dev.id, id, "read");
    // `me` (the key's check) says `agents: false`.
    expect(await callsOf(gateway, ctx)).toEqual(["support_svc_item", "support_svc_items"]);
    await setAgentExtension(v.f.db, { pubsub: v.f.pubsub }, v.ana.id, v.f.org.id, v.dev.id, id, "write");
    expect(await callsOf(gateway, ctx)).toEqual([
      "support_svc_item",
      "support_svc_items",
      "support_svc_note",
      "support_svc_rerun",
    ]);
    const tools = await gateway.list(ctx);
    const tool = (name: string) => {
      const found = tools.find((t) => t.name === name);
      if (!found) throw new Error(`no tool ${name}`);
      return found;
    };
    expect(tool("support_svc_item")).toMatchObject({ external: true, connectionId: id, scope: "extension:read" });
    expect(tool("support_svc_rerun")).toMatchObject({ external: true, sensitive: true, scope: "extension:write" });
    expect(tool("support_svc_note").sensitive).toBeUndefined();
    // A write acts outside the workspace (routines ask, the team's record keeps it); a read is a read.
    expect(toolKind(tool("support_svc_item"))).toEqual({ kind: "read" });
    expect(toolKind(tool("support_svc_note"))).toEqual({ kind: "external" });
    expect(toolKind(tool("support_svc_rerun"))).toEqual({ kind: "external" });
    expect(isOutsideTool(tool("support_svc_note"))).toBe(true);
    expect(isOutsideTool(tool("support_svc_item"))).toBe(false);
    // What a write acts on, for the team's record: its address without the query.
    expect(tool("support_svc_rerun").targets?.({ id: "42" })).toEqual(["url:api.example.com/items/42/rerun"]);
    expect(tool("support_svc_item").targets).toBeUndefined();

    // Without the Vault's keys and our own address, the server offers the tables and no call.
    const bare = createToolGateway({ sources: [createExtensionToolSource({ pubsub: v.f.pubsub })] });
    const names = (await bare.list(ctx)).map((t) => t.name);
    expect(names.some((n) => n.startsWith("support_tickets_"))).toBe(true);
    expect(names.filter((n) => n.includes("_svc_"))).toEqual([]);
  });

  test("a package of calls alone still offers levels on the agent's page", () => {
    const connection = { reads: ["items"], writes: ["note"], sensitive: [], agents: ["items"] };
    const caps = (agents: string[]) =>
      ({ tables: [], connections: [{ ...connection, agents }] }) as unknown as Capabilities;
    expect(agentLevelsOf(caps(["items"]))).toEqual(["read"]);
    expect(agentLevelsOf(caps(["note"]))).toEqual(["write"]);
    expect(agentLevelsOf(caps(["items", "note"]))).toEqual(["read", "write"]);
    expect(agentLevelsOf(caps([]))).toEqual([]);
  });
});

describe("a call", () => {
  test("a read runs with the Vault's check for the item it would use, and answers as outside data", async () => {
    const { id, gateway } = await ready("read");
    const ctx = await ctxOf(await runAskedBy(v, v.dev.id, v.bruno.id));
    const none = await output(gateway, ctx, "support_svc_item", { id: "1" });
    expect(none).toMatchObject({ isError: true, data: { code: "extension.call_key_missing" } });
    expect(none.content).toContain("Service isn't connected yet");
    expect(sentCalls()).toHaveLength(0);

    await addKey(id);
    const read = await output(gateway, ctx, "support_svc_item", { id: "1" });
    expect(read.isError).toBeFalsy();
    // The gateway frames it as outside data; the tool adds no block of its own.
    expect(read.content).toStartWith('<external_data source="support_svc_item">\nService answered (Item):\n');
    expect(read.content).toContain('"name": "first"');
    expect(read.content.match(/<external_data/g)).toHaveLength(1);
    expect(c.service.sent.at(-1)).toMatchObject({ method: "GET", path: "/items/1" });
    // A list says how many it holds; the declared query goes as written, with the agent's values after it.
    const list = await output(gateway, ctx, "support_svc_items", { owner: "acme", q: "open" });
    expect(list.data).toMatchObject({ call: "svc.items", count: 2 });
    expect(c.service.sent.at(-1)?.path).toBe("/repos/acme/items?per_page=20&q=open");
  });

  test("values the call can't take, or a call gone since the list, are refused before anything is sent", async () => {
    const { id, gateway } = await ready("read");
    await addKey(id);
    const ctx = await ctxOf(await runAskedBy(v, v.dev.id, v.bruno.id));
    const bad = await output(gateway, ctx, "support_svc_item", { id: ".." });
    expect(bad).toMatchObject({ isError: true, content: 'Not sent: id can\'t be "..".' });
    expect(sentCalls()).toHaveLength(0);
    const item = (await gateway.list(ctx)).find((t) => t.name === "support_svc_item");
    await setExtensionStatus(v.f.db, { pubsub: v.f.pubsub }, v.ana.id, v.f.org.id, id, "disabled");
    expect(await item?.checkCall?.({ id: "1" }, ctx)).toEqual({
      ok: false,
      message: "This extension no longer has that.",
    });
  });

  test("a sensitive write: a key the Vault won't let it use never becomes an approval; then one that says whose key", async () => {
    const { id, gateway } = await ready("write");
    await addKey(id, { ...EVERYONE, allAgents: false, agentIds: [v.infra.id] });
    const ctx = await ctxOf(await runAskedBy(v, v.dev.id, v.ana.id));
    const why = "The person asked to run the failed item again.";
    const refused = await output(gateway, ctx, "support_svc_rerun", { id: "42", why });
    expect(refused).toMatchObject({ isError: true, data: { code: "extension.call_key_not_shared" } });
    expect(refused.content).toContain("isn't shared with this agent");
    expect(await v.f.db.select().from(schema.approvals)).toHaveLength(0);

    const binding = await bindingRow(v, id);
    await updateVaultItem(v.deps, v.carla.id, v.f.org.id, binding?.itemId as string, { access: EVERYONE });
    const asked = await invoke(gateway, ctx, "support_svc_rerun", { id: "42", why });
    if (asked.type !== "approval") throw new Error(`not asked: ${asked.type}`);
    expect(asked.approval.title).toEndWith(": Run again");
    expect(asked.approval.detail).toBe("POST api.example.com/items/42/rerun · with the workspace's key");
    expect(sentCalls()).toHaveLength(0);

    await decideApproval({ db: v.f.db, pubsub: v.f.pubsub }, v.ana.id, v.f.org.id, asked.approval.id, {
      decision: "approve",
    });
    const [row] = await v.f.db.select().from(schema.approvals).where(eq(schema.approvals.id, asked.approval.id));
    if (!row) throw new Error("no approval");
    const ran = await gateway.executeApproved(ctx, row);
    expect(ran.content).toContain("Service answered (Run again):\ndone");
    expect(c.service.sent.at(-1)).toMatchObject({ method: "POST", path: "/items/42/rerun" });
    // The team's record sees what it acted on (ADR 0064).
    const [action] = await v.f.db.select().from(schema.teamActions);
    expect(action).toMatchObject({ source: "approval", tool: "support_svc_rerun" });
    expect(action?.targets).toContain("url:api.example.com/items/42/rerun");
  });

  test("a plain write runs for a person who could make it on a screen; without posting, the agent can't either", async () => {
    const { id, gateway } = await ready("write");
    await addKey(id);
    const ctx = await ctxOf(await runAskedBy(v, v.dev.id, v.bruno.id));
    const note = await output(gateway, ctx, "support_svc_note", { text: "Deploy finished" });
    expect(note.content).toContain('Service answered (Add a note):\n{\n "ref": "n1"\n}');
    expect(c.service.sent.at(-1)).toMatchObject({ method: "POST", path: "/notes", body: '{"text":"Deploy finished"}' });
    const [action] = await v.f.db.select().from(schema.teamActions);
    expect(action).toMatchObject({ source: "tool", tool: "support_svc_note" });
    expect(action?.targets).toContain("url:api.example.com/notes");

    await v.f.db.execute(
      sql`update org_roles set permissions = array_remove(permissions, 'post') where org_id = ${v.f.org.id}`,
    );
    const sent = sentCalls().length;
    const refused = await output(gateway, ctx, "support_svc_note", { text: "Deploy finished again" });
    expect(refused).toMatchObject({
      isError: true,
      content: "The person who asked can't make this change in the workspace's extensions.",
    });
    expect(sentCalls()).toHaveLength(sent);
    // Reading needs only what a member always has.
    expect((await output(gateway, ctx, "support_svc_item", { id: "1" })).isError).toBeFalsy();
  });

  test("a routine asks before any write; its reads just run", async () => {
    const { id, gateway } = await ready("write");
    await addKey(id);
    const ctx = await ctxOf(await routineRun(v, v.dev.id, v.bruno.id));
    const asked = await invoke(gateway, ctx, "support_svc_note", {
      text: "Deploy finished",
      why: "The routine reports each deploy to the service.",
    });
    expect(asked.type).toBe("approval");
    expect(sentCalls()).toHaveLength(0);
    expect((await output(gateway, ctx, "support_svc_item", { id: "1" })).isError).toBeFalsy();
  });

  test("an address or a write's text carrying what the run read in private is refused (ADR 0117)", async () => {
    const { id, gateway } = await ready("write");
    await addKey(id);
    const ctx = await ctxOf(await runAskedBy(v, v.dev.id, v.bruno.id));
    const secret = "The customer's card ends in 4242 and she lives at Rua das Flores 99";
    recordRead(ctx.runId, "support_tickets_find", `Ticket 7: ${secret}`);
    const inQuery = await output(gateway, ctx, "support_svc_items", {
      owner: "acme",
      q: "card ends in 4242 and she lives",
    });
    expect(inQuery).toMatchObject({
      isError: true,
      content: OUTBOUND_MESSAGES["outbound.private_text"],
      data: { code: "outbound.private_text" },
    });
    const inBody = await output(gateway, ctx, "support_svc_note", { text: secret });
    expect(inBody).toMatchObject({ isError: true, data: { code: "outbound.private_text" } });
    expect(sentCalls()).toHaveLength(0);
    // The agent's own words go.
    expect(
      (await output(gateway, ctx, "support_svc_note", { text: "Customer called about billing" })).isError,
    ).toBeFalsy();
    expect(sentCalls()).toHaveLength(1);
  });
});
