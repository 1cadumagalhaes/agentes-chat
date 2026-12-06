import { describe, expect, test } from "bun:test";
import { type PackageRead, readPackage } from "../src/bundle";
import { issueLine } from "../src/issues";
import { files, MANIFEST, view } from "./helpers";

/**
 * The checker on `agent.run` (ADR 0275): an agent works on a request in place and answers in a dialog; `apply`
 * runs with `answer` only when the person applies it, and nothing in it may ask again.
 */

const SCHEMA = {
  ato: "2026-12",
  tables: {
    notes: {
      label: "Notes",
      item: "Note",
      title: "title",
      fields: {
        title: { type: "text", label: "Title", required: true },
        body: { type: "text", label: "Body", multiline: true, max: 4000 },
        stage: {
          type: "choice",
          label: "Stage",
          options: [
            { id: "todo", label: "To do" },
            { id: "done", label: "Done" },
          ],
        },
        owner: { type: "person", label: "Owner" },
      },
    },
    accounts: {
      label: "Accounts",
      item: "Account",
      title: "name",
      fields: {
        name: { type: "text", label: "Name", required: true },
        apiKey: { type: "text", label: "Reference" },
        pin: { type: "text", label: "Access token" },
        passport: { type: "text", label: "Passport number" },
      },
    },
    tips: {
      label: "Tips",
      item: "Tip",
      title: "title",
      content: true,
      fields: { title: { type: "text", label: "Title", required: true } },
    },
  },
};

const LOCALES = {
  "note.ask": "Suggest a better title for “{title}”",
  "note.use": "Use it",
  "draft.subject": "Subject",
};

/** A valid `agent.run`: a better title and stage for note n1, written as the person when they apply. */
const RUN = {
  "agent.run": { t: "note.ask", title: "=state.reply" },
  table: "notes",
  id: "n1",
  returns: { title: "notes.title", stage: "notes.stage" },
  apply: [
    { "data.update": "notes", id: "n1", values: { title: "=answer.title", stage: "=answer.stage" } },
    { toast: "=result.title", tone: "success" },
  ],
  applyLabel: { t: "note.use" },
};

const button = (press: unknown) => ({ type: "Button", label: "Ask", on: { press } });
const page = (...children: unknown[]) => ({ type: "Page", title: "x", children });

function pkg(root: unknown, manifest: Record<string, unknown> = {}): PackageRead {
  return readPackage(
    files({
      "extension.json": { ...MANIFEST, ...manifest },
      "data/schema.json": SCHEMA,
      "data/content/tips.json": [{ id: "t1", title: "Be kind" }],
      "locales/en.json": LOCALES,
      "views/home.json": view(root, { state: { reply: "", key: "title" } }),
    }),
  );
}

/** A page whose one button runs `press`. */
const pressing = (press: unknown, manifest?: Record<string, unknown>) => pkg(page(button(press)), manifest);

const ok = (read: PackageRead) => {
  if (!read.ok) throw new Error(read.issues.map(issueLine).join("\n"));
  return read.bundle;
};

/** `path code` per issue, the path from the button's press. */
const issues = (read: PackageRead) =>
  read.ok ? [] : read.issues.map((i) => `${i.path.replace("root.children[0].on.press", "@")} ${i.code}`);

const run = (over: Record<string, unknown>) => ({ ...RUN, ...over });

describe("agent.run in a view", () => {
  test("a button asks an agent in place, and what apply writes counts as the screen's writes", () => {
    const bundle = ok(pressing(RUN));
    expect(bundle.ops["notes.update"]).toEqual(["stage", "title"]);
    // A form's send and a list's row are presses too.
    ok(
      pkg(
        page({
          type: "Form",
          table: "notes",
          fields: ["title"],
          on: { submit: run({ table: undefined, id: undefined }) },
        }),
      ),
    );
    ok(pkg(page({ type: "List", items: "=[]", title: "=item.title", on: { press: RUN } })));
    ok(pkg(page({ type: "Composer", bind: "reply", on: { submit: { ...RUN, "agent.run": "=value" } } })));
  });

  test("only the request is required: a free text answer, with nothing to apply", () => {
    ok(pressing({ "agent.run": "Read this note and say what it is missing" }));
    expect(issues(pressing({ "agent.run": "" }))).toEqual(["@.agent.run ato.required"]);
    expect(issues(pressing({ "agent.run": null }))).toEqual(["@.agent.run ato.required"]);
    expect(issues(pressing({ "agent.run": "x", prompt: "y" }))).toEqual(["@.prompt ato.unknown_key"]);
  });

  test("apply's writes reach the bundle's operations", () => {
    const bundle = ok(
      pressing({
        "agent.run": "Write a note about this",
        returns: "notes.body",
        apply: { "data.insert": "notes", values: { title: "From an agent", body: "=answer" } },
      }),
    );
    expect(bundle.ops["notes.insert"]).toEqual(["body", "title"]);
  });

  test("a content table may be the record: the agent only reads it", () => {
    ok(pressing({ "agent.run": "Explain this tip", table: "tips", id: "t1" }));
  });

  test("ato.bad_returns: a shape that doesn't hold", () => {
    expect(issues(pressing(run({ returns: "notes.colour" })))).toEqual(["@.returns ato.bad_returns"]);
    expect(issues(pressing(run({ returns: "people.name", apply: undefined, applyLabel: undefined })))).toEqual([
      "@.returns ato.bad_returns",
    ]);
    expect(issues(pressing(run({ returns: "notes.owner", apply: undefined, applyLabel: undefined })))).toEqual([
      "@.returns ato.bad_returns",
    ]);
    expect(issues(pressing(run({ returns: { title: { type: "number", label: "N" } }, apply: undefined })))).toEqual([
      "@.returns.title.type ato.bad_returns",
      "@.applyLabel ato.bad_action",
    ]);
    expect(
      issues(pressing({ "agent.run": "x", returns: { subject: { type: "text", label: { t: "draft.missing" } } } })),
    ).toEqual(["@.returns.subject.label.t ato.unknown_message"]);
    ok(pressing({ "agent.run": "x", returns: { subject: { type: "text", label: { t: "draft.subject" } } } }));
  });

  test("ato.bad_value: an answer never asks for a password or a key, as no form field does", () => {
    const answering = (returns: unknown) => issues(pressing({ "agent.run": "Fill it in", returns }));
    const own = (label: string) => ({ type: "text", label });
    // A value of the answer's own: by its name or its label, in the app's languages.
    expect(answering({ password: own("Word") })).toEqual(["@.returns.password ato.bad_value"]);
    expect(answering({ apiKey: own("Name") })).toEqual(["@.returns.apiKey ato.bad_value"]);
    expect(answering({ value: own("Your API key") })).toEqual(["@.returns.value.label ato.bad_value"]);
    expect(answering({ value: own("Senha do banco") })).toEqual(["@.returns.value.label ato.bad_value"]);
    // Typed like a table's field: by the field's name, or by its label, which the dialog shows.
    expect(answering({ ref: "accounts.apiKey" })).toEqual(["@.returns.ref ato.bad_value"]);
    expect(answering({ ref: "accounts.pin" })).toEqual(["@.returns.ref ato.bad_value"]);
    expect(answering("accounts.apiKey")).toEqual(["@.returns ato.bad_value"]);
    expect(answering("accounts.pin")).toEqual(["@.returns ato.bad_value"]);
    // Read whole, as a form's: a passport is a field like any other.
    ok(pressing({ "agent.run": "x", returns: { passport: "accounts.passport", number: own("Passport number") } }));
    ok(pressing({ "agent.run": "x", returns: "accounts.passport" }));
  });

  test("ato.bad_apply: nothing in apply asks again, deletes or leaves", () => {
    const applying = (apply: unknown, manifest?: Record<string, unknown>) =>
      issues(pressing(run({ apply, applyLabel: undefined }), manifest));
    expect(applying({ "data.delete": "notes", id: "n1" })).toEqual(["@.apply.data.delete ato.bad_apply"]);
    expect(applying({ ask: "Talk about it" })).toEqual(["@.apply.ask ato.bad_apply"]);
    expect(applying({ link: "https://acme.example" })).toEqual(["@.apply.link ato.bad_apply"]);
    expect(applying({ copy: "=answer.title" })).toEqual(["@.apply.copy ato.bad_apply"]);
    expect(applying({ call: "crm.send" })).toEqual(["@.apply.call ato.bad_apply"]);
    expect(applying({ "agent.run": "And again" })).toEqual(["@.apply.agent.run ato.bad_apply"]);
    expect(applying({ toast: "Saved", confirm: "Sure?" })).toEqual(["@.apply.confirm ato.bad_apply"]);
    // A forbidden verb deep in a branch is still in apply.
    expect(
      applying({
        if: "=answer.stage == 'done'",
        else: [{ toast: "Kept" }, { copy: "x" }],
        // biome-ignore lint/suspicious/noThenProperty: an Ato `if` action names its branches `then` and `else`.
        then: { set: { reply: "" } },
      }),
    ).toEqual(["@.apply.else[1].copy ato.bad_apply"]);
    // A sensitive write would stop to ask the person: never inside apply.
    expect(
      applying(
        { "data.update": "notes", id: "n1", values: { title: "=answer.title" } },
        { sensitive: ["notes.update"] },
      ),
    ).toEqual(["@.apply.data.update ato.bad_apply"]);
    // Content is still read only.
    expect(applying({ "data.insert": "tips", values: { title: "=answer.title" } })).toEqual([
      "@.apply.data.insert ato.content_read_only",
    ]);
  });

  test("ato.unknown_answer_key: apply reads only what the answer has", () => {
    const text = (formula: string) => issues(pressing({ "agent.run": "Draft it", apply: { set: { reply: formula } } }));
    expect(text("=answer")).toEqual([]);
    expect(text("=answer.body")).toEqual(["@.apply.set.reply ato.unknown_answer_key"]);
    expect(text("=answer[0]")).toEqual(["@.apply.set.reply ato.unknown_answer_key"]);
    expect(
      issues(pressing({ "agent.run": "x", returns: "notes.body", apply: { set: { reply: "=answer.x" } } })),
    ).toEqual(["@.apply.set.reply ato.unknown_answer_key"]);
    const keys = (formula: string) => issues(pressing(run({ apply: { set: { reply: formula } } })));
    expect(keys("=answer.title + ' (' + answer.stage + ')'")).toEqual([]);
    expect(keys("=answer['title']")).toEqual([]);
    expect(keys("=answer.colour")).toEqual(["@.apply.set.reply ato.unknown_answer_key"]);
    expect(keys("=answer['colour']")).toEqual(["@.apply.set.reply ato.unknown_answer_key"]);
    // An index the formula computes can't be known.
    expect(keys("=answer[state.key]")).toEqual([]);
    // Inside a branch too.
    const branch = {
      if: "=answer.colour",
      // biome-ignore lint/suspicious/noThenProperty: an Ato `if` action names its branches `then` and `else`.
      then: { toast: "x" },
    };
    expect(issues(pressing(run({ apply: branch })))).toEqual(["@.apply.if ato.unknown_answer_key"]);
  });

  test("answer is in scope only inside apply; result after one of its writes", () => {
    expect(issues(pressing([RUN, { toast: "=answer.title" }]))).toEqual(["@[1].toast ato.bad_formula"]);
    expect(issues(pressing(run({ apply: [{ toast: "=result.title" }] })))).toEqual([
      "@.apply[0].toast ato.bad_formula",
    ]);
  });

  test("ato.bad_action: id goes with table, applyLabel with apply", () => {
    expect(issues(pressing(run({ table: undefined })))).toEqual(["@.id ato.bad_action"]);
    expect(issues(pressing(run({ id: undefined })))).toEqual(["@.id ato.required"]);
    expect(issues(pressing(run({ table: "tasks" })))).toEqual(["@.table ato.unknown_table"]);
    expect(issues(pressing(run({ apply: undefined })))).toEqual(["@.applyLabel ato.bad_action"]);
  });

  test("ato.bad_action: it starts on a person's press, never on a video's end or a pick", () => {
    const video = { type: "Video", source: "https://cdn.acme.example/v/intro.mp4", on: { end: RUN } };
    expect(issues(pkg(page(video)))).toEqual(["root.children[0].on.end.agent.run ato.bad_action"]);
    const progress = { type: "Video", source: "https://cdn.acme.example/v/intro.mp4", on: { progress: RUN } };
    expect(issues(pkg(page(progress)))).toContain("root.children[0].on.progress ato.bad_action");
    const toggle = { type: "Toggle", bind: "reply", label: "Done", on: { change: RUN } };
    expect(issues(pkg(page(toggle)))).toEqual(["root.children[0].on.change.agent.run ato.bad_action"]);
  });
});
