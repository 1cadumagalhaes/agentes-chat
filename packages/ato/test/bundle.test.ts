import { describe, expect, test } from "bun:test";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  capabilitiesOf,
  capabilityChanges,
  type PackageRead,
  readPackage,
  signingPayload,
  staticText,
  translationsOf,
  updateProblem,
} from "../src/bundle";
import { issueLine } from "../src/issues";
import { EXAMPLES, files, MANIFEST, readFolder, SCHEMA, view } from "./helpers";

const ok = (read: PackageRead) => {
  if (!read.ok) throw new Error(read.issues.map(issueLine).join("\n"));
  return read;
};

const codes = (read: PackageRead) =>
  read.ok ? [] : read.issues.map((i) => [i.file, i.path, i.code].filter(Boolean).join(" "));

const notes = (root: unknown, extra: Record<string, unknown> = {}) =>
  files({ "extension.json": MANIFEST, "data/schema.json": SCHEMA, "views/home.json": view(root, extra) });

/** Every folder in `examples/extensions`: each one is a whole package. */
const EXAMPLE_NAMES = readdirSync(EXAMPLES)
  .filter((name) => statSync(join(EXAMPLES, name)).isDirectory())
  .sort();

/** A language's keys without their plural endings: each language picks its own plural forms. */
const textKeys = (messages: Readonly<Record<string, string>>) =>
  [...new Set(Object.keys(messages).map((k) => k.replace(/_(zero|one|two|few|many|other)$/, "")))].sort();

describe("example packages", () => {
  test("every folder of examples/extensions is checked, the three examples among them", () => {
    expect(EXAMPLE_NAMES).toEqual(expect.arrayContaining(["crm", "hiring", "support"]));
  });

  test.each(EXAMPLE_NAMES)(
    "%s reads clean, with its guide, its README and every text in English and Portuguese",
    (name) => {
      const { bundle, signature } = ok(readPackage(readFolder(join(EXAMPLES, name))));
      expect(bundle.manifest.id).toBe(`acme.${name}`);
      expect(signature).toBeNull();
      expect(bundle.guide?.trim()).toBeTruthy();
      expect(bundle.readme?.trim()).toBeTruthy();
      expect(Object.keys(bundle.locales).sort()).toEqual(["en", "pt-BR"]);
      expect(textKeys(bundle.locales["pt-BR"] ?? {})).toEqual(textKeys(bundle.locales.en ?? {}));
    },
  );

  test("the CRM reads clean", () => {
    const { bundle, signature } = ok(readPackage(readFolder(join(EXAMPLES, "crm"))));
    expect(bundle.manifest.id).toBe("acme.crm");
    expect(Object.keys(bundle.views).sort()).toEqual([
      "contact",
      "contacts",
      "deal",
      "new-contact",
      "new-deal",
      "overview",
      "pipeline",
    ]);
    expect(bundle.guide).toContain("# CRM");
    expect(signature).toBeNull();
    expect(bundle.ops["deals.update"]).toEqual([
      "closeDate",
      "company",
      "contact",
      "email",
      "nextStep",
      "notes",
      "owner",
      "stage",
      "title",
      "value",
    ]);
    expect(bundle.ops["deals.delete"]).toEqual([]);
    expect(capabilitiesOf(bundle)).toEqual({
      tables: [
        { name: "contacts", agents: { read: true, write: true, delete: false } },
        { name: "deals", agents: { read: true, write: true, delete: false } },
      ],
      writes: ["contacts.delete", "contacts.insert", "contacts.update", "deals.delete", "deals.insert", "deals.update"],
      pages: ["pipeline", "contacts", "overview"],
      links: false,
      ask: true,
      sensitive: ["contacts.delete", "deals.delete"],
    });
  });

  test("the support desk reads clean", () => {
    const { bundle } = ok(readPackage(readFolder(join(EXAMPLES, "support"))));
    expect(bundle.ops["messages.insert"]).toEqual(["body", "direction", "ticket"]);
    expect(bundle.ops["tickets.insert"]).toEqual(["channel", "customer", "email", "priority", "subject"]);
    const tr = translationsOf(bundle);
    expect(staticText(bundle.manifest.name, tr, ["pt-BR", "en"])).toBe("Suporte");
    expect(staticText(bundle.manifest.name, tr, ["fr", "en"])).toBe("Support");
  });

  test("the hiring pipeline reads clean: agents only read the jobs, and deleting asks first", () => {
    const { bundle } = ok(readPackage(readFolder(join(EXAMPLES, "hiring"))));
    expect(capabilitiesOf(bundle)).toEqual({
      tables: [
        { name: "candidates", agents: { read: true, write: true, delete: false } },
        { name: "interviews", agents: { read: true, write: true, delete: false } },
        { name: "jobs", agents: { read: true, write: false, delete: false } },
        { name: "notes", agents: { read: true, write: true, delete: false } },
      ],
      writes: [
        "candidates.delete",
        "candidates.insert",
        "candidates.update",
        "interviews.delete",
        "interviews.insert",
        "interviews.update",
        "jobs.delete",
        "jobs.insert",
        "jobs.update",
        "notes.delete",
        "notes.insert",
      ],
      pages: ["pipeline", "candidates", "jobs", "interviews", "overview"],
      links: true,
      ask: true,
      sensitive: ["candidates.delete", "interviews.delete", "jobs.delete", "notes.delete"],
    });
    // People add notes and may delete one, but never edit them: a note reads as it was written.
    expect(bundle.ops["notes.insert"]).toEqual(["body", "candidate", "kind"]);
    expect(bundle.ops["notes.update"]).toBeUndefined();
    // An interview keeps its candidate; what changes is when, who, how it went.
    expect(bundle.ops["interviews.update"]).toEqual(["feedback", "interviewer", "kind", "result", "when"]);
    expect(bundle.ops["candidates.update"]).not.toContain("job");
    const tr = translationsOf(bundle);
    expect(staticText(bundle.manifest.name, tr, ["pt-BR", "en"])).toBe("Recrutamento");
    expect(staticText(bundle.manifest.name, tr, ["fr", "en"])).toBe("Hiring");
  });

  test("a zip made from a folder (one folder around everything) reads the same", () => {
    const wrapped = readFolder(join(EXAMPLES, "crm")).map((f) => ({ ...f, path: `crm/${f.path}` }));
    expect(ok(readPackage(wrapped)).bundle.manifest.id).toBe("acme.crm");
  });
});

describe("refusing", () => {
  test("files outside the layout", () => {
    const read = readPackage([...notes({ type: "Page", title: "x" }), ...files({ "run.sh": "rm -rf /" })]);
    expect(codes(read)).toContain("run.sh ato.unknown_file");
    const nested = readPackage([...notes({ type: "Page", title: "x" }), ...files({ "views/../x.json": "{}" })]);
    expect(codes(nested)).toContain("views/../x.json ato.unknown_file");
  });

  test("a missing manifest, bad JSON and hostile nesting", () => {
    expect(codes(readPackage(files({ "README.md": "hi" })))).toContain("extension.json ato.required");
    const bad = readPackage([...files({ "extension.json": MANIFEST, "views/home.json": "{ nope" })]);
    expect(codes(bad)).toContain("views/home.json ato.bad_json");
    const deep = readPackage([...files({ "extension.json": MANIFEST, "views/home.json": "[".repeat(100) })]);
    expect(codes(deep)).toContain("views/home.json ato.too_deep");
  });

  test("an unknown component, prop, field, formula or text, each with its path", () => {
    const read = readPackage(
      notes({
        type: "Page",
        title: { t: "missing" },
        children: [
          { type: "Marquee" },
          { type: "Text", value: "=count(data.notes", colour: "red" },
          { type: "Table", items: "=data.notes", table: "notes", columns: [{ field: "nope" }] },
          {
            type: "Button",
            label: "Go",
            on: { press: { "data.update": "notes", id: "=x", values: { stage: "later" } } },
          },
          { type: "Button", label: "Go", on: { press: { open: "nowhere" } } },
          { type: "List", items: "=data.notes", title: "=item.title", on: { tap: { close: true } } },
          { type: "Text", value: "=item.title" },
        ],
      }),
    );
    const c = codes(read);
    expect(c).toContain("views/home.json root.title ato.no_locales");
    expect(c).toContain("views/home.json root.children[0].type ato.unknown_component");
    expect(c).toContain("views/home.json root.children[1].value ato.bad_formula");
    expect(c).toContain("views/home.json root.children[1].colour ato.unknown_prop");
    expect(c).toContain("views/home.json root.children[2].columns[0].field ato.unknown_field");
    expect(c).toContain("views/home.json root.children[3].on.press.values.stage ato.expected_choice");
    expect(c).toContain("views/home.json root.children[4].on.press.open ato.unknown_view");
    expect(c).toContain("views/home.json root.children[5].on.tap ato.unknown_event");
    expect(c).toContain("views/home.json root.children[6].value ato.bad_formula");
  });

  test("a view opens with plain values: a list or a record as a param is refused where it is written", () => {
    const read = readPackage(
      files({
        "extension.json": MANIFEST,
        "data/schema.json": SCHEMA,
        "views/home.json": view({
          type: "Page",
          title: "x",
          children: [
            { type: "Button", label: "A", on: { press: { open: "note", params: { id: "n1", n: 2, on: true } } } },
            { type: "Button", label: "B", on: { press: { open: "note", params: { id: "=user.id", n: null } } } },
            { type: "Button", label: "C", on: { press: { open: "note", params: { id: { a: 1 }, n: [1] } } } },
          ],
        }),
        "views/note.json": view({ type: "Page", title: "=params.id" }, { params: ["id", "n", "on"] }),
      }),
    );
    expect(codes(read)).toEqual([
      "views/home.json root.children[2].on.press.params.id ato.bad_value",
      "views/home.json root.children[2].on.press.params.n ato.bad_value",
    ]);
  });

  test("forms write only to their own table, and only what they show", () => {
    const read = readPackage(
      notes({
        type: "Page",
        title: "x",
        children: [
          {
            type: "Form",
            table: "notes",
            fields: ["title"],
            on: { submit: [{ "data.insert": "notes", values: "=form" }, { toast: "=result.title" }] },
          },
        ],
      }),
    );
    expect(ok(read).bundle.ops).toEqual({ "notes.insert": ["title"] });
    const wrong = readPackage(
      notes({
        type: "Page",
        title: "x",
        children: [{ type: "Button", label: "x", on: { press: { "data.insert": "notes", values: "=form" } } }],
      }),
    );
    expect(codes(wrong)).toContain("views/home.json root.children[0].on.press.values ato.bad_value");
  });

  test("state binds, query fields and pages", () => {
    const read = readPackage(
      files({
        "extension.json": { ...MANIFEST, pages: [{ view: "detail", label: "x" }], sensitive: ["notes.archive"] },
        "data/schema.json": SCHEMA,
        "views/detail.json": view(
          { type: "SearchField", bind: "q" },
          { params: ["id"], data: { n: { from: "notes", where: { nope: 1 }, limit: 9999 } } },
        ),
      }),
    );
    const c = codes(read);
    expect(c).toContain("views/detail.json root.bind ato.unknown_state");
    expect(c).toContain("views/detail.json data.n.where.nope ato.unknown_field");
    expect(c).toContain("views/detail.json data.n.limit ato.bad_query");
    expect(c).toContain("extension.json pages[0].view ato.bad_page");
    expect(c).toContain("extension.json sensitive[0] ato.bad_value");
  });
});

describe("updates and signatures", () => {
  test("an update that can do more asks again", () => {
    const before = capabilitiesOf(ok(readPackage(notes({ type: "Page", title: "x" }))).bundle);
    const after = capabilitiesOf(
      ok(
        readPackage(
          notes({
            type: "Page",
            title: "x",
            children: [{ type: "Button", label: "Docs", on: { press: { link: "https://acme.example/docs" } } }],
          }),
        ),
      ).bundle,
    );
    expect(capabilityChanges(before, after)).toEqual(["links"]);
    expect(capabilityChanges(after, before)).toEqual([]);
    expect(capabilityChanges(null, before)).toEqual(["table:notes", "agents.read:notes", "agents.write:notes"]);
  });

  test("only a newer version of the same extension replaces it", () => {
    const m = ok(readPackage(notes({ type: "Page", title: "x" }))).bundle.manifest;
    expect(updateProblem(m, { ...m, version: "1.0.1" })).toBeNull();
    expect(updateProblem(m, { ...m, version: "1.0.0" })).toBe("not a newer version");
    expect(updateProblem(m, { ...m, version: "1.0.0-beta.1" })).toBe("not a newer version");
    expect(updateProblem(m, { ...m, id: "acme.other", version: "2.0.0" })).toBe("a different extension");
  });

  test("the signed text lists every file but the signature, sorted", () => {
    expect(
      signingPayload([
        { path: "views/b.json", sha256: "bb" },
        { path: "signature.json", sha256: "ss" },
        { path: "extension.json", sha256: "ee" },
      ]),
    ).toBe("agentes-extension-signature-v1\nee  extension.json\nbb  views/b.json\n");
  });
});
