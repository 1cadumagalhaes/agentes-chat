import { describe, expect, test } from "bun:test";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  capabilitiesOf,
  capabilityChanges,
  type PackageRead,
  readmeFor,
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

/** Every object in a view tree: its components, their actions and the actions' branches. */
const objectsIn = (value: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] => {
  if (Array.isArray(value)) {
    for (const v of value) objectsIn(v, out);
  } else if (value && typeof value === "object") {
    out.push(value as Record<string, unknown>);
    for (const v of Object.values(value)) objectsIn(v, out);
  }
  return out;
};

/** The key of a `{ "t": key }` text. */
const keyOf = (text: unknown) => (text && typeof text === "object" ? (text as { t?: unknown }).t : undefined);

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
      // A README in Portuguese next to the English one: a person reading in Portuguese gets it, anyone else the
      // English one (ADR 0275).
      expect(Object.keys(bundle.readmes)).toEqual(["pt-BR"]);
      expect(bundle.readmes["pt-BR"]?.trim()).toBeTruthy();
      expect(readmeFor(bundle, ["pt-BR", "en"])).toBe(bundle.readmes["pt-BR"] ?? null);
      expect(readmeFor(bundle, ["pt-BR", "en"])).not.toBe(bundle.readme);
      expect(readmeFor(bundle, ["fr", "en"])).toBe(bundle.readme);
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
      // "Talk to an agent about it" opens a conversation; "Suggest the next step" works in place (ADR 0275).
      ask: true,
      agentRuns: true,
      videos: false,
      embeds: false,
      sensitive: ["contacts.delete", "deals.delete"],
      connections: [],
    });
  });

  test("the support desk reads clean", () => {
    const { bundle } = ok(readPackage(readFolder(join(EXAMPLES, "support"))));
    expect(bundle.ops["messages.insert"]).toEqual(["body", "direction", "ticket"]);
    expect(bundle.ops["tickets.insert"]).toEqual(["channel", "customer", "email", "priority", "subject"]);
    // A priority an agent suggests is the person's own edit once applied (ADR 0275).
    expect(bundle.ops["tickets.update"]).toEqual(["assignee", "priority", "status"]);
    // Its agents work in place: a draft for the reply box and a priority, never a message left for a conversation.
    expect(capabilitiesOf(bundle)).toMatchObject({ agentRuns: true, ask: false, links: false });
    // An internal note is marked as one in the conversation, next to who wrote it (ADR 0275).
    const [thread] = objectsIn(bundle.views.ticket?.root).filter((o) => o.type === "Thread");
    expect(thread?.tag).toBe("=item.direction == 'note' ? label('messages', 'direction', 'note') : ''");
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
      // Every agent button works in place: the person saves what it answers (ADR 0275).
      ask: false,
      agentRuns: true,
      videos: false,
      embeds: false,
      sensitive: ["candidates.delete", "interviews.delete", "jobs.delete", "notes.delete"],
      connections: [],
    });
    // People add notes and may delete one, but never edit them: a note reads as it was written.
    expect(bundle.ops["notes.insert"]).toEqual(["body", "candidate", "kind"]);
    expect(bundle.ops["notes.update"]).toBeUndefined();
    // An interview keeps its candidate; what changes is when, who, how it went.
    expect(bundle.ops["interviews.update"]).toEqual(["feedback", "interviewer", "kind", "result", "when"]);
    expect(bundle.ops["candidates.update"]).not.toContain("job");
    expect(bundle.ops["candidates.update"]).toContain("summary");
    // Hiring, taking someone out of Hired, bringing someone back, closing a job and deleting an interview ask first:
    // each says what happens and puts the verb on its button. What loses something is red: a delete is by default,
    // the rest say so (ADR 0275).
    const confirms = objectsIn(Object.values(bundle.views).map((v) => v.root)).filter((o) => o.confirm !== undefined);
    expect(confirms.map((o) => keyOf(o.confirm)).sort()).toEqual([
      "candidate.bringBackConfirm",
      "candidate.hireConfirm",
      "candidate.hireConfirm",
      "candidate.hireConfirm",
      "candidate.unhireConfirm",
      "candidate.unhireConfirm",
      "interview.deleteConfirm",
      "job.closeConfirm",
      "job.closeConfirm",
    ]);
    for (const o of confirms) {
      expect(keyOf(o.confirmText)).toBe(`${keyOf(o.confirm)}Text`);
      expect(keyOf(o.confirmLabel)).toBeTruthy();
    }
    const red = confirms.filter((o) => o.confirmTone === "danger").map((o) => keyOf(o.confirm));
    expect(red.sort()).toEqual([
      "candidate.unhireConfirm",
      "candidate.unhireConfirm",
      "job.closeConfirm",
      "job.closeConfirm",
    ]);
    expect(confirms.find((o) => keyOf(o.confirm) === "interview.deleteConfirm")?.confirmTone).toBeUndefined();
    // Rejecting someone is the red button of its form.
    expect(objectsIn(bundle.views.reject?.root).find((o) => o.type === "Form")?.submitTone).toBe("danger");
    // A note's kind and who edited it go in the tag next to the author, never in place of their name.
    const [noteThread] = objectsIn(bundle.views.candidate?.root).filter((o) => o.type === "Thread");
    expect(noteThread?.tag).toBeTruthy();
    expect(noteThread?.name).toBeUndefined();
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

  test("a confirmation's sentence, button and tone go only with its question, the tone danger or neutral", () => {
    const button = (press: Record<string, unknown>) => ({ type: "Button", label: "x", on: { press } });
    const read = readPackage(
      notes({
        type: "Page",
        title: "x",
        children: [
          button({ toast: "x", confirmText: "It goes.", confirmLabel: "Go" }),
          button({ toast: "x", confirm: "Go?", confirmTone: "loud" }),
          button({ toast: "x", confirm: "Go?", confirmText: "It goes.", confirmLabel: "Go", confirmTone: "danger" }),
          {
            type: "Form",
            table: "notes",
            fields: ["title"],
            submitTone: "loud",
            on: { submit: { "data.insert": "notes", values: "=form" } },
          },
        ],
      }),
    );
    expect(codes(read).sort()).toEqual([
      "views/home.json root.children[0].on.press.confirmLabel ato.bad_action",
      "views/home.json root.children[0].on.press.confirmText ato.bad_action",
      "views/home.json root.children[1].on.press.confirmTone ato.bad_value",
      "views/home.json root.children[3].submitTone ato.bad_value",
    ]);
    const fine = readPackage(
      notes({
        type: "Page",
        title: "x",
        children: [
          button({ toast: "x", confirm: "Go?", confirmText: "It goes.", confirmLabel: "Go", confirmTone: "neutral" }),
          {
            type: "Form",
            table: "notes",
            fields: ["title"],
            submit: "Reject",
            submitTone: "danger",
            on: { submit: { "data.insert": "notes", values: "=form" } },
          },
        ],
      }),
    );
    expect(codes(fine)).toEqual([]);
  });

  test("a README per language the package has, read in the person's language, else README.md", () => {
    const readmes = (extra: Record<string, unknown>) =>
      readPackage([
        ...notes({ type: "Page", title: "x" }),
        ...files({ "README.md": "# Notes", "locales/en.json": {}, "locales/pt-BR.json": {}, ...extra }),
      ]);
    const { bundle } = ok(readmes({ "README.pt-BR.md": "# Notas" }));
    expect(bundle.readme).toBe("# Notes");
    expect(bundle.readmes).toEqual({ "pt-BR": "# Notas" });
    expect(readmeFor(bundle, ["pt-BR"])).toBe("# Notas");
    expect(readmeFor(bundle, ["pt"])).toBe("# Notas");
    expect(readmeFor(bundle, ["fr"])).toBe("# Notes");
    expect(readmeFor(bundle, [])).toBe("# Notes");
    // A package stored before READMEs came per language has none of them.
    const stored = { manifest: bundle.manifest, readme: "# Notes" } as unknown as Parameters<typeof readmeFor>[0];
    expect(readmeFor(stored, ["pt-BR"])).toBe("# Notes");
    // Only in a language it has, under a tag that is one.
    expect(codes(readmes({ "README.fr.md": "# Notes" }))).toEqual(["README.fr.md ato.unknown_locale"]);
    expect(codes(readmes({ "README.12.md": "# Notes" }))).toEqual(["README.12.md ato.bad_locale"]);
    expect(codes(readmes({ "README.p_t.md": "# Notas" }))).toEqual(["README.p_t.md ato.unknown_file"]);
  });

  test("a README in a language the person doesn't read is never theirs: README.md is", () => {
    const { bundle } = ok(
      readPackage(
        files({
          "extension.json": { ...MANIFEST, defaultLocale: "pt-BR" },
          "data/schema.json": SCHEMA,
          "views/home.json": view({ type: "Page", title: "x" }),
          "locales/en.json": {},
          "locales/pt-BR.json": {},
          "README.md": "# Notas",
          "README.en.md": "# Notes",
        }),
      ),
    );
    // Neither the package's default language nor English stands in for a French reader's.
    expect(readmeFor(bundle, ["fr"])).toBe("# Notas");
    expect(readmeFor(bundle, ["en-US"])).toBe("# Notes");
    expect(readmeFor(bundle, ["fr", "en"])).toBe("# Notes");
  });
});

describe("videos (ADR 0275 §11)", () => {
  const FILE = "https://cdn.acme.example/v/intro.mp4";
  const YOUTUBE = "https://www.youtube.com/watch?v=a1B2c3D4e5F";
  const QUIET = "progress only saves records: data.insert, data.update and if, never confirm";
  const page = (...children: unknown[]) => ({ type: "Page", title: "x", children });
  const video = (source: unknown, more: Record<string, unknown> = {}) => ({ type: "Video", source, ...more });
  const messages = (read: PackageRead) => (read.ok ? [] : read.issues.map((i) => i.message));
  /** The notes package with a second view to open. */
  const withNext = (root: unknown, manifest: Record<string, unknown> = MANIFEST) =>
    files({
      "extension.json": manifest,
      "data/schema.json": SCHEMA,
      "views/home.json": view(root),
      "views/next.json": view({ type: "Page", title: "Next" }),
    });

  test("an address that can't play with its component is refused where it is written", () => {
    const read = readPackage(
      notes(
        page(
          video(YOUTUBE),
          video("https://cdn.acme.example/v/intro.html"),
          { type: "Embed", source: FILE },
          { type: "Embed", source: "https://cdn.acme.example/watch" },
          video("https://127.0.0.1/v/intro.mp4"),
          video("https://localhost/v/intro.mp4"),
          video("https://[::1]/v/intro.mp4"),
        ),
      ),
    );
    const where = [0, 1, 2, 3, 4, 5, 6].map((i) => `views/home.json root.children[${i}].source ato.bad_video`);
    expect(codes(read)).toEqual(where);
    const nowhere = "a video file's address must name a public host, not an IP address or localhost";
    expect(messages(read)).toEqual([
      "a YouTube, Vimeo or Loom address plays with Embed",
      "Video plays a video file at an https address (.mp4, .webm, .mov, .m4v, .ogg or .ogv)",
      "a video file's address plays with Video",
      "Embed plays a YouTube, Vimeo or Loom address",
      nowhere,
      nowhere,
      nowhere,
    ]);
  });

  test("a Video's poster is a picture at an https address; one from a formula is the screen's to tell", () => {
    const read = readPackage(
      notes(
        page(
          video(FILE, { poster: "https://cdn.acme.example/covers/intro.jpg" }),
          video(FILE, { poster: "=state.cover" }),
          video(FILE, { poster: "http://cdn.acme.example/covers/intro.jpg" }),
          video(FILE, { poster: "https://localhost/intro.png" }),
        ),
        { state: { cover: "nope" } },
      ),
    );
    expect(codes(read)).toEqual([2, 3].map((i) => `views/home.json root.children[${i}].poster ato.bad_video`));
  });

  test("an address from a formula is the screen's to tell; start is seconds from 0 to a day", () => {
    const read = readPackage(
      notes(
        page(
          video("=state.pick", { start: "=state.at" }),
          { type: "Embed", source: YOUTUBE, start: 0 },
          video(FILE, { start: -1 }),
          video(FILE, { start: 90_000 }),
        ),
        { state: { pick: FILE, at: 30 } },
      ),
    );
    expect(codes(read)).toEqual([
      "views/home.json root.children[2].start ato.bad_value",
      "views/home.json root.children[3].start ato.bad_value",
    ]);
  });

  test("a video's progress only saves records, and never stops to ask", () => {
    const read = readPackage(
      withNext(
        page(
          video(FILE, {
            on: {
              progress: [
                { "data.update": "notes", id: "n1", values: { done: true } },
                { toast: "Saved" },
                {
                  if: "=percent >= 90",
                  // biome-ignore lint/suspicious/noThenProperty: an Ato `if` action names its branches `then` and `else`.
                  then: [{ "data.delete": "notes", id: "n1" }],
                  else: { "data.insert": "notes", values: { title: "Watching" } },
                },
                { "data.update": "notes", id: "n1", values: { done: true }, confirm: "Save it?" },
              ],
              end: [{ toast: "Finished" }, { open: "next" }],
            },
          }),
        ),
      ),
    );
    expect(codes(read)).toEqual([
      "views/home.json root.children[0].on.progress[1] ato.bad_action",
      "views/home.json root.children[0].on.progress[2].then[0] ato.bad_action",
      "views/home.json root.children[0].on.progress[3] ato.bad_action",
    ]);
    expect(messages(read)).toEqual([QUIET, QUIET, QUIET]);
    const end = { toast: "Finished", confirm: "Mark it finished?" };
    const progress = { "data.update": "notes", id: "n1", values: { done: "=percent >= 90" } };
    ok(readPackage(withNext(page(video(FILE, { on: { progress, end: [end, { open: "next" }] } })))));
  });

  test("what a video's progress writes can't be sensitive; what its end writes can", () => {
    const progress = { "data.update": "notes", id: "n1", values: { done: true } };
    const end = { "data.delete": "notes", id: "n1" };
    const root = page(video(FILE, { on: { progress, end } }));
    const read = readPackage(withNext(root, { ...MANIFEST, sensitive: ["notes.update"] }));
    expect(codes(read)).toEqual(["extension.json sensitive[0] ato.bad_action"]);
    expect(messages(read)).toEqual([
      'a video\'s progress writes "notes.update" in views/home.json: a sensitive operation would stop it to ask',
    ]);
    ok(readPackage(withNext(root, { ...MANIFEST, sensitive: ["notes.delete"] })));
  });

  test("an address written as a text plays in every language", () => {
    const texts = (pt: string) =>
      readPackage(
        files({
          "extension.json": MANIFEST,
          "data/schema.json": SCHEMA,
          "views/home.json": view(page(video({ t: "intro.video" }))),
          "locales/en.json": { "intro.video": FILE },
          "locales/pt-BR.json": { "intro.video": pt },
        }),
      );
    ok(texts("https://cdn.acme.example/v/intro-pt.mp4"));
    const read = texts(YOUTUBE);
    expect(codes(read)).toEqual(["locales/pt-BR.json intro.video ato.bad_video"]);
    expect(messages(read)).toEqual(["a YouTube, Vimeo or Loom address plays with Embed"]);
  });

  test("playing videos is a capability, and an update that starts asks again", () => {
    const caps = (...children: unknown[]) => capabilitiesOf(ok(readPackage(notes(page(...children)))).bundle);
    const before = caps(video(FILE));
    expect(before).toMatchObject({ videos: true, embeds: false });
    const after = caps(video(FILE), { type: "Embed", source: YOUTUBE });
    expect(after).toMatchObject({ videos: true, embeds: true });
    expect(capabilityChanges(before, after)).toEqual(["embeds"]);
    expect(capabilityChanges(after, before)).toEqual([]);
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

describe("outside services (ADR 0276)", () => {
  const TOKEN = {
    get: "paste",
    parts: { token: { label: { t: "api.token" } } },
    send: [{ header: "Authorization", scheme: "Bearer", value: "{token}" }],
  };
  const READS = {
    items: { label: { t: "calls.items" }, path: "/items", result: { list: "", key: "ref", fields: { ref: "id" } } },
  };
  const connection = (extra: Record<string, unknown> = {}, calls: Record<string, unknown> = READS) => ({
    ato: "2026-12",
    connections: { api: { label: "API", host: "api.example.com", credentials: { workspace: TOKEN }, calls, ...extra } },
  });
  const LOCALE = { "api.token": "Token", "calls.items": "Items", "calls.run": "Run" };
  const pkg = (conn: unknown, extra: Record<string, unknown> = {}) =>
    files({
      "extension.json": MANIFEST,
      "data/schema.json": SCHEMA,
      "views/home.json": view({ type: "Page", title: "x" }),
      "locales/en.json": LOCALE,
      "connections.json": conn,
      ...extra,
    });
  const caps = (conn: unknown) => capabilitiesOf(ok(readPackage(pkg(conn))).bundle);

  test("connections.json is read with the package, and its texts must exist in the default language", () => {
    const { bundle } = ok(readPackage(pkg(connection())));
    expect(Object.keys(bundle.connections)).toEqual(["api"]);
    expect(bundle.connections.api?.calls.items?.method).toBe("GET");
    expect(codes(readPackage(pkg(connection(), { "locales/en.json": { "api.token": "Token" } })))).toEqual([
      "connections.json connections.api.calls.items.label.t ato.unknown_message",
    ]);
    // A package with none reads as reaching nothing.
    expect(ok(readPackage(notes({ type: "Page", title: "x" }))).bundle.connections).toEqual({});
  });

  test("its issues come back with the file, and a connection can't share a table's name", () => {
    expect(codes(readPackage(pkg({ ...connection(), extra: 1 })))).toEqual(["connections.json extra ato.unknown_key"]);
    const named = { ato: "2026-12", connections: { notes: connection().connections.api } };
    expect(codes(readPackage(pkg(named)))).toEqual(["connections.json connections.notes ato.duplicate"]);
  });

  test("capabilities list each service: its host, what it asks for, its reads, writes and what agents may use", () => {
    const c = caps(
      connection(
        {},
        {
          ...READS,
          run: { label: { t: "calls.run" }, method: "POST", path: "/run" },
          quiet: { label: "Quiet", method: "POST", path: "/quiet", sensitive: false, agents: false },
        },
      ),
    );
    expect(c.connections).toEqual([
      {
        name: "api",
        host: "api.example.com",
        credentials: { workspace: "paste", person: null },
        sendTags: { workspace: expect.any(String), person: null },
        queryKey: false,
        password: false,
        identity: false,
        shares: [],
        link: null,
        reads: ["items"],
        writes: ["quiet", "run"],
        sensitive: ["run"],
        agents: ["items", "run"],
      },
    ]);
  });

  test("an update asks again exactly when reach widens or a key would be sent differently", () => {
    const base = caps(connection());
    // A new service: its host, and what agents may use there.
    expect(capabilityChanges(null, base)).toEqual([
      "table:notes",
      "agents.read:notes",
      "agents.write:notes",
      "connection:api",
      "connection.agents:api.items",
    ]);
    // A new read on a known service asks nothing; neither does dropping or narrowing anything.
    const moreReads = caps(connection({}, { ...READS, other: { ...READS.items, agents: false } }));
    expect(capabilityChanges(base, moreReads)).toEqual([]);
    expect(capabilityChanges(moreReads, base)).toEqual([]);
    // A new host.
    expect(capabilityChanges(base, caps(connection({ host: "api2.example.com" })))).toEqual(["connection:api"]);
    // Telling the host who is asking, then sharing more about the person.
    const identity = caps(connection({ identity: true }));
    expect(capabilityChanges(base, identity)).toEqual(["connection.identity:api"]);
    expect(capabilityChanges(identity, caps(connection({ identity: { share: ["email"] } })))).toEqual([
      "connection.identity:api",
    ]);
    // The key sent another way: the saved one will be removed.
    const sentElsewhere = connection({
      credentials: { workspace: { ...TOKEN, send: [{ header: "X-Api-Key", value: "{token}" }] } },
    });
    expect(capabilityChanges(base, caps(sentElsewhere))).toEqual(["connection.credentials:api"]);
    // Only the help text changed: nothing to ask.
    const helped = connection({ credentials: { workspace: { ...TOKEN, help: "Read only" } } });
    expect(capabilityChanges(base, caps(helped))).toEqual([]);
    // A write, a write that stops asking first, and a call agents may now use.
    const write = caps(connection({}, { ...READS, run: { label: { t: "calls.run" }, method: "POST", path: "/run" } }));
    expect(capabilityChanges(base, write)).toEqual(["connection.write:api.run", "connection.agents:api.run"]);
    const unasked = caps(
      connection({}, { ...READS, run: { label: { t: "calls.run" }, method: "POST", path: "/run", sensitive: false } }),
    );
    expect(capabilityChanges(write, unasked)).toEqual(["connection.sensitive:api.run"]);
    const hidden = caps(connection({}, { items: { ...READS.items, agents: false } }));
    expect(capabilityChanges(hidden, base)).toEqual(["connection.agents:api.items"]);
  });

  test("capabilities stored before outside services existed read as reaching none", () => {
    const base = caps(connection());
    const { connections: _, ...old } = base;
    expect(capabilityChanges(old as typeof base, base)).toEqual(["connection:api", "connection.agents:api.items"]);
  });
});

describe("agents working in place (ADR 0275)", () => {
  const ask = (press: unknown) => ({
    type: "Page",
    title: "x",
    children: [{ type: "Button", label: "Ask", on: { press } }],
  });
  const caps = (root: unknown) => capabilitiesOf(ok(readPackage(notes(root))).bundle);
  const RUN = {
    "agent.run": "Suggest a better title",
    table: "notes",
    id: "n1",
    returns: "notes.title",
    apply: { "data.update": "notes", id: "n1", values: { title: "=answer" } },
  };

  test("asking an agent in place is a capability of its own, and an update that starts asks again", () => {
    const before = caps({ type: "Page", title: "x" });
    expect(before.agentRuns).toBe(false);
    const after = caps(ask(RUN));
    expect(after).toMatchObject({ agentRuns: true, ask: false, links: false, writes: ["notes.update"] });
    expect(capabilityChanges(before, after)).toEqual(["writes:notes.update", "agentRuns"]);
    expect(capabilityChanges(after, before)).toEqual([]);
    // Capabilities stored before it read it as missing.
    const { agentRuns: _, ...old } = before;
    expect(capabilityChanges(old as typeof before, after)).toContain("agentRuns");
    expect(capabilityChanges(old as typeof after, { ...after, agentRuns: false })).not.toContain("agentRuns");
  });

  test("an answer's names are never actions: a value named link opens nothing", () => {
    const named = caps(ask({ "agent.run": "Find their site", returns: { link: "notes.title", ask: "notes.title" } }));
    expect(named).toMatchObject({ agentRuns: true, links: false, ask: false });
  });

  test("what an apply holds is found, whatever the checker allows there", () => {
    // Hand-built: the checker refuses these inside apply, but what an extension may do never depends on that.
    const bundle = ok(readPackage(notes({ type: "Page", title: "x" }))).bundle;
    const inside = {
      ...bundle,
      views: {
        home: {
          ato: "2026-12",
          root: ask({
            ...RUN,
            apply: [
              {
                if: "=answer",
                // biome-ignore lint/suspicious/noThenProperty: an Ato `if` action names its branches `then` and `else`.
                then: { link: "https://acme.example" },
              },
              { ask: "=answer" },
            ],
          }),
        },
      },
    };
    expect(capabilitiesOf(inside as typeof bundle)).toMatchObject({ agentRuns: true, links: true, ask: true });
  });
});
