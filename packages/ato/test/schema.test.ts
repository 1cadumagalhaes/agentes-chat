import { describe, expect, test } from "bun:test";
import { IssueList } from "../src/issues";
import { checkRecord, checkValue, type FieldSpec, parseSchema, searchTextOf, type TableSpec } from "../src/schema";
import { SCHEMA } from "./helpers";

const table = (): TableSpec => {
  const issues = new IssueList();
  const schema = parseSchema(SCHEMA, issues);
  expect(issues.items).toEqual([]);
  return schema?.tables.notes as TableSpec;
};

describe("data schema", () => {
  test("reads a table", () => {
    const t = table();
    expect(t.title).toBe("title");
    expect(t.fields.stage?.options?.map((o) => o.id)).toEqual(["todo", "done"]);
    expect(t.fields.done?.default).toBe(false);
  });

  test("names every problem with its path", () => {
    const issues = new IssueList();
    parseSchema(
      {
        tables: {
          Bad: {},
          deals: {
            label: "Deals",
            item: "Deal",
            title: "value",
            extra: 1,
            fields: {
              value: { type: "money", label: "Value", currency: "usd" },
              id: { type: "text", label: "Id" },
              stage: {
                type: "choice",
                label: "Stage",
                options: [
                  { id: "a", label: "A" },
                  { id: "a", label: "B" },
                ],
              },
              when: { type: "date", label: "When", default: "2026-02-30" },
              kind: { type: "color", label: "Kind" },
            },
          },
        },
      },
      issues,
    );
    const at = issues.items.map((i) => `${i.path} ${i.code}`);
    expect(at).toContain("tables.Bad ato.bad_name");
    expect(at).toContain("tables.deals.extra ato.unknown_key");
    expect(at).toContain("tables.deals.fields.value.currency ato.bad_value");
    expect(at).toContain("tables.deals.fields.id ato.reserved");
    expect(at).toContain("tables.deals.fields.stage.options[1].id ato.duplicate");
    expect(at).toContain("tables.deals.fields.when.default ato.bad_default");
    expect(at).toContain("tables.deals.fields.kind.type ato.bad_type");
    expect(at).toContain("tables.deals.title ato.bad_title");
  });
});

describe("values", () => {
  const f = (spec: Partial<FieldSpec> & { type: FieldSpec["type"] }): FieldSpec => ({ label: "x", ...spec });

  test("normalizes what it accepts", () => {
    expect(checkValue(f({ type: "number" }), "12")).toEqual({ ok: true, value: 12 });
    expect(checkValue(f({ type: "money" }), 10.005)).toEqual({ ok: true, value: 10.01 });
    expect(checkValue(f({ type: "datetime" }), "2026-12-04T10:00:00-03:00")).toEqual({
      ok: true,
      value: "2026-12-04T13:00:00.000Z",
    });
    expect(checkValue(f({ type: "email" }), " ana@acme.example ")).toEqual({ ok: true, value: "ana@acme.example" });
    expect(checkValue(f({ type: "url" }), "https://acme.example/a")).toEqual({
      ok: true,
      value: "https://acme.example/a",
    });
  });

  test("refuses the wrong type, out of range or unsafe", () => {
    expect(checkValue(f({ type: "number", max: 5 }), 6).ok).toBe(false);
    expect(checkValue(f({ type: "text", max: 3 }), "abcd").ok).toBe(false);
    expect(checkValue(f({ type: "boolean" }), "true").ok).toBe(false);
    expect(checkValue(f({ type: "date" }), "2026-13-01").ok).toBe(false);
    expect(checkValue(f({ type: "url" }), "javascript:alert(1)").ok).toBe(false);
    expect(checkValue(f({ type: "url" }), "https://user:pw@acme.example").ok).toBe(false);
    expect(checkValue(f({ type: "person" }), "bad id!").ok).toBe(false);
    expect(checkValue(f({ type: "choice", options: [{ id: "a", label: "A" }] }), "b").ok).toBe(false);
  });
});

describe("records", () => {
  test("an insert fills defaults and needs required fields", () => {
    expect(checkRecord(table(), { title: "Buy milk" }, "insert")).toEqual({
      ok: true,
      values: { title: "Buy milk", done: false, stage: "todo" },
    });
    const missing = checkRecord(table(), {}, "insert");
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.problems.map((p) => p.field)).toEqual(["title"]);
  });

  test("an update sets only what it names, and can't empty a required field", () => {
    expect(checkRecord(table(), { done: true }, "update")).toEqual({ ok: true, values: { done: true } });
    const empty = checkRecord(table(), { title: "  " }, "update");
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.problems[0]?.code).toBe("ato.required");
  });

  test("unknown, system and not-allowed fields are refused", () => {
    const res = checkRecord(table(), { nope: 1, id: "x", stage: "done" }, "update", new Set(["done"]));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.problems.map((p) => `${p.field} ${p.code}`)).toEqual([
        "nope ato.unknown_field",
        "id ato.read_only",
        "stage ato.not_allowed",
      ]);
    }
  });

  test("search text starts with the title", () => {
    expect(searchTextOf(table(), { title: "Buy Milk", stage: "todo" })).toBe("buy milk");
  });
});
