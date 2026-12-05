import { afterEach, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { zip } from "@agenteschat/engine";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp, type TestServer } from "./harness";

let t: TestServer;
afterEach(async () => {
  await t?.close();
  t = undefined as never;
});

/** An example extension (`examples/extensions/<name>`) as the base64 `.agentes` file an app sends. */
function examplePackage(name: string) {
  const root = join(import.meta.dir, "../../../examples/extensions", name);
  const files: [string, string][] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir).sort()) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else files.push([relative(root, full), readFileSync(full, "utf8")]);
    }
  };
  walk(root);
  return Buffer.from(zip(files)).toString("base64");
}

test("extensions API: preview, install with consent, screens' queries and writes, agents' access, remove", async () => {
  t = await createTestServer();
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId, agentId } = await seedOrg(owner);
  const api = (path: string, init?: Parameters<typeof owner>[1]) =>
    owner(`/api/app/organizations/${orgId}${path}`, init);
  const file = examplePackage("crm");

  const previewed = await api("/extensions/preview?locale=pt-BR", { json: { file } });
  expect(previewed.status).toBe(200);
  const { preview } = (await previewed.json()) as { preview: { sha256: string; changes: string[]; key: string } };
  expect(preview.key).toBe("acme.crm");
  expect((await api("/extensions/preview", { json: {} })).status).toBe(400);
  const broken = await api("/extensions/preview", { json: { file: Buffer.from("nope").toString("base64") } });
  expect(broken.status).toBe(400);
  expect(((await broken.json()) as { error: { code: string } }).error.code).toBe("extension.not_a_package");

  const unseen = await api("/extensions", { json: { file, sha256: preview.sha256, accept: [] } });
  expect(unseen.status).toBe(409);
  expect(((await unseen.json()) as { error: { code: string } }).error.code).toBe("extension.consent_needed");
  const installed = await api("/extensions", { json: { file, sha256: preview.sha256, accept: preview.changes } });
  expect(installed.status).toBe(201);
  const { extension } = (await installed.json()) as { extension: { id: string; pages: { view: string }[] } };
  expect(extension.pages.map((p) => p.view)).toEqual(["pipeline", "contacts", "overview"]);
  const base = `/extensions/${extension.id}`;

  const detail = (await (await api(base)).json()) as { extension: { bundle: { views: Record<string, unknown> } } };
  expect(Object.keys(detail.extension.bundle.views)).toContain("pipeline");

  const invalid = await api(`${base}/records`, { json: { op: "insert", table: "deals", values: { title: "x" } } });
  expect(invalid.status).toBe(422);
  expect(await invalid.json()).toEqual({
    error: {
      code: "extension.invalid_record",
      message: "Some fields need a fix",
      params: { problems: [{ field: "company", code: "ato.required", message: '"company" is required' }] },
    },
  });
  const written = await api(`${base}/records`, {
    json: { op: "insert", table: "deals", values: { company: "Acme", value: 1500 } },
  });
  expect(written.status).toBe(200);
  const queried = await api(`${base}/query`, {
    json: {
      queries: [
        { table: "deals", where: [{ field: "stage", op: "eq", value: "lead" }] },
        { table: "deals", sum: "value" },
        { table: "nope" },
      ],
    },
  });
  expect(queried.status).toBe(200);
  const { results } = (await queried.json()) as { results: unknown[] };
  expect(results[0]).toMatchObject({ ok: true, result: { rows: [{ company: "Acme", value: 1500, stage: "lead" }] } });
  expect(results[1]).toEqual({ ok: true, result: { value: 1500 } });
  expect(results[2]).toMatchObject({ ok: false, error: { code: "extension.no_table" } });

  const granted = await api(`/agents/${agentId}/extensions/${extension.id}`, {
    method: "PUT",
    json: { level: "write" },
  });
  expect(granted.status).toBe(200);
  expect(await (await api(`/agents/${agentId}/extensions`)).json()).toEqual({
    extensions: [{ extensionId: extension.id, level: "write" }],
  });
  expect(await (await api(`${base}/agents`)).json()).toEqual({ agents: [{ agentId, level: "write" }] });

  // A member uses the screens but doesn't install, turn off or remove.
  const member = await joinByInvitation(t, owner, orgId, "member@example.com");
  const memberApi = (path: string, init?: Parameters<typeof member>[1]) =>
    member(`/api/app/organizations/${orgId}${path}`, init);
  expect((await memberApi("/extensions/preview", { json: { file } })).status).toBe(403);
  expect((await memberApi(base, { method: "PATCH", json: { status: "disabled" } })).status).toBe(403);
  expect((await memberApi(`${base}/query`, { json: { queries: [{ table: "deals", count: true }] } })).status).toBe(200);

  expect((await api(base, { method: "PATCH", json: { status: "disabled" } })).status).toBe(200);
  expect(await (await memberApi("/extensions")).json()).toEqual({ extensions: [] });
  expect((await api(base, { method: "DELETE" })).status).toBe(204);
  expect((await api(base)).status).toBe(404);
});

test("content that comes with a package (ADR 0275 §12): counted in the preview, read in the person's language, never written", async () => {
  t = await createTestServer();
  const owner = browser(t);
  const { user } = (await (await signUp(owner, "owner@example.com")).json()) as { user: { id: string } };
  const { orgId } = await seedOrg(owner);
  const api = (path: string, init?: Parameters<typeof owner>[1]) =>
    owner(`/api/app/organizations/${orgId}${path}`, init);
  const file = examplePackage("courses");

  const { preview } = (await (await api("/extensions/preview?locale=pt-BR", { json: { file } })).json()) as {
    preview: { sha256: string; changes: string[]; tables: { name: string; label: string; content: number | null }[] };
  };
  expect(preview.tables.map((x) => [x.name, x.label, x.content])).toEqual([
    ["courses", "Cursos", 3],
    ["lessons", "Aulas", 9],
    ["progress", "Progresso", null],
  ]);
  const installed = await api("/extensions", { json: { file, sha256: preview.sha256, accept: preview.changes } });
  expect(installed.status).toBe(201);
  const { extension } = (await installed.json()) as { extension: { id: string } };
  const base = `/extensions/${extension.id}`;

  // The screens' package leaves the content out: their queries read it.
  const detail = (await (await api(base)).json()) as { extension: { bundle: { content?: Record<string, unknown> } } };
  expect(detail.extension.bundle.content).toEqual({});
  const read = async (locale: string) => {
    const res = await api(`${base}/query?locale=${locale}`, {
      json: {
        queries: [
          { table: "courses", id: "storytelling" },
          { table: "lessons", count: true },
        ],
      },
    });
    expect(res.status).toBe(200);
    return ((await res.json()) as { results: unknown[] }).results;
  };
  expect(await read("pt-BR")).toEqual([
    {
      ok: true,
      result: { record: expect.objectContaining({ id: "storytelling", title: "Contar uma história sem palavras" }) },
    },
    { ok: true, result: { value: 9 } },
  ]);
  expect((await read("en"))[0]).toMatchObject({ result: { record: { title: "Telling a story without words" } } });

  const refused = await api(`${base}/records`, {
    json: { op: "update", table: "courses", id: "storytelling", values: { title: "Changed" } },
  });
  expect(refused.status).toBe(403);
  expect(((await refused.json()) as { error: { code: string } }).error.code).toBe("extension.op_not_allowed");
  // Progress, which the screens write, takes a lesson's key.
  const saved = await api(`${base}/records`, {
    json: {
      op: "insert",
      table: "progress",
      values: { lesson: "spring", course: "storytelling", person: user.id, percent: 10 },
    },
  });
  expect(saved.status).toBe(200);
});

/** The CRM example with one outside service, a token checked at `/me` (ADR 0276). */
function servicePackage(identity = false) {
  const root = join(import.meta.dir, "../../../examples/extensions/crm");
  const files: [string, string][] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir).sort()) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else files.push([relative(root, full), readFileSync(full, "utf8")]);
    }
  };
  walk(root);
  const connections = {
    ato: "2026-12",
    connections: {
      svc: {
        label: "Service",
        host: "api.example.com",
        ...(identity ? { identity: true } : {}),
        credentials: {
          workspace: {
            get: "paste",
            parts: { token: { label: "Token" } },
            send: [{ header: "Authorization", scheme: "Bearer", value: "{token}" }],
            check: { call: "me", account: "login" },
          },
        },
        calls: { me: { label: "Me", path: "/me", agents: false, result: { fields: { login: "login" } } } },
      },
    },
  };
  files.push(["connections.json", JSON.stringify(connections)]);
  return Buffer.from(zip(files)).toString("base64");
}

/** `node:https`'s `request` answering `/me`: 200 for the good token, 401 otherwise. Nothing leaves the test. */
function fakeService(good: string) {
  const seen: string[] = [];
  const request = ((options: { path: string; headers: Record<string, string> }, callback: (res: unknown) => void) => {
    const req = Object.assign(new EventEmitter(), {
      end: () => {
        seen.push(options.path);
        const ok = options.headers.authorization === `Bearer ${good}`;
        const res = Object.assign(new EventEmitter(), {
          statusCode: ok ? 200 : 401,
          headers: { "content-type": "application/json" },
          pause: () => {},
          resume: () => {},
          destroy: () => {},
        });
        queueMicrotask(() => {
          callback(res);
          if (ok) res.emit("data", Buffer.from('{"login":"octo"}'));
          res.emit("end");
          req.emit("close");
        });
      },
      destroy: () => {},
    });
    return req;
  }) as never;
  return { request, seen };
}

test("outside services (ADR 0276): who may add a key, the check, never the value back, the calls, the body limits", async () => {
  const token = "service-token-0123456789abcdef";
  const service = fakeService(token);
  t = await createTestServer({
    extensionCalls: { resolve: async () => [{ address: "93.184.216.34", family: 4 }], request: service.request },
  });
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  const api = (path: string, init?: Parameters<typeof owner>[1]) =>
    owner(`/api/app/organizations/${orgId}${path}`, init);
  const file = servicePackage();
  const { preview } = (await (await api("/extensions/preview", { json: { file } })).json()) as {
    preview: { sha256: string; changes: string[] };
  };
  const { extension } = (await (
    await api("/extensions", { json: { file, sha256: preview.sha256, accept: preview.changes } })
  ).json()) as { extension: { id: string } };
  const base = `/extensions/${extension.id}/connections`;

  const listed = (await (await api(base)).json()) as { connections: { name: string; workspace: unknown }[] };
  expect(listed.connections).toMatchObject([
    { name: "svc", host: "api.example.com", workspace: null, canManage: true },
  ]);

  const member = await joinByInvitation(t, owner, orgId, "member@example.com");
  const asMember = (path: string, init?: Parameters<typeof member>[1]) =>
    member(`/api/app/organizations/${orgId}${path}`, init);
  const denied = await asMember(`${base}/svc/workspace`, { method: "PUT", json: { create: { parts: { token } } } });
  expect(denied.status).toBe(403);

  const refused = await api(`${base}/svc/workspace`, {
    method: "PUT",
    json: { create: { parts: { token: "wrong-token-000000" } } },
  });
  expect(refused.status).toBe(400);
  expect(((await refused.json()) as { error: { code: string } }).error.code).toBe("extension.key_refused");

  const saved = await api(`${base}/svc/workspace`, { method: "PUT", json: { create: { parts: { token } } } });
  expect(saved.status).toBe(200);
  const savedText = await saved.text();
  expect(savedText).not.toContain(token);
  expect(JSON.parse(savedText)).toMatchObject({
    checked: true,
    connection: { workspace: { account: "octo", hint: "cdef" } },
  });
  const seenByMember = await (await asMember(base)).text();
  expect(seenByMember).not.toContain(token);
  expect(JSON.parse(seenByMember)).toMatchObject({
    connections: [{ workspace: { status: "connected", account: "octo", hint: null, itemId: null }, canManage: false }],
  });
  const vault = await (await api("/vault")).text();
  expect(vault).not.toContain(token);
  expect(JSON.parse(vault).items).toMatchObject([
    {
      keyName: "SVC_TOKEN",
      boundOnly: true,
      boundTo: { connection: "svc", host: "api.example.com", status: "connected" },
    },
  ]);

  const tooLarge = await api(`${base}/svc/workspace/value`, {
    method: "PUT",
    json: { parts: { token: "x".repeat(40 * 1024) } },
  });
  expect(tooLarge.status).toBe(413);

  // A screen's calls: one outcome per call, in order; what the service did is inside the 200.
  const callsPath = `/extensions/${extension.id}/calls`;
  const me = { connection: "svc", call: "me", params: {} };
  const ran = await asMember(callsPath, { json: { calls: [me, me] } });
  expect(ran.status).toBe(200);
  const ranText = await ran.text();
  expect(ranText).not.toContain(token);
  expect(JSON.parse(ranText)).toEqual({
    results: [
      { ok: true, value: { login: "octo" } },
      { ok: true, value: { login: "octo" } },
    ],
  });
  for (const calls of [[], Array(33).fill(me)])
    expect((await asMember(callsPath, { json: { calls } })).status).toBe(400);
  const undeclared = await asMember(callsPath, { json: { calls: [{ ...me, call: "deleteAll" }] } });
  expect(undeclared.status).toBe(400);
  expect(((await undeclared.json()) as { error: { code: string } }).error.code).toBe("extension.bad_call");
  const big = Object.fromEntries(Array.from({ length: 32 }, (_, i) => [`p${i}`, "x".repeat(500)]));
  const huge = await asMember(callsPath, { json: { calls: Array(32).fill({ ...me, params: big }) } });
  expect(huge.status).toBe(413);

  expect((await api(`${base}/svc/workspace`, { method: "DELETE" })).status).toBe(204);
  expect(
    ((await (await api(base)).json()) as { connections: { workspace: unknown }[] }).connections[0]?.workspace,
  ).toBeNull();
  expect(await (await asMember(callsPath, { json: { calls: [me] } })).json()).toEqual({
    results: [{ ok: false, problem: { code: "key_missing", status: null, retryAt: null } }],
  });
  expect(service.seen).toEqual(["/me", "/me", "/me", "/me"]);
});

test("who is asking (ADR 0276 §6.6): the public keys by pseudonym, no session, and a new key for who manages", async () => {
  const token = "service-token-0123456789abcdef";
  const service = fakeService(token);
  t = await createTestServer({
    extensionCalls: { resolve: async () => [{ address: "93.184.216.34", family: 4 }], request: service.request },
  });
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  const api = (path: string, init?: Parameters<typeof owner>[1]) =>
    owner(`/api/app/organizations/${orgId}${path}`, init);
  const file = servicePackage(true);
  const { preview } = (await (await api("/extensions/preview", { json: { file } })).json()) as {
    preview: { sha256: string; changes: string[] };
  };
  const { extension } = (await (
    await api("/extensions", { json: { file, sha256: preview.sha256, accept: preview.changes } })
  ).json()) as { extension: { id: string } };
  type Key = { workspace: string; keys: { kid: string; x: string }[]; jwksUrl: string };
  const listed = (await (await api(`/extensions/${extension.id}/connections`)).json()) as {
    connections: { identityKey: Key | null }[];
  };
  const key = listed.connections[0]?.identityKey as Key;
  expect(key.jwksUrl).toEndWith(`/api/extension-identity/${key.workspace}/jwks.json`);

  // No session: only the public keys, with a cache header.
  const jwks = await t.app.request(`/api/extension-identity/${key.workspace}/jwks.json`);
  expect(jwks.status).toBe(200);
  expect(jwks.headers.get("cache-control")).toBe("public, max-age=300");
  const published = (await jwks.json()) as { keys: { kid: string; x: string; d?: string }[] };
  expect(published.keys).toEqual(key.keys);
  expect(published.keys.every((k) => k.d === undefined)).toBe(true);
  expect((await t.app.request("/api/extension-identity/AAAAAAAAAAAAAAAAAAAAAA/jwks.json")).status).toBe(404);

  const member = await joinByInvitation(t, owner, orgId, "member@example.com");
  const asMember = (path: string, init?: Parameters<typeof member>[1]) =>
    member(`/api/app/organizations/${orgId}${path}`, init);
  const seen = (await (await asMember(`/extensions/${extension.id}/connections`)).json()) as {
    connections: { identityKey: unknown }[];
  };
  expect(seen.connections[0]?.identityKey).toBeNull();
  expect((await asMember(`/extensions/${extension.id}/identity/rotate`, { method: "POST", json: {} })).status).toBe(
    403,
  );
  const rotated = await api(`/extensions/${extension.id}/identity/rotate`, { method: "POST", json: {} });
  expect(rotated.status).toBe(200);
  const next = ((await rotated.json()) as { identityKey: Key }).identityKey;
  expect(next.keys.map((k) => k.kid)).toEqual([expect.any(String), key.keys[0]?.kid as string]);
  const both = (await (await t.app.request(`/api/extension-identity/${key.workspace}/jwks.json`)).json()) as {
    keys: unknown[];
  };
  expect(both.keys).toHaveLength(2);
});
