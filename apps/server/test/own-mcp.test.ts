import { afterEach, expect, test } from "bun:test";
import { MACHINE_PROTOCOL_VERSION, type ServerFrame } from "@agenteschat/adapters";
import { browser, createTestServer, pairComputer, seedOrg, signUp, type TestServer } from "./harness";

let t: TestServer;
afterEach(() => t.close());

const RUNNER = {
  hostname: "mac",
  os: "darwin",
  arch: "arm64",
  version: "0.5.0",
  protocol: MACHINE_PROTOCOL_VERSION,
  workspace: "/Users/w/agentes",
};

type Turn = Extract<ServerFrame, { type: "request"; op: "brain.turn" }>;

/** A connected runner that ends every brain turn at once and keeps what each one asked for. */
function fakeRunner() {
  const hub = t.engine.machineHub;
  const turns: Turn[] = [];
  const reply = (frame: unknown) => hub.message(conn, JSON.stringify(frame));
  const conn = hub.open({
    send(text: string) {
      const frame = JSON.parse(text) as ServerFrame;
      if (frame.type !== "request") return;
      setTimeout(() => {
        const ok = (data: unknown) => void reply({ type: "result", id: frame.id, ok: true, data });
        if (frame.op === "brain.turn") {
          turns.push(frame);
          const final = { type: "done", text: "ok", session: { id: frame.session.id } };
          return void reply({ type: "brain.done", runId: frame.runId }).then(() => ok({ runId: frame.runId, final }));
        }
        return ok({ size: 0 });
      }, 1);
    },
    close() {},
  });
  return { turns, hello: (token: string) => reply({ type: "hello", token, ...RUNNER, exec: true }) };
}

test("own MCP servers: whoever connected the computer turns them on, and Claude Code's next turn there loads them", async () => {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId, channelId, agentId } = await seedOrg(owner);
  const api = (path: string, init?: Parameters<typeof owner>[1]) =>
    owner(`/api/app/organizations/${orgId}${path}`, init);
  const paired = await pairComputer(t, api, { ...RUNNER, exec: true }, { name: "MacBook" });
  await api(`/agents/${agentId}/computer/target`, { method: "PUT", json: { machineId: paired.machineId } });
  const runner = fakeRunner();
  await runner.hello(paired.token);
  expect((await api(`/agents/${agentId}/brain`, { method: "PUT", json: { brain: "claude_code" } })).status).toBe(200);
  const view = async () => ((await (await api(`/agents/${agentId}/computer`)).json()) as { ownMcp: unknown }).ownMcp;
  const ask = async (body: string) => {
    await api(`/channels/${channelId}/messages`, { json: { body } });
    for (let i = 0; i < 5; i++) await t.drain();
    return runner.turns.at(-1);
  };

  expect(await view()).toEqual({ on: false, blocked: null });
  expect((await ask("@dev oi"))?.personalMcp).toBe(false);

  const on = await api(`/agents/${agentId}/computer/own-mcp`, { method: "PUT", json: { on: true } });
  expect(on.status).toBe(200);
  expect(await on.json()).toEqual({ on: true, blocked: null });
  expect(await view()).toEqual({ on: true, blocked: null });
  expect((await ask("@dev de novo"))?.personalMcp).toBe(true);
  expect(runner.turns).toHaveLength(2);

  // Same-origin only, as every change.
  const forged = await api(`/agents/${agentId}/computer/own-mcp`, {
    method: "PUT",
    json: { on: false },
    origin: "https://evil.example",
  });
  expect(forged.status).toBe(403);
});
