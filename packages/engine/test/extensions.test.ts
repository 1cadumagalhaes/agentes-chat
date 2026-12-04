import { afterEach, describe, expect, test } from "bun:test";
import { orgTopic } from "@agenteschat/adapters";
import { and, eq, schema } from "@agenteschat/db";
import {
  createExtensionToolSource,
  extensionRow,
  getAgentExtensions,
  getExtension,
  getExtensionAgents,
  grantScopes,
  installExtension,
  listExtensions,
  previewExtension,
  queryExtensionRecords,
  setAgentExtension,
  setAgentScopes,
  setExtensionStatus,
  uninstallExtension,
  writeExtensionRecord,
} from "../src";
import { isOutsideTool } from "../src/team-actions";
import { toolKind } from "../src/tools/run-policy";
import { editJson, exampleFiles, newPublisher, pack, signFiles, withVersion } from "./extension-fixtures";
import { addMember, type Fixture, setup } from "./fixtures";
import { runContext } from "./mail-fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
  f = undefined as never;
});

const deps = () => ({ pubsub: f.pubsub });

async function install(files: Map<string, string>, actorId = f.owner.id) {
  const p = pack(files);
  const preview = await previewExtension(f.db, deps(), actorId, f.org.id, { source: { file: p.base64 } });
  return installExtension(f.db, deps(), actorId, f.org.id, {
    source: { file: p.base64 },
    sha256: preview.sha256,
    accept: preview.changes,
  });
}

describe("installing", () => {
  test("a preview says what the package may do; installing needs the same file and every change agreed to", async () => {
    f = await setup();
    const p = pack(exampleFiles("crm"), "acme-crm");
    const preview = await previewExtension(f.db, deps(), f.owner.id, f.org.id, {
      source: { file: p.base64 },
      locale: "pt-BR",
    });
    expect(preview).toMatchObject({
      key: "acme.crm",
      version: "1.0.0",
      name: "CRM",
      publisher: { name: "Acme", url: "https://acme.example" },
      signed: null,
      current: null,
      blocked: null,
    });
    expect(preview.pages.map((pg) => pg.view)).toEqual(["pipeline", "contacts", "overview"]);
    expect(preview.changes).toContain("table:deals");
    expect(preview.changes).toContain("agents.write:deals");
    expect(preview.changes).toContain("writes:deals.delete");
    expect(preview.changes).not.toContain("agents.delete:deals");
    expect(preview.tables.find((t) => t.name === "deals")?.agents).toEqual({ read: true, write: true, delete: false });
    // Its README in the language asked for (README.pt-BR.md), else README.md.
    const readmes = exampleFiles("crm");
    expect(preview.readme).toBe(readmes.get("README.pt-BR.md") ?? "a README in Portuguese");

    // Another file than the one shown, or a change nobody saw, is refused.
    const changed = pack(withVersion(exampleFiles("crm"), "1.0.1"));
    await expect(
      installExtension(f.db, deps(), f.owner.id, f.org.id, {
        source: { file: changed.base64 },
        sha256: preview.sha256,
        accept: preview.changes,
      }),
    ).rejects.toMatchObject({ code: "extension.package_changed" });
    await expect(
      installExtension(f.db, deps(), f.owner.id, f.org.id, {
        source: { file: p.base64 },
        sha256: preview.sha256,
        accept: preview.changes.filter((c) => c !== "agents.write:deals"),
      }),
    ).rejects.toMatchObject({ code: "extension.consent_needed", params: { changes: ["agents.write:deals"] } });

    const events: unknown[] = [];
    f.pubsub.subscribe(orgTopic(f.org.id), (e) => events.push(e));
    const installed = await installExtension(f.db, deps(), f.owner.id, f.org.id, {
      source: { file: p.base64 },
      sha256: preview.sha256,
      accept: preview.changes,
    });
    expect(installed).toMatchObject({ key: "acme.crm", version: "1.0.0", status: "active", source: "file" });
    // No table lets agents delete: its write level creates and edits only.
    expect(installed.agentDeletes).toBe(false);
    expect(events).toContainEqual({
      type: "org.broadcast",
      orgId: f.org.id,
      event: { type: "extension.changed", orgId: f.org.id, extensionId: installed.id },
    });
    const [audit] = await f.db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.orgId, f.org.id), eq(schema.auditLog.action, "extension.installed")));
    expect(audit?.details).toMatchObject({ key: "acme.crm", version: "1.0.0", signed: false });

    // Every member sees it and gets what its screens need, never the agents' guide.
    const member = await addMember(f.db, f.org.id, "member");
    expect((await listExtensions(f.db, member.id, f.org.id)).map((e) => e.key)).toEqual(["acme.crm"]);
    // Money a field names no currency for is the workspace's, from its time zone: the same for every member.
    await f.db
      .insert(schema.organizationSettings)
      .values({ orgId: f.org.id, timezone: "America/Sao_Paulo" })
      .onConflictDoUpdate({ target: schema.organizationSettings.orgId, set: { timezone: "America/Sao_Paulo" } });
    const detail = await getExtension(f.db, member.id, f.org.id, installed.id);
    expect(detail.currency).toBe("BRL");
    expect(Object.keys(detail.bundle.views).sort()).toEqual([
      "contact",
      "contacts",
      "deal",
      "new-contact",
      "new-deal",
      "overview",
      "pipeline",
    ]);
    expect(detail.bundle.guide).toBeNull();
    // One README, the person's: the others in the package aren't sent.
    expect(detail.readme).toBe(readmes.get("README.md") ?? "a README");
    expect(detail.bundle.readmes).toEqual({});
    expect((await getExtension(f.db, member.id, f.org.id, installed.id, "pt-BR")).readme).toBe(
      readmes.get("README.pt-BR.md") ?? "a README in Portuguese",
    );
    // Only who manages connectors installs, previews or removes.
    await expect(
      previewExtension(f.db, deps(), member.id, f.org.id, { source: { file: p.base64 } }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(uninstallExtension(f.db, deps(), member.id, f.org.id, installed.id)).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  test("an update needs a newer version, the installed key, and a yes for what it adds", async () => {
    f = await setup();
    const acme = newPublisher();
    const v1 = await install(signFiles(exampleFiles("crm"), acme));
    expect(v1.signed?.fingerprint).toMatch(/^[0-9a-f]{4}( [0-9a-f]{4}){7}$/);
    const preview = async (files: Map<string, string>) =>
      previewExtension(f.db, deps(), f.owner.id, f.org.id, { source: { file: pack(files).base64 } });

    expect((await preview(signFiles(exampleFiles("crm"), acme))).blocked?.code).toBe("extension.already_installed");
    expect((await preview(signFiles(withVersion(exampleFiles("crm"), "0.9.0"), acme))).blocked?.code).toBe(
      "extension.not_newer",
    );
    expect((await preview(signFiles(withVersion(exampleFiles("crm"), "1.1.0"), newPublisher()))).blocked?.code).toBe(
      "extension.key_changed",
    );
    expect((await preview(withVersion(exampleFiles("crm"), "1.1.0"))).blocked?.code).toBe("extension.key_changed");

    // Records written before an update stay.
    await writeExtensionRecord(f.db, deps(), f.owner.id, f.org.id, v1.id, {
      op: "insert",
      table: "deals",
      values: { company: "Acme", stage: "lead" },
    });
    const next = withVersion(exampleFiles("crm"), "1.1.0");
    editJson(next, "data/schema.json", (s) => {
      const tables = s.tables as Record<string, { agents?: Record<string, boolean> }>;
      tables.deals = { ...tables.deals, agents: { delete: true } };
    });
    signFiles(next, acme);
    const p = await preview(next);
    expect(p.blocked).toBeNull();
    expect(p.current).toMatchObject({ id: v1.id, version: "1.0.0" });
    expect(p.changes).toEqual(["agents.delete:deals"]);
    const updated = await installExtension(f.db, deps(), f.owner.id, f.org.id, {
      source: { file: pack(next).base64 },
      sha256: p.sha256,
      accept: p.changes,
    });
    expect(updated).toMatchObject({ id: v1.id, version: "1.1.0" });
    const [rows] = await queryExtensionRecords(f.db, f.owner.id, f.org.id, v1.id, [{ table: "deals", count: true }]);
    expect(rows).toEqual({ ok: true, result: { value: 1 } });
  });

  test("a signed package whose files changed after signing is refused, and bad files say why", async () => {
    f = await setup();
    const files = signFiles(exampleFiles("support"), newPublisher());
    files.set("README.md", `${files.get("README.md")}\nChanged after signing.`);
    const refuse = (base64: string) =>
      previewExtension(f.db, deps(), f.owner.id, f.org.id, { source: { file: base64 } });
    await expect(refuse(pack(files).base64)).rejects.toMatchObject({ code: "extension.bad_signature" });
    await expect(refuse(Buffer.from("not a zip at all").toString("base64"))).rejects.toMatchObject({
      code: "extension.not_a_package",
    });
    const odd = exampleFiles("support");
    odd.set("scripts/run.js", "alert(1)");
    await expect(refuse(pack(odd).base64)).rejects.toMatchObject({
      code: "extension.invalid",
      params: { issues: ["scripts/run.js: not a file a package may have (ato.unknown_file)"] },
    });
    // The folders an operating system adds to an archive are left out.
    const mac = exampleFiles("support");
    mac.set("__MACOSX/._extension.json", "x");
    mac.set(".DS_Store", "x");
    expect((await refuse(pack(mac).base64)).key).toBe("acme.support");
  });

  test("by address: https only, and the file must be the one shown", async () => {
    let served = pack(exampleFiles("support"));
    const fetched: string[] = [];
    f = await setup();
    const byUrl = {
      pubsub: f.pubsub,
      fetchPackage: async (url: URL) => {
        fetched.push(url.toString());
        return served.bytes;
      },
    };
    await expect(
      previewExtension(f.db, byUrl, f.owner.id, f.org.id, { source: { url: "http://acme.example/support.agentes" } }),
    ).rejects.toMatchObject({ code: "extension.bad_url" });
    const url = "https://acme.example/support.agentes";
    const preview = await previewExtension(f.db, byUrl, f.owner.id, f.org.id, { source: { url } });
    served = pack(withVersion(exampleFiles("support"), "1.0.1"));
    await expect(
      installExtension(f.db, byUrl, f.owner.id, f.org.id, {
        source: { url },
        sha256: preview.sha256,
        accept: preview.changes,
      }),
    ).rejects.toMatchObject({ code: "extension.package_changed" });
    served = pack(exampleFiles("support"));
    const installed = await installExtension(f.db, byUrl, f.owner.id, f.org.id, {
      source: { url },
      sha256: preview.sha256,
      accept: preview.changes,
    });
    expect(installed).toMatchObject({ source: "url", sourceUrl: url });
    expect(fetched).toEqual([url, url, url]);
  });

  test("turned off, it has no screens for members; removed, its records and grants go too", async () => {
    f = await setup();
    const crm = await install(exampleFiles("crm"));
    await writeExtensionRecord(f.db, deps(), f.owner.id, f.org.id, crm.id, {
      op: "insert",
      table: "contacts",
      values: { name: "Ana Souza" },
    });
    await setAgentExtension(f.db, deps(), f.owner.id, f.org.id, f.agent.id, crm.id, "read");
    const member = await addMember(f.db, f.org.id, "member");
    await setExtensionStatus(f.db, deps(), f.owner.id, f.org.id, crm.id, "disabled");
    expect(await listExtensions(f.db, member.id, f.org.id)).toEqual([]);
    expect((await listExtensions(f.db, f.owner.id, f.org.id)).map((e) => e.status)).toEqual(["disabled"]);
    await expect(getExtension(f.db, member.id, f.org.id, crm.id)).rejects.toMatchObject({
      code: "extension.not_found",
    });
    await expect(
      queryExtensionRecords(f.db, member.id, f.org.id, crm.id, [{ table: "contacts" }]),
    ).rejects.toMatchObject({ code: "extension.not_found" });

    await uninstallExtension(f.db, deps(), f.owner.id, f.org.id, crm.id);
    expect(await f.db.select().from(schema.extensionRecords)).toEqual([]);
    expect(await f.db.select().from(schema.agentScopes).where(eq(schema.agentScopes.connectionId, crm.id))).toEqual([]);
    // Another workspace never reaches an install.
    await expect(extensionRow(f.db, crypto.randomUUID(), crm.id)).rejects.toMatchObject({
      code: "extension.not_found",
    });
  });
});

describe("records", () => {
  test("writes from a screen are checked by its fields; sensitive ones need a confirmation", async () => {
    f = await setup();
    const crm = await install(exampleFiles("crm"));
    const write = (w: Parameters<typeof writeExtensionRecord>[5]) =>
      writeExtensionRecord(f.db, deps(), f.owner.id, f.org.id, crm.id, w);

    expect(await write({ op: "insert", table: "deals", values: { title: "No company" } })).toEqual({
      ok: false,
      problems: [{ field: "company", code: "ato.required", message: '"company" is required' }],
    });
    // "New deal" doesn't set notes: a screen writes only what its views write.
    const notes = await write({ op: "insert", table: "deals", values: { company: "Acme", notes: "x" } });
    expect(notes.ok ? null : notes.problems.map((p) => p.code)).toEqual(["ato.not_allowed"]);
    const made = await write({
      op: "insert",
      table: "deals",
      values: { company: "Acme", value: "1200.456", stage: "qualified", email: "  ana@acme.example " },
    });
    if (!made.ok || !made.record) throw new Error("not created");
    expect(made.record).toMatchObject({
      company: "Acme",
      value: 1200.46,
      stage: "qualified",
      email: "ana@acme.example",
      createdBy: `user:${f.owner.id}`,
    });

    const changed = await write({
      op: "update",
      table: "deals",
      id: made.record.id,
      values: { email: null, value: 900 },
    });
    expect(changed.ok && changed.record).toMatchObject({ value: 900, company: "Acme" });
    expect(changed.ok && changed.record && "email" in changed.record).toBe(false);
    await expect(write({ op: "update", table: "deals", id: crypto.randomUUID(), values: {} })).rejects.toMatchObject({
      code: "extension.record_not_found",
    });
    await expect(write({ op: "delete", table: "deals", id: made.record.id })).rejects.toMatchObject({
      code: "extension.confirm_needed",
    });
    expect(await write({ op: "delete", table: "deals", id: made.record.id, confirmed: true })).toEqual({
      ok: true,
      record: null,
    });
    // Nobody writes a table its screens never write, and members without "post" write nothing.
    const support = await install(exampleFiles("support"));
    await expect(
      writeExtensionRecord(f.db, deps(), f.owner.id, f.org.id, support.id, {
        op: "update",
        table: "messages",
        id: crypto.randomUUID(),
        values: { body: "x" },
      }),
    ).rejects.toMatchObject({ code: "extension.op_not_allowed" });
  });

  test("queries filter, search without accents, sort, count and sum; one bad query doesn't blank the others", async () => {
    f = await setup();
    const crm = await install(exampleFiles("crm"));
    const deals = [
      { company: "São Paulo Imóveis", value: 5000, stage: "won", closeDate: "2026-12-10" },
      { company: "Acme", value: 1200, stage: "lead" },
      { company: "Lima & Filhos", value: 800, stage: "proposal", closeDate: "2026-12-05" },
      { company: "Carla Mendes ME", stage: "lead" },
    ];
    for (const values of deals) {
      await writeExtensionRecord(f.db, deps(), f.owner.id, f.org.id, crm.id, { op: "insert", table: "deals", values });
    }
    const q = (...queries: Parameters<typeof queryExtensionRecords>[4]) =>
      queryExtensionRecords(f.db, f.owner.id, f.org.id, crm.id, queries);
    const companies = (r: Awaited<ReturnType<typeof q>>[number]) =>
      r.ok && "rows" in r.result ? r.result.rows.map((row) => row.company) : r;

    const [byStage, inStages, searched, sorted, empty, bigger, contains, notWon] = await q(
      { table: "deals", where: [{ field: "stage", op: "eq", value: "lead" }] },
      { table: "deals", where: [{ field: "stage", op: "in", value: ["won", "proposal"] }], order: "company" },
      { table: "deals", search: "sao paulo" },
      { table: "deals", order: "value", desc: true },
      { table: "deals", where: [{ field: "closeDate", op: "empty", value: true }], order: "company" },
      { table: "deals", where: [{ field: "value", op: "gte", value: 1000 }], order: "value" },
      { table: "deals", where: [{ field: "company", op: "contains", value: "lima" }] },
      {
        table: "deals",
        where: [
          { field: "stage", op: "ne", value: "won" },
          { field: "company", op: "eq", value: "" },
        ],
      },
    );
    expect(companies(byStage as never)).toEqual(["Carla Mendes ME", "Acme"]);
    expect(companies(inStages as never)).toEqual(["Lima & Filhos", "São Paulo Imóveis"]);
    expect(companies(searched as never)).toEqual(["São Paulo Imóveis"]);
    // Records without a value sort last, whichever way.
    expect(companies(sorted as never)).toEqual(["São Paulo Imóveis", "Acme", "Lima & Filhos", "Carla Mendes ME"]);
    expect(companies(empty as never)).toEqual(["Acme", "Carla Mendes ME"]);
    expect(companies(bigger as never)).toEqual(["Acme", "São Paulo Imóveis"]);
    expect(companies(contains as never)).toEqual(["Lima & Filhos"]);
    // An empty value filters nothing.
    expect(companies(notWon as never)).toHaveLength(3);

    const [total, sum, wonSum, bad, unknownTable] = await q(
      { table: "deals", count: true },
      { table: "deals", sum: "value" },
      { table: "deals", sum: "value", where: [{ field: "stage", op: "eq", value: "won" }] },
      { table: "deals", order: "nope" },
      { table: "nope" },
    );
    expect(total).toEqual({ ok: true, result: { value: 4 } });
    expect(sum).toEqual({ ok: true, result: { value: 7000 } });
    expect(wonSum).toEqual({ ok: true, result: { value: 5000 } });
    expect(bad).toMatchObject({ ok: false, error: { code: "extension.bad_query" } });
    expect(unknownTable).toMatchObject({ ok: false, error: { code: "extension.no_table" } });
    // A value no record can hold matches nothing, and SQL in a value is only a value.
    const [noOption, injected] = await q(
      { table: "deals", where: [{ field: "stage", op: "eq", value: "unknown" }] },
      { table: "deals", where: [{ field: "company", op: "contains", value: "%' or 1=1 --" }] },
    );
    expect(companies(noOption as never)).toEqual([]);
    expect(companies(injected as never)).toEqual([]);
  });
});

describe("agents' tools", () => {
  test("follow the agent's grant, never 'all tools'; writes are checked; a sensitive delete asks a person", async () => {
    f = await setup({ toolSources: [createExtensionToolSource({ pubsub: undefined })] });
    const files = exampleFiles("crm");
    editJson(files, "data/schema.json", (s) => {
      const tables = s.tables as Record<string, { agents?: Record<string, boolean> }>;
      tables.deals = { ...tables.deals, agents: { delete: true } };
    });
    const crm = await install(files);
    // Its write level deletes too, and says so.
    expect(crm.agentDeletes).toBe(true);
    const ctx = await runContext(f);
    const gateway = f.tools;
    if (!gateway) throw new Error("no tool gateway");
    const names = async () =>
      (await gateway.list(ctx))
        .map((t) => t.name)
        .filter((n) => n.startsWith("crm_"))
        .sort();

    await grantScopes(f.db, f.org.id, f.agent.id, [{ connectionId: null, scope: "*" }]);
    expect(await names()).toEqual([]);
    await setAgentExtension(f.db, deps(), f.owner.id, f.org.id, f.agent.id, crm.id, "read");
    expect(await names()).toEqual(["crm_contacts_find", "crm_deals_find"]);
    await setAgentExtension(f.db, deps(), f.owner.id, f.org.id, f.agent.id, crm.id, "write");
    expect(await names()).toEqual([
      "crm_contacts_create",
      "crm_contacts_find",
      "crm_contacts_update",
      "crm_deals_create",
      "crm_deals_delete",
      "crm_deals_find",
      "crm_deals_update",
    ]);
    // Replacing the agent's other grants keeps this one.
    await setAgentScopes(f.db, f.owner.id, f.org.id, f.agent.id, [{ connectionId: null, scope: "context:read" }]);
    expect(await names()).toHaveLength(7);
    expect(await getAgentExtensions(f.db, f.owner.id, f.org.id, f.agent.id)).toEqual([
      { extensionId: crm.id, level: "write" },
    ]);
    expect(await getExtensionAgents(f.db, f.owner.id, f.org.id, crm.id)).toEqual([
      { agentId: f.agent.id, level: "write" },
    ]);
    const listed = (await gateway.list(ctx)).find((t) => t.name === "crm_deals_delete");
    expect(listed).toMatchObject({ sensitive: true, external: true, connectionId: crm.id });
    expect(listed?.serverInstructions).toContain("Before creating a deal, find it by its company");
    // The records are the workspace's own (ADR 0275 §7): a find is a read and a write an internal change, never an
    // action outside the workspace.
    const tools = await gateway.list(ctx);
    const tool = (name: string) => {
      const found = tools.find((t) => t.name === name);
      if (!found) throw new Error(`no tool ${name}`);
      return found;
    };
    expect(toolKind(tool("crm_deals_find"))).toEqual({ kind: "read" });
    expect(toolKind(tool("crm_deals_create"))).toEqual({ kind: "internal", area: "extensions" });
    expect(toolKind(tool("crm_deals_delete"))).toEqual({ kind: "internal", area: "extensions" });
    expect(isOutsideTool(tool("crm_deals_update"))).toBe(false);
    expect(tool("crm_deals_update").ahead).toBeUndefined();
    // A money field without its own currency reads, to the agent, in the workspace's (UTC here: no country, so USD).
    expect(tool("crm_deals_find").description).toContain("money in USD");

    const call = (name: string, input: Record<string, unknown>) =>
      gateway.invoke(ctx, { toolUseId: crypto.randomUUID(), name, input });
    const missing = await call("crm_deals_create", { title: "No company" });
    expect(missing).toMatchObject({ type: "result", output: { isError: true } });
    const created = await call("crm_deals_create", { company: "Acme", stage: "lead", value: 300 });
    if (created.type !== "result") throw new Error(`not run: ${created.type}`);
    // Records are outside data to the model: people, customers and agents wrote them.
    expect(created.output.content).toStartWith('<external_data source="crm_deals_create">\nCreated the Deal ');
    const [row] = await f.db.select().from(schema.extensionRecords);
    expect(row?.createdBy).toBe(`agent:${f.agent.id}`);
    const id = row?.id ?? "";
    const found = await call("crm_deals_find", { filters: { stage: "lead" } });
    expect(found.type === "result" && found.output.content).toContain('"company":"Acme"');
    expect(found.type === "result" && found.output.content).toContain(`(agent:${f.agent.id})`);
    const why = "The person asked to remove the duplicated Acme deal.";
    expect(await call("crm_deals_delete", { id, why })).toMatchObject({ type: "approval" });
    expect(await f.db.select().from(schema.extensionRecords)).toHaveLength(1);

    // Turned off, its tools go away; removed, so does the grant.
    await setExtensionStatus(f.db, deps(), f.owner.id, f.org.id, crm.id, "disabled");
    expect(await names()).toEqual([]);
    await uninstallExtension(f.db, deps(), f.owner.id, f.org.id, crm.id);
    expect(await getAgentExtensions(f.db, f.owner.id, f.org.id, f.agent.id)).toEqual([]);
  });
});
