import { afterEach, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { LIMITS } from "@agenteschat/ato";
import { eq, schema } from "@agenteschat/db";
import { zip } from "@agenteschat/engine";
import { type ModelRequest, systemText } from "@agenteschat/providers";
import type { FakeReply } from "@agenteschat/providers/testing";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp, type TestServer } from "./harness";

/**
 * Agents working in place on an extension's screen (ADR 0275), through the app API: a person starts a request, reads
 * it, stops it or goes on with it in their DM; nobody else sees any of it.
 */

let t: TestServer;
afterEach(async () => {
  await t?.close();
  t = undefined as never;
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The support example with a button that asks an agent for a ticket's priority, as the `.agentes` file an app sends. */
function screenPackage() {
  const root = join(import.meta.dir, "../../../examples/extensions/support");
  const files: [string, string][] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir).sort()) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else files.push([relative(root, full), readFileSync(full, "utf8")]);
    }
  };
  walk(root);
  const at = files.findIndex(([path]) => path === "views/ticket.json");
  const view = JSON.parse(files[at]?.[1] ?? "{}") as { root: { actions: unknown[] } };
  view.root.actions.push({
    type: "Button",
    label: "Suggest a priority",
    on: {
      press: {
        "agent.run": "Suggest this ticket's priority",
        table: "tickets",
        id: "=params.id",
        returns: { priority: "tickets.priority" },
        apply: [{ "data.update": "tickets", id: "=params.id", values: { priority: "=answer.priority" } }],
      },
    },
  });
  files[at] = ["views/ticket.json", JSON.stringify(view)];
  return Buffer.from(zip(files)).toString("base64");
}

/** The fake model: a screen's run answers once through `answer_screen`, then stops; anything else says "ok". */
function reply(req: ModelRequest): FakeReply {
  if (!systemText(req.system).includes("# How you work here")) return { chunks: ["ok"] };
  const last = req.messages.at(-1);
  const answered = typeof last?.content !== "string" && last?.content.some((b) => b.type === "tool_result");
  return answered
    ? { chunks: ["Done."] }
    : {
        chunks: [],
        toolUses: [{ name: "answer_screen", input: { answer: { priority: "high" }, why: "Checkout is down" } }],
      };
}

/** A workspace with the package installed, its agent at `read` on it, and one ticket. */
async function scene() {
  t = await createTestServer({ reply, env: { ALLOW_SIGNUP: "true" } });
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId, agentId } = await seedOrg(owner);
  const api = (path: string, init?: Parameters<typeof owner>[1]) =>
    owner(`/api/app/organizations/${orgId}${path}`, init);
  const file = screenPackage();
  const { preview } = (await (await api("/extensions/preview", { json: { file } })).json()) as {
    preview: { sha256: string; changes: string[] };
  };
  // Asking agents is a change of its own the person installing it agrees to.
  expect(preview.changes).toContain("agentRuns");
  const installed = await api("/extensions", { json: { file, sha256: preview.sha256, accept: preview.changes } });
  expect(installed.status).toBe(201);
  const { extension } = (await installed.json()) as { extension: { id: string } };
  const base = `/extensions/${extension.id}`;
  const detail = (await (await api(base)).json()) as { extension: { capabilities: { agentRuns: boolean } } };
  expect(detail.extension.capabilities.agentRuns).toBe(true);
  expect(
    (await api(`/agents/${agentId}/extensions/${extension.id}`, { method: "PUT", json: { level: "read" } })).status,
  ).toBe(200);
  const written = await api(`${base}/records`, {
    json: { op: "insert", table: "tickets", values: { subject: "Checkout is down", customer: "Rita Lima" } },
  });
  const { record } = (await written.json()) as { record: { id: string } };
  const body = {
    agentId,
    request: "Suggest this ticket's priority",
    returns: { priority: "tickets.priority" },
    record: { table: "tickets", id: record.id },
  };
  return { owner, api, orgId, agentId, extensionId: extension.id, base, body };
}

type RunView = { id: string; runId: string; roomId: string; status: string; code: string | null };

test("agent runs API: start, read, stop and go on, for who asked only", async () => {
  const { owner, api, orgId, agentId, extensionId, base, body } = await scene();
  const started = await api(`${base}/agent-runs`, { json: body });
  expect(started.status).toBe(201);
  const view = (await started.json()) as RunView;
  expect(view).toMatchObject({
    extensionId,
    agentId,
    status: "running",
    code: null,
    answer: null,
    why: null,
    failedText: null,
    current: null,
    continuedChannelId: null,
    endedAt: null,
  });
  for (const id of [view.id, view.runId, view.roomId]) expect(id).toMatch(UUID);
  expect(await (await api(`${base}/agent-runs/${view.id}`)).json()).toMatchObject({ id: view.id, status: "running" });

  // Another member of the workspace: nothing of it, by any route.
  const member = await joinByInvitation(t, owner, orgId, "member@example.com");
  for (const [path, init] of [
    [`${base}/agent-runs/${view.id}`, undefined],
    [`${base}/agent-runs/${view.id}/stop`, { json: {} }],
    [`${base}/agent-runs/${view.id}/continue`, { json: {} }],
  ] as const) {
    const res = await member(`/api/app/organizations/${orgId}${path}`, init);
    expect([path, res.status]).toEqual([path, 404]);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("extension.agent_run.not_found");
  }
  // Its room's messages are no one's to read, the person's either: only its steps reach them, live.
  expect((await api(`/channels/${view.roomId}/messages`)).status).toBeGreaterThanOrEqual(403);

  // The run works and answers; the record is untouched until the person applies it.
  await t.drain();
  expect(await (await api(`${base}/agent-runs/${view.id}`)).json()).toMatchObject({
    status: "answered",
    code: null,
    answer: { priority: "high" },
    why: "Checkout is down",
    current: { priority: "normal" },
  });
  // Going on in their DM: once, the same conversation after.
  const going = await api(`${base}/agent-runs/${view.id}/continue`, { json: {} });
  expect(going.status).toBe(200);
  const { channelId } = (await going.json()) as { channelId: string };
  expect(channelId).toMatch(UUID);
  expect(await (await api(`${base}/agent-runs/${view.id}/continue`, { json: {} })).json()).toEqual({ channelId });

  // Stopped: it ends as stopped, with nothing to go on with.
  const second = (await (await api(`${base}/agent-runs`, { json: body })).json()) as RunView;
  const stopped = await api(`${base}/agent-runs/${second.id}/stop`, { json: {} });
  expect(stopped.status).toBe(200);
  expect(await stopped.json()).toMatchObject({ id: second.id, status: "stopped", code: "stopped" });
  const nothing = await api(`${base}/agent-runs/${second.id}/continue`, { json: {} });
  expect(nothing.status).toBe(409);
  expect(((await nothing.json()) as { error: { code: string } }).error.code).toBe(
    "extension.agent_run.nothing_to_continue",
  );
});

test("agent runs API: session, CSRF, body limits, the shape's check and the caps, before anything starts", async () => {
  const { api, orgId, base, body } = await scene();
  const runs = async () => (await t.db.select().from(schema.extensionAgentRuns)).length;
  const codeOf = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;

  // Without a session, from another site, or larger than a request can be: refused, and nothing starts.
  expect((await browser(t)(`/api/app/organizations/${orgId}${base}/agent-runs`, { json: body })).status).toBe(401);
  expect((await api(`${base}/agent-runs`, { json: body, origin: "https://evil.example" })).status).toBe(403);
  const huge = await api(`${base}/agent-runs`, { json: { ...body, request: "x".repeat(40 * 1024) } });
  expect(huge.status).toBe(413);
  expect(await codeOf(huge)).toBe("extension.request_too_large");
  // Past the request's limit, or an answer's shape the package doesn't have.
  const long = await api(`${base}/agent-runs`, { json: { ...body, request: "x".repeat(LIMITS.textChars + 1) } });
  expect(long.status).toBe(400);
  expect(await codeOf(long)).toBe("extension.agent_run.bad_request");
  const shape = await api(`${base}/agent-runs`, { json: { ...body, returns: { priority: "tickets.nothing" } } });
  expect(shape.status).toBe(400);
  expect(await codeOf(shape)).toBe("extension.agent_run.bad_returns");
  expect((await api(`${base}/agent-runs`, { json: { ...body, returns: 7 } })).status).toBe(400);
  expect((await api(`${base}/agent-runs/not-an-id`)).status).toBe(400);
  expect(await runs()).toBe(0);
  // An extension that isn't installed, and a workspace that isn't theirs.
  const elsewhere = `/extensions/${crypto.randomUUID()}/agent-runs`;
  expect((await api(elsewhere, { json: body })).status).toBe(404);
  const eve = browser(t);
  await signUp(eve, "eve@example.com");
  expect((await eve(`/api/app/organizations/${orgId}${base}/agent-runs`, { json: body })).status).toBe(403);
  expect(await runs()).toBe(0);

  // Two open at a time, then 30 an hour.
  const first = (await (await api(`${base}/agent-runs`, { json: body })).json()) as RunView;
  expect((await api(`${base}/agent-runs`, { json: body })).status).toBe(201);
  const busy = await api(`${base}/agent-runs`, { json: body });
  expect(busy.status).toBe(409);
  expect(await codeOf(busy)).toBe("extension.agent_run.busy");
  const [template] = await t.db
    .select()
    .from(schema.extensionAgentRuns)
    .where(eq(schema.extensionAgentRuns.id, first.id));
  if (!template) throw new Error("no ledger");
  await t.db.update(schema.extensionAgentRuns).set({ status: "stopped", code: "stopped", endedAt: new Date() });
  for (let i = await runs(); i < LIMITS.agentRunsPerHour; i++) {
    await t.db.insert(schema.extensionAgentRuns).values({
      ...template,
      id: crypto.randomUUID(),
      runId: crypto.randomUUID(),
      status: "answered",
      createdAt: new Date(Date.now() - 30 * 60_000),
    });
  }
  const tooMany = await api(`${base}/agent-runs`, { json: body });
  expect(tooMany.status).toBe(429);
  expect(await codeOf(tooMany)).toBe("extension.agent_run.too_many");
});

test("the OpenAPI document lists the agent runs routes", async () => {
  t = await createTestServer();
  const doc = (await (await t.app.request("/api/openapi.json")).json()) as {
    paths: Record<string, Record<string, unknown>>;
  };
  const base = "/app/organizations/{orgId}/extensions/{extensionId}/agent-runs";
  expect(Object.keys(doc.paths[base] ?? {})).toEqual(["post"]);
  expect(Object.keys(doc.paths[`${base}/{id}`] ?? {})).toEqual(["get"]);
  expect(Object.keys(doc.paths[`${base}/{id}/stop`] ?? {})).toEqual(["post"]);
  expect(Object.keys(doc.paths[`${base}/{id}/continue`] ?? {})).toEqual(["post"]);
});
