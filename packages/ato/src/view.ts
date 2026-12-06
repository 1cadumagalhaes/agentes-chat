import { ATO_ICONS, COMMON_PROPS, COMPONENTS, FORM_LOCAL_TYPES, type Prop, type Shape } from "./catalog";
import { type Connections, PROBLEM_CODES, paramValue } from "./connections";
import { compile, FormulaError, type FormulaRead } from "./expr";
import { FUNCTIONS } from "./functions";
import { isKey, isName } from "./ids";
import { type IssueList, pathOf } from "./issues";
import { LIMITS } from "./limits";
import { type AnswerShape, resolveReturns } from "./returns";
import {
  checkText,
  checkValue,
  type DataSchema,
  type FieldSpec,
  type FieldType,
  isSystemField,
  safeUrl,
  type TableSpec,
} from "./schema";
import { type AtoText, foldText, isFormula, isMessage, literalText } from "./text";
import { isSupportedVersion } from "./version";
import { MAX_VIDEO_SECONDS, posterProblem, sourceProblem } from "./video";

/**
 * A view (ADR 0275 §4): one screen of an extension, `views/<name>.json`. It declares its parameters, its own state,
 * the data it reads (live queries) and a tree of components whose texts, values and actions are formulas over those.
 * Everything is checked here when the package is read: a component, a prop, a field or a formula that doesn't exist
 * is refused with its path, never discovered by a person later.
 */

export const PRESENTATIONS = ["page", "sheet", "dialog"] as const;
export type Presentation = (typeof PRESENTATIONS)[number];

export interface ViewSpec {
  ato: string;
  title?: AtoText;
  presentation?: Presentation;
  params?: string[];
  state?: Record<string, unknown>;
  data?: Record<string, QuerySpec>;
  root: NodeSpec;
  /**
   * Written by the checker, never by a package: the `<connection>:<code>` problems the view shows its own state for
   * (`problem('q', 'code')`), so the app's notice leaves them out (ADR 0276 §4.3).
   */
  handled?: string[];
}

export interface NodeSpec {
  type: string;
  visible?: unknown;
  on?: Record<string, unknown>;
  [prop: string]: unknown;
}

export const WHERE_OPS = ["eq", "ne", "gt", "gte", "lt", "lte", "in", "contains", "empty"] as const;
export type WhereOp = (typeof WHERE_OPS)[number];

/** A view's query: of one of its tables, or a read of one of its outside services' calls (ADR 0276 §4.1). */
export type QuerySpec = TableQuerySpec | CallQuerySpec;

/**
 * A live query of one table. `where` is `field → value` (equal) or `field → { op: value }`; a condition whose value
 * comes out empty is left out, so `"stage": "=state.stage"` filters only once a stage is picked.
 */
export interface TableQuerySpec {
  from: string;
  id?: unknown;
  where?: Record<string, unknown>;
  search?: unknown;
  order?: string;
  desc?: unknown;
  limit?: number;
  count?: true;
  sum?: string;
}

/** A read of one of the package's calls, made by our server (ADR 0276 §4.1): its mapped answer is the value. */
export interface CallQuerySpec {
  /** `<connection>.<call>`. */
  from: string;
  /** Param → a literal or a formula over `state`, `params`, `user` (and `item` with `each`). */
  params?: Record<string, unknown>;
  /** A formula: the call runs only while it is true; otherwise the query holds null and nothing is sent. */
  when?: unknown;
  /** Another query of this view whose value is a list: one call per item (the first `LIMITS.eachItems`), `item` the item. */
  each?: string;
}

/** Table names never hold a `.`; a call query's `from` always does. */
export const isCallQuery = (q: QuerySpec): q is CallQuerySpec => q.from.includes(".");

/** What a view lets a person do to the data, found by walking its actions (see `bundle.ts`). */
export interface ViewInfo {
  /** `deals.update` → the fields its actions set (empty for `delete`). */
  ops: Map<string, Set<string>>;
  /** Views it opens. */
  opens: Set<string>;
  /** `table.insert|update` a video's `progress` writes: it can't stop to ask, so none may be sensitive. */
  quiet: Set<string>;
  /** Videos whose `source` is a text of the package's languages: each language's text is checked (ADR 0275 §11). */
  videoTexts: { path: string; key: string; type: "Video" | "Embed" }[];
  /** `<connection>.<call>` the view reads or runs (ADR 0276 §4.1). */
  calls: Set<string>;
  /** `<connection>:<code>` problems the view shows its own state for (`problem('q', 'code')`): no notice for them. */
  handled: Set<string>;
}

export const ACTION_VERBS = [
  "set",
  "open",
  "close",
  "toast",
  "data.insert",
  "data.update",
  "data.delete",
  "ask",
  "agent.run",
  "link",
  "copy",
  "refresh",
  "if",
  "call",
] as const;
export type ActionVerb = (typeof ACTION_VERBS)[number];

/**
 * What an `agent.run`'s `apply` may do with the answer (ADR 0275): change the screen and write records as the
 * person, never stop to ask again (a confirmation, a delete, a sensitive write, another agent), go outside or leave
 * the person's own screen. The dialog that shows the answer is the one question.
 */
export const APPLY_VERBS: readonly ActionVerb[] = [
  "set",
  "data.insert",
  "data.update",
  "toast",
  "refresh",
  "open",
  "close",
  "if",
];

const ACTION_OPTIONS: Record<ActionVerb, readonly string[]> = {
  set: [],
  open: ["params", "as"],
  close: [],
  toast: ["tone"],
  "data.insert": ["values"],
  "data.update": ["id", "values"],
  "data.delete": ["id"],
  ask: ["agent"],
  "agent.run": ["agent", "table", "id", "returns", "apply", "applyLabel"],
  link: [],
  copy: [],
  refresh: [],
  if: ["then", "else"],
  call: ["params", "failed"],
};

export const MAX_ACTIONS = 20;
const BASE_ROOTS = ["state", "data", "params", "user"] as const;
const QUERY_ROOTS = new Set(["state", "params", "user"]);
const SYSTEM_TYPES: Record<string, FieldType> = {
  id: "text",
  createdAt: "datetime",
  updatedAt: "datetime",
  createdBy: "person",
  updatedBy: "person",
};

/** The verb of an action object: its one key among `ACTION_VERBS`. */
export function verbOf(action: unknown): ActionVerb | null {
  if (!action || typeof action !== "object" || Array.isArray(action)) return null;
  const verbs = Object.keys(action).filter((k) => (ACTION_VERBS as readonly string[]).includes(k));
  return verbs.length === 1 ? (verbs[0] as ActionVerb) : null;
}

/** An event's actions as a list (one action may be written alone). */
export const actionList = (raw: unknown): Record<string, unknown>[] =>
  (Array.isArray(raw) ? raw : raw ? [raw] : []).filter(
    (a): a is Record<string, unknown> => !!a && typeof a === "object" && !Array.isArray(a),
  );

/** A field of a table, the system ones included (`createdAt`…), for reading. */
export function fieldOf(table: TableSpec | undefined, name: string): FieldSpec | null {
  if (!table) return null;
  if (Object.hasOwn(table.fields, name)) return table.fields[name] as FieldSpec;
  const type = SYSTEM_TYPES[name];
  return type ? { type, label: name } : null;
}

interface Ctx {
  file: string;
  issues: IssueList;
  schema: DataSchema;
  /** Every view of the package → its params. */
  views: ReadonlyMap<string, readonly string[]>;
  /** Keys of the package's default language (`null`: it has none, so `{ "t": … }` can't be used). */
  messages: ReadonlySet<string> | null;
  state: ReadonlySet<string>;
  nodes: number;
  info: ViewInfo;
  /** The package's outside services (ADR 0276). */
  connections: Connections;
  /** This view's query names, and its call queries → their connection (for `problem()` and `loading()`). */
  queries: ReadonlySet<string>;
  callQueries: ReadonlyMap<string, string>;
  /** The view's queries as written, while they are checked (`each` reads its source's). */
  rawData?: Record<string, unknown>;
  currentQuery?: string;
  /** `table.insert|update|delete` the manifest marks sensitive: never inside an `apply`. */
  sensitive: ReadonlySet<string>;
  /** The event whose actions are being checked (`press`, `submit`, `change`…). */
  event?: string;
  /** Set while an `agent.run`'s `apply` is checked: the answer's shape (null when its `returns` doesn't hold). */
  apply?: { shape: AnswerShape | null };
}

interface FormInfo {
  table: string | null;
  fields: Set<string>;
}

type Roots = ReadonlySet<string>;

const plus = (roots: Roots, ...names: readonly string[]): Roots => new Set([...roots, ...names]);

function formula(ctx: Ctx, source: string, roots: Roots, path: string) {
  try {
    const compiled = compile(source.slice(1), { roots, functions: FUNCTIONS });
    for (const call of compiled.calls) {
      if (call.fn === "problem" || call.fn === "loading") queryArgs(ctx, call.fn, call.args, path);
    }
    if (ctx.apply?.shape) answerReads(ctx, ctx.apply.shape, compiled.reads, path);
  } catch (error) {
    if (error instanceof FormulaError) {
      ctx.issues.add(ctx.file, path, "ato.bad_formula", `${error.message} (at ${error.at + 1}): ${source}`);
    } else {
      ctx.issues.add(ctx.file, path, "ato.bad_formula", `can't read the formula: ${source}`);
    }
  }
}

/**
 * What an `apply` reads of the answer names a value it has (ADR 0275): a text or a single value is `answer` itself;
 * named values are `answer.<name>` for the names `returns` declares (an index the formula computes can't be known).
 */
function answerReads(ctx: Ctx, shape: AnswerShape, reads: readonly FormulaRead[], path: string) {
  for (const r of reads) {
    if (r.root !== "answer" || (r.member === null && !r.computed)) continue;
    if (shape.kind !== "keys") {
      const read = r.member === null ? "an index of it" : `answer.${r.member}`;
      ctx.issues.add(ctx.file, path, "ato.unknown_answer_key", `the answer is one value: read answer, not ${read}`);
    } else if (r.member !== null && !shape.fields.some((f) => f.key === r.member)) {
      const names = shape.fields.map((f) => f.key).join(", ");
      ctx.issues.add(ctx.file, path, "ato.unknown_answer_key", `the answer has no "${r.member}" (it has ${names})`);
    }
  }
}

/**
 * `problem('<query>', '<code>')` and `loading('<query>')` (ADR 0276 §4.3) name a query of this view, as written: the
 * notice for a failed call leaves out what the view handles, so the checker must know which it is.
 */
function queryArgs(ctx: Ctx, fn: "problem" | "loading", args: readonly ({ literal: unknown } | null)[], path: string) {
  const name = args[0]?.literal;
  if (typeof name !== "string") {
    ctx.issues.add(ctx.file, path, "ato.bad_value", `${fn}() takes a query's name as written: ${fn}('runs')`);
    return;
  }
  const connection = ctx.callQueries.get(name);
  if (fn === "loading") {
    if (!ctx.queries.has(name)) ctx.issues.add(ctx.file, path, "ato.bad_value", `no query "${name}" in this view`);
    return;
  }
  if (connection === undefined) {
    ctx.issues.add(ctx.file, path, "ato.bad_value", `problem() reads a call query of this view; "${name}" isn't one`);
    return;
  }
  if (args.length < 2) return;
  const code = args[1]?.literal;
  if (typeof code !== "string" || !(PROBLEM_CODES as readonly string[]).includes(code)) {
    ctx.issues.add(ctx.file, path, "ato.bad_value", `a problem's code is one of ${PROBLEM_CODES.join(", ")}`);
    return;
  }
  ctx.info.handled.add(`${connection}:${code}`);
}

/** A text by key names one of the default language's. */
function messageKey(ctx: Ctx, v: { t: string }, path: string) {
  if (!ctx.messages) {
    ctx.issues.add(ctx.file, path, "ato.no_locales", "texts by key need the package's languages (locales/)");
  } else if (!ctx.messages.has(v.t)) {
    ctx.issues.add(ctx.file, pathOf(path, "t"), "ato.unknown_message", `no text "${v.t}" in the default language`);
  }
}

function text(ctx: Ctx, v: unknown, roots: Roots, path: string, required = false) {
  if (!checkText(v, ctx.issues, ctx.file, path, required)) return;
  if (isFormula(v)) formula(ctx, v, roots, path);
  else if (isMessage(v)) {
    messageKey(ctx, v, path);
    for (const [k, p] of Object.entries(v)) {
      if (k === "t") continue;
      if (!isKey(k)) ctx.issues.add(ctx.file, pathOf(path, k), "ato.bad_name", `bad parameter name "${k}"`);
      value(ctx, p, roots, pathOf(path, k));
    }
  }
}

/** A value: a formula, or literal JSON (whose strings are text, not formulas, unless they start with `=`). */
function value(ctx: Ctx, v: unknown, roots: Roots, path: string, required = false) {
  if (v === undefined) {
    if (required) ctx.issues.add(ctx.file, path, "ato.required", "a value is required here");
    return;
  }
  if (isFormula(v)) formula(ctx, v, roots, path);
}

function bool(ctx: Ctx, v: unknown, roots: Roots, path: string) {
  if (v === undefined || typeof v === "boolean") return;
  if (isFormula(v)) formula(ctx, v, roots, path);
  else ctx.issues.add(ctx.file, path, "ato.bad_value", "expected true, false or a formula");
}

function number(ctx: Ctx, v: unknown, roots: Roots, path: string) {
  if (v === undefined || (typeof v === "number" && Number.isFinite(v))) return;
  if (isFormula(v)) formula(ctx, v, roots, path);
  else ctx.issues.add(ctx.file, path, "ato.bad_value", "expected a number or a formula");
}

function tableOf(ctx: Ctx, name: unknown, path: string, required: boolean): TableSpec | undefined {
  if (name === undefined) {
    if (required) ctx.issues.add(ctx.file, path, "ato.required", "a table is required here");
    return undefined;
  }
  if (typeof name !== "string" || !Object.hasOwn(ctx.schema.tables, name)) {
    ctx.issues.add(ctx.file, path, "ato.unknown_table", `no table "${String(name)}" in data/schema.json`);
    return undefined;
  }
  return ctx.schema.tables[name];
}

function fieldName(
  ctx: Ctx,
  table: TableSpec | undefined,
  name: unknown,
  path: string,
  types?: readonly FieldType[],
  system = true,
) {
  if (typeof name !== "string") {
    ctx.issues.add(ctx.file, path, "ato.bad_field", "expected a field name");
    return;
  }
  if (!table) return;
  const field = system || !isSystemField(name) ? fieldOf(table, name) : null;
  if (!field) {
    ctx.issues.add(ctx.file, path, "ato.unknown_field", `no field "${name}"`);
    return;
  }
  if (types && !types.includes(field.type)) {
    ctx.issues.add(ctx.file, path, "ato.bad_field", `"${name}" must be a ${types.join(" or ")} field`);
  }
}

function fieldRef(ctx: Ctx, v: unknown, path: string, types?: readonly FieldType[]): FieldSpec | null {
  if (typeof v !== "string" || !/^[a-z][a-z0-9-]*\.[A-Za-z][A-Za-z0-9_]*$/.test(v)) {
    ctx.issues.add(ctx.file, path, "ato.bad_field", 'expected "table.field"');
    return null;
  }
  const [t, f] = v.split(".") as [string, string];
  const table = tableOf(ctx, t, path, true);
  if (!table) return null;
  fieldName(ctx, table, f, path, types);
  return fieldOf(table, f);
}

// ── Nodes ─────────────────────────────────────────────────────────────────────────────────────────────────────────

function node(ctx: Ctx, raw: unknown, roots: Roots, path: string, only?: readonly string[], form?: FormInfo) {
  if (++ctx.nodes > LIMITS.viewNodes) {
    if (ctx.nodes === LIMITS.viewNodes + 1) {
      ctx.issues.add(ctx.file, path, "ato.too_many", `a view has at most ${LIMITS.viewNodes} components`);
    }
    return;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    ctx.issues.add(ctx.file, path, "ato.bad_node", "a component is an object with a type");
    return;
  }
  const n = raw as NodeSpec;
  const spec = typeof n.type === "string" && Object.hasOwn(COMPONENTS, n.type) ? COMPONENTS[n.type] : undefined;
  if (!spec) {
    ctx.issues.add(ctx.file, pathOf(path, "type"), "ato.unknown_component", `no component "${String(n.type)}"`);
    return;
  }
  if (only && !only.includes(n.type)) {
    ctx.issues.add(ctx.file, pathOf(path, "type"), "ato.bad_node", `expected ${only.join(" or ")} here`);
  }
  bool(ctx, n.visible, roots, pathOf(path, "visible"));
  shape(
    ctx,
    n,
    spec,
    roots,
    path,
    (COMMON_PROPS as readonly string[]).filter((k) => k !== "on"),
    n,
    form,
  );
  special(ctx, n, path);
}

/** Props and events of a node or of an object inside one, against its shape. */
function shape(
  ctx: Ctx,
  obj: Record<string, unknown>,
  spec: Shape,
  roots: Roots,
  path: string,
  extra: readonly string[],
  owner: NodeSpec,
  form?: FormInfo,
) {
  const collection = COMPONENTS[owner.type]?.collection === true;
  for (const k of Object.keys(obj)) {
    if (k === "on" || extra.includes(k) || Object.hasOwn(spec.props, k)) continue;
    ctx.issues.add(ctx.file, pathOf(path, k), "ato.unknown_prop", `${owner.type} has no prop "${k}"`);
  }
  for (const [name, prop] of Object.entries(spec.props)) {
    let here = "item" in prop && prop.item && collection ? plus(roots, "item", "index") : roots;
    if ("roots" in prop && prop.roots) here = plus(here, ...prop.roots);
    propValue(ctx, obj, name, prop, here, pathOf(path, name), owner, form);
  }
  const on = obj.on;
  const events = spec.events ?? {};
  if (on !== undefined) {
    if (!on || typeof on !== "object" || Array.isArray(on)) {
      ctx.issues.add(ctx.file, pathOf(path, "on"), "ato.bad_events", "on is an object of event → actions");
    } else {
      for (const [event, actions] of Object.entries(on)) {
        const ev = Object.hasOwn(events, event) ? events[event] : undefined;
        if (!ev) {
          ctx.issues.add(ctx.file, pathOf(pathOf(path, "on"), event), "ato.unknown_event", `no event "${event}" here`);
          continue;
        }
        const formHere = event === "submit" && owner.type === "Form" ? formInfo(ctx, owner) : undefined;
        const outer = ctx.event;
        ctx.event = event;
        actionsOf(ctx, actions, plus(roots, ...ev.roots), pathOf(pathOf(path, "on"), event), formHere ?? form);
        ctx.event = outer;
      }
    }
  }
  for (const [event, ev] of Object.entries(events)) {
    const has = on && typeof on === "object" && Object.hasOwn(on, event);
    if (ev.required && !has) {
      ctx.issues.add(ctx.file, pathOf(pathOf(path, "on"), event), "ato.required", `${owner.type} needs on.${event}`);
    }
  }
}

function propValue(
  ctx: Ctx,
  obj: Record<string, unknown>,
  name: string,
  prop: Prop,
  roots: Roots,
  path: string,
  owner: NodeSpec,
  form?: FormInfo,
) {
  const v = obj[name];
  const required = "required" in prop && prop.required === true;
  if (v === undefined) {
    if (required) ctx.issues.add(ctx.file, path, "ato.required", `${owner.type} needs "${name}"`);
    return;
  }
  const ownerTable = () =>
    typeof owner.table === "string" && Object.hasOwn(ctx.schema.tables, owner.table)
      ? ctx.schema.tables[owner.table]
      : undefined;
  switch (prop.kind) {
    case "text":
      return text(ctx, v, roots, path, required);
    case "value":
      return value(ctx, v, roots, path, required);
    case "bool":
      return bool(ctx, v, roots, path);
    case "number":
      return number(ctx, v, roots, path);
    case "enum":
      if (prop.formula && isFormula(v)) return formula(ctx, v, roots, path);
      if (typeof v !== "string" || !prop.values.includes(v)) {
        ctx.issues.add(ctx.file, path, "ato.bad_value", `expected one of ${prop.values.join(", ")}`);
      }
      return;
    case "icon":
      if (typeof v !== "string" || !(ATO_ICONS as readonly string[]).includes(v)) {
        ctx.issues.add(ctx.file, path, "ato.unknown_icon", `no icon "${String(v)}"`);
      }
      return;
    case "key":
      if (!isKey(v)) ctx.issues.add(ctx.file, path, "ato.bad_name", "expected a letter, then letters, digits or _");
      return;
    case "node":
      return node(ctx, v, roots, path, prop.only, form);
    case "nodes":
      if (!Array.isArray(v)) {
        ctx.issues.add(ctx.file, path, "ato.bad_nodes", "expected a list of components");
        return;
      }
      v.forEach((child, i) => {
        node(ctx, child, roots, pathOf(path, i), prop.only, form);
      });
      return;
    case "bind":
      if (typeof v !== "string" || !ctx.state.has(v)) {
        ctx.issues.add(ctx.file, path, "ato.unknown_state", `bind names a key of the view's state ("${String(v)}")`);
      }
      return;
    case "table":
      tableOf(ctx, v, path, required);
      return;
    case "field":
      return fieldName(ctx, ownerTable(), v, path, prop.types, owner.type !== "Kanban");
    case "fields":
      if (!Array.isArray(v) || v.length === 0 || v.length > LIMITS.fieldsPerTable) {
        ctx.issues.add(ctx.file, path, "ato.bad_fields", "expected a list of field names");
        return;
      }
      v.forEach((f, i) => {
        fieldName(ctx, ownerTable(), f, pathOf(path, i));
      });
      return;
    case "fieldRef":
      fieldRef(ctx, v, path, prop.types);
      return;
    case "ids":
      if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) {
        ctx.issues.add(ctx.file, path, "ato.bad_value", "expected a list of ids");
      }
      return;
    case "list":
      if (!Array.isArray(v)) {
        ctx.issues.add(ctx.file, path, "ato.bad_value", "expected a list");
        return;
      }
      if (v.length > prop.max) ctx.issues.add(ctx.file, path, "ato.too_many", `at most ${prop.max} here`);
      v.forEach((entry, i) => {
        const p = pathOf(path, i);
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
          ctx.issues.add(ctx.file, p, "ato.bad_value", "expected an object");
          return;
        }
        shape(ctx, entry as Record<string, unknown>, prop.of, roots, p, [], owner, form);
        statusLike(ctx, entry as Record<string, unknown>, prop.of, p);
      });
      return;
    case "shape":
      if (!v || typeof v !== "object" || Array.isArray(v)) {
        ctx.issues.add(ctx.file, path, "ato.bad_value", "expected an object");
        return;
      }
      shape(ctx, v as Record<string, unknown>, prop.of, roots, path, [], owner, form);
      statusLike(ctx, v as Record<string, unknown>, prop.of, path);
      return;
    case "formFields":
      return formFields(ctx, owner, v, roots, path);
  }
}

/** A status names its text and tone, or a choice field and the option to show. */
function statusLike(ctx: Ctx, obj: Record<string, unknown>, spec: Shape, path: string) {
  if (!Object.hasOwn(spec.props, "field") || !Object.hasOwn(spec.props, "text")) return;
  const byField = obj.field !== undefined;
  if (byField && obj.value === undefined)
    ctx.issues.add(ctx.file, path, "ato.required", "a status by field needs value");
  if (!byField && obj.text === undefined)
    ctx.issues.add(ctx.file, path, "ato.required", "a status needs text or field");
}

/** Rules a component's props can't say alone. */
function special(ctx: Ctx, n: NodeSpec, path: string) {
  switch (n.type) {
    case "Status":
      return statusLike(ctx, n, COMPONENTS.Status as Shape, path);
    case "Segmented":
    case "Select":
      if ((n.options === undefined) === (n.field === undefined)) {
        ctx.issues.add(ctx.file, path, "ato.bad_options", `${n.type} takes options or field, one of them`);
      }
      return;
    case "Table": {
      const cols = Array.isArray(n.columns) ? (n.columns as Record<string, unknown>[]) : [];
      cols.forEach((c, i) => {
        if (!c || typeof c !== "object") return;
        if (c.field === undefined && c.value === undefined) {
          ctx.issues.add(ctx.file, pathOf(pathOf(path, "columns"), i), "ato.required", "a column takes field or value");
        }
        if (c.field !== undefined && n.table === undefined) {
          ctx.issues.add(ctx.file, pathOf(path, "table"), "ato.required", "columns by field need the table");
        }
        if (c.field === undefined && c.label === undefined) {
          ctx.issues.add(ctx.file, pathOf(pathOf(path, "columns"), i), "ato.required", "a column by value needs label");
        }
      });
      return;
    }
    case "Kanban": {
      const table = typeof n.table === "string" ? ctx.schema.tables[n.table] : undefined;
      const group = table && typeof n.group === "string" ? table.fields[n.group] : undefined;
      if (Array.isArray(n.columns) && group?.options) {
        n.columns.forEach((id, i) => {
          if (!group.options?.some((o) => o.id === id)) {
            ctx.issues.add(ctx.file, pathOf(pathOf(path, "columns"), i), "ato.unknown_option", `no option "${id}"`);
          }
        });
      }
      return;
    }
    case "Tabs": {
      const tabs = Array.isArray(n.tabs) ? (n.tabs as Record<string, unknown>[]) : [];
      const ids = new Set<string>();
      tabs.forEach((t, i) => {
        if (typeof t?.id !== "string") return;
        if (ids.has(t.id)) ctx.issues.add(ctx.file, pathOf(pathOf(path, "tabs"), i), "ato.duplicate", "tab ids repeat");
        ids.add(t.id);
      });
      return;
    }
    case "Video":
    case "Embed": {
      const type = n.type === "Video" ? "Video" : "Embed";
      // A literal address is checked here, a text of the package's languages in each language (`readPackage`); one
      // from a formula draws a notice when it can't play (ADR 0275 §11).
      if (typeof n.source === "string" && !isFormula(n.source)) {
        const problem = sourceProblem(type, literalText(n.source));
        if (problem) ctx.issues.add(ctx.file, pathOf(path, "source"), "ato.bad_video", problem);
      } else if (isMessage(n.source) && Object.keys(n.source).length === 1) {
        ctx.info.videoTexts.push({ path: pathOf(path, "source"), key: n.source.t, type });
      }
      // A poster from a formula that isn't one is no picture: the cover keeps its plain look.
      if (typeof n.poster === "string" && !isFormula(n.poster)) {
        const problem = posterProblem(literalText(n.poster));
        if (problem) ctx.issues.add(ctx.file, pathOf(path, "poster"), "ato.bad_video", problem);
      }
      if (typeof n.start === "number" && (n.start < 0 || n.start > MAX_VIDEO_SECONDS)) {
        ctx.issues.add(
          ctx.file,
          pathOf(path, "start"),
          "ato.bad_value",
          `start is a number of seconds from 0 to ${MAX_VIDEO_SECONDS}`,
        );
      }
      const on = n.on && typeof n.on === "object" && !Array.isArray(n.on) ? (n.on as Record<string, unknown>) : null;
      if (on && on.progress !== undefined) quietActions(ctx, on.progress, pathOf(pathOf(path, "on"), "progress"));
      return;
    }
  }
}

// ── Forms ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const FORM_FIELD_KEYS = new Set(["field", "label", "placeholder", "multiline", "required"]);
const LOCAL_FIELD_KEYS = new Set(["key", "type", "label", "placeholder", "multiline", "required", "options", "value"]);

function formInfo(ctx: Ctx, n: NodeSpec): FormInfo {
  const table = typeof n.table === "string" && Object.hasOwn(ctx.schema.tables, n.table) ? n.table : null;
  const fields = new Set<string>();
  if (Array.isArray(n.fields)) {
    for (const f of n.fields) {
      const name = typeof f === "string" ? f : f && typeof f === "object" ? (f as { field?: unknown }).field : null;
      if (typeof name === "string") fields.add(name);
    }
  }
  return { table, fields };
}

/**
 * No sign-in inside an extension, ever (ADR 0276 §3A.1): a form's field named or labeled like a password, a secret, a
 * token or a key is refused. A tripwire, not the guard: what a screen collects can never reach a credential, which only
 * the app's own settings save.
 *
 * Whole words only, so a passport, a "Passo a passo" (step by step), a "Secretaria" or a "Bypass reason" is a field
 * like any other: the text is cut into words (an identifier at its case changes, `_`, `-` and digits too), folded, and
 * looked up in a short list of the words that only ever name a credential. A password is named in each language the
 * app speaks, and so is an API key; a key counts only as one that opens an account, so a bare "Key result" or a
 * "Chave Pix" (an address to pay to, not a secret) is a field like any other.
 */
const SIGN_IN_WORDS = [
  // A password.
  "passwords?",
  "passwd",
  "passcodes?",
  "passphrases?",
  "senhas?",
  "contrasenas?",
  "mots? de passe",
  "passwort(?:er)?",
  "kennwort(?:er)?",
  "wachtwoord(?:en)?",
  "sifre(?:si)?",
  "kata sandi",
  "has[lł][oa]",
  "парол[ьяи]",
  // A secret, a token, a credential.
  "secrets?",
  "tokens?",
  "credentials?",
  "credencia(?:l|is|les)",
  // A key that opens an account (and one next to "API", below).
  "(?:access|private|secret) ?keys?",
  "chaves? (?:secretas?|privadas?)",
];
/** The word for a key, found next to "API" ("API key", "chave de API", "clé d'API", "API-Schlüssel"). */
const KEY_WORDS = [
  "keys?",
  "chaves?",
  "claves?",
  "cles?",
  "schlussel",
  "chiavi",
  "chiave",
  "sleutels?",
  "anahtar[ıi]?",
  "kunci",
  "klucze?",
  "ключи?",
  "キー",
  "키",
];
/** The same words in scripts written without spaces, found anywhere in the text: a password, an API key, a secret key. */
const SIGN_IN_RUNS = ["パスワード", "패스워드", "비밀번호", "密码", "密钥"];

/** Built on first use: only reading a package checks its fields, not the screens that load this file. */
let signInPattern: RegExp | undefined;

function signInWords(): RegExp {
  const key = `(?:${KEY_WORDS.join("|")})`;
  // A short word may stand between the key and "API", as in "chave de API".
  const api = [`api ?${key}`, `${key} (?:\\p{L}{1,4} )?api`];
  return new RegExp(`(?:^| )(?:${[...SIGN_IN_WORDS, ...api].join("|")})(?= |$)`, "u");
}

const composed = (s: string) => (typeof s.normalize === "function" ? s.normalize("NFC") : s);

function namesSignIn(text: string): boolean {
  // "apiKey" and "APIKey" are two words each, as "api_key" is.
  const spaced = text.replace(/([\p{Ll}\p{Nd}])(\p{Lu})/gu, "$1 $2").replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2");
  // Composed again after folding: a Korean syllable comes apart in it, and "키" has to be one letter to be found.
  const words = composed(foldText(spaced))
    .split(/[^\p{L}]+/u)
    .filter(Boolean)
    .join(" ");
  signInPattern ??= signInWords();
  return signInPattern.test(words) || SIGN_IN_RUNS.some((run) => composed(text).includes(run));
}

/** A fixed text that names a credential; a formula is read only when it runs, so never here. */
const namesSignInText = (v: unknown) => typeof v === "string" && !isFormula(v) && namesSignIn(literalText(v));

const SIGN_IN_REFUSED = "a screen never asks for a password or a key: the app does, in the extension's settings";

function signInTripwire(ctx: Ctx, e: Record<string, unknown>, path: string, keys = ["key", "label", "placeholder"]) {
  for (const k of keys) {
    if (namesSignInText(e[k])) ctx.issues.add(ctx.file, pathOf(path, k), "ato.bad_value", SIGN_IN_REFUSED);
  }
}

/**
 * The answer's values are fields the person edits in the dialog before applying them (ADR 0275 §13): a field like a
 * form's, so the same tripwire (ADR 0276 §3A.1). A value refused by its name, or by the table field it is typed like
 * (`"accounts.apiKey"`: the field's name, or its label in the schema, which the dialog shows); a value of the answer's
 * own by its name or its label.
 */
function answerSignIn(ctx: Ctx, raw: unknown, path: string) {
  const fieldRefused = (ref: string) => {
    const [t = "", f = ""] = ref.split(".", 2);
    const table = Object.hasOwn(ctx.schema.tables, t) ? ctx.schema.tables[t] : undefined;
    const own = table && Object.hasOwn(table.fields, f) ? table.fields[f] : undefined;
    return namesSignInText(f) || namesSignInText(own?.label);
  };
  if (typeof raw === "string") {
    if (raw !== "text" && fieldRefused(raw)) ctx.issues.add(ctx.file, path, "ato.bad_value", SIGN_IN_REFUSED);
    return;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const p = pathOf(path, k);
    if (namesSignInText(k) || (typeof v === "string" && fieldRefused(v))) {
      ctx.issues.add(ctx.file, p, "ato.bad_value", SIGN_IN_REFUSED);
    }
    if (v && typeof v === "object" && !Array.isArray(v))
      signInTripwire(ctx, v as Record<string, unknown>, p, ["label"]);
  }
}

function formFields(ctx: Ctx, n: NodeSpec, v: unknown, roots: Roots, path: string) {
  if (!Array.isArray(v) || v.length === 0 || v.length > LIMITS.fieldsPerTable) {
    ctx.issues.add(ctx.file, path, "ato.bad_fields", "a form needs a list of fields");
    return;
  }
  const table = typeof n.table === "string" ? ctx.schema.tables[n.table] : undefined;
  const seen = new Set<string>();
  v.forEach((entry, i) => {
    const p = pathOf(path, i);
    const name = typeof entry === "string" ? entry : (entry as { field?: unknown; key?: unknown } | null)?.field;
    if (typeof entry === "string" || (entry && typeof entry === "object" && "field" in entry)) {
      if (!table) {
        ctx.issues.add(ctx.file, pathOf(path, i), "ato.required", "fields by name need the form's table");
        return;
      }
      fieldName(ctx, table, name, typeof entry === "string" ? p : pathOf(p, "field"), undefined, false);
      // A table's field drawn in a form is a field too: its name, and its label when the form gives none.
      const own = typeof name === "string" && Object.hasOwn(table.fields, name) ? table.fields[name] : undefined;
      if (typeof entry === "string") signInTripwire(ctx, { field: name, label: own?.label }, p, ["field", "label"]);
      else
        signInTripwire(ctx, { field: name, label: (entry as { label?: unknown }).label ?? own?.label }, p, [
          "field",
          "label",
        ]);
      if (typeof entry === "object") {
        const e = entry as Record<string, unknown>;
        for (const k of Object.keys(e)) {
          if (!FORM_FIELD_KEYS.has(k)) ctx.issues.add(ctx.file, pathOf(p, k), "ato.unknown_key", `unknown key "${k}"`);
        }
        text(ctx, e.label, roots, pathOf(p, "label"));
        text(ctx, e.placeholder, roots, pathOf(p, "placeholder"));
        bool(ctx, e.multiline, roots, pathOf(p, "multiline"));
        bool(ctx, e.required, roots, pathOf(p, "required"));
        signInTripwire(ctx, e, p, ["placeholder"]);
      }
      if (typeof name === "string") {
        if (seen.has(name)) ctx.issues.add(ctx.file, p, "ato.duplicate", `field "${name}" repeats`);
        seen.add(name);
      }
      return;
    }
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      ctx.issues.add(ctx.file, p, "ato.bad_field", "a form field is a field name or an object");
      return;
    }
    const e = entry as Record<string, unknown>;
    for (const k of Object.keys(e)) {
      if (!LOCAL_FIELD_KEYS.has(k)) ctx.issues.add(ctx.file, pathOf(p, k), "ato.unknown_key", `unknown key "${k}"`);
    }
    if (!isKey(e.key)) {
      ctx.issues.add(ctx.file, pathOf(p, "key"), "ato.bad_name", "a form's own field needs a key");
      return;
    }
    signInTripwire(ctx, e, p);
    if (table && Object.hasOwn(table.fields, e.key)) {
      ctx.issues.add(ctx.file, pathOf(p, "key"), "ato.duplicate", `"${e.key}" is a field of the table: use field`);
    }
    if (seen.has(e.key)) ctx.issues.add(ctx.file, p, "ato.duplicate", `field "${e.key}" repeats`);
    seen.add(e.key);
    if (!FORM_LOCAL_TYPES.includes(e.type as FieldType)) {
      ctx.issues.add(ctx.file, pathOf(p, "type"), "ato.bad_type", `type must be one of ${FORM_LOCAL_TYPES.join(", ")}`);
    }
    text(ctx, e.label, roots, pathOf(p, "label"), true);
    text(ctx, e.placeholder, roots, pathOf(p, "placeholder"));
    bool(ctx, e.multiline, roots, pathOf(p, "multiline"));
    bool(ctx, e.required, roots, pathOf(p, "required"));
    value(ctx, e.value, roots, pathOf(p, "value"));
    if (e.type === "choice") {
      if (!Array.isArray(e.options) || e.options.length === 0) {
        ctx.issues.add(ctx.file, pathOf(p, "options"), "ato.bad_options", "a choice needs options [{ value, label }]");
      } else {
        e.options.forEach((o, j) => {
          const op = pathOf(pathOf(p, "options"), j);
          if (!o || typeof o !== "object") {
            ctx.issues.add(ctx.file, op, "ato.bad_option", "an option is { value, label }");
            return;
          }
          text(ctx, (o as { label?: unknown }).label, roots, pathOf(op, "label"), true);
        });
      }
    }
  });
}

// ── Actions ───────────────────────────────────────────────────────────────────────────────────────────────────────

function addOp(ctx: Ctx, table: string, op: "insert" | "update" | "delete", fields: Iterable<string>) {
  const key = `${table}.${op}`;
  const set = ctx.info.ops.get(key) ?? new Set<string>();
  for (const f of fields) set.add(f);
  ctx.info.ops.set(key, set);
}

/**
 * What any action may carry to ask the person first: `confirm` (the question), and with it `confirmText` (one
 * sentence under it, what will happen), `confirmLabel` (the confirm button's words) and `confirmTone` (`danger` or
 * `neutral`; a delete is `danger` unless it says otherwise). The three need the question (ADR 0275 §4).
 */
export const CONFIRM_KEYS: readonly string[] = ["confirm", "confirmText", "confirmLabel", "confirmTone"];
export const CONFIRM_TONES = ["danger", "neutral"] as const;

function confirmOf(ctx: Ctx, a: Record<string, unknown>, roots: Roots, path: string) {
  text(ctx, a.confirm, roots, pathOf(path, "confirm"));
  for (const k of ["confirmText", "confirmLabel", "confirmTone"]) {
    if (a[k] !== undefined && a.confirm === undefined) {
      ctx.issues.add(ctx.file, pathOf(path, k), "ato.bad_action", `${k} goes with confirm (the question)`);
    }
  }
  text(ctx, a.confirmText, roots, pathOf(path, "confirmText"));
  text(ctx, a.confirmLabel, roots, pathOf(path, "confirmLabel"));
  if (a.confirmTone !== undefined && !(CONFIRM_TONES as readonly unknown[]).includes(a.confirmTone)) {
    ctx.issues.add(ctx.file, pathOf(path, "confirmTone"), "ato.bad_value", "confirmTone is danger or neutral");
  }
}

function actionsOf(ctx: Ctx, raw: unknown, roots: Roots, path: string, form?: FormInfo) {
  const list = Array.isArray(raw) ? raw : [raw];
  if (list.length === 0) ctx.issues.add(ctx.file, path, "ato.bad_action", "an empty list of actions");
  if (list.length > MAX_ACTIONS) ctx.issues.add(ctx.file, path, "ato.too_many", `at most ${MAX_ACTIONS} actions`);
  let r = roots;
  list.forEach((a, i) => {
    const p = Array.isArray(raw) ? pathOf(path, i) : path;
    const verb = action(ctx, a, r, p, form);
    if (verb === "data.insert" || verb === "data.update" || verb === "call") r = plus(r, "result");
  });
}

/** The events a person starts by pressing: a button, a menu item, a row, a card, a form's or a box's send. */
const PRESSES = new Set(["press", "submit"]);

/**
 * `agent.run` (ADR 0275): an agent works on the request in place and answers in a dialog; `apply` runs with
 * `answer` in scope only when the person applies it. It starts only on a person's press.
 */
function agentRun(ctx: Ctx, a: Record<string, unknown>, roots: Roots, path: string, form?: FormInfo) {
  const at = pathOf(path, "agent.run");
  const request = a["agent.run"];
  if (!PRESSES.has(ctx.event ?? "")) {
    ctx.issues.add(ctx.file, at, "ato.bad_action", "agent.run starts on a person's press");
  }
  text(ctx, request, roots, at, true);
  if (typeof request === "string" && !isFormula(request) && literalText(request).trim() === "") {
    ctx.issues.add(ctx.file, at, "ato.required", "agent.run says what the agent should do");
  }
  if (a.agent !== undefined) value(ctx, a.agent, roots, pathOf(path, "agent"));
  // The record the agent works on; a content table too, since the agent only reads it.
  if (a.table !== undefined) {
    tableOf(ctx, a.table, pathOf(path, "table"), true);
    value(ctx, a.id, roots, pathOf(path, "id"), true);
  } else if (a.id !== undefined) {
    ctx.issues.add(ctx.file, pathOf(path, "id"), "ato.bad_action", "id goes with table: the record the agent works on");
  }
  const shape = returnsOf(ctx, a.returns ?? "text", pathOf(path, "returns"));
  if (a.apply !== undefined) {
    const outer = ctx.apply;
    ctx.apply = { shape };
    actionsOf(ctx, a.apply, plus(roots, "answer"), pathOf(path, "apply"), form);
    ctx.apply = outer;
  } else if (a.applyLabel !== undefined) {
    ctx.issues.add(ctx.file, pathOf(path, "applyLabel"), "ato.bad_action", "applyLabel goes with apply");
  }
  text(ctx, a.applyLabel, roots, pathOf(path, "applyLabel"));
}

/** An answer's shape (`returns`), each problem as `ato.bad_returns` under its path. */
function returnsOf(ctx: Ctx, raw: unknown, path: string): AnswerShape | null {
  const shape = resolveReturns(raw, ctx.schema.tables, (p, message) => {
    ctx.issues.add(ctx.file, p ? pathOf(path, p) : path, "ato.bad_returns", message);
  });
  // A value of the answer's own labeled by key: a text of the default language, as any other.
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, own] of Object.entries(raw as Record<string, unknown>)) {
      const label = own && typeof own === "object" ? (own as { label?: unknown }).label : undefined;
      if (isMessage(label)) messageKey(ctx, label, pathOf(pathOf(path, k), "label"));
    }
  }
  answerSignIn(ctx, raw, path);
  return shape;
}

const QUIET_ACTIONS = "progress only saves records: data.insert, data.update and if, never confirm";

/**
 * A video's `progress` (ADR 0275 §11) runs while the person watches and after the screen closes: it only saves
 * records, and never stops to ask.
 */
function quietActions(ctx: Ctx, raw: unknown, path: string) {
  const list = Array.isArray(raw) ? raw : [raw];
  list.forEach((a, i) => {
    const p = Array.isArray(raw) ? pathOf(path, i) : path;
    const verb = verbOf(a);
    if (!verb) return;
    const o = a as Record<string, unknown>;
    if (o.confirm !== undefined || (verb !== "data.insert" && verb !== "data.update" && verb !== "if")) {
      ctx.issues.add(ctx.file, p, "ato.bad_action", QUIET_ACTIONS);
      return;
    }
    if (verb === "if") {
      if (o.then !== undefined) quietActions(ctx, o.then, pathOf(p, "then"));
      if (o.else !== undefined) quietActions(ctx, o.else, pathOf(p, "else"));
      return;
    }
    const table = o[verb];
    if (typeof table === "string") ctx.info.quiet.add(`${table}.${verb.slice(5)}`);
  });
}

function action(ctx: Ctx, raw: unknown, roots: Roots, path: string, form?: FormInfo): ActionVerb | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    ctx.issues.add(ctx.file, path, "ato.bad_action", "an action is an object");
    return null;
  }
  const a = raw as Record<string, unknown>;
  const verb = verbOf(a);
  if (!verb) {
    ctx.issues.add(ctx.file, path, "ato.bad_action", `an action has exactly one of: ${ACTION_VERBS.join(", ")}`);
    return null;
  }
  for (const k of Object.keys(a)) {
    if (k === verb || CONFIRM_KEYS.includes(k) || ACTION_OPTIONS[verb].includes(k)) continue;
    ctx.issues.add(ctx.file, pathOf(path, k), "ato.unknown_key", `${verb} takes no "${k}"`);
  }
  confirmOf(ctx, a, roots, path);
  const at = pathOf(path, verb);
  const v = a[verb];
  if (ctx.apply) {
    // Applying is the person's yes to what the dialog shows: nothing in it may ask again (ADR 0275).
    if (!APPLY_VERBS.includes(verb)) {
      ctx.issues.add(ctx.file, at, "ato.bad_apply", `apply runs only ${APPLY_VERBS.join(", ")}: never ${verb}`);
      return verb;
    }
    for (const k of CONFIRM_KEYS) {
      if (a[k] !== undefined) {
        ctx.issues.add(ctx.file, pathOf(path, k), "ato.bad_apply", "apply never asks again: applying is the yes");
      }
    }
  }
  switch (verb) {
    case "set": {
      if (!v || typeof v !== "object" || Array.isArray(v) || Object.keys(v).length === 0) {
        ctx.issues.add(ctx.file, at, "ato.bad_action", "set is an object of state key → value");
        break;
      }
      for (const [k, x] of Object.entries(v)) {
        if (!ctx.state.has(k)) ctx.issues.add(ctx.file, pathOf(at, k), "ato.unknown_state", `no state key "${k}"`);
        value(ctx, x, roots, pathOf(at, k));
      }
      break;
    }
    case "open": {
      const params = typeof v === "string" ? ctx.views.get(v) : undefined;
      if (!params) {
        ctx.issues.add(ctx.file, at, "ato.unknown_view", `no view "${String(v)}"`);
      } else {
        ctx.info.opens.add(v as string);
      }
      if (a.params !== undefined) {
        if (!a.params || typeof a.params !== "object" || Array.isArray(a.params)) {
          ctx.issues.add(ctx.file, pathOf(path, "params"), "ato.bad_value", "params is an object of name → value");
        } else {
          for (const [k, x] of Object.entries(a.params)) {
            const where = pathOf(pathOf(path, "params"), k);
            if (params && !params.includes(k)) ctx.issues.add(ctx.file, where, "ato.unknown_param", `no param "${k}"`);
            // A view opens with plain values (ADR 0275 §4): a formula is checked when it runs, a literal here.
            if (x !== null && typeof x === "object") {
              ctx.issues.add(
                ctx.file,
                where,
                "ato.bad_value",
                "a param is text, a number, true/false, null or a formula",
              );
            } else value(ctx, x, roots, where);
          }
        }
      }
      if (a.as !== undefined && !(PRESENTATIONS as readonly string[]).includes(a.as as string)) {
        ctx.issues.add(ctx.file, pathOf(path, "as"), "ato.bad_value", `as is one of ${PRESENTATIONS.join(", ")}`);
      }
      break;
    }
    case "close":
    case "refresh":
      if (verb === "refresh" && Array.isArray(v)) break;
      if (v !== true) ctx.issues.add(ctx.file, at, "ato.bad_value", `${verb} takes true`);
      break;
    case "toast":
      text(ctx, v, roots, at, true);
      if (a.tone !== undefined && !["neutral", "success", "danger"].includes(a.tone as string)) {
        ctx.issues.add(ctx.file, pathOf(path, "tone"), "ato.bad_value", "tone is neutral, success or danger");
      }
      break;
    case "data.insert":
    case "data.update":
    case "data.delete": {
      const found = tableOf(ctx, v, at, true);
      // Content comes with the package and nothing writes it (ADR 0275 §12), so it never reaches `Bundle.ops`.
      if (found?.content === true) {
        ctx.issues.add(
          ctx.file,
          at,
          "ato.content_read_only",
          `"${String(v)}" is content that comes with the package: nothing writes it`,
        );
      }
      const table = found?.content === true ? undefined : found;
      const op = verb.slice(5) as "insert" | "update" | "delete";
      if (ctx.apply && ctx.sensitive.has(`${String(v)}.${op}`)) {
        ctx.issues.add(
          ctx.file,
          at,
          "ato.bad_apply",
          `"${String(v)}.${op}" is sensitive, so it asks the person first: it can't be in apply`,
        );
      }
      if (op !== "insert") value(ctx, a.id, roots, pathOf(path, "id"), true);
      if (op === "delete") {
        if (table) addOp(ctx, v as string, "delete", []);
        break;
      }
      const values = a.values;
      if (values === undefined) {
        ctx.issues.add(ctx.file, pathOf(path, "values"), "ato.required", `${verb} needs values`);
        break;
      }
      if (typeof values === "string") {
        if (values !== "=form") {
          ctx.issues.add(ctx.file, pathOf(path, "values"), "ato.bad_value", 'values is an object, or "=form"');
        } else if (!form || form.table !== v) {
          ctx.issues.add(
            ctx.file,
            pathOf(path, "values"),
            "ato.bad_value",
            '"=form" works in the submit of a form of the same table',
          );
        } else if (table) {
          addOp(ctx, v as string, op, form.fields);
        }
        break;
      }
      if (!values || typeof values !== "object" || Array.isArray(values)) {
        ctx.issues.add(ctx.file, pathOf(path, "values"), "ato.bad_value", "values is an object of field → value");
        break;
      }
      for (const [k, x] of Object.entries(values)) {
        const p = pathOf(pathOf(path, "values"), k);
        const field = table && Object.hasOwn(table.fields, k) ? table.fields[k] : undefined;
        if (table && !field) {
          ctx.issues.add(ctx.file, p, isSystemField(k) ? "ato.read_only" : "ato.unknown_field", `no field "${k}"`);
          continue;
        }
        if (isFormula(x)) formula(ctx, x, roots, p);
        else if (field) {
          const checked = checkValue(field, x);
          if (!checked.ok) ctx.issues.add(ctx.file, p, checked.code, checked.message);
        }
      }
      if (table)
        addOp(
          ctx,
          v as string,
          op,
          Object.keys(values).filter((k) => Object.hasOwn(table.fields, k)),
        );
      break;
    }
    case "ask":
      text(ctx, v, roots, at, true);
      value(ctx, a.agent, roots, pathOf(path, "agent"));
      break;
    case "agent.run":
      agentRun(ctx, a, roots, path, form);
      break;
    case "link":
      if (typeof v === "string" && !isFormula(v) && !safeUrl(v)) {
        ctx.issues.add(ctx.file, at, "ato.bad_url", "link opens an http or https address");
      }
      value(ctx, v, roots, at, true);
      break;
    case "copy":
      text(ctx, v, roots, at, true);
      break;
    case "call": {
      const found = declaredCall(ctx, v, at);
      if (!found) break;
      ctx.info.calls.add(v as string);
      if (found.call.sensitive) {
        for (const k of CONFIRM_KEYS) {
          if (a[k] !== undefined) {
            ctx.issues.add(
              ctx.file,
              pathOf(path, k),
              "ato.bad_value",
              "the app confirms a sensitive call in its own words",
            );
          }
        }
      }
      callParams(ctx, found, a.params, roots, pathOf(path, "params"));
      if (a.failed !== undefined) actionsOf(ctx, a.failed, plus(roots, "failure"), pathOf(path, "failed"), form);
      break;
    }
    case "if":
      if (!isFormula(v)) ctx.issues.add(ctx.file, at, "ato.bad_value", "if takes a formula");
      else formula(ctx, v, roots, at);
      if (a.then === undefined) ctx.issues.add(ctx.file, pathOf(path, "then"), "ato.required", "if needs then");
      else actionsOf(ctx, a.then, roots, pathOf(path, "then"), form);
      if (a.else !== undefined) actionsOf(ctx, a.else, roots, pathOf(path, "else"), form);
      break;
  }
  return verb;
}

// ── Queries ───────────────────────────────────────────────────────────────────────────────────────────────────────

const QUERY_KEYS = new Set(["from", "id", "where", "search", "order", "desc", "limit", "count", "sum"]);

const CALL_QUERY_KEYS = new Set(["from", "params", "when", "each"]);

/** `<connection>.<call>` of the package, or null with the issue. */
function declaredCall(ctx: Ctx, from: unknown, path: string) {
  if (typeof from !== "string" || !from.includes(".")) {
    ctx.issues.add(ctx.file, path, "ato.unknown_call", "a call is named <service>.<call>");
    return null;
  }
  const [name = "", callName = ""] = from.split(".", 2);
  const connection = Object.hasOwn(ctx.connections, name) ? ctx.connections[name] : undefined;
  if (!connection) {
    ctx.issues.add(ctx.file, path, "ato.unknown_connection", `no service "${name}" in connections.json`);
    return null;
  }
  const call = Object.hasOwn(connection.calls, callName) ? connection.calls[callName] : undefined;
  if (!call) {
    ctx.issues.add(ctx.file, path, "ato.unknown_call", `the service "${name}" has no call "${callName}"`);
    return null;
  }
  return { name, connection, call };
}

/** A call's params as a view gives them: declared, each literal valid for it, and every required one given. */
function callParams(
  ctx: Ctx,
  found: NonNullable<ReturnType<typeof declaredCall>>,
  raw: unknown,
  roots: Roots,
  path: string,
) {
  if (raw !== undefined && (!raw || typeof raw !== "object" || Array.isArray(raw))) {
    ctx.issues.add(ctx.file, path, "ato.bad_value", "params is an object of param → value");
    return;
  }
  const given = (raw ?? {}) as Record<string, unknown>;
  for (const [k, x] of Object.entries(given)) {
    const p = pathOf(path, k);
    const spec = Object.hasOwn(found.call.params, k) ? found.call.params[k] : undefined;
    if (!spec) {
      ctx.issues.add(ctx.file, p, "ato.unknown_param", `the call takes no param "${k}"`);
      continue;
    }
    if (isFormula(x)) formula(ctx, x, roots, p);
    else if (x !== null && x !== "") {
      const checked = paramValue(k, spec, x);
      if (!checked.ok) ctx.issues.add(ctx.file, p, "ato.bad_value", checked.why);
    }
  }
  for (const [k, spec] of Object.entries(found.call.params)) {
    if (spec.required && !Object.hasOwn(given, k)) {
      ctx.issues.add(ctx.file, pathOf(path, k), "ato.required", `the call needs "${k}"`);
    }
  }
}

/** A read of one of the package's calls (ADR 0276 §4.1). */
function callQuery(ctx: Ctx, q: Record<string, unknown>, path: string): QuerySpec | null {
  for (const k of Object.keys(q)) {
    if (!CALL_QUERY_KEYS.has(k)) {
      ctx.issues.add(ctx.file, pathOf(path, k), "ato.unknown_key", "a call query takes from, params, when and each");
    }
  }
  const found = declaredCall(ctx, q.from, pathOf(path, "from"));
  if (!found) return null;
  if (found.call.method !== "GET") {
    ctx.issues.add(ctx.file, pathOf(path, "from"), "ato.bad_query", "a query reads; run a write with the call action");
    return null;
  }
  ctx.info.calls.add(q.from as string);
  let roots: Roots = QUERY_ROOTS;
  if (q.each !== undefined) {
    const source = typeof q.each === "string" ? (ctx.rawData?.[q.each] as Record<string, unknown> | undefined) : null;
    if (!source || typeof source !== "object" || source.each !== undefined || q.each === ctx.currentQuery) {
      ctx.issues.add(
        ctx.file,
        pathOf(path, "each"),
        "ato.bad_each",
        "each reads a table query or a call query of this view, one level deep",
      );
    }
    // The item is `item`, as in a list's rows: `it` is a list function's own (`count(data.runs, it.done)`).
    roots = plus(QUERY_ROOTS, "item");
  }
  callParams(ctx, found, q.params, roots, pathOf(path, "params"));
  if (q.when !== undefined) {
    if (!isFormula(q.when) && typeof q.when !== "boolean") {
      ctx.issues.add(ctx.file, pathOf(path, "when"), "ato.bad_value", "when is a formula");
    } else if (isFormula(q.when)) formula(ctx, q.when, QUERY_ROOTS, pathOf(path, "when"));
  }
  return q as unknown as CallQuerySpec;
}

function query(ctx: Ctx, raw: unknown, path: string): QuerySpec | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    ctx.issues.add(ctx.file, path, "ato.bad_query", "a query is an object with from");
    return null;
  }
  const q = raw as Record<string, unknown>;
  if (typeof q.from === "string" && q.from.includes(".")) return callQuery(ctx, q, path);
  for (const k of Object.keys(q)) {
    if (!QUERY_KEYS.has(k)) ctx.issues.add(ctx.file, pathOf(path, k), "ato.unknown_key", `unknown key "${k}"`);
  }
  const table = tableOf(ctx, q.from, pathOf(path, "from"), true);
  const one = q.id !== undefined;
  if (one) {
    value(ctx, q.id, QUERY_ROOTS, pathOf(path, "id"));
    for (const k of ["where", "search", "order", "desc", "limit", "count", "sum"]) {
      if (q[k] !== undefined) ctx.issues.add(ctx.file, pathOf(path, k), "ato.bad_query", `a query by id takes no ${k}`);
    }
  }
  if (q.where !== undefined) {
    if (!q.where || typeof q.where !== "object" || Array.isArray(q.where)) {
      ctx.issues.add(ctx.file, pathOf(path, "where"), "ato.bad_query", "where is an object of field → condition");
    } else {
      for (const [f, cond] of Object.entries(q.where)) {
        const p = pathOf(pathOf(path, "where"), f);
        fieldName(ctx, table, f, p);
        if (cond && typeof cond === "object" && !Array.isArray(cond)) {
          const ops = Object.keys(cond);
          if (ops.length === 0) ctx.issues.add(ctx.file, p, "ato.bad_query", "a condition needs an operator");
          for (const op of ops) {
            if (!(WHERE_OPS as readonly string[]).includes(op)) {
              ctx.issues.add(ctx.file, pathOf(p, op), "ato.bad_query", `operator is one of ${WHERE_OPS.join(", ")}`);
            }
            value(ctx, (cond as Record<string, unknown>)[op], QUERY_ROOTS, pathOf(p, op));
          }
        } else {
          value(ctx, cond, QUERY_ROOTS, p);
        }
      }
    }
  }
  if (q.search !== undefined) value(ctx, q.search, QUERY_ROOTS, pathOf(path, "search"));
  if (q.order !== undefined) fieldName(ctx, table, q.order, pathOf(path, "order"));
  bool(ctx, q.desc, QUERY_ROOTS, pathOf(path, "desc"));
  if (q.limit !== undefined) {
    if (typeof q.limit !== "number" || !Number.isInteger(q.limit) || q.limit < 1 || q.limit > LIMITS.queryRows) {
      ctx.issues.add(ctx.file, pathOf(path, "limit"), "ato.bad_query", `limit is 1 to ${LIMITS.queryRows}`);
    }
  }
  if (q.count !== undefined && q.count !== true) {
    ctx.issues.add(ctx.file, pathOf(path, "count"), "ato.bad_query", "count takes true");
  }
  if (q.sum !== undefined) fieldName(ctx, table, q.sum, pathOf(path, "sum"), ["number", "money"]);
  if (q.count !== undefined && q.sum !== undefined) {
    ctx.issues.add(ctx.file, path, "ato.bad_query", "a query counts or sums, not both");
  }
  return q as unknown as TableQuerySpec;
}

// ── The view ──────────────────────────────────────────────────────────────────────────────────────────────────────

const VIEW_KEYS = new Set(["ato", "title", "presentation", "params", "state", "data", "root"]);

export interface ViewCheckInput {
  name: string;
  raw: unknown;
  schema: DataSchema;
  views: ReadonlyMap<string, readonly string[]>;
  messages: ReadonlySet<string> | null;
  issues: IssueList;
  /** The package's outside services (ADR 0276); none when it declares none. */
  connections?: Connections;
  /** The manifest's sensitive operations (`deals.delete`): never inside an `agent.run`'s `apply`. */
  sensitive?: readonly string[];
}

/** The params a view declares (read before the views are checked, so `open` can check what it passes). */
export function paramsOf(raw: unknown): string[] {
  const p = raw && typeof raw === "object" ? (raw as { params?: unknown }).params : undefined;
  return Array.isArray(p) ? p.filter((x): x is string => isKey(x)) : [];
}

export function checkView(input: ViewCheckInput): { view: ViewSpec; info: ViewInfo } | null {
  const file = `views/${input.name}.json`;
  const ctx: Ctx = {
    file,
    issues: input.issues,
    schema: input.schema,
    views: input.views,
    messages: input.messages,
    state: new Set(),
    nodes: 0,
    info: { ops: new Map(), opens: new Set(), quiet: new Set(), videoTexts: [], calls: new Set(), handled: new Set() },
    connections: input.connections ?? {},
    queries: new Set(),
    callQueries: new Map(),
    sensitive: new Set(input.sensitive ?? []),
  };
  if (!isName(input.name)) {
    input.issues.add(file, "", "ato.bad_name", "a view's file name is lowercase letters, digits and dashes");
  }
  const raw = input.raw;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    input.issues.add(file, "", "ato.bad_view", "a view is an object");
    return null;
  }
  const v = raw as Record<string, unknown>;
  for (const k of Object.keys(v)) {
    if (!VIEW_KEYS.has(k)) input.issues.add(file, k, "ato.unknown_key", `unknown key "${k}"`);
  }
  if (!isSupportedVersion(v.ato)) {
    input.issues.add(file, "ato", "ato.version", `"ato" names a version this platform reads (${String(v.ato)})`);
  }
  if (v.presentation !== undefined && !(PRESENTATIONS as readonly string[]).includes(v.presentation as string)) {
    input.issues.add(file, "presentation", "ato.bad_value", `presentation is one of ${PRESENTATIONS.join(", ")}`);
  }
  if (v.params !== undefined) {
    if (!Array.isArray(v.params) || v.params.length > 10 || v.params.some((p) => !isKey(p))) {
      input.issues.add(file, "params", "ato.bad_params", "params is a list of up to 10 names");
    }
  }
  const params = paramsOf(v);
  const stateRoots = new Set(["params", "user"]);
  if (v.state !== undefined) {
    if (!v.state || typeof v.state !== "object" || Array.isArray(v.state)) {
      input.issues.add(file, "state", "ato.bad_state", "state is an object of key → first value");
    } else {
      const keys = Object.keys(v.state);
      if (keys.length > 40) input.issues.add(file, "state", "ato.too_many", "at most 40 state keys");
      for (const k of keys) {
        if (!isKey(k)) input.issues.add(file, pathOf("state", k), "ato.bad_name", `bad state key "${k}"`);
        else (ctx.state as Set<string>).add(k);
        value(ctx, (v.state as Record<string, unknown>)[k], stateRoots, pathOf("state", k));
      }
    }
  }
  const data: Record<string, QuerySpec> = {};
  if (v.data !== undefined) {
    if (!v.data || typeof v.data !== "object" || Array.isArray(v.data)) {
      input.issues.add(file, "data", "ato.bad_data", "data is an object of name → query");
    } else {
      const names = Object.keys(v.data);
      if (names.length > 12) input.issues.add(file, "data", "ato.too_many", "at most 12 queries in a view");
      // Every name first: `each` and `problem()` may name a query written after them.
      const rawData = v.data as Record<string, unknown>;
      ctx.rawData = rawData;
      for (const name of names) {
        if (!isKey(name)) continue;
        (ctx.queries as Set<string>).add(name);
        const from = (rawData[name] as { from?: unknown } | null)?.from;
        if (typeof from === "string" && from.includes(".")) {
          (ctx.callQueries as Map<string, string>).set(name, from.split(".", 1)[0] as string);
        }
      }
      for (const name of names) {
        if (!isKey(name)) {
          input.issues.add(file, pathOf("data", name), "ato.bad_name", `bad query name "${name}"`);
          continue;
        }
        ctx.currentQuery = name;
        const q = query(ctx, rawData[name], pathOf("data", name));
        if (q) data[name] = q;
      }
      ctx.currentQuery = undefined;
    }
  }
  const roots = new Set<string>(BASE_ROOTS);
  text(ctx, v.title, roots, "title");
  if (v.root === undefined) input.issues.add(file, "root", "ato.required", "a view needs a root component");
  else node(ctx, v.root, roots, "root");
  // The app names a failed call above the view's own content (ADR 0276 §4.3): only a Page has a place for it.
  if (ctx.callQueries.size > 0 && (v.root as { type?: unknown } | null)?.type !== "Page") {
    input.issues.add(file, "root", "ato.bad_view", "a view that reads an outside service has a Page at its root");
  }
  const view: ViewSpec = {
    ato: String(v.ato),
    ...(v.title !== undefined ? { title: v.title as AtoText } : {}),
    ...(v.presentation !== undefined ? { presentation: v.presentation as Presentation } : {}),
    ...(params.length ? { params } : {}),
    ...(v.state && typeof v.state === "object" ? { state: v.state as Record<string, unknown> } : {}),
    ...(Object.keys(data).length ? { data } : {}),
    root: v.root as NodeSpec,
    ...(ctx.info.handled.size ? { handled: [...ctx.info.handled].sort() } : {}),
  };
  return { view, info: ctx.info };
}
