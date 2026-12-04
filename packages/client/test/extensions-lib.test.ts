import { describe, expect, test } from "bun:test";
import type { RChart } from "@agenteschat/ato/runtime";
import type { TFunction } from "i18next";
import {
  chartSpecOf,
  extensionsSettingsUrl,
  fieldProblemText,
  hostOf,
  isWebAddress,
  levelsOffered,
  paramsForView,
  viewParamsOf,
} from "../src/lib/extensions";

// What the web and the phone both say and draw for an extension's screens (ADR 0275 §8).

const chart = (kind: RChart["kind"], unit: string | null = "R$"): RChart => ({
  type: "Chart",
  key: "c",
  kind,
  title: null,
  unit,
  note: null,
  points: [
    { label: "Lead", value: 48000 },
    { label: "Won", value: 12000 },
  ],
});

describe("an extension's chart as a widget's spec", () => {
  test("each kind takes the widget that draws it, with the unit where the widget shows one", () => {
    expect(chartSpecOf(chart("bars"))).toEqual({
      kind: "bars",
      labels: ["Lead", "Won"],
      values: [48000, 12000],
      unit: "R$",
    });
    expect(chartSpecOf(chart("line", null))).toEqual({ kind: "line", labels: ["Lead", "Won"], values: [48000, 12000] });
    expect(chartSpecOf(chart("rank"))).toEqual({
      kind: "rank",
      rows: [
        { label: "Lead", value: 48000 },
        { label: "Won", value: 12000 },
      ],
      unit: "R$",
    });
    // A funnel's steps are counts: no unit.
    expect(chartSpecOf(chart("funnel"))).toEqual({
      kind: "funnel",
      steps: [
        { label: "Lead", value: 48000 },
        { label: "Won", value: 12000 },
      ],
    });
    expect(chartSpecOf(chart("share", "%"))).toMatchObject({ kind: "share", unit: "%" });
  });
});

describe("a field's problem in the person's words", () => {
  const t = ((key: string, params?: { n?: string }) => `${key}${params?.n ? `:${params.n}` : ""}`) as TFunction;

  test("a known code is ours, with the limit the English names", () => {
    expect(fieldProblemText(t, { field: "company", code: "ato.required", message: "Required" })).toBe(
      "extensions.field.required",
    );
    expect(fieldProblemText(t, { field: "company", code: "ato.too_long", message: "Longer than 120 characters" })).toBe(
      "extensions.field.too_long:120",
    );
  });

  test("a code this build doesn't know keeps the server's English", () => {
    expect(fieldProblemText(t, { field: "x", code: "ato.something_new", message: "Something new" })).toBe(
      "Something new",
    );
  });
});

test("an agent is offered none, the levels the tables allow, and the one it has even when an update took it away", () => {
  expect(levelsOffered({ agentLevels: ["read"] }, "none")).toEqual(["none", "read"]);
  expect(levelsOffered({ agentLevels: ["read", "write"] }, "none")).toEqual(["none", "read", "write"]);
  expect(levelsOffered({ agentLevels: ["read"] }, "write")).toEqual(["none", "read", "write"]);
  expect(levelsOffered({ agentLevels: [] }, "none")).toEqual(["none"]);
});

describe("a page's address", () => {
  test("its params are a small object of plain values under names the language allows, or nothing at all", () => {
    expect(viewParamsOf('{"id":"d1"}')).toEqual({ id: "d1" });
    expect(viewParamsOf({ id: "d1", open: true, n: 2, none: null })).toEqual({
      id: "d1",
      open: true,
      n: 2,
      none: null,
    });
    for (const bad of ["{", "[]", '"d1"', '{"id":{"x":1}}', '{"id":[1]}', '{"__proto__":"x"}', "{}", null, 3]) {
      expect(viewParamsOf(bad)).toBeNull();
    }
    expect(viewParamsOf({ id: "x".repeat(2100) })).toBeNull();
    expect(viewParamsOf(Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`p${i}`, i])))).toBeNull();
  });

  test("a view takes only the names it declares", () => {
    expect(paramsForView({ id: "d1", extra: "x" }, ["id", "tab"])).toEqual({ id: "d1" });
    expect(paramsForView(null, ["id"])).toEqual({});
  });

  test("only plain web addresses leave the app, shown by their host", () => {
    expect(isWebAddress("https://acme.com/deals?id=1")).toBe(true);
    expect(isWebAddress("http://acme.com")).toBe(true);
    for (const bad of ["javascript:alert(1)", "mailto:ana@acme.com", "https://acme .com", "/org/x", "acme.com"]) {
      expect(isWebAddress(bad)).toBe(false);
    }
    expect(hostOf("https://crm.acme.com/deals")).toBe("crm.acme.com");
    expect(hostOf("not an address")).toBe("not an address");
  });

  test("installing and updating open the web's Settings › Extensions", () => {
    expect(extensionsSettingsUrl("https://app.example.com/", "org 1")).toBe(
      "https://app.example.com/org/org%201/settings/extensions",
    );
  });
});
