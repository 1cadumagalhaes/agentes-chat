import { afterEach, expect, test } from "bun:test";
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
