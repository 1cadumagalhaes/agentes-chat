import { describe, expect, test } from "bun:test";
import { capabilitiesOf, capabilityChanges, type PackageRead, readPackage, translationsOf } from "../src/bundle";
import { contentSearchText, packageAuthor, readContent } from "../src/content";
import { issueLine } from "../src/issues";
import { LIMITS } from "../src/limits";
import type { RFrame, RNode } from "../src/nodes";
import { personOf } from "../src/resolve";
import { AtoController } from "../src/runtime";
import { agentAccess } from "../src/schema";
import { toolSpecs } from "../src/tools";
import { files, MANIFEST, memoryHost, SCHEMA, settle, view } from "./helpers";

/**
 * Content that comes with a package (ADR 0275 §12): a table that says `"content": true` brings its records in
 * `data/content/<table>.json`, each checked as a write is, in every language the package has, and nothing writes them.
 */

const ARTICLES = {
  label: "Articles",
  item: "Article",
  title: "title",
  content: true,
  fields: {
    title: { type: "text", label: "Title", required: true, max: 12 },
    stage: {
      type: "choice",
      label: "Stage",
      default: "draft",
      options: [
        { id: "draft", label: "Draft" },
        { id: "live", label: "Live" },
      ],
    },
    rank: { type: "number", label: "Rank", min: 1, max: 10 },
  },
};

const RECORDS = [
  { id: "welcome", title: { t: "a.welcome" }, rank: 1 },
  { id: "faq-2", title: "FAQ", stage: "live" },
];

const page = (...children: unknown[]) => ({ type: "Page", title: "x", children });

/** The notes package with an articles table that comes with it; `undefined` leaves a file out. */
function pkg(over: Record<string, unknown> = {}, articles: Record<string, unknown> = {}) {
  const all: Record<string, unknown> = {
    "extension.json": MANIFEST,
    "data/schema.json": { ...SCHEMA, tables: { ...SCHEMA.tables, articles: { ...ARTICLES, ...articles } } },
    "views/home.json": view(page()),
    "locales/en.json": { "a.welcome": "Welcome" },
    "locales/pt-BR.json": { "a.welcome": "Boas-vindas" },
    "data/content/articles.json": RECORDS,
    ...over,
  };
  return files(Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)));
}

const ok = (read: PackageRead) => {
  if (!read.ok) throw new Error(read.issues.map(issueLine).join("\n"));
  return read.bundle;
};

const codes = (read: PackageRead) =>
  read.ok ? [] : read.issues.map((i) => [i.file, i.path, i.code].filter(Boolean).join(" "));

const lines = (read: PackageRead) => (read.ok ? [] : read.issues.map(issueLine));

describe("content that comes with the package (ADR 0275 §12)", () => {
  test("is kept in its file's order, as a write keeps it, its texts as their keys", () => {
    const bundle = ok(readPackage(pkg()));
    expect(bundle.content).toEqual({
      articles: [
        { id: "welcome", title: { t: "a.welcome" }, stage: "draft", rank: 1 },
        { id: "faq-2", title: "FAQ", stage: "live" },
      ],
    });
    expect(bundle.schema.tables.articles?.content).toBe(true);
    // A table that doesn't say it brings nothing, and needs no file.
    expect(bundle.schema.tables.notes?.content).toBeUndefined();
  });

  test("a record reads in the reader's language, and is found by its text in any of the package's", () => {
    const bundle = ok(readPackage(pkg()));
    const tr = translationsOf(bundle);
    const [welcome] = bundle.content?.articles ?? [];
    if (!welcome) throw new Error("expected the first article");
    expect(readContent(welcome, tr, ["pt-BR", "en"])).toEqual({ title: "Boas-vindas", stage: "draft", rank: 1 });
    expect(readContent(welcome, tr, ["en"])).toMatchObject({ title: "Welcome" });
    const search = contentSearchText(bundle.schema.tables.articles as never, welcome, tr);
    expect(search).toContain("welcome");
    expect(search).toContain("boas-vindas");
  });

  test("a missing file, or a file for a table that isn't content, is refused where it is", () => {
    expect(codes(readPackage(pkg({ "data/content/articles.json": undefined })))).toEqual([
      "data/content/articles.json ato.required",
    ]);
    expect(codes(readPackage(pkg({ "data/content/notes.json": [{ id: "a", title: "x" }] })))).toEqual([
      "data/content/notes.json ato.not_content",
    ]);
    expect(codes(readPackage(pkg({ "data/content/pages.json": [] })))).toEqual([
      "data/content/pages.json ato.unknown_table",
    ]);
    expect(codes(readPackage(pkg({ "data/content/articles.json": { id: "welcome" } })))).toEqual([
      "data/content/articles.json ato.bad_content",
    ]);
    expect(codes(readPackage(pkg({ "data/content/Articles.json": [] })))).toEqual([
      "data/content/Articles.json ato.unknown_file",
    ]);
  });

  test("a record's id, its fields and its values are checked as a write is, each at its place", () => {
    const read = (records: unknown[]) => codes(readPackage(pkg({ "data/content/articles.json": records })));
    expect(read([{ title: "No id" }])).toEqual(["data/content/articles.json [0].id ato.bad_id"]);
    expect(read([{ id: "Big Id", title: "x" }])).toEqual(["data/content/articles.json [0].id ato.bad_id"]);
    expect(read([{ id: "x".repeat(65), title: "x" }])).toEqual(["data/content/articles.json [0].id ato.bad_id"]);
    expect(read(["welcome"])).toEqual(["data/content/articles.json [0] ato.bad_record"]);
    expect(
      read([
        { id: "a", title: "x" },
        { id: "a", title: "y" },
      ]),
    ).toEqual(["data/content/articles.json [1].id ato.duplicate"]);
    expect(read([{ id: "a" }])).toEqual(["data/content/articles.json [0].title ato.required"]);
    expect(read([{ id: "a", title: "x", rank: 11 }])).toEqual(["data/content/articles.json [0].rank ato.too_big"]);
    expect(read([{ id: "a", title: "x", stage: "gone" }])).toEqual([
      "data/content/articles.json [0].stage ato.expected_choice",
    ]);
    expect(read([{ id: "a", title: "x", color: "red" }])).toEqual([
      "data/content/articles.json [0].color ato.unknown_field",
    ]);
    expect(read([{ id: "a", title: "x", createdBy: "user:u1" }])).toEqual([
      "data/content/articles.json [0].createdBy ato.read_only",
    ]);
  });

  test("a text of the package's languages goes only in a text field, by a key it has, and fits in each language", () => {
    const read = (records: unknown[], over: Record<string, unknown> = {}) =>
      readPackage(pkg({ "data/content/articles.json": records, ...over }));
    expect(codes(read([{ id: "a", title: "x", rank: { t: "a.welcome" } }]))).toEqual([
      "data/content/articles.json [0].rank ato.bad_value",
    ]);
    expect(codes(read([{ id: "a", title: { t: "a.welcome", n: 1 } }]))).toEqual([
      "data/content/articles.json [0].title ato.bad_value",
    ]);
    expect(codes(read([{ id: "a", title: { t: "a.gone" } }]))).toEqual([
      "data/content/articles.json [0].title.t ato.unknown_message",
    ]);
    expect(
      codes(
        read([{ id: "a", title: { t: "a.welcome" } }], {
          "locales/en.json": undefined,
          "locales/pt-BR.json": undefined,
        }),
      ),
    ).toEqual(["data/content/articles.json [0].title ato.no_locales"]);
    // Fits in English, too long in Portuguese: refused, the language named.
    const long = read([{ id: "a", title: { t: "a.welcome" } }], {
      "locales/pt-BR.json": { "a.welcome": "Boas-vindas a todos" },
    });
    expect(codes(long)).toEqual(["data/content/articles.json [0].title ato.too_long"]);
    expect(lines(long)[0]).toContain("(in pt-BR)");
  });

  test("a content table brings at most its limit of records", () => {
    const many = Array.from({ length: LIMITS.contentRecords + 1 }, (_, i) => ({ id: `a-${i}`, title: "x" }));
    expect(codes(readPackage(pkg({ "data/content/articles.json": many })))).toEqual([
      "data/content/articles.json ato.too_many",
    ]);
  });

  test("nothing writes it: no screen, no agent, and no sensitive operation on it", () => {
    const writes = (action: Record<string, unknown>) =>
      codes(readPackage(pkg({ "views/home.json": view(page({ type: "Button", label: "x", on: { press: action } })) })));
    const at = "views/home.json root.children[0].on.press";
    for (const action of [
      { "data.insert": "articles", values: { title: "x" } },
      { "data.update": "articles", id: "welcome", values: { title: "x" } },
      { "data.delete": "articles", id: "welcome" },
    ]) {
      const op = Object.keys(action)[0];
      expect(writes(action)).toEqual([`${at}.${op} ato.content_read_only`]);
    }
    expect(codes(readPackage(pkg({}, { agents: { write: true } })))).toEqual([
      "data/schema.json tables.articles.agents.write ato.content_read_only",
    ]);
    expect(codes(readPackage(pkg({}, { agents: { delete: true } })))).toEqual([
      "data/schema.json tables.articles.agents.delete ato.content_read_only",
    ]);
    expect(codes(readPackage(pkg({ "extension.json": { ...MANIFEST, sensitive: ["articles.delete"] } })))).toEqual([
      "extension.json sensitive[0] ato.content_read_only",
    ]);

    const bundle = ok(readPackage(pkg()));
    expect(agentAccess(bundle.schema.tables.articles as never)).toEqual({ read: true, write: false, delete: false });
    expect(Object.keys(bundle.ops).filter((op) => op.startsWith("articles."))).toEqual([]);
    // Agents get only its search, which says it can't be changed.
    const tools = toolSpecs(bundle, { prefix: "notes" }).filter((t) => t.table === "articles");
    expect(tools.map((t) => t.op)).toEqual(["find"]);
    expect(tools[0]?.description).toContain("it came with the extension and can't be changed; in its own order");
    // Agents not let read it see nothing of it.
    const hidden = ok(readPackage(pkg({}, { agents: { read: false } })));
    expect(toolSpecs(hidden, { prefix: "notes" }).filter((t) => t.table === "articles")).toEqual([]);
  });

  test("what an update changes in it asks nothing new; a table it didn't have still asks", () => {
    const before = capabilitiesOf(ok(readPackage(pkg())));
    const changed = capabilitiesOf(
      ok(readPackage(pkg({ "data/content/articles.json": [...RECORDS, { id: "new-one", title: "New" }] }))),
    );
    expect(capabilityChanges(before, changed)).toEqual([]);
    const withoutArticles = capabilitiesOf(
      ok(
        readPackage(
          files({
            "extension.json": MANIFEST,
            "data/schema.json": SCHEMA,
            "views/home.json": view(page()),
          }),
        ),
      ),
    );
    expect(capabilityChanges(withoutArticles, before)).toEqual(["table:articles", "agents.read:articles"]);
  });

  test("its author is the package, and no screen draws it as a person", () => {
    expect(packageAuthor("acme.notes")).toBe("package:acme.notes");
    expect(personOf(packageAuthor("acme.notes"), false)).toBeNull();
    expect(personOf("user:u1", false)).toEqual({ id: "u1", agent: false });
    expect(personOf("agent:a1", false)).toEqual({ id: "a1", agent: true });
    expect(personOf("u1", true)).toEqual({ id: "u1", agent: true });
  });

  test("a list's face, a table's cell, a card's person and a message's author draw nobody for it", async () => {
    const screen = view(
      page(
        { type: "List", items: "=data.a", title: "=item.title", leading: { person: "=item.createdBy" } },
        { type: "Table", items: "=data.a", table: "articles", columns: [{ field: "title" }, { field: "createdBy" }] },
        {
          type: "Kanban",
          items: "=data.a",
          table: "articles",
          group: "stage",
          card: { title: "=item.title", person: "=item.createdBy" },
        },
        { type: "Thread", items: "=data.a", text: "=item.title", author: "=item.createdBy" },
      ),
      { data: { a: { from: "articles" } } },
    );
    const bundle = ok(readPackage(pkg({ "views/home.json": screen })));
    const by = packageAuthor("acme.notes");
    const at = "2026-12-01T09:00:00.000Z";
    const record = { createdAt: at, updatedAt: at, createdBy: by, updatedBy: by, stage: "live" };
    // A person's own record beside it, written by Ana (`user:u1`), still shows her.
    const m = memoryHost({
      articles: [
        { id: "faq-2", title: "FAQ", ...record },
        { ...record, id: "mine", title: "Mine", createdBy: "user:u1" },
      ],
    });
    const c = new AtoController(bundle, m.host, { view: "home" });
    await settle();
    const root = (c.getSnapshot().at(-1) as RFrame).root as Extract<RNode, { type: "Page" }>;
    const [list, table, kanban, thread] = root.children as [
      Extract<RNode, { type: "List" }>,
      Extract<RNode, { type: "Table" }>,
      Extract<RNode, { type: "Kanban" }>,
      Extract<RNode, { type: "Thread" }>,
    ];
    const byTitle = <T>(rows: T[], title: (r: T) => string) => Object.fromEntries(rows.map((r) => [title(r), r]));
    const rows = byTitle(list.rows, (r) => r.title);
    expect(rows.FAQ?.leading).toBeNull();
    expect(rows.Mine?.leading).toEqual({ kind: "person", id: "u1", name: "Ana" });
    expect(table.rows.map((r) => r.cells[1])).toEqual(
      expect.arrayContaining([{ kind: "empty" }, { kind: "person", id: "u1", agent: false, name: "Ana" }]),
    );
    const cards = byTitle(
      kanban.columns.flatMap((col) => col.cards),
      (card) => card.title,
    );
    expect(cards.FAQ?.person).toBeNull();
    expect(cards.Mine?.person).toEqual({ id: "u1", agent: false, name: "Ana" });
    const messages = byTitle(thread.messages, (msg) => msg.text);
    expect(messages.FAQ?.author).toEqual({ id: null, kind: "person", name: null });
    expect(messages.Mine?.author).toEqual({ id: "u1", kind: "person", name: "Ana" });
    c.dispose();
  });
});
