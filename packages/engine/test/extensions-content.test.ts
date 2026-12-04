import { afterEach, describe, expect, test } from "bun:test";
import { orgTopic } from "@agenteschat/adapters";
import {
  type AtoRecord,
  localeChain,
  packageAuthor,
  readContent,
  searchTextOf,
  type TableSpec,
  translationsOf,
} from "@agenteschat/ato";
import { and, eq, schema } from "@agenteschat/db";
import {
  createExtensionToolSource,
  getExtension,
  grantScopes,
  installExtension,
  previewExtension,
  queryExtensionRecords,
  setAgentExtension,
  uninstallExtension,
  writeExtensionRecord,
} from "../src";
import { queryRecords, type RecordQuery, type RecordQueryResult, writeRecord } from "../src/extensions/records";
import { activeExtension } from "../src/extensions/store";
import { pack, withVersion } from "./extension-fixtures";
import { type Fixture, setup } from "./fixtures";
import { runContext } from "./mail-fixtures";

/**
 * Content that comes with the package (ADR 0275 §12), on the server: read from the installed package, never stored in
 * the workspace's records, with the same answers a table's SQL gives (the parity test below runs every query through
 * both), in the reader's language, and written by nobody.
 */

let f: Fixture;
afterEach(async () => {
  await f?.close();
  f = undefined as never;
});

const deps = () => ({ pubsub: f.pubsub });

const FIELDS = {
  title: { type: "text", label: "Title", required: true },
  note: { type: "text", label: "Note" },
  price: { type: "money", label: "Price" },
  qty: { type: "number", label: "Quantity" },
  stage: {
    type: "choice",
    label: "Stage",
    options: [
      { id: "draft", label: "Draft" },
      { id: "live", label: "Live" },
      { id: "gone", label: "Gone" },
    ],
  },
  active: { type: "boolean", label: "Active" },
  due: { type: "date", label: "Due" },
  at: { type: "datetime", label: "At" },
  owner: { type: "person", label: "Owner" },
  site: { type: "url", label: "Site" },
};

/** Values of every kind, ties, accents, cases, empty texts, numbers past what a double writes plainly. */
const ITEMS = [
  {
    id: "welcome",
    title: { t: "item.welcome" },
    note: "First steps",
    price: 10,
    qty: 3,
    stage: "live",
    active: true,
    due: "2026-01-05",
    at: "2026-01-05T10:00:00.000Z",
    owner: "u-ana",
    site: "https://acme.example/welcome",
  },
  { id: "cafe", title: "Café com leite", qty: 0.1, price: 0.1, stage: "draft", active: false, due: "2025-12-31" },
  { id: "zeta", title: "Zeta", qty: -2, price: 0.2, stage: "live", note: "ÉTÉ indoors" },
  { id: "alpha", title: "alpha", qty: 1e21, active: true, at: "2026-02-01T00:00:00.000Z" },
  { id: "beta-2", title: "Beta 2", qty: 1e-7, price: 99.99, stage: "gone", owner: "u-bo", note: "100% done_ish" },
  { id: "plain", title: { t: "item.plain" }, note: "" },
  { id: "dup-a", title: "Same", qty: 3, price: 10 },
  { id: "dup-b", title: "Same", qty: 3 },
  { id: "9-lives", title: "Nine", qty: 9, stage: "draft", active: false, due: "2026-01-05" },
  { id: "upper", title: "ZETA", qty: 2.5, site: "https://acme.example/upper" },
];

/** A catalog whose `items` come with it, and `twin`, the same table written as any other. */
function catalog(items: unknown[] = ITEMS, itemsSpec: Record<string, unknown> = { content: true }) {
  return new Map<string, string>([
    [
      "extension.json",
      JSON.stringify({
        ato: "2026-12",
        id: "acme.catalog",
        version: "1.0.0",
        name: "Catalog",
        publisher: { name: "Acme" },
        pages: [{ view: "home", label: "Catalog" }],
      }),
    ],
    [
      "data/schema.json",
      JSON.stringify({
        ato: "2026-12",
        tables: {
          items: { label: "Items", item: "Item", title: "title", ...itemsSpec, fields: FIELDS },
          twin: { label: "Twins", item: "Twin", title: "title", fields: FIELDS },
        },
      }),
    ],
    ["views/home.json", JSON.stringify({ ato: "2026-12", root: { type: "Page", title: "Catalog", children: [] } })],
    ["locales/en.json", JSON.stringify({ "item.welcome": "Welcome aboard", "item.plain": "Plain words" })],
    ["locales/pt-BR.json", JSON.stringify({ "item.welcome": "Boas-vindas a bordo", "item.plain": "Palavras simples" })],
    ...(itemsSpec.content ? [["data/content/items.json", JSON.stringify(items)] as [string, string]] : []),
  ]);
}

async function install(files: Map<string, string>) {
  const p = pack(files);
  const preview = await previewExtension(f.db, deps(), f.owner.id, f.org.id, { source: { file: p.base64 } });
  const installed = await installExtension(f.db, deps(), f.owner.id, f.org.id, {
    source: { file: p.base64 },
    sha256: preview.sha256,
    accept: preview.changes,
  });
  return { preview, installed };
}

const uuidOf = (i: number) => `00000000-0000-7000-8000-${i.toString(16).padStart(12, "0")}`;

/**
 * Writes the package's items into `twin` as a table's records, from the last to the first (so its newest first is the
 * file's order), with the install's times and the package as author: what the items would be if they were stored.
 */
async function writeTwin(extensionId: string) {
  const ext = await activeExtension(f.db, f.org.id, extensionId);
  const tr = translationsOf(ext.bundle);
  const chain = localeChain(["en"], Object.keys(ext.bundle.locales), tr.defaultLocale);
  const spec = ext.bundle.schema.tables.twin as TableSpec;
  const items = [...(ext.bundle.content?.items ?? [])].reverse();
  const keyOf = new Map<string, string>();
  const idOf = new Map<string, string>();
  const author = packageAuthor(ext.row.key);
  await f.db.insert(schema.extensionRecords).values(
    items.map((c, i) => {
      const data = Object.fromEntries(
        Object.entries(readContent(c, tr, chain)).filter(([, v]) => v !== null && v !== undefined),
      );
      keyOf.set(uuidOf(i + 1), c.id);
      idOf.set(c.id, uuidOf(i + 1));
      return {
        id: uuidOf(i + 1),
        orgId: f.org.id,
        extensionId,
        tableName: "twin",
        data,
        searchText: searchTextOf(spec, data),
        createdBy: author,
        updatedBy: author,
        createdAt: ext.row.createdAt,
        updatedAt: ext.row.updatedAt,
      };
    }),
  );
  return { ext, keyOf, idOf };
}

type Answer = RecordQueryResult | { error: string };

async function answer(run: () => Promise<RecordQueryResult>): Promise<Answer> {
  try {
    return await run();
  } catch (error) {
    const e = error as { code?: string; message?: string };
    return { error: `${e.code}: ${e.message}` };
  }
}

/** A twin's answer with its records' ids as the items' keys. */
function asKeys(a: Answer, keyOf: Map<string, string>): Answer {
  const rekey = (r: AtoRecord): AtoRecord => ({ ...r, id: keyOf.get(r.id) ?? `unknown ${r.id}` });
  if ("rows" in a) return { rows: a.rows.map(rekey) };
  if ("record" in a) return { record: a.record ? rekey(a.record) : null };
  return a;
}

describe("content that comes with the package (ADR 0275 §12)", () => {
  test("answers every query as a table's SQL does: conditions, search, order, limits, counts, sums, refusals", async () => {
    f = await setup();
    const { installed } = await install(catalog());
    const { ext, keyOf, idOf } = await writeTwin(installed.id);
    const installedAt = ext.row.createdAt.toISOString();
    const author = packageAuthor("acme.catalog");
    const w = (field: string, op: string, value: unknown) =>
      ({ field, op, value }) as NonNullable<RecordQuery["where"]>[number];
    const queries: Omit<RecordQuery, "table">[] = [
      {},
      { limit: 3 },
      { limit: 0 },
      { limit: 9999 },
      { limit: 2.7 },
      ...["title", "note", "price", "qty", "stage", "active", "due", "at", "owner", "site"].flatMap((order) => [
        { order },
        { order, desc: true },
      ]),
      ...["id", "createdAt", "updatedAt", "createdBy", "updatedBy"].flatMap((order) => [
        { order },
        { order, desc: true },
      ]),
      // Every operator on every kind, values of the wrong kind among them.
      { where: [w("title", "eq", "Same")] },
      { where: [w("title", "eq", "same")] },
      { where: [w("qty", "eq", 3)] },
      { where: [w("qty", "eq", "3")] },
      { where: [w("qty", "eq", "abc")] },
      { where: [w("stage", "eq", "live")] },
      { where: [w("stage", "eq", "nope")] },
      { where: [w("active", "eq", true)] },
      { where: [w("active", "eq", false)] },
      { where: [w("active", "eq", "true")] },
      { where: [w("due", "eq", "2026-01-05")] },
      { where: [w("owner", "eq", "u-ana")] },
      { where: [w("price", "eq", 10)] },
      { where: [w("at", "eq", "2026-01-05T10:00:00Z")] },
      { where: [w("stage", "ne", "live")] },
      { where: [w("qty", "ne", 3)] },
      { where: [w("note", "ne", "First steps")] },
      { where: [w("active", "ne", true)] },
      { where: [w("qty", "ne", "abc")] },
      ...(["gt", "gte", "lt", "lte"] as const).flatMap((op) => [
        { where: [w("qty", op, 2.5)] },
        { where: [w("qty", op, "1e21")] },
        { where: [w("price", op, 0.1)] },
        { where: [w("due", op, "2026-01-01")] },
        { where: [w("title", op, "Zeta")] },
        { where: [w("title", op, "Été")] },
        { where: [w("at", op, "2026-01-05T10:00:00Z")] },
        { where: [w("stage", op, "gone")] },
        { where: [w("active", op, false)] },
        { where: [w("createdAt", op, installedAt)] },
        { where: [w("updatedAt", op, "2000-01-01")] },
        { where: [w("createdBy", op, author)] },
        { where: [w("createdBy", op, "a")] },
      ]),
      { where: [w("stage", "in", ["live", "gone"])] },
      { where: [w("qty", "in", [3, 9, "x"])] },
      { where: [w("title", "in", [])] },
      { where: [w("title", "in", ["Same", 1])] },
      { where: [w("title", "in", [1])] },
      { where: [w("stage", "in", "live")] },
      { where: [w("active", "in", [true])] },
      { where: [w("title", "contains", "zet")] },
      { where: [w("note", "contains", "été")] },
      { where: [w("note", "contains", "100%")] },
      { where: [w("note", "contains", "_")] },
      { where: [w("title", "contains", "   ")] },
      { where: [w("qty", "contains", 3)] },
      { where: [w("qty", "contains", "1000000")] },
      { where: [w("qty", "contains", "0.0000001")] },
      { where: [w("active", "contains", "ru")] },
      { where: [w("site", "contains", "ACME")] },
      { where: [w("note", "empty", true)] },
      { where: [w("note", "empty", false)] },
      { where: [w("owner", "empty", true)] },
      { where: [w("qty", "empty", true)] },
      { where: [w("active", "empty", true)] },
      { where: [w("qty", "eq", "")] },
      { where: [w("qty", "eq", null)] },
      { where: [w("createdAt", "eq", installedAt)] },
      { where: [w("createdAt", "in", [installedAt])] },
      { where: [w("createdAt", "gt", "not a date")] },
      { where: [w("createdAt", "contains", "2026")] },
      { where: [w("createdAt", "ne", "not a date")] },
      { where: [w("createdBy", "eq", author)] },
      { where: [w("createdBy", "contains", "PACKAGE")] },
      { where: [w("updatedBy", "ne", "user:u1")] },
      { where: [w("createdBy", "in", [author, 3])] },
      { where: [w("createdBy", "empty", true)] },
      { where: [w("createdBy", "empty", false)] },
      { where: [w("id", "contains", "a")] },
      { where: [w("id", "gt", "a")] },
      { where: [w("id", "empty", false)] },
      { search: "welcome" },
      { search: "same" },
      { search: "cafe" },
      { search: "CAFÉ leite" },
      { search: "zeta first" },
      { search: "   " },
      { search: "100%" },
      { search: "acme.example" },
      { count: true },
      { count: true, where: [w("stage", "eq", "live")] },
      { count: true, search: "same" },
      { sum: "qty" },
      { sum: "price" },
      { sum: "price", where: [w("stage", "eq", "live")] },
      { sum: "price", where: [w("stage", "eq", "nope")] },
      { where: [w("stage", "eq", "live")], order: "qty", desc: true, limit: 2 },
      { where: [w("qty", "gte", 3), w("active", "ne", false)], order: "title" },
      { search: "same", order: "price" },
      // Refused the same way.
      { where: [w("nope", "eq", 1)] },
      { where: [w("title", "like", "x")] },
      { order: "nope" },
      { sum: "title" },
      { sum: "nope" },
      { where: Array.from({ length: 21 }, () => w("qty", "eq", 3)) },
    ];
    const differ: unknown[] = [];
    for (const q of queries) {
      const content = await answer(() => queryRecords(f.db, ext, { ...q, table: "items" }, { locale: "en" }));
      const table = asKeys(await answer(() => queryRecords(f.db, ext, { ...q, table: "twin" })), keyOf);
      if (!Bun.deepEquals(content, table)) {
        differ.push({ q, content, table });
      }
    }
    expect(differ).toEqual([]);

    // By id: an item by its key as a record by its UUID.
    const byId: [Omit<RecordQuery, "table">, Omit<RecordQuery, "table">][] = [
      [{ id: "welcome" }, { id: idOf.get("welcome") }],
      [{ id: "nope" }, { id: crypto.randomUUID() }],
      [{ id: "Not A Key" }, { id: "not-a-uuid" }],
      [{ where: [w("id", "eq", "cafe")] }, { where: [w("id", "eq", idOf.get("cafe"))] }],
      [{ where: [w("id", "eq", "Not A Key")] }, { where: [w("id", "eq", "not-a-uuid")] }],
      [{ where: [w("id", "ne", "cafe")] }, { where: [w("id", "ne", idOf.get("cafe"))] }],
      [
        { where: [w("id", "in", ["cafe", "zeta", "nope", 3])] },
        { where: [w("id", "in", [idOf.get("cafe"), idOf.get("zeta"), crypto.randomUUID(), 3])] },
      ],
    ];
    for (const [a, b] of byId) {
      const content = await answer(() => queryRecords(f.db, ext, { ...a, table: "items" }, { locale: "en" }));
      const table = asKeys(await answer(() => queryRecords(f.db, ext, { ...b, table: "twin" })), keyOf);
      expect({ a, content }).toEqual({ a, content: table });
    }
    // Nothing of it was stored: the only records are the twin's.
    const stored = await f.db
      .select({ table: schema.extensionRecords.tableName })
      .from(schema.extensionRecords)
      .where(eq(schema.extensionRecords.extensionId, installed.id));
    expect(new Set(stored.map((r) => r.table))).toEqual(new Set(["twin"]));
  });

  test("reads in the person's language, an agent's in the default one, and a search finds it in any", async () => {
    f = await setup();
    const { installed } = await install(catalog());
    const read = async (locale: string | null, q: Omit<RecordQuery, "table">) => {
      const [r] = await queryExtensionRecords(
        f.db,
        f.owner.id,
        f.org.id,
        installed.id,
        [{ ...q, table: "items" }],
        locale,
      );
      if (!r?.ok) throw new Error(`refused: ${JSON.stringify(r)}`);
      return r.result;
    };
    expect(await read("pt-BR", { id: "welcome" })).toMatchObject({
      record: {
        id: "welcome",
        title: "Boas-vindas a bordo",
        createdBy: "package:acme.catalog",
        updatedBy: "package:acme.catalog",
      },
    });
    expect(await read("en", { id: "welcome" })).toMatchObject({ record: { title: "Welcome aboard" } });
    expect(await read(null, { id: "welcome" })).toMatchObject({ record: { title: "Welcome aboard" } });
    expect(await read("fr", { id: "plain" })).toMatchObject({ record: { title: "Plain words" } });
    // A Portuguese word finds it for a person reading English, who reads it in English.
    expect(await read("en", { search: "boas-vindas" })).toEqual({
      rows: [expect.objectContaining({ id: "welcome", title: "Welcome aboard" })],
    });
    expect(await read("pt-BR", { order: "title" })).toMatchObject({
      rows: expect.arrayContaining([expect.objectContaining({ id: "plain", title: "Palavras simples" })]),
    });
    // The install's times, the same for every item.
    const row = await activeExtension(f.db, f.org.id, installed.id);
    expect(await read("en", { id: "cafe" })).toMatchObject({
      record: { createdAt: row.row.createdAt.toISOString(), updatedAt: row.row.updatedAt.toISOString() },
    });
  });

  test("nobody writes it: not a person through the API, not an agent, and agents only find it", async () => {
    f = await setup({ toolSources: [createExtensionToolSource({ pubsub: undefined })] });
    const { installed } = await install(catalog());
    for (const write of [
      { op: "insert" as const, table: "items", values: { title: "New" } },
      { op: "update" as const, table: "items", id: "welcome", values: { title: "Changed" } },
      { op: "delete" as const, table: "items", id: "welcome", confirmed: true },
    ]) {
      await expect(writeExtensionRecord(f.db, deps(), f.owner.id, f.org.id, installed.id, write)).rejects.toMatchObject(
        {
          code: "extension.op_not_allowed",
          params: { op: `items.${write.op}` },
        },
      );
      const ext = await activeExtension(f.db, f.org.id, installed.id);
      await expect(writeRecord(f.db, deps(), ext, { type: "agent", agentId: f.agent.id }, write)).rejects.toMatchObject(
        {
          code: "extension.op_not_allowed",
        },
      );
    }
    expect(await f.db.select().from(schema.extensionRecords)).toEqual([]);

    // With the write level, its twin gets every tool and it only its search, which reads it in the default language.
    await grantScopes(f.db, f.org.id, f.agent.id, [{ connectionId: null, scope: "*" }]);
    await setAgentExtension(f.db, deps(), f.owner.id, f.org.id, f.agent.id, installed.id, "write");
    const ctx = await runContext(f);
    const gateway = f.tools;
    if (!gateway) throw new Error("no tool gateway");
    const tools = (await gateway.list(ctx)).filter((t) => t.name.startsWith("catalog_"));
    expect(tools.map((t) => t.name).sort()).toEqual([
      "catalog_items_find",
      "catalog_twin_create",
      "catalog_twin_find",
      "catalog_twin_update",
    ]);
    expect(tools.find((t) => t.name === "catalog_items_find")?.description).toContain("can't be changed");
    const found = await gateway.invoke(ctx, {
      toolUseId: crypto.randomUUID(),
      name: "catalog_items_find",
      input: { filters: { stage: "draft" } },
    });
    if (found.type !== "result") throw new Error(`not run: ${found.type}`);
    expect(found.output.content).toContain("2 records (Item), as the extension orders them:");
    expect(found.output.content).toContain('"id":"cafe"');
    const one = await gateway.invoke(ctx, {
      toolUseId: crypto.randomUUID(),
      name: "catalog_items_find",
      input: { id: "welcome" },
    });
    expect(one.type === "result" && one.output.content).toContain('"title":"Welcome aboard"');
  });

  test("the review counts what comes with it; the screens' package leaves it out; removing removes nothing more", async () => {
    f = await setup();
    const { preview, installed } = await install(catalog());
    expect(preview.tables.map((t) => [t.name, t.content])).toEqual([
      ["items", ITEMS.length],
      ["twin", null],
    ]);
    expect(preview.tables.find((t) => t.name === "items")?.agents).toEqual({ read: true, write: false, delete: false });
    const detail = await getExtension(f.db, f.owner.id, f.org.id, installed.id);
    expect(detail.bundle.content).toEqual({});
    expect(detail.tables.find((t) => t.name === "items")?.content).toBe(ITEMS.length);

    await uninstallExtension(f.db, deps(), f.owner.id, f.org.id, installed.id);
    const [audit] = await f.db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.orgId, f.org.id), eq(schema.auditLog.action, "extension.removed")));
    expect(audit?.details).toMatchObject({ key: "acme.catalog", records: 0 });
  });

  test("an update that changes it asks nothing new and is read at once; a table becoming content reads the package", async () => {
    f = await setup();
    // First without content: a record stored in `items`, as a screen would have written it.
    const { installed } = await install(catalog(ITEMS, {}));
    await f.db.insert(schema.extensionRecords).values({
      orgId: f.org.id,
      extensionId: installed.id,
      tableName: "items",
      data: { title: "Written before" },
      searchText: "written before",
      createdBy: `user:${f.owner.id}`,
      updatedBy: `user:${f.owner.id}`,
    });
    const items = async () => {
      const [r] = await queryExtensionRecords(f.db, f.owner.id, f.org.id, installed.id, [{ table: "items" }], "en");
      return r?.ok && "rows" in r.result ? r.result.rows.map((x) => [x.id, x.title]) : r;
    };
    expect((await items()) as unknown[]).toHaveLength(1);

    const events: unknown[] = [];
    f.pubsub.subscribe(orgTopic(f.org.id), (e) => events.push(e));
    const update = async (files: Map<string, string>) => {
      const p = pack(files);
      const preview = await previewExtension(f.db, deps(), f.owner.id, f.org.id, { source: { file: p.base64 } });
      await installExtension(f.db, deps(), f.owner.id, f.org.id, {
        source: { file: p.base64 },
        sha256: preview.sha256,
        accept: preview.changes,
      });
      return preview.changes;
    };
    // Becoming content asks nothing (agents can do less), and reads the package's items, not what was stored.
    expect(await update(withVersion(catalog(ITEMS.slice(0, 2)), "1.1.0"))).toEqual([]);
    expect(await items()).toEqual([
      ["welcome", "Welcome aboard"],
      ["cafe", "Café com leite"],
    ]);
    // What was stored stays, unread.
    expect(await f.db.select().from(schema.extensionRecords)).toHaveLength(1);
    // A change of its items asks nothing either, and every screen reads it again.
    const changed = [{ ...ITEMS[1], title: "Café sem leite" }, ...ITEMS.slice(2, 4)];
    expect(await update(withVersion(catalog(changed), "1.2.0"))).toEqual([]);
    expect(await items()).toEqual([
      ["cafe", "Café sem leite"],
      ["zeta", "Zeta"],
      ["alpha", "alpha"],
    ]);
    expect(events).toContainEqual({
      type: "org.broadcast",
      orgId: f.org.id,
      event: { type: "extension.changed", orgId: f.org.id, extensionId: installed.id },
    });
  });
});
