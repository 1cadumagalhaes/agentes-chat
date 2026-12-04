import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { type Bundle, readPackage } from "../src/bundle";
import type { RChart, RFrame, RKanban, RNode, RPage } from "../src/nodes";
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
      let out = rows.filter((r) => input.where.every((w) => (w.op === "eq" ? r[w.field] === w.value : true)));
      if (input.search)
        out = out.filter((r) =>
          String(r.company ?? "")
            .toLowerCase()
            .includes(input.search ?? ""),
        );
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
    expect(f.confirms).toEqual([{ text: null, op: { verb: "delete", item: "Deal" }, danger: true }]);
    expect(f.writes).toEqual([]);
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
    expect(byKey.email).toEqual({ kind: "empty" });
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
