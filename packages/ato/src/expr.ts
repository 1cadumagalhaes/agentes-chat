import { FORBIDDEN_MEMBERS } from "./ids";
import { LIMITS } from "./limits";

/**
 * Formulas (ADR 0275 §5): a small expression language, like a spreadsheet's, read by our own parser and run by our
 * own evaluator. Nothing in it reaches JavaScript: no `eval`, no `Function`, no property a formula didn't name, no
 * prototype, no host object. Every evaluation has a step budget, so a formula can't hang an app, and any failure
 * (a budget spent, a wrong type) is an empty value, never a crash.
 *
 * `count(data.deals) + " open"`, `item.value >= 1000 ? "big" : "small"`, `sum(data.deals, 'value')`,
 * `filter(data.tickets, it.status == 'open')`.
 */

/** What formulas compute with: JSON values. Dates are ISO strings (`2026-12-04`, `2026-12-04T13:00:00Z`). */
export type Value = null | boolean | number | string | Value[] | { [key: string]: Value };

/** A plain value: text, a finite number, true/false or null. */
export type Scalar = null | boolean | number | string;

export const isScalar = (v: unknown): v is Scalar =>
  v === null || typeof v === "boolean" || typeof v === "string" || (typeof v === "number" && Number.isFinite(v));

/**
 * What a view opens with (ADR 0275 §4): plain values under its declared names, never a list or a record. A page keeps
 * them in its address, which a link copies and history keeps: they name a record (its id), never carry one.
 */
export type ViewParams = Record<string, Scalar>;

/** The values a formula reads by name: `state`, `data`, `params`, `item`, `form`, `result`, `to`, `value`, `user`. */
export type Scope = Readonly<Record<string, Value | undefined>>;

/** A formula written wrong; `at` is the character it was found at (0-based, in the text after `=`). */
export class FormulaError extends Error {
  constructor(
    message: string,
    readonly at: number,
  ) {
    super(message);
    this.name = "FormulaError";
  }
}

/** An evaluation that went past its budget (steps, nesting or text length). */
export class BudgetError extends Error {
  constructor(message = "formula budget exceeded") {
    super(message);
    this.name = "BudgetError";
  }
}

/** What the host gives the functions that need more than their arguments (see `functions.ts`). */
export interface FunctionContext {
  /** The person's language (`pt-BR`), for numbers, dates and plurals. */
  locale: string;
  /** IANA time zone (`America/Sao_Paulo`), for `today()` and dates with a time. */
  timeZone?: string;
  /** Currency `money()` uses when the formula names none (ISO 4217). */
  currency?: string;
  now?: () => Date;
  /** The package's own message `key` in the person's language, `params` filled in. */
  t?: (key: string, params: Record<string, Value>) => string;
  /**
   * Label, tone and place (from 0) of a choice option of the package's data (`label('deals', 'stage', item.stage)`).
   */
  option?: (table: string, field: string, id: string) => { label: string; tone: string; index?: number } | null;
  /** Display name of a person or an agent of the workspace, by id. */
  person?: (id: string) => string | null;
  /** A call query's problem code in this frame, or null (ADR 0276 §4.3). */
  problem?: (query: string) => string | null;
  /** A query reads for an input it has no answer for yet (ADR 0276 §4.3). */
  loading?: (query: string) => boolean;
}

export interface Env {
  scope: Scope;
  fx: FunctionContext;
  budget: { steps: number };
  /** The current element inside a function that runs an argument per element (`filter(list, it.done)`). */
  it?: Value;
}

export type Run = (env: Env) => Value;
/** An argument a function runs once per element, with `it` bound to that element. */
export type Lambda = (it: Value) => Value;

export interface FunctionSpec {
  min: number;
  max: number;
  /** Arguments run per element (`it` inside them); a quoted name there means that field: `'value'` = `it.value`. */
  lambdas?: readonly number[];
  call: (args: (Value | Lambda)[], env: Env) => Value;
}

export interface Compiled {
  /** The formula without its `=`. */
  source: string;
  run: Run;
  /** Root names it reads (`state`, `data`…). */
  roots: ReadonlySet<string>;
  /**
   * The functions it calls, each with its arguments where they are written as literals (`null` where not): what a
   * checker reads to tell that `problem('runs')` names a query of the view.
   */
  calls: readonly FormulaCall[];
  /**
   * What it reads of each root, one entry per place: what a checker reads to tell that `answer.note` names a value the
   * answer has (ADR 0275).
   */
  reads: readonly FormulaRead[];
}

export interface FormulaCall {
  fn: string;
  args: readonly ({ literal: Value } | null)[];
}

export interface FormulaRead {
  root: string;
  /** The member read right after the root (`answer.note`, `answer['note']`); null for the root alone. */
  member: string | null;
  /** Read at an index the formula computes (`answer[state.key]`): which member isn't written. */
  computed: boolean;
}

export interface CompileOptions {
  /** Root names allowed; others are an error. Unset: any name is allowed (and reads as empty when missing). */
  roots?: ReadonlySet<string>;
  /** The functions it may call (from `functions.ts`). */
  functions: Readonly<Record<string, FunctionSpec>>;
}

// ── Values ────────────────────────────────────────────────────────────────────────────────────────────────────────

export const isList = (v: unknown): v is Value[] => Array.isArray(v);
export const isRecord = (v: unknown): v is { [key: string]: Value } =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** `null`, `false`, `0` and `""` are false; anything else is true. */
export const truthy = (v: Value | undefined): boolean =>
  v !== null && v !== undefined && v !== false && v !== 0 && v !== "" && !(typeof v === "number" && Number.isNaN(v));

/** A finite number, or `null` (no `NaN` or infinities ever leave a formula). */
export const num = (v: number): number | null => (Number.isFinite(v) ? v : null);

/** A value as plain text: `null` is empty, lists are joined with ", ". */
export function text(v: Value | undefined): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (Array.isArray(v)) return v.map(text).join(", ");
  return "";
}

/** Deep equality of two values, each element paid for in steps. */
export function equals(a: Value | undefined, b: Value | undefined, env: Env): boolean {
  step(env);
  if (a === undefined) a = null;
  if (b === undefined) b = null;
  if (a === b) return true;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!equals(a[i] as Value, b[i] as Value, env)) return false;
    return true;
  }
  if (isRecord(a)) {
    if (!isRecord(b)) return false;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    for (const k of keys) if (!Object.hasOwn(b, k) || !equals(a[k] as Value, b[k] as Value, env)) return false;
    return true;
  }
  return false;
}

/** Orders two values: numbers by size, text by code point (ISO dates sort right), `null` last. */
export function compare(a: Value | undefined, b: Value | undefined): number {
  const an = a === null || a === undefined;
  const bn = b === null || b === undefined;
  if (an || bn) return an && bn ? 0 : an ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  const x = text(a);
  const y = text(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** Spends one step of the evaluation's budget. */
export function step(env: Env, n = 1) {
  env.budget.steps -= n;
  if (env.budget.steps < 0) throw new BudgetError();
}

/** A text no longer than a formula may build. */
export function capText(s: string): string {
  if (s.length > LIMITS.formulaTextChars) throw new BudgetError("formula text too long");
  return s;
}

// ── Tokens ────────────────────────────────────────────────────────────────────────────────────────────────────────

type Token =
  | { t: "num"; v: number; at: number }
  | { t: "str"; v: string; at: number }
  | { t: "id"; v: string; at: number }
  | { t: "op"; v: string; at: number }
  | { t: "end"; at: number };

const OPS = ["??", "||", "&&", "==", "!=", "<=", ">=", "<", ">", "+", "-", "*", "/", "%", "!", "?", ":", "."];
const PUNCT = "()[]{},";

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i] as string;
    if (c === " " || c === "\t" || c === "\n" || c === "\r") {
      i++;
      continue;
    }
    const at = i;
    if ((c >= "0" && c <= "9") || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw new FormulaError("bad number", at);
      out.push({ t: "num", v: Number(m[0]), at });
      i += m[0].length;
      continue;
    }
    if (c === "'" || c === '"') {
      let s = "";
      i++;
      for (;;) {
        if (i >= src.length) throw new FormulaError("unterminated text", at);
        const d = src[i] as string;
        if (d === c) break;
        if (d === "\\") {
          const e = src[i + 1];
          if (e === undefined) throw new FormulaError("unterminated text", at);
          s += e === "n" ? "\n" : e === "t" ? "\t" : e;
          i += 2;
          continue;
        }
        s += d;
        i++;
      }
      i++;
      out.push({ t: "str", v: s, at });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
      const v = (m as RegExpExecArray)[0];
      out.push({ t: "id", v, at });
      i += v.length;
      continue;
    }
    if (PUNCT.includes(c)) {
      out.push({ t: "op", v: c, at });
      i++;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new FormulaError(`unexpected "${c}"`, at);
    out.push({ t: "op", v: op, at });
    i += op.length;
  }
  out.push({ t: "end", at: src.length });
  return out;
}

// ── Syntax ────────────────────────────────────────────────────────────────────────────────────────────────────────

type Node =
  | { k: "lit"; v: Value }
  | { k: "name"; name: string; at: number }
  | { k: "member"; obj: Node; name: string; at: number }
  | { k: "index"; obj: Node; index: Node }
  | { k: "call"; fn: string; args: Node[]; at: number }
  | { k: "not" | "neg"; arg: Node }
  | { k: "bin"; op: string; left: Node; right: Node }
  | { k: "and" | "or" | "nullish"; left: Node; right: Node }
  | { k: "cond"; test: Node; then: Node; else: Node }
  | { k: "list"; items: Node[] }
  | { k: "obj"; entries: [string, Node][] };

class Parser {
  private i = 0;
  private depth = 0;
  constructor(private readonly tokens: Token[]) {}

  private get tok(): Token {
    return this.tokens[this.i] as Token;
  }

  private isOp(v: string) {
    const t = this.tok;
    return t.t === "op" && t.v === v;
  }

  private eat(v: string) {
    if (!this.isOp(v)) throw new FormulaError(`expected "${v}"`, this.tok.at);
    this.i++;
  }

  private enter() {
    if (++this.depth > LIMITS.formulaDepth) throw new FormulaError("formula nests too deep", this.tok.at);
  }

  parse(): Node {
    const node = this.cond();
    if (this.tok.t !== "end") throw new FormulaError("unexpected text after the formula", this.tok.at);
    return node;
  }

  private cond(): Node {
    this.enter();
    const test = this.binary(0);
    let node = test;
    if (this.isOp("?")) {
      this.i++;
      const then = this.cond();
      this.eat(":");
      const otherwise = this.cond();
      node = { k: "cond", test, then, else: otherwise };
    }
    this.depth--;
    return node;
  }

  private static readonly LEVELS: readonly (readonly string[])[] = [
    ["??"],
    ["||"],
    ["&&"],
    ["==", "!="],
    ["<", "<=", ">", ">="],
    ["+", "-"],
    ["*", "/", "%"],
  ];

  private binary(level: number): Node {
    if (level >= Parser.LEVELS.length) return this.unary();
    const ops = Parser.LEVELS[level] as readonly string[];
    let left = this.binary(level + 1);
    for (;;) {
      const t = this.tok;
      if (t.t !== "op" || !ops.includes(t.v)) return left;
      this.i++;
      this.enter();
      const right = this.binary(level + 1);
      this.depth--;
      if (t.v === "&&") left = { k: "and", left, right };
      else if (t.v === "||") left = { k: "or", left, right };
      else if (t.v === "??") left = { k: "nullish", left, right };
      else left = { k: "bin", op: t.v, left, right };
    }
  }

  private unary(): Node {
    if (this.isOp("!") || this.isOp("-")) {
      const neg = this.isOp("-");
      this.i++;
      this.enter();
      const arg = this.unary();
      this.depth--;
      return { k: neg ? "neg" : "not", arg };
    }
    return this.postfix();
  }

  private postfix(): Node {
    let node = this.primary();
    for (;;) {
      if (this.isOp(".")) {
        this.i++;
        const t = this.tok;
        if (t.t !== "id") throw new FormulaError("expected a name after the dot", t.at);
        if (FORBIDDEN_MEMBERS.has(t.v)) throw new FormulaError(`"${t.v}" can't be read`, t.at);
        this.i++;
        node = { k: "member", obj: node, name: t.v, at: t.at };
      } else if (this.isOp("[")) {
        this.i++;
        this.enter();
        const index = this.cond();
        this.depth--;
        this.eat("]");
        node = { k: "index", obj: node, index };
      } else if (this.isOp("(")) {
        throw new FormulaError("only functions can be called", this.tok.at);
      } else {
        return node;
      }
    }
  }

  private primary(): Node {
    const t = this.tok;
    if (t.t === "num" || t.t === "str") {
      this.i++;
      return { k: "lit", v: t.v };
    }
    if (t.t === "id") {
      this.i++;
      if (t.v === "true" || t.v === "false") return { k: "lit", v: t.v === "true" };
      if (t.v === "null") return { k: "lit", v: null };
      if (this.isOp("(")) {
        this.i++;
        const args: Node[] = [];
        if (!this.isOp(")")) {
          for (;;) {
            args.push(this.cond());
            if (!this.isOp(",")) break;
            this.i++;
          }
        }
        this.eat(")");
        return { k: "call", fn: t.v, args, at: t.at };
      }
      return { k: "name", name: t.v, at: t.at };
    }
    if (this.isOp("(")) {
      this.i++;
      const node = this.cond();
      this.eat(")");
      return node;
    }
    if (this.isOp("[")) {
      this.i++;
      const items: Node[] = [];
      if (!this.isOp("]")) {
        for (;;) {
          items.push(this.cond());
          if (!this.isOp(",")) break;
          this.i++;
        }
      }
      this.eat("]");
      return { k: "list", items };
    }
    if (this.isOp("{")) {
      this.i++;
      const entries: [string, Node][] = [];
      if (!this.isOp("}")) {
        for (;;) {
          const key = this.tok;
          if (key.t !== "id" && key.t !== "str") throw new FormulaError("expected a key", key.at);
          if (FORBIDDEN_MEMBERS.has(key.v)) throw new FormulaError(`"${key.v}" can't be a key`, key.at);
          this.i++;
          this.eat(":");
          entries.push([key.v, this.cond()]);
          if (!this.isOp(",")) break;
          this.i++;
        }
      }
      this.eat("}");
      return { k: "obj", entries };
    }
    if (t.t === "end") throw new FormulaError("the formula ends too soon", t.at);
    throw new FormulaError(`unexpected "${t.v}"`, t.at);
  }
}

// ── Evaluation ────────────────────────────────────────────────────────────────────────────────────────────────────

function member(obj: Value, name: string): Value {
  if (typeof obj === "string" || Array.isArray(obj)) return name === "length" ? obj.length : null;
  if (isRecord(obj) && Object.hasOwn(obj, name)) return (obj[name] ?? null) as Value;
  return null;
}

function index(obj: Value, key: Value): Value {
  if (Array.isArray(obj) || typeof obj === "string") {
    if (typeof key !== "number" || !Number.isInteger(key)) return typeof key === "string" ? member(obj, key) : null;
    const i = key < 0 ? obj.length + key : key;
    const v = obj[i];
    return v === undefined ? null : (v as Value);
  }
  if (isRecord(obj) && typeof key === "string" && !FORBIDDEN_MEMBERS.has(key) && Object.hasOwn(obj, key)) {
    return (obj[key] ?? null) as Value;
  }
  return null;
}

function arithmetic(op: string, a: Value, b: Value): Value {
  if (op === "+") {
    if (typeof a === "number" && typeof b === "number") return num(a + b);
    if (typeof a === "string" || typeof b === "string") {
      if (Array.isArray(a) || Array.isArray(b) || isRecord(a) || isRecord(b)) return null;
      return capText(text(a) + text(b));
    }
    return null;
  }
  if (typeof a !== "number" || typeof b !== "number") return null;
  if (op === "-") return num(a - b);
  if (op === "*") return num(a * b);
  if (b === 0) return null;
  return num(op === "/" ? a / b : a % b);
}

function relational(op: string, a: Value, b: Value): boolean {
  const comparable =
    (typeof a === "number" && typeof b === "number") || (typeof a === "string" && typeof b === "string");
  if (!comparable) return false;
  const c = compare(a, b);
  return op === "<" ? c < 0 : op === "<=" ? c <= 0 : op === ">" ? c > 0 : c >= 0;
}

/** A quoted field name where a per-element argument goes: `'value'` → `it.value`, `'owner.name'` → `it.owner.name`. */
function fieldShorthand(node: Node): Node {
  if (node.k !== "lit" || typeof node.v !== "string") return node;
  const parts = node.v.split(".");
  if (!parts.every((p) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(p) && !FORBIDDEN_MEMBERS.has(p))) return node;
  let out: Node = { k: "name", name: "it", at: 0 };
  for (const p of parts) out = { k: "member", obj: out, name: p, at: 0 };
  return out;
}

interface Build {
  options: CompileOptions;
  roots: Set<string>;
  lambdaDepth: number;
}

function build(node: Node, b: Build): Run {
  switch (node.k) {
    case "lit": {
      const v = node.v;
      return (env) => {
        step(env);
        return v;
      };
    }
    case "name": {
      const name = node.name;
      if (name === "it") {
        if (b.lambdaDepth === 0) throw new FormulaError(`"it" is only defined inside a list function`, node.at);
        return (env) => {
          step(env);
          return env.it === undefined ? null : env.it;
        };
      }
      if (b.options.roots && !b.options.roots.has(name)) {
        throw new FormulaError(`unknown name "${name}"`, node.at);
      }
      b.roots.add(name);
      return (env) => {
        step(env);
        const v = Object.hasOwn(env.scope, name) ? env.scope[name] : undefined;
        return v === undefined ? null : v;
      };
    }
    case "member": {
      const obj = build(node.obj, b);
      const name = node.name;
      return (env) => {
        const o = obj(env);
        step(env);
        return member(o, name);
      };
    }
    case "index": {
      const obj = build(node.obj, b);
      const key = build(node.index, b);
      return (env) => {
        const o = obj(env);
        const k = key(env);
        step(env);
        return index(o, k);
      };
    }
    case "call": {
      const spec = Object.hasOwn(b.options.functions, node.fn) ? b.options.functions[node.fn] : undefined;
      if (!spec) throw new FormulaError(`unknown function "${node.fn}"`, node.at);
      if (node.args.length < spec.min || node.args.length > spec.max) {
        const want = spec.min === spec.max ? `${spec.min}` : `${spec.min} to ${spec.max}`;
        throw new FormulaError(`${node.fn}() takes ${want} argument${spec.max === 1 ? "" : "s"}`, node.at);
      }
      const lambdas = new Set(spec.lambdas ?? []);
      const args = node.args.map((arg, i) => {
        if (!lambdas.has(i)) return { lambda: false, run: build(arg, b) };
        b.lambdaDepth++;
        const run = build(fieldShorthand(arg), b);
        b.lambdaDepth--;
        return { lambda: true, run };
      });
      return (env) => {
        step(env);
        const values = args.map((a): Value | Lambda => {
          if (!a.lambda) return a.run(env);
          return (it: Value) => a.run({ scope: env.scope, fx: env.fx, budget: env.budget, it });
        });
        const out = spec.call(values, env);
        if (typeof out === "string") capText(out);
        if (typeof out === "number") return num(out);
        return out;
      };
    }
    case "not": {
      const arg = build(node.arg, b);
      return (env) => {
        const v = arg(env);
        step(env);
        return !truthy(v);
      };
    }
    case "neg": {
      const arg = build(node.arg, b);
      return (env) => {
        const v = arg(env);
        step(env);
        return typeof v === "number" ? num(-v) : null;
      };
    }
    case "bin": {
      const left = build(node.left, b);
      const right = build(node.right, b);
      const op = node.op;
      if (op === "==" || op === "!=") {
        return (env) => {
          const eq = equals(left(env), right(env), env);
          return op === "==" ? eq : !eq;
        };
      }
      if (op === "<" || op === "<=" || op === ">" || op === ">=") {
        return (env) => {
          const l = left(env);
          const r = right(env);
          step(env);
          return relational(op, l, r);
        };
      }
      return (env) => {
        const l = left(env);
        const r = right(env);
        step(env);
        return arithmetic(op, l, r);
      };
    }
    case "and":
    case "or":
    case "nullish": {
      const left = build(node.left, b);
      const right = build(node.right, b);
      const kind = node.k;
      return (env) => {
        const l = left(env);
        step(env);
        if (kind === "and") return truthy(l) ? right(env) : l;
        if (kind === "or") return truthy(l) ? l : right(env);
        return l === null ? right(env) : l;
      };
    }
    case "cond": {
      const test = build(node.test, b);
      const then = build(node.then, b);
      const otherwise = build(node.else, b);
      return (env) => (truthy(test(env)) ? then(env) : otherwise(env));
    }
    case "list": {
      const items = node.items.map((n) => build(n, b));
      return (env) => {
        step(env);
        return items.map((run) => run(env));
      };
    }
    case "obj": {
      const entries = node.entries.map(([k, n]) => [k, build(n, b)] as const);
      return (env) => {
        step(env);
        const out: { [key: string]: Value } = {};
        for (const [k, run] of entries) out[k] = run(env);
        return out;
      };
    }
  }
}

/** Reads a formula (without its `=`); throws `FormulaError` with where it went wrong. */
export function compile(source: string, options: CompileOptions): Compiled {
  if (source.length > LIMITS.formulaChars) throw new FormulaError("formula too long", LIMITS.formulaChars);
  const node = new Parser(tokenize(source)).parse();
  const b: Build = { options, roots: new Set(), lambdaDepth: 0 };
  const run = build(node, b);
  const calls: FormulaCall[] = [];
  callsIn(node, calls);
  const reads: FormulaRead[] = [];
  readsIn(node, reads);
  return { source, run, roots: b.roots, calls, reads };
}

/** Every read of a root in a formula, with the member it reads when that is written (`it` is no root). */
function readsIn(node: Node, out: FormulaRead[]) {
  const root = (n: Node) => (n.k === "name" && n.name !== "it" ? n.name : null);
  switch (node.k) {
    case "name":
      if (root(node) !== null) out.push({ root: node.name, member: null, computed: false });
      return;
    case "member": {
      const name = root(node.obj);
      if (name !== null) out.push({ root: name, member: node.name, computed: false });
      else readsIn(node.obj, out);
      return;
    }
    case "index": {
      const name = root(node.obj);
      if (name === null) readsIn(node.obj, out);
      else if (node.index.k === "lit" && typeof node.index.v === "string") {
        out.push({ root: name, member: node.index.v, computed: false });
      } else out.push({ root: name, member: null, computed: true });
      readsIn(node.index, out);
      return;
    }
    case "call":
      for (const a of node.args) readsIn(a, out);
      return;
    case "not":
    case "neg":
      return readsIn(node.arg, out);
    case "bin":
    case "and":
    case "or":
    case "nullish":
      readsIn(node.left, out);
      return readsIn(node.right, out);
    case "cond":
      readsIn(node.test, out);
      readsIn(node.then, out);
      return readsIn(node.else, out);
    case "list":
      for (const i of node.items) readsIn(i, out);
      return;
    case "obj":
      for (const [, v] of node.entries) readsIn(v, out);
      return;
    default:
      return;
  }
}

/** Every function call in a formula, with its literal arguments. */
function callsIn(node: Node, out: FormulaCall[]) {
  switch (node.k) {
    case "call":
      out.push({ fn: node.fn, args: node.args.map((a) => (a.k === "lit" ? { literal: a.v } : null)) });
      for (const a of node.args) callsIn(a, out);
      return;
    case "member":
      return callsIn(node.obj, out);
    case "index":
      callsIn(node.obj, out);
      return callsIn(node.index, out);
    case "not":
    case "neg":
      return callsIn(node.arg, out);
    case "bin":
    case "and":
    case "or":
    case "nullish":
      callsIn(node.left, out);
      return callsIn(node.right, out);
    case "cond":
      callsIn(node.test, out);
      callsIn(node.then, out);
      return callsIn(node.else, out);
    case "list":
      for (const i of node.items) callsIn(i, out);
      return;
    case "obj":
      for (const [, v] of node.entries) callsIn(v, out);
      return;
    default:
      return;
  }
}

/** Runs a compiled formula with a fresh budget; any failure is `null`, reported to `onError` when given. */
export function evaluate(
  formula: Compiled,
  scope: Scope,
  fx: FunctionContext,
  onError?: (error: unknown, formula: Compiled) => void,
): Value {
  const env: Env = { scope, fx, budget: { steps: LIMITS.formulaSteps } };
  try {
    const v = formula.run(env);
    return v === undefined ? null : v;
  } catch (error) {
    onError?.(error, formula);
    return null;
  }
}
