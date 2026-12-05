import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { type Bundle, readPackage } from "../src/bundle";
import type { RButton, RChart, RFrame, RKanban, RNode, RPage } from "../src/nodes";
import { AtoController, type AtoHost, type ConfirmRequest, type QueryInput, type WriteInput } from "../src/runtime";
import type { AtoRecord } from "../src/schema";
import { EXAMPLES, files, MANIFEST, readFolder, SCHEMA, view } from "./helpers";

const crm = (): Bundle => {
  const read = readPackage(readFolder(join(EXAMPLES, "crm")));
  if (!read.ok) throw new Error("crm should read");
  return read.bundle;
};

const record = (id: string, fields: Record<string, unknown>): AtoRecord => ({
  id,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  createdBy: "user:u1",
  updatedBy: "user:u1",
  ...fields,
});

/** A host over an in-memory table, recording what the runtime asked. */
function fakeHost(rows: AtoRecord[]) {
  const queries: QueryInput[] = [];
  const writes: WriteInput[] = [];
  const confirms: ConfirmRequest[] = [];
  const toasts: string[] = [];
  let answer = true;
  let release: (() => void) | null = null;
  const host: AtoHost = {
    locales: ["en"],
    currency: "USD",
    user: { id: "u1", name: "Ana Souza" },
    systemLabel: (field) => (field === "updatedAt" ? "Updated" : field),
    directory: { name: (id) => (id === "u1" ? "Ana Souza" : null) },
    async query(input) {
      queries.push(input);
      if (input.id) return { record: rows.find((r) => r.id === input.id) ?? null };
      const holds = (r: AtoRecord, w: QueryInput["where"][number]) =>
        w.op === "eq" ? r[w.field] === w.value : w.op === "in" ? [w.value].flat().includes(r[w.field]) : true;
      let out = rows.filter((r) => input.where.every((w) => holds(r, w)));
      if (input.search)
        out = out.filter((r) =>
          String(r.company ?? "")
            .toLowerCase()
            .includes(input.search ?? ""),
        );
      // A count or a sum answers with the number, as the server does.
      if (input.count) return { value: out.length };
      if (input.sum) return { value: out.reduce((n, r) => n + (Number(r[input.sum ?? ""]) || 0), 0) };
      return { rows: out };
    },
    async write(input) {
      writes.push(input);
      if (release === null && input.op === "update") {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      if (input.op === "insert") {
        const r = record(`n${writes.length}`, input.values ?? {});
        rows.push(r);
        return { record: r };
      }
      const r = rows.find((x) => x.id === input.id);
      if (r && input.op === "update") Object.assign(r, input.values);
      if (r && input.op === "delete") rows.splice(rows.indexOf(r), 1);
      return { record: r ?? null };
    },
    async confirm(request) {
      confirms.push(request);
      return answer;
    },
    toast: (text) => toasts.push(text),
    failed: (kind, error) => {
      throw new Error(`${kind} failed: ${String(error)}`);
    },
    openLink: () => {},
    copy: async () => {},
    ask: async () => true,
  };
  return {
    host,
    queries,
    writes,
    confirms,
    toasts,
    deny: () => {
      answer = false;
    },
    release: () => release?.(),
    holdUpdates: () => {
      release = null;
    },
    passUpdates: () => {
      release = () => {};
    },
  };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
const top = (c: AtoController): RFrame => c.getSnapshot().at(-1) as RFrame;

function find<T extends RNode["type"]>(node: RNode | null, type: T): Extract<RNode, { type: T }> | null {
  if (!node) return null;
  if (node.type === type) return node as Extract<RNode, { type: T }>;
  for (const v of Object.values(node)) {
    const kids = Array.isArray(v) ? v : [v];
    for (const k of kids) {
      if (k && typeof k === "object" && "type" in k && "key" in k) {
        const hit = find(k as RNode, type);
        if (hit) return hit;
      }
    }
  }
  return null;
}

const deals = () => [
  record("d1", { company: "Acme", title: "Annual plan", value: 48000, stage: "lead", owner: "u1" }),
  record("d2", { company: "Globex", value: 12000, stage: "proposal" }),
];

describe("runtime", () => {
  test("a page loads its queries, then draws", async () => {
    const f = fakeHost(deals());
    const c = new AtoController(crm(), f.host, { view: "pipeline" });
    expect(top(c).loading).toBe(true);
    await settle();
    const frame = top(c);
    expect(frame.loading).toBe(false);
    expect(frame.title).toBe("Pipeline");
    const page = frame.root as RPage;
    expect(page.subtitle?.replace(/ /g, " ")).toBe("2 open deals · $60,000");
    const board = find(page, "Kanban") as RKanban;
    expect(board.columns.map((col) => `${col.id}:${col.count}`)).toEqual([
      "lead:1",
      "qualified:0",
      "proposal:1",
      "won:0",
      "lost:0",
    ]);
    expect(board.columns[0]?.cards[0]).toMatchObject({
      title: "Acme",
      subtitle: "Annual plan",
      person: { name: "Ana Souza" },
    });
    expect(f.queries[0]).toEqual({ table: "deals", where: [], order: "updatedAt", desc: true, limit: 500 });
    c.dispose();
  });

  test("moving a card shows at once, writes, and reads again", async () => {
    const f = fakeHost(deals());
    f.holdUpdates();
    const c = new AtoController(crm(), f.host, { view: "pipeline" });
    await settle();
    const board = find(top(c).root, "Kanban") as RKanban;
    board.move?.(board.columns[0]?.cards[0] as never, "won");
    await settle();
    const moved = find(top(c).root, "Kanban") as RKanban;
    expect(moved.columns.find((col) => col.id === "won")?.cards.map((x) => x.title)).toEqual(["Acme"]);
    expect(f.writes).toEqual([{ op: "update", table: "deals", id: "d1", values: { stage: "won" } }]);
    f.release();
    await new Promise((r) => setTimeout(r, 200));
    expect(f.queries.length).toBeGreaterThan(1);
    c.dispose();
  });

  test("typing in search reads again after a pause, with the words", async () => {
    const f = fakeHost(deals());
    const c = new AtoController(crm(), f.host, { view: "pipeline" });
    await settle();
    find(top(c).root, "SearchField")?.change("glo");
    find(top(c).root, "SearchField")?.change("glob");
    await new Promise((r) => setTimeout(r, 260));
    expect(f.queries.at(-1)?.search).toBe("glob");
    expect(f.queries.filter((q) => q.search).length).toBe(1);
    const board = find(top(c).root, "Kanban") as RKanban;
    expect(board.columns.flatMap((col) => col.cards.map((x) => x.title))).toEqual(["Globex"]);
    c.dispose();
  });

  test("a form checks its fields, inserts, closes its sheet and says so", async () => {
    const f = fakeHost(deals());
    f.passUpdates();
    const c = new AtoController(crm(), f.host, { view: "pipeline" });
    await settle();
    const newDeal = (top(c).root as RPage).actions[0];
    if (newDeal?.type !== "Button") throw new Error("expected the New deal button");
    newDeal.press();
    await settle();
    expect(c.getSnapshot().length).toBe(2);
    expect(top(c).presentation).toBe("sheet");
    let form = find(top(c).root, "Form");
    expect(form?.fields.map((x) => x.key)).toContain("company");
    expect(form?.values.stage).toBe("lead");
    form?.submit();
    await settle();
    form = find(top(c).root, "Form");
    expect(Object.keys(form?.errors ?? {})).toEqual(["company"]);
    form?.set("company", "Initech");
    find(top(c).root, "Form")?.set("value", "30000");
    find(top(c).root, "Form")?.submit();
    await settle();
    await settle();
    expect(f.writes[0]).toMatchObject({
      op: "insert",
      table: "deals",
      values: { company: "Initech", value: 30000, stage: "lead" },
    });
    expect(c.getSnapshot().length).toBe(1);
    expect(f.toasts).toEqual(["Initech is in the pipeline"]);
    c.dispose();
  });

  test("deleting asks first, and a no stops it", async () => {
    const f = fakeHost(deals());
    const c = new AtoController(crm(), f.host, { view: "deal", params: { id: "d1" } });
    await settle();
    const menu = find(top(c).root, "Menu");
    const del = menu?.items.find((i) => i.tone === "danger");
    f.deny();
    del?.press();
    await settle();
    // The host's own question names what goes: the item for its sentence, the record's title (`company`) under it.
    expect(f.confirms).toEqual([
      { text: null, body: null, action: null, op: { verb: "delete", item: "Deal", title: "Acme" }, danger: true },
    ]);
    expect(f.writes).toEqual([]);
    c.dispose();
  });

  test("a package's question carries its sentence, its button's words and its tone", async () => {
    const read = readPackage(
      files({
        "extension.json": MANIFEST,
        "data/schema.json": SCHEMA,
        "views/home.json": view(
          {
            type: "Page",
            title: "x",
            actions: [
              {
                type: "Button",
                label: "Finish",
                on: {
                  press: {
                    toast: "Finished",
                    confirm: "Finish the list?",
                    confirmText: "=state.left + ' notes stay open.'",
                    confirmLabel: "Finish",
                    confirmTone: "danger",
                  },
                },
              },
              {
                type: "Button",
                label: "Clear",
                on: { press: { "data.delete": "notes", id: "n1", confirm: "Clear it?" } },
              },
              {
                type: "Button",
                label: "Drop",
                on: { press: { "data.delete": "notes", id: "n1", confirm: "Drop it?", confirmTone: "neutral" } },
              },
            ],
          },
          { state: { left: 2 } },
        ),
      }),
    );
    if (!read.ok) throw new Error(`the package should read: ${JSON.stringify(read.issues)}`);
    const f = fakeHost([record("n1", { title: "Groceries" })]);
    f.deny();
    const c = new AtoController(read.bundle, f.host, { view: "home" });
    await settle();
    for (const b of (top(c).root as RPage).actions) if (b.type === "Button") b.press();
    await settle();
    expect(f.confirms).toEqual([
      { text: "Finish the list?", body: "2 notes stay open.", action: "Finish", op: null, danger: true },
      // A delete is red unless its tone says otherwise.
      { text: "Clear it?", body: null, action: null, op: null, danger: true },
      { text: "Drop it?", body: null, action: null, op: null, danger: false },
    ]);
    expect(f.toasts).toEqual([]);
    expect(f.writes).toEqual([]);
    c.dispose();
  });

  test("a button waiting on the person's yes keeps its words: it shows work only once they say yes", async () => {
    const read = readPackage(
      files({
        "extension.json": MANIFEST,
        "data/schema.json": SCHEMA,
        "views/home.json": view({
          type: "Page",
          title: "x",
          actions: [
            {
              type: "Button",
              label: "Done",
              on: { press: { "data.update": "notes", id: "n1", values: { done: true }, confirm: "Mark it done?" } },
            },
          ],
        }),
      }),
    );
    if (!read.ok) throw new Error(`the package should read: ${JSON.stringify(read.issues)}`);
    const f = fakeHost([record("n1", { title: "Groceries", done: false })]);
    const answers: ((yes: boolean) => void)[] = [];
    const host: AtoHost = {
      ...f.host,
      confirm: () => new Promise<boolean>((resolve) => answers.push(resolve)),
    };
    f.holdUpdates();
    const c = new AtoController(read.bundle, host, { view: "home" });
    await settle();
    const button = () => (top(c).root as RPage).actions.find((a) => a.type === "Button") as RButton | undefined;
    button()?.press();
    await settle();
    expect(answers).toHaveLength(1);
    expect(button()?.busy).toBe(false);
    // A second press while the question is open asks nothing and starts nothing.
    button()?.press();
    await settle();
    expect(answers).toHaveLength(1);
    answers[0]?.(true);
    await settle();
    expect(f.writes).toHaveLength(1);
    expect(button()?.busy).toBe(true);
    f.release();
    await settle();
    expect(button()?.busy).toBe(false);
    c.dispose();
  });

  test("a form waiting on the person's yes shows no work either: only once they say yes", async () => {
    const read = readPackage(
      files({
        "extension.json": MANIFEST,
        "data/schema.json": SCHEMA,
        "views/home.json": view({
          type: "Page",
          title: "x",
          children: [
            {
              type: "Form",
              table: "notes",
              fields: ["title"],
              on: { submit: { "data.update": "notes", id: "n1", values: "=form", confirm: "Rename it?" } },
            },
          ],
        }),
      }),
    );
    if (!read.ok) throw new Error(`the package should read: ${JSON.stringify(read.issues)}`);
    const f = fakeHost([record("n1", { title: "Groceries" })]);
    const answers: ((yes: boolean) => void)[] = [];
    const host: AtoHost = { ...f.host, confirm: () => new Promise<boolean>((resolve) => answers.push(resolve)) };
    f.holdUpdates();
    const c = new AtoController(read.bundle, host, { view: "home" });
    await settle();
    const form = () => find(top(c).root, "Form");
    form()?.set("title", "Errands");
    form()?.submit();
    await settle();
    expect(answers).toHaveLength(1);
    expect(form()?.busy).toBe(false);
    // A second submit while the question is open asks nothing and starts nothing.
    form()?.submit();
    await settle();
    expect(answers).toHaveLength(1);
    answers[0]?.(true);
    await settle();
    expect(f.writes).toHaveLength(1);
    expect(form()?.busy).toBe(true);
    f.release();
    await settle();
    expect(form()?.busy).toBe(false);
    c.dispose();
  });

  test("the platform's question names the record only when a query of the screen has it", async () => {
    const read = readPackage(
      files({
        "extension.json": MANIFEST,
        "data/schema.json": SCHEMA,
        "views/home.json": view({
          type: "Page",
          title: "x",
          actions: [{ type: "Button", label: "Drop", on: { press: { "data.delete": "notes", id: "n9" } } }],
        }),
      }),
    );
    if (!read.ok) throw new Error(`the package should read: ${JSON.stringify(read.issues)}`);
    const f = fakeHost([record("n9", { title: "Groceries" })]);
    f.deny();
    const c = new AtoController(read.bundle, f.host, { view: "home" });
    await settle();
    for (const b of (top(c).root as RPage).actions) if (b.type === "Button") b.press();
    await settle();
    // Nothing on the screen read it: the dialog says what kind of record goes, not which one.
    expect(f.confirms).toEqual([
      { text: null, body: null, action: null, op: { verb: "delete", item: "Note", title: null }, danger: true },
    ]);
    expect(f.writes).toEqual([]);
    c.dispose();
  });

  test("a message's face is its author's own, whatever name the view shows; its tag goes after the name", async () => {
    const read = readPackage(
      files({
        "extension.json": MANIFEST,
        "data/schema.json": SCHEMA,
        "views/home.json": view(
          {
            type: "Page",
            title: "x",
            children: [
              {
                type: "Thread",
                items: "=data.notes",
                text: "=item.title",
                author: "=item.createdBy",
                name: "Front desk",
                tag: "Call",
              },
              {
                type: "Thread",
                items: "=data.notes",
                text: "=item.title",
                author: "=item.id",
                authorKind: "contact",
                name: "=item.title",
                time: "=item.createdAt",
              },
            ],
          },
          { data: { notes: { from: "notes" } } },
        ),
      }),
    );
    if (!read.ok) throw new Error(`the package should read: ${JSON.stringify(read.issues)}`);
    const f = fakeHost([record("n1", { title: "Groceries" })]);
    const c = new AtoController(read.bundle, f.host, { view: "home" });
    await settle();
    const [person, contact] = (top(c).root as RPage).children.flatMap((n) => (n.type === "Thread" ? [n] : []));
    // The label is the view's; the face is drawn from the person the directory knows.
    expect(person?.messages).toMatchObject([
      {
        text: "Groceries",
        author: { id: "u1", kind: "person", name: "Ana Souza" },
        label: "Front desk",
        tag: "Call",
        at: null,
      },
    ]);
    // A contact is no one in the directory: the view's name is all there is of them.
    expect(contact?.messages).toMatchObject([
      {
        author: { id: "n1", kind: "contact", name: "Groceries" },
        label: "Groceries",
        tag: null,
        at: "2026-12-01T10:00:00.000Z",
      },
    ]);
    c.dispose();
  });

  test("a form's submit is primary unless the view marks it danger", async () => {
    const form = (extra: Record<string, unknown>) => ({
      type: "Form",
      table: "notes",
      fields: ["title"],
      on: { submit: { "data.insert": "notes", values: "=form" } },
      ...extra,
    });
    const read = readPackage(
      files({
        "extension.json": MANIFEST,
        "data/schema.json": SCHEMA,
        "views/home.json": view({
          type: "Page",
          title: "x",
          children: [form({}), form({ submit: "Reject", submitTone: "danger" })],
        }),
      }),
    );
    if (!read.ok) throw new Error(`the package should read: ${JSON.stringify(read.issues)}`);
    const c = new AtoController(read.bundle, fakeHost([]).host, { view: "home" });
    await settle();
    const forms = (top(c).root as RPage).children.flatMap((n) => (n.type === "Form" ? [n] : []));
    expect(forms.map((n) => [n.submitLabel, n.submitTone])).toEqual([
      [null, "primary"],
      ["Reject", "danger"],
    ]);
    c.dispose();
  });

  test("a header's menu comes after its buttons, whatever order the package wrote", async () => {
    const menu = {
      type: "Menu",
      icon: "more",
      label: "More",
      items: [{ label: "Copy", on: { press: { toast: "x" } } }],
    };
    const button = (label: string) => ({ type: "Button", label, on: { press: { toast: label } } });
    const read = readPackage(
      files({
        "extension.json": MANIFEST,
        "data/schema.json": SCHEMA,
        "views/home.json": view({ type: "Page", title: "x", actions: [menu, button("Save"), button("Share")] }),
      }),
    );
    if (!read.ok) throw new Error(`the package should read: ${JSON.stringify(read.issues)}`);
    const c = new AtoController(read.bundle, fakeHost([]).host, { view: "home" });
    await settle();
    const actions = (top(c).root as RPage).actions;
    expect(actions.map((n) => (n.type === "Button" ? n.label : n.type))).toEqual(["Save", "Share", "Menu"]);
    c.dispose();
  });

  test("a detail shows typed values in the person's language", async () => {
    const f = fakeHost(deals());
    const c = new AtoController(crm(), f.host, { view: "deal", params: { id: "d1" } });
    await settle();
    const detail = find(top(c).root, "Detail");
    const byKey = Object.fromEntries((detail?.rows ?? []).map((r) => [r.key, r.value]));
    expect(byKey.stage).toEqual({ kind: "status", text: "Lead", tone: "neutral" });
    expect(byKey.value).toEqual({ kind: "text", text: "$48,000" });
    expect(byKey.owner).toEqual({ kind: "person", id: "u1", agent: false, name: "Ana Souza" });
    // A field with nothing in it is no row: a column of dashes says nothing (ADR 0275 §4).
    expect(detail?.rows.some((r) => r.key === "email")).toBe(false);
    // The platform's own fields are named by the host, in the person's language: a package has no label for them.
    expect(detail?.rows.find((r) => r.key === "updatedAt")?.label).toBe("Updated");
    c.dispose();
  });

  test("a view opens with plain values: a formula that gives a record leaves its param empty", async () => {
    const read = readPackage(
      files({
        "extension.json": MANIFEST,
        "data/schema.json": SCHEMA,
        "views/home.json": view({
          type: "Page",
          title: "x",
          actions: [
            {
              type: "Button",
              label: "Open",
              on: { press: { open: "note", as: "page", params: { id: "=user", n: "=1 + 1" } } },
            },
          ],
        }),
        "views/note.json": view({ type: "Page", title: "=params.id" }, { params: ["id", "n"] }),
      }),
    );
    if (!read.ok) throw new Error("the package should read");
    const f = fakeHost([]);
    const opened: { view: string; params: Record<string, unknown> }[] = [];
    const errors: string[] = [];
    const c = new AtoController(
      read.bundle,
      {
        ...f.host,
        navigate: (to, params) => opened.push({ view: to, params }),
        onFormulaError: (error) => errors.push(String(error)),
      },
      { view: "home" },
    );
    await settle();
    const open = (top(c).root as RPage).actions[0];
    if (open?.type !== "Button") throw new Error("expected the Open button");
    open.press();
    await settle();
    expect(opened).toEqual([{ view: "note", params: { id: null, n: 2 } }]);
    expect(errors).toEqual(["Error: params.id is a list or a record, not a plain value"]);
    c.dispose();
  });

  test("a chart of money takes the workspace's currency as the reader writes it; a share is drawn as a percent", async () => {
    const sums = async (host: AtoHost) => {
      const c = new AtoController(crm(), host, { view: "overview" });
      await settle();
      const chart = find(top(c).root, "Chart") as RChart;
      c.dispose();
      return chart;
    };
    const f = fakeHost(deals());
    // In the stages' own order (`order`), whatever order the records came in.
    expect(await sums(f.host)).toMatchObject({
      unit: "$",
      points: [
        { label: "Lead", value: 48000 },
        { label: "Proposal", value: 12000 },
      ],
    });
    expect((await sums({ ...f.host, locales: ["pt-BR"], currency: "BRL" })).unit).toBe("R$");

    const read = readPackage(
      files({
        "extension.json": MANIFEST,
        "data/schema.json": SCHEMA,
        "views/home.json": view({
          type: "Page",
          title: "Home",
          children: [
            {
              type: "Chart",
              kind: "bars",
              format: "percent",
              items: "=[0.25, 0.5]",
              label: "=text(index)",
              value: "=item",
            },
          ],
        }),
      }),
    );
    if (!read.ok) throw new Error("the package should read");
    const c = new AtoController(read.bundle, fakeHost([]).host, { view: "home" });
    await settle();
    expect(find(top(c).root, "Chart")).toMatchObject({ unit: "%", points: [{ value: 25 }, { value: 50 }] });
    c.dispose();
  });

  test("a frame closed already stays closed: closing it again never takes the page back", async () => {
    // A phone closes a sheet with the system's back, and its screen then closes the frame too: the second close must
    // not reach the page under it.
    const f = fakeHost(deals());
    let backs = 0;
    const c = new AtoController(crm(), { ...f.host, back: () => backs++ }, { view: "pipeline" });
    await settle();
    const newDeal = (top(c).root as RPage).actions[0];
    if (newDeal?.type !== "Button") throw new Error("expected the New deal button");
    newDeal.press();
    await settle();
    const sheet = top(c);
    expect(c.getSnapshot().length).toBe(2);
    sheet.close();
    sheet.close();
    await settle();
    expect(c.getSnapshot().length).toBe(1);
    expect(backs).toBe(0);
    // The page's own close is the host's back.
    top(c).close();
    expect(backs).toBe(1);
    c.dispose();
  });

  test("a pull to refresh reads the frame's data again and settles once it has answered", async () => {
    const rows = deals();
    const f = fakeHost(rows);
    const c = new AtoController(crm(), f.host, { view: "pipeline" });
    await settle();
    const asked = f.queries.length;
    rows.push(record("d3", { company: "Initech", value: 30000, stage: "lead" }));
    await top(c).refresh();
    expect(f.queries.length).toBeGreaterThan(asked);
    // Settled means drawn: what the read brought is on screen once the promise resolves.
    const board = find(top(c).root, "Kanban") as RKanban;
    expect(board.columns.find((col) => col.id === "lead")?.cards.map((x) => x.title)).toEqual(["Acme", "Initech"]);
    // A frame gone settles at once, reading nothing.
    const gone = top(c);
    c.dispose();
    const after = f.queries.length;
    await gone.refresh();
    expect(f.queries.length).toBe(after);
  });
});
