import { describe, expect, test } from "bun:test";
import { compile, evaluate, type FunctionContext, type Scope, type Value } from "../src/expr";
import { FUNCTIONS } from "../src/functions";

const base: FunctionContext = {
  locale: "en",
  timeZone: "America/Sao_Paulo",
  currency: "USD",
  now: () => new Date("2026-12-04T01:30:00Z"),
  t: (key, params) => `${key}:${JSON.stringify(params)}`,
  option: (table, field, id) =>
    table === "deals" && field === "stage" && id === "won" ? { label: "Won", tone: "success", index: 3 } : null,
  person: (id) => (id === "u1" ? "Ana Souza" : null),
};

const run = (source: string, scope: Scope = {}, fx: FunctionContext = base): Value =>
  evaluate(compile(source, { functions: FUNCTIONS }), scope, fx);

/** Intl puts narrow and regular no-break spaces in some formats. */
const plain = (v: Value) => (typeof v === "string" ? v.replace(/[  ]/g, " ") : v);

const deals = [
  { id: "a", company: "Acme", value: 48000, stage: "won", closeDate: "2026-12-10" },
  { id: "b", company: "Globex", value: 12000, stage: "lead", closeDate: null },
  { id: "c", company: "Initech", value: 30000, stage: "won", closeDate: "2026-11-30" },
];
const scope = { data: { deals } as unknown as Value };

describe("list functions", () => {
  test("count, sum, avg, min and max", () => {
    expect(run("count(data.deals)", scope)).toBe(3);
    expect(run("count(data.deals, it.stage == 'won')", scope)).toBe(2);
    expect(run("sum(data.deals, 'value')", scope)).toBe(90000);
    expect(run("avg(data.deals, 'value')", scope)).toBe(30000);
    expect(run("min(data.deals, 'value')", scope)).toBe(12000);
    expect(run("max(data.deals, 'closeDate')", scope)).toBe("2026-12-10");
    expect(run("avg([])")).toBeNull();
    expect(run("sum(null)")).toBe(0);
    expect(run("count('text')")).toBe(0);
  });

  test("first, last, filter, map, sort and slice", () => {
    expect(run("first(data.deals, it.value < 20000).company", scope)).toBe("Globex");
    expect(run("last(data.deals, 'closeDate').company", scope)).toBe("Initech");
    expect(run("map(sort(data.deals, 'value', 'desc'), 'company')", scope)).toEqual(["Acme", "Initech", "Globex"]);
    expect(run("map(sort(data.deals, 'closeDate'), 'id')", scope)).toEqual(["c", "a", "b"]);
    expect(run("slice([1, 2, 3, 4], 1, 3)")).toEqual([2, 3]);
    expect(run("slice('agentes', 0, 3)")).toBe("age");
  });

  test("group keeps the order things first appear in", () => {
    expect(run("group(data.deals, 'stage', 'value')", scope)).toEqual([
      { key: "won", count: 2, value: 78000, items: [deals[0], deals[2]] as unknown as Value[] },
      { key: "lead", count: 1, value: 12000, items: [deals[1]] as unknown as Value[] },
    ]);
    expect(run("map(group(data.deals, 'stage'), it.value)", scope)).toEqual([2, 1]);
  });

  test("unique, includes, join, isEmpty and len", () => {
    expect(run("map(unique(data.deals, 'stage'), 'stage')", scope)).toEqual(["won", "lead"]);
    expect(run("includes(['a', 'b'], 'b')")).toBe(true);
    expect(run("includes('Acme Corp', 'Corp')")).toBe(true);
    expect(run("join(['a', null, 'c'])")).toBe("a, , c");
    expect(run("join(['a', 'b'], ' · ')")).toBe("a · b");
    expect(run("isEmpty([]) && isEmpty('') && isEmpty(null) && isEmpty({})")).toBe(true);
    expect(run("isEmpty(0)")).toBe(false);
    expect(run("len('café') + len([1, 2])")).toBe(6);
  });
});

describe("text and numbers", () => {
  test("contains and startsWith ignore case and accents", () => {
    expect(run("contains('São Paulo', 'sao')")).toBe(true);
    expect(run("startsWith('Ótimo', 'oti')")).toBe(true);
    expect(run("contains('abc', 'z')")).toBe(false);
  });

  test("replace, split, upper, lower, trim and text", () => {
    expect(run("replace('a-b-c', '-', ' ')")).toBe("a b c");
    expect(run("split('a,b', ',')")).toEqual(["a", "b"]);
    expect(run("upper('x') + lower('Y') + trim('  z ')")).toBe("Xyz");
    expect(run("text(12) + text(true) + text(null)")).toBe("12true");
  });

  test("round, floor, ceil, abs, clamp, ratio and toNumber", () => {
    expect(run("round(1.005, 2)")).toBe(1.01);
    expect(run("round(2.5)")).toBe(3);
    expect(run("floor(2.7) + ceil(2.1) + abs(-1)")).toBe(6);
    expect(run("clamp(15, 0, 10)")).toBe(10);
    expect(run("ratio(1, 4)")).toBe(0.25);
    expect(run("ratio(1, 0)")).toBeNull();
    expect(run("toNumber(' 42 ') + 1")).toBe(43);
    expect(run("toNumber('4x')")).toBeNull();
  });
});

describe("formats", () => {
  test("money and numbers in the person's language", () => {
    expect(plain(run("money(48000)"))).toBe("$48,000");
    expect(plain(run("money(1250.5)"))).toBe("$1,250.50");
    expect(plain(run("money(48000, 'BRL')", {}, { ...base, locale: "pt-BR" }))).toBe("R$ 48.000");
    expect(plain(run("number(1234.567)"))).toBe("1,234.57");
    expect(plain(run("number(3, 2)"))).toBe("3.00");
    expect(plain(run("percent(0.426)"))).toBe("43%");
    expect(plain(run("compact(1200000)"))).toBe("1.2M");
    expect(run("money(null)")).toBe("");
  });

  test("dates: calendar dates never move a day; moments read in the person's time zone", () => {
    expect(plain(run("date('2026-12-04')"))).toBe("Dec 4, 2026");
    expect(plain(run("date('2026-12-04', 'short')"))).toBe("12/04/2026");
    expect(plain(run("date('2026-12-04T01:30:00Z', 'time')"))).toBe("10:30 PM");
    expect(run("date('nope')")).toBe("");
    // 01:30 UTC is still December 3rd in São Paulo.
    expect(run("today()")).toBe("2026-12-03");
    expect(run("now()")).toBe("2026-12-04T01:30:00.000Z");
    expect(run("daysBetween('2026-12-01', '2026-12-04')")).toBe(3);
    expect(run("daysBetween(today(), '2026-12-10')")).toBe(7);
    expect(run("addDays('2026-12-30', 3)")).toBe("2027-01-02");
  });

  test("ago and plural", () => {
    expect(run("ago('2026-12-01T01:30:00Z')")).toBe("3 days ago");
    expect(run("ago('2026-12-04T03:30:00Z')")).toBe("in 2 hours");
    expect(run("ago('2026-12-03')")).toBe("today");
    expect(run("plural(1, 'deal', 'deals')")).toBe("deal");
    expect(run("plural(2, 'deal', 'deals')")).toBe("deals");
  });

  test("label, tone, person and t ask the host", () => {
    expect(run("label('deals', 'stage', 'won')")).toBe("Won");
    expect(run("label('deals', 'stage', 'other')")).toBe("other");
    expect(run("tone('deals', 'stage', 'won')")).toBe("success");
    expect(run("tone('deals', 'stage', 'other')")).toBe("neutral");
    expect(run("order('deals', 'stage', 'won')")).toBe(3);
    expect(run("order('deals', 'stage', 'other')")).toBeNull();
    expect(run("person('u1')")).toBe("Ana Souza");
    expect(run("person('nobody')")).toBe("");
    expect(run("t('deals.count', {count: 2})")).toBe('deals.count:{"count":2}');
  });
});

describe("outside services (ADR 0276 §4.3)", () => {
  const fx: FunctionContext = {
    ...base,
    problem: (name) => (name === "runs" ? "key_missing" : null),
    loading: (name) => name === "pulls",
  };

  test("problem() gives a call query's problem, or whether it is the one named; loading() asks the runtime", () => {
    expect(run("problem('runs')", {}, fx)).toBe("key_missing");
    expect(run("problem('runs', 'key_missing')", {}, fx)).toBe(true);
    expect(run("problem('runs', 'forbidden')", {}, fx)).toBe(false);
    expect(run("problem('pulls')", {}, fx)).toBeNull();
    expect(run("loading('pulls')", {}, fx)).toBe(true);
    expect(run("loading('runs')", {}, fx)).toBe(false);
  });

  test("outside a screen (no runtime), there is no problem and nothing loads", () => {
    expect(run("problem('runs')")).toBeNull();
    expect(run("problem('runs', 'key_missing')")).toBe(false);
    expect(run("loading('runs')")).toBe(false);
  });

  test("compiling tells a checker which functions a formula calls, with their literal arguments", () => {
    const c = compile("problem('runs', 'key_missing') ? loading(state.q) : 1", { functions: FUNCTIONS });
    expect(c.calls).toEqual([
      { fn: "problem", args: [{ literal: "runs" }, { literal: "key_missing" }] },
      { fn: "loading", args: [null] },
    ]);
  });
});
