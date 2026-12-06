import { describe, expect, test } from "bun:test";
import {
  BudgetError,
  compile,
  evaluate,
  FormulaError,
  type FunctionContext,
  type Scope,
  type Value,
} from "../src/expr";
import { FUNCTIONS } from "../src/functions";

const fx: FunctionContext = {
  locale: "en",
  timeZone: "UTC",
  currency: "USD",
  now: () => new Date("2026-12-04T15:00:00Z"),
};

function run(source: string, scope: Scope = {}): Value {
  return evaluate(compile(source, { functions: FUNCTIONS }), scope, fx);
}

function error(source: string, roots?: string[]): FormulaError {
  try {
    compile(source, { functions: FUNCTIONS, ...(roots ? { roots: new Set(roots) } : {}) });
  } catch (e) {
    if (e instanceof FormulaError) return e;
    throw e;
  }
  throw new Error(`"${source}" compiled`);
}

describe("formulas", () => {
  test("arithmetic follows the usual precedence", () => {
    expect(run("1 + 2 * 3")).toBe(7);
    expect(run("(1 + 2) * 3")).toBe(9);
    expect(run("10 - 4 - 3")).toBe(3);
    expect(run("7 % 4")).toBe(3);
    expect(run("-2 * -3")).toBe(6);
    expect(run("1.5e2")).toBe(150);
  });

  test("division by zero and wrong types are empty, never NaN or Infinity", () => {
    expect(run("1 / 0")).toBeNull();
    expect(run("1 % 0")).toBeNull();
    expect(run("'a' * 2")).toBeNull();
    expect(run("null - 1")).toBeNull();
  });

  test("+ joins text, with an empty value as nothing", () => {
    expect(run("'deal' + 's'")).toBe("deals");
    expect(run("3 + ' open'")).toBe("3 open");
    expect(run("'x' + null")).toBe("x");
    expect(run("[1] + 'x'")).toBeNull();
  });

  test("comparisons and logic", () => {
    expect(run("2 > 1 && 'b' > 'a'")).toBe(true);
    expect(run("'2026-12-01' < '2026-12-04'")).toBe(true);
    expect(run("1 < 'a'")).toBe(false);
    expect(run("[1, {a: 2}] == [1, {a: 2}]")).toBe(true);
    expect(run("null == null")).toBe(true);
    expect(run("0 || 'fallback'")).toBe("fallback");
    expect(run("0 ?? 'fallback'")).toBe(0);
    expect(run("null ?? 'fallback'")).toBe("fallback");
    expect(run("'' && x", {})).toBe("");
    expect(run("!0")).toBe(true);
    expect(run("1 > 0 ? 'yes' : 'no'")).toBe("yes");
    expect(run("false ? 1 : null ? 2 : 3")).toBe(3);
  });

  test("names read the scope; missing ones are empty", () => {
    const scope = { state: { q: "acme" }, data: { deals: [{ id: "1", value: 10 }] } };
    expect(run("state.q", scope)).toBe("acme");
    expect(run("data.deals[0].value", scope)).toBe(10);
    expect(run("data.deals[-1].id", scope)).toBe("1");
    expect(run("data.deals.length", scope)).toBe(1);
    expect(run("data.nothing.deeper", scope)).toBeNull();
    expect(run("missing", scope)).toBeNull();
    expect(run("{a: 1, 'b c': 2}['b c']")).toBe(2);
  });

  test("nothing reaches prototypes or the host", () => {
    expect(error("state.__proto__").message).toContain("can't be read");
    expect(error("a.constructor").message).toContain("can't be read");
    expect(error("{prototype: 1}").message).toContain("can't be a key");
    const scope = { state: JSON.parse('{"__proto__": {"x": 1}, "y": 2}') as Value };
    expect(run("state['__proto__']", scope)).toBeNull();
    expect(run("state['constructor']", scope)).toBeNull();
    expect(run("state['toString']", scope)).toBeNull();
    expect(run("state.y", scope)).toBe(2);
    expect(run("'abc'['length']")).toBe(3);
    expect(run("[]['map']")).toBeNull();
  });

  test("only listed functions can be called, with their arity", () => {
    expect(error("eval('1')").message).toContain('unknown function "eval"');
    expect(error("count()").message).toContain("count() takes 1 to 2 arguments");
    expect(error("state.x()").message).toContain("only functions can be called");
  });

  test("errors say where", () => {
    const e = error("1 + * 2");
    expect(e.at).toBe(4);
    expect(error("'open").message).toContain("unterminated");
    expect(error("(1 + 2").message).toContain('expected ")"');
    expect(error("1 2").message).toContain("unexpected text");
    expect(error("a # b").message).toContain('unexpected "#"');
  });

  test("roots restrict the names a formula may read", () => {
    expect(() =>
      compile("state.q + item.x", { functions: FUNCTIONS, roots: new Set(["state", "item"]) }),
    ).not.toThrow();
    expect(error("item.x", ["state"]).message).toContain('unknown name "item"');
    expect(error("it.x").message).toContain('"it" is only defined inside a list function');
  });

  test("per-element arguments see it, and a quoted name means that field", () => {
    const scope = {
      data: {
        deals: [
          { v: 1, s: "won" },
          { v: 2, s: "lost" },
          { v: 3, s: "won" },
        ],
      },
    };
    expect(run("sum(data.deals, 'v')", scope)).toBe(6);
    expect(run("sum(data.deals, it.v * 2)", scope)).toBe(12);
    expect(run("count(data.deals, it.s == 'won')", scope)).toBe(2);
    expect(run("map(filter(data.deals, it.v > 1), it.s)", scope)).toEqual(["lost", "won"]);
    expect(run("count(map(data.deals, filter(data.deals, it.v > 1)))", scope)).toBe(3);
  });

  test("nesting too deep is refused when read", () => {
    expect(error(`${"(".repeat(60)}1${")".repeat(60)}`).message).toContain("nests too deep");
    expect(error("x".repeat(2001)).message).toContain("too long");
  });

  test("an evaluation stops at its budget and comes out empty", () => {
    const big = Array.from({ length: 500 }, (_, i) => ({ v: i }));
    const scope = { data: { rows: big } };
    let caught: unknown = null;
    const f = compile("count(map(data.rows, map(data.rows, map(data.rows, it.v))))", { functions: FUNCTIONS });
    expect(evaluate(f, scope, fx, (e) => (caught = e))).toBeNull();
    expect(caught).toBeInstanceOf(BudgetError);
    expect(run("sum(data.rows, 'v')", scope)).toBe(124750);
  });

  test("text can't grow past its cap", () => {
    let caught: unknown = null;
    const f = compile("join(map(data.rows, 'xxxxxxxxxx xxxxxxxxxx xxxxxxxxxx xxxxxxxxxx xxxxxxxxx'), '')", {
      functions: FUNCTIONS,
    });
    const rows = Array.from({ length: 500 }, () => ({}));
    expect(evaluate(f, { data: { rows } }, fx, (e) => (caught = e))).toBeNull();
    expect(caught).toBeInstanceOf(BudgetError);
  });

  test("a formula says what it reads of each root: the member when it is written", () => {
    const reads = (source: string) =>
      compile(source, { functions: FUNCTIONS }).reads.map(
        (r) => `${r.root}${r.computed ? "[?]" : r.member ? `.${r.member}` : ""}`,
      );
    expect(reads("answer")).toEqual(["answer"]);
    expect(reads("answer.title + ' (' + answer['stage'] + ')'")).toEqual(["answer.title", "answer.stage"]);
    expect(reads("answer.title.length")).toEqual(["answer.title"]);
    expect(reads("answer[state.key]")).toEqual(["answer[?]", "state.key"]);
    expect(reads("answer[0]")).toEqual(["answer[?]"]);
    // `it` is a list function's own, never a root.
    expect(reads("count(data.rows, it.done) > 0 ? first(data.rows, it.id == params.id).title : null")).toEqual([
      "data.rows",
      "data.rows",
      "params.id",
    ]);
    expect(reads("{ a: [user.name, -answer.n, !state.on] }")).toEqual(["user.name", "answer.n", "state.on"]);
  });
});
