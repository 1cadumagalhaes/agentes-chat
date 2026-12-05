import { describe, expect, test } from "bun:test";
import { type Bundle, readPackage } from "../src/bundle";
import { issueLine } from "../src/issues";
import { LIMITS } from "../src/limits";
import type { RButton, RFrame, RPage } from "../src/nodes";
import { type AgentRunRequest, AtoController, AtoWriteError } from "../src/runtime";
import { files, MANIFEST, memoryHost, settle, view } from "./helpers";

/**
 * `agent.run` on a screen (ADR 0275): the runtime hands the app what the dialog needs, holds the button without
 * showing work while it is open, and runs `apply` with the answer as the person's own writes, only when they apply.
 */

const SCHEMA = {
  ato: "2026-12",
  tables: {
    notes: {
      label: { t: "note.items" },
      item: { t: "note.item" },
      title: "title",
      fields: {
        title: { type: "text", label: { t: "note.title" }, required: true, max: 80 },
        stage: {
          type: "choice",
          label: { t: "note.stage" },
          options: [
            { id: "todo", label: { t: "note.todo" } },
            { id: "done", label: "Done", tone: "success" },
          ],
        },
        budget: { type: "money", label: "Budget" },
      },
    },
  },
};

const LOCALES = {
  en: {
    "note.items": "Notes",
    "note.item": "Note",
    "note.title": "Title",
    "note.stage": "Stage",
    "note.todo": "To do",
    "note.ask": "Suggest a title for “{title}”",
    "note.use": "Use it",
  },
  "pt-BR": {
    "note.items": "Anotações",
    "note.item": "Anotação",
    "note.title": "Título",
    "note.stage": "Etapa",
    "note.todo": "A fazer",
    "note.ask": "Sugira um título para “{title}”",
    "note.use": "Usar",
  },
};

/** A better title and stage for the note on screen, written as the person when they apply, then a toast. */
const RUN = {
  "agent.run": { t: "note.ask", title: "=data.note.title" },
  agent: "=state.agent",
  table: "notes",
  id: "=data.note.id",
  returns: { title: "notes.title", stage: "notes.stage" },
  apply: [
    { "data.update": "notes", id: "=data.note.id", values: { title: "=answer.title", stage: "=answer.stage" } },
    { toast: "=result.title", tone: "success" },
  ],
  applyLabel: { t: "note.use" },
};

function bundleOf(press: unknown): Bundle {
  const read = readPackage(
    files({
      "extension.json": MANIFEST,
      "data/schema.json": SCHEMA,
      "locales/en.json": LOCALES.en,
      "locales/pt-BR.json": LOCALES["pt-BR"],
      "views/home.json": view(
        { type: "Page", title: "x", actions: [{ type: "Button", label: "Suggest", on: { press } }] },
        { state: { agent: "a1" }, data: { note: { from: "notes", id: "s1" } } },
      ),
    }),
  );
  if (!read.ok) throw new Error(read.issues.map(issueLine).join("\n"));
  return read.bundle;
}

/** The screen over one note (`s1`), with a dialog the test answers: `dialogs[i](applied)` closes the i-th. */
async function screen(
  press: unknown,
  opts: { title?: string; locales?: string[]; bundle?: Bundle; agentRun?: false } = {},
) {
  const m = memoryHost({ notes: [{ title: opts.title ?? "Groceries", stage: "todo" }] });
  const requests: AgentRunRequest[] = [];
  const dialogs: ((applied: boolean) => void)[] = [];
  if (opts.agentRun !== false) {
    m.host.agentRun = (request) => {
      requests.push(request);
      return new Promise<boolean>((resolve) => dialogs.push(resolve));
    };
  }
  if (opts.locales) m.host.locales = opts.locales;
  const c = new AtoController(opts.bundle ?? bundleOf(press), m.host, { view: "home" });
  await settle();
  const button = () => ((c.getSnapshot().at(-1) as RFrame).root as RPage).actions[0] as RButton;
  const press1 = async () => {
    button().press();
    await settle();
  };
  const request = () => {
    const r = requests.at(-1);
    if (!r) throw new Error("no dialog opened");
    return r;
  };
  return { c, m, requests, dialogs, button, press: press1, request };
}

describe("agent.run at runtime", () => {
  test("the app gets the request as built, the agent, the record, the shape and the words", async () => {
    const s = await screen(RUN);
    await s.press();
    const r = s.request();
    expect(r.text).toBe("Suggest a title for “Groceries”");
    expect(r.agent).toBe("a1");
    expect(r.record).toEqual({ table: "notes", id: "s1" });
    expect(r.item).toBe("Note");
    // The tables by name, each in its own words: what the dialog says the agent's steps look through.
    expect(r.tables).toEqual({ notes: "Notes" });
    expect(r.returns).toEqual({ title: "notes.title", stage: "notes.stage" });
    expect(r.shape.kind).toBe("keys");
    expect(r.applyLabel).toBe("Use it");
    expect(r.mayApply).toBe(true);
    expect(r.fields.map((f) => [f.key, f.type, f.label, f.required])).toEqual([
      ["title", "text", "Title", false],
      ["stage", "choice", "Stage", false],
    ]);
    expect(r.fields[0]?.max).toBe(80);
    expect(r.fields[1]?.options).toEqual([
      { key: "todo", value: "todo", label: "To do" },
      { key: "done", value: "done", label: "Done" },
    ]);
    // The record's "now" beside a suggestion, drawn as the screen draws it.
    expect(r.display("stage", "done")).toEqual({ kind: "status", text: "Done", tone: "success" });
    expect(r.display("title", null)).toEqual({ kind: "empty" });
    s.c.dispose();
  });

  test("in the person's language", async () => {
    const s = await screen(RUN, { locales: ["pt-BR"] });
    await s.press();
    const r = s.request();
    expect(r.text).toBe("Sugira um título para “Groceries”");
    expect(r.item).toBe("Anotação");
    expect(r.tables).toEqual({ notes: "Anotações" });
    expect(r.applyLabel).toBe("Usar");
    expect(r.fields.map((f) => f.label)).toEqual(["Título", "Etapa"]);
    expect(r.fields[1]?.options?.[0]?.label).toBe("A fazer");
    s.c.dispose();
  });

  test("a table's name reaches the dialog as one short line of what a person sees", async () => {
    const read = readPackage(
      files({
        "extension.json": MANIFEST,
        "data/schema.json": SCHEMA,
        // A package's words with a mark that reorders text, line breaks, a tab and far too many of them.
        "locales/en.json": { ...LOCALES.en, "note.items": `Notes\u202E of\nthe\tteam ${"and more ".repeat(10)}` },
        "locales/pt-BR.json": LOCALES["pt-BR"],
        "views/home.json": view(
          { type: "Page", title: "x", actions: [{ type: "Button", label: "Suggest", on: { press: RUN } }] },
          { state: { agent: "a1" }, data: { note: { from: "notes", id: "s1" } } },
        ),
      }),
    );
    if (!read.ok) throw new Error(read.issues.map(issueLine).join("\n"));
    const s = await screen(RUN, { bundle: read.bundle });
    await s.press();
    const name = s.request().tables.notes ?? "";
    expect(name.startsWith("Notes of the team and more")).toBe(true);
    expect(name.length).toBeLessThanOrEqual(60);
    expect(name.endsWith("…")).toBe(true);
    expect(/[\u202E\n\t]/.test(name)).toBe(false);
    s.c.dispose();
  });

  test("apply runs with answer in scope, result after its write, and only then does the list go on", async () => {
    const s = await screen([RUN, { toast: "after" }]);
    await s.press();
    // Nothing after it runs while the dialog is open.
    expect(s.m.toasts).toEqual([]);
    expect(await s.request().apply?.({ title: "Weekly groceries", stage: "done" })).toEqual({ ok: true });
    expect(s.m.writes).toEqual([
      { op: "update", table: "notes", id: "s1", values: { title: "Weekly groceries", stage: "done" } },
    ]);
    expect(s.m.toasts).toEqual(["Weekly groceries"]);
    s.dialogs[0]?.(true);
    await settle();
    expect(s.m.toasts).toEqual(["Weekly groceries", "after"]);
    s.c.dispose();
  });

  test("closing the dialog stops the list, and a dialog that says applied when nothing was changes nothing", async () => {
    const s = await screen([RUN, { toast: "after" }]);
    await s.press();
    s.dialogs[0]?.(false);
    await settle();
    expect(s.m.toasts).toEqual([]);
    await s.press();
    s.dialogs[1]?.(true);
    await settle();
    expect(s.m.toasts).toEqual([]);
    expect(s.m.writes).toEqual([]);
    s.c.dispose();
  });

  test("a refused write comes back to the dialog, never as the screen's failure, and the answer can go again", async () => {
    const s = await screen(RUN);
    await s.press();
    const refusal = new AtoWriteError("refused", [{ field: "title", code: "ato.too_long", message: "too long" }]);
    s.m.failNext(refusal);
    expect(await s.request().apply?.({ title: "x".repeat(90), stage: null })).toEqual({ ok: false, error: refusal });
    expect(s.m.failures).toEqual([]);
    expect(s.m.toasts).toEqual([]);
    expect(await s.request().apply?.({ title: "Weekly", stage: null })).toEqual({ ok: true });
    s.c.dispose();
  });

  test("one apply at a time, and none once the dialog settled or the screen is gone", async () => {
    const s = await screen(RUN);
    await s.press();
    s.m.hold();
    const first = s.request().apply?.({ title: "Weekly", stage: "done" });
    await settle();
    expect(await s.request().apply?.({ title: "Twice", stage: "done" })).toEqual({ ok: false });
    s.m.release();
    expect(await first).toEqual({ ok: true });
    expect(s.m.writes).toHaveLength(1);
    // Applied once: the same answer doesn't write twice.
    expect(await s.request().apply?.({ title: "Again", stage: "done" })).toEqual({ ok: false, gone: true });
    s.dialogs[0]?.(true);
    await settle();
    await s.press();
    s.dialogs[1]?.(false);
    await settle();
    expect(await s.request().apply?.({ title: "Late", stage: "done" })).toEqual({ ok: false, gone: true });
    await s.press();
    s.c.dispose();
    expect(await s.request().apply?.({ title: "Gone", stage: "done" })).toEqual({ ok: false, gone: true });
    expect(s.m.writes).toHaveLength(1);
  });

  test("the answer reaches formulas as plain values only", async () => {
    const s = await screen(RUN);
    await s.press();
    const odd = { title: "Weekly", stage: ["done"] } as unknown as Record<string, unknown>;
    expect(await s.request().apply?.(odd)).toEqual({ ok: true });
    expect(s.m.writes[0]?.values).toEqual({ title: "Weekly", stage: null });
    s.c.dispose();
  });

  test("the button takes no second press and shows no work while the dialog is open", async () => {
    const s = await screen(RUN);
    await s.press();
    expect(s.button().busy).toBe(false);
    await s.press();
    expect(s.requests).toHaveLength(1);
    s.dialogs[0]?.(false);
    await settle();
    expect(s.button().busy).toBe(false);
    await s.press();
    expect(s.requests).toHaveLength(2);
    s.c.dispose();
  });

  test("with nothing to apply, Apply isn't offered and what follows never runs", async () => {
    const s = await screen([{ "agent.run": "Sum this note up" }, { toast: "after" }]);
    await s.press();
    const r = s.request();
    expect(r).toMatchObject({ agent: null, record: null, item: null, returns: "text", apply: null, mayApply: false });
    expect(r.applyLabel).toBeNull();
    expect(r.shape.kind).toBe("text");
    expect(r.fields).toEqual([
      {
        key: "value",
        type: "text",
        label: "",
        placeholder: null,
        multiline: true,
        required: false,
        options: null,
        currency: null,
        min: null,
        max: LIMITS.answerTextChars,
      },
    ]);
    s.dialogs[0]?.(true);
    await settle();
    expect(s.m.toasts).toEqual([]);
    s.c.dispose();
  });

  test("a request built past 2,000 characters arrives cut, with …, and without hidden characters", async () => {
    const long = await screen({ "agent.run": "=data.note.title" }, { title: "word ".repeat(600) });
    await long.press();
    expect(long.request().text).toHaveLength(LIMITS.textChars);
    expect(long.request().text.endsWith("word…")).toBe(true);
    long.c.dispose();
    const hidden = await screen({ "agent.run": "=data.note.title" }, { title: "Invoice \u202Efdp.exe\u202C\u0007" });
    await hidden.press();
    expect(hidden.request().text).toBe("Invoice fdp.exe");
    hidden.c.dispose();
  });

  test("nothing opens without a request, without a record's id, or without a host that shows the dialog", async () => {
    const empty = await screen([{ "agent.run": "=data.note.missing" }, { toast: "after" }]);
    await empty.press();
    expect(empty.requests).toEqual([]);
    expect(empty.m.toasts).toEqual([]);
    empty.c.dispose();
    const noId = await screen({ ...RUN, id: "=data.note.missing" });
    await noId.press();
    expect(noId.requests).toEqual([]);
    noId.c.dispose();
    const noHost = await screen([RUN, { toast: "after" }], { agentRun: false });
    await noHost.press();
    expect(noHost.m.toasts).toEqual([]);
    noHost.c.dispose();
  });

  test("applying never asks again, even for a package the checker never saw", async () => {
    // Hand-built: the checker refuses each of these inside apply.
    const forged = (apply: unknown, sensitive: string[] = []) => {
      const bundle = bundleOf(RUN);
      return {
        ...bundle,
        manifest: { ...bundle.manifest, sensitive },
        views: {
          home: {
            ...bundle.views.home,
            ato: "2026-12",
            root: {
              type: "Page",
              title: "x",
              actions: [{ type: "Button", label: "Go", on: { press: { ...RUN, apply } } }],
            },
          },
        },
      } as Bundle;
    };
    const cases: [unknown, string[]][] = [
      [{ "data.delete": "notes", id: "s1" }, []],
      [{ toast: "Saved", confirm: "Sure?" }, []],
      [{ "data.update": "notes", id: "s1", values: { title: "=answer.title" } }, ["notes.update"]],
      [{ ask: "=answer.title" }, []],
      [
        {
          if: "=true",
          // biome-ignore lint/suspicious/noThenProperty: an Ato `if` action names its branches `then` and `else`.
          then: { "data.delete": "notes", id: "s1" },
        },
        [],
      ],
    ];
    for (const [apply, sensitive] of cases) {
      const s = await screen(null, { bundle: forged(apply, sensitive) });
      let asked = 0;
      s.m.host.ask = async () => {
        asked++;
        return true;
      };
      await s.press();
      const res = await s.request().apply?.({ title: "Weekly", stage: null });
      expect(res?.ok).toBe(false);
      expect((res as { error?: unknown }).error).toBeInstanceOf(Error);
      expect(s.m.confirms).toEqual([]);
      expect(s.m.writes).toEqual([]);
      expect(s.m.toasts).toEqual([]);
      expect(asked).toBe(0);
      s.c.dispose();
    }
  });
});
