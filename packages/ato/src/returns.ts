import { isKey } from "./ids";
import { pathOf } from "./issues";
import { LIMITS } from "./limits";
import { checkRecord, type FieldSpec, type FieldType, isSystemField, type TableSpec } from "./schema";
import { type AtoText, isFormula, isMessage, visibleText } from "./text";

/**
 * What an agent working in place on a screen answers (ADR 0275). A screen's `agent.run` names the answer's shape
 * (`returns`): free text, one value typed like a table's field, or a few named values. The agent answers through one
 * tool whose schema comes from the shape (`answerSchema` in `tools.ts`), and what it sends is checked here the way a
 * record write is (`checkAnswer`) before the person sees it. Nothing it answers is written anywhere until the person
 * applies it, as their own write.
 */

/** The field types an answer may take from a table: never a person or an agent, for now. */
export const RETURNABLE_TYPES: readonly FieldType[] = [
  "text",
  "number",
  "money",
  "boolean",
  "date",
  "datetime",
  "choice",
  "email",
  "url",
  "phone",
];

/** An answer's value that isn't a table's field: always text (a draft's subject and its body). */
export interface OwnAnswerField {
  type: "text";
  label: AtoText;
  max?: number;
  multiline?: boolean;
}

/**
 * The shape of an answer: `"text"`, one value typed like a table's field (`"messages.body"`), or up to
 * `LIMITS.answerKeys` named values, each a table's field or a text of its own.
 */
export type ReturnsSpec = "text" | `${string}.${string}` | Record<string, string | OwnAnswerField>;

/** An answer as the dialog holds it: text, one value, or name → value (null where the agent proposes nothing). */
export type AgentAnswer = string | number | boolean | null | Record<string, unknown>;

/** The key of the one field of a `"text"` or `"table.field"` answer. */
export const ANSWER_VALUE = "value";

/** One field of an answer, resolved: its key (`ANSWER_VALUE` for a single one), its type and label, and its source. */
export interface AnswerField {
  key: string;
  field: FieldSpec;
  /** The table's field it is typed like (`tickets.priority`): the dialog shows the record's value beside it. */
  source: { table: string; field: string } | null;
}

/** An answer's shape as a table: `checkAnswer` checks it, the dialog draws it, the tool's schema reads it. */
export interface AnswerShape {
  /** `text`: one long text; `value`: one typed value; `keys`: named values. */
  kind: "text" | "value" | "keys";
  fields: AnswerField[];
  table: TableSpec;
}

/** Where a `returns` is wrong, for the checker (`ato.bad_returns`): a path under `returns` (`""` for itself). */
export type ReturnsReport = (path: string, message: string) => void;

const TABLE_FIELD = /^([a-z][a-z0-9-]{0,39})\.([A-Za-z][A-Za-z0-9_]{0,39})$/;
const OWN_KEYS = new Set(["type", "label", "max", "multiline"]);
const SHAPES = `"text", "table.field", or an object of 1 to ${LIMITS.answerKeys} named values`;

function shapeOf(kind: AnswerShape["kind"], fields: AnswerField[]): AnswerShape {
  return {
    kind,
    fields,
    table: { label: "", item: "", title: "", fields: Object.fromEntries(fields.map((f) => [f.key, f.field])) },
  };
}

/** `"table.field"` as an answer's value: the field's own type, label and options, never required. */
function tableField(
  ref: string,
  tables: Readonly<Record<string, TableSpec>>,
  path: string,
  bad: ReturnsReport,
): Omit<AnswerField, "key"> | null {
  const m = TABLE_FIELD.exec(ref);
  if (!m) {
    bad(path, `expected ${path ? '"table.field" or { "type": "text", "label" }' : SHAPES} (got "${ref}")`);
    return null;
  }
  const [, t = "", f = ""] = m;
  const table = Object.hasOwn(tables, t) ? tables[t] : undefined;
  if (!table) {
    bad(path, `no table "${t}" in data/schema.json`);
    return null;
  }
  const spec = Object.hasOwn(table.fields, f) ? table.fields[f] : undefined;
  if (!spec) {
    bad(path, isSystemField(f) ? `"${f}" is set by the platform, never proposed` : `no field "${f}" in "${t}"`);
    return null;
  }
  if (!RETURNABLE_TYPES.includes(spec.type)) {
    bad(path, `"${ref}" is of type ${spec.type}: an answer is one of ${RETURNABLE_TYPES.join(", ")}`);
    return null;
  }
  // An answer proposes; nothing in it is required, and nothing is filled in for the agent.
  const { required: _required, default: _default, ...field } = spec;
  return { field, source: { table: t, field: f } };
}

/** An answer's label: fixed text or `{ "t": key }` with fixed parameters, never a formula (nothing to read it with). */
function labelProblem(label: unknown): string | null {
  const formula = 'an answer\'s label is fixed text or { "t": key }, never a formula';
  if (typeof label === "string") {
    // isFormula's test, without its type guard (which would leave `label` as never below).
    if (label.startsWith("=")) return formula;
    if (!label.trim()) return "an answer's own value needs a label";
    return label.length > LIMITS.textChars ? `a label has at most ${LIMITS.textChars} characters` : null;
  }
  if (isMessage(label)) {
    return Object.entries(label).some(([k, v]) => k !== "t" && (isFormula(v) || (v !== null && typeof v === "object")))
      ? formula
      : null;
  }
  return "an answer's own value needs a label";
}

/** `{ "type": "text", "label", "max"?, "multiline"? }`: a text of the answer's own. */
function ownField(raw: unknown, path: string, bad: ReturnsReport): FieldSpec | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    bad(path, 'a named value is "table.field" or { "type": "text", "label" }');
    return null;
  }
  const o = raw as Record<string, unknown>;
  let ok = true;
  const no = (p: string, message: string) => {
    ok = false;
    bad(p, message);
  };
  for (const k of Object.keys(o)) {
    if (!OWN_KEYS.has(k)) no(pathOf(path, k), "a value of the answer's own takes type, label, max and multiline");
  }
  if (o.type !== "text")
    no(pathOf(path, "type"), 'a value of the answer\'s own is "text"; other types come from a field');
  const label = labelProblem(o.label);
  if (label) no(pathOf(path, "label"), label);
  if (
    o.max !== undefined &&
    (typeof o.max !== "number" || !Number.isInteger(o.max) || o.max < 1 || o.max > LIMITS.textFieldMaxChars)
  ) {
    no(pathOf(path, "max"), `max is a whole number from 1 to ${LIMITS.textFieldMaxChars}`);
  }
  if (o.multiline !== undefined && typeof o.multiline !== "boolean") {
    no(pathOf(path, "multiline"), "multiline is true or false");
  }
  if (!ok) return null;
  return {
    type: "text",
    label: o.label as AtoText,
    ...(typeof o.max === "number" ? { max: o.max } : {}),
    ...(o.multiline === true ? { multiline: true } : {}),
  };
}

/**
 * A `returns` resolved against the package's tables, or null when it doesn't hold; `report` hears why, path by path
 * (the checker's `ato.bad_returns`). A table's field keeps its own label and options, so the dialog speaks the
 * package's words.
 */
export function resolveReturns(
  raw: unknown,
  tables: Readonly<Record<string, TableSpec>>,
  report?: ReturnsReport,
): AnswerShape | null {
  let ok = true;
  const bad: ReturnsReport = (path, message) => {
    ok = false;
    report?.(path, message);
  };
  if (raw === "text") {
    const field: FieldSpec = { type: "text", label: "", multiline: true, max: LIMITS.answerTextChars };
    return shapeOf("text", [{ key: ANSWER_VALUE, field, source: null }]);
  }
  if (typeof raw === "string") {
    const found = tableField(raw, tables, "", bad);
    return found ? shapeOf("value", [{ key: ANSWER_VALUE, ...found }]) : null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    bad("", `returns is ${SHAPES}`);
    return null;
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length === 0 || entries.length > LIMITS.answerKeys) {
    bad("", `an answer has 1 to ${LIMITS.answerKeys} named values`);
  }
  const fields: AnswerField[] = [];
  for (const [key, v] of entries.slice(0, LIMITS.answerKeys)) {
    if (!isKey(key)) {
      bad(key, `"${key}" isn't a name: a letter, then letters, digits or _`);
      continue;
    }
    if (typeof v === "string") {
      const found = tableField(v, tables, key, bad);
      if (found) fields.push({ key, ...found });
      continue;
    }
    const own = ownField(v, key, bad);
    if (own) fields.push({ key, field: own, source: null });
  }
  return ok ? shapeOf("keys", fields) : null;
}

/** The answer's shape for a screen's `returns`, or null when it doesn't hold (the checker already said why). */
export function answerShape(returns: unknown, tables: Readonly<Record<string, TableSpec>>): AnswerShape | null {
  return resolveReturns(returns, tables);
}

/** What's wrong with an answer, by where in the tool's input: `answer`, `answer.priority`, `failed`, `why`, or `""`. */
export interface AnswerProblem {
  key: string;
  code: string;
  message: string;
}

/** An answer checked: the value (null keys propose nothing), or the agent's words when it couldn't; else why not. */
export type AnswerCheck =
  | { ok: true; answer: AgentAnswer; failed: null; why: string | null }
  | { ok: true; answer: null; failed: string; why: string | null }
  | { ok: false; problems: AnswerProblem[] };

/**
 * The agent's text as the person will see it: without the characters that hide or reorder text (`visibleText`, ADR
 * 0117), since record text the agent read may have steered it, and trimmed.
 */
const shown = (s: string) => visibleText(s).trim();

/** Text the tool takes besides the answer (`failed`, `why`): as shown, empty is none, within its limit. */
function note(raw: unknown, key: string, max: number, problems: AnswerProblem[]): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    problems.push({ key, code: "ato.expected_text", message: "expected text" });
    return null;
  }
  const s = shown(raw);
  if (s.length > max) problems.push({ key, code: "ato.too_long", message: `longer than ${max} characters` });
  return s === "" ? null : s;
}

/** A proposed value as it is checked: text as shown, and blank text no proposal. */
const proposed = (v: unknown) => (typeof v === "string" ? shown(v) || null : v);

const EMPTY: AnswerProblem = { key: "answer", code: "ato.empty_answer", message: "the answer has nothing in it" };

/**
 * Checks what the agent sent (`{ answer, failed?, why? }`, the tool's input) like a record write: types, lengths,
 * choices (`checkRecord(shape.table, …, "update")`, so nothing is required and no default is filled in). Exactly one of
 * `answer` and `failed` (`ato.answer_or_failed`); a missing or null named value is no proposal, but an answer with
 * nothing at all is a problem (`ato.empty_answer`). Text is taken as the person will see it: trimmed, without hidden
 * characters.
 */
export function checkAnswer(shape: AnswerShape, raw: unknown): AnswerCheck {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const problems: AnswerProblem[] = [];
  const why = note(input.why, "why", LIMITS.answerWhyChars, problems);
  const failed = note(input.failed, "failed", LIMITS.answerFailedChars, problems);
  const failing = failed !== null;
  const answering = input.answer !== undefined && proposed(input.answer) !== null;
  if (answering === failing) {
    const message = "give answer, or failed with why you can't: one of the two";
    return { ok: false, problems: [...problems, { key: "", code: "ato.answer_or_failed", message }] };
  }
  if (failed !== null) return problems.length ? { ok: false, problems } : { ok: true, answer: null, failed, why };
  if (shape.kind !== "keys") {
    const checked = checkRecord(shape.table, { [ANSWER_VALUE]: proposed(input.answer) }, "update");
    if (!checked.ok) {
      for (const p of checked.problems) problems.push({ key: "answer", code: p.code, message: p.message });
      return { ok: false, problems };
    }
    const value = checked.values[ANSWER_VALUE];
    if (value === null || value === undefined) problems.push(EMPTY);
    return problems.length ? { ok: false, problems } : { ok: true, answer: value as AgentAnswer, failed: null, why };
  }
  const given = input.answer;
  if (!given || typeof given !== "object" || Array.isArray(given)) {
    const names = shape.fields.map((f) => f.key).join(", ");
    problems.push({ key: "answer", code: "ato.bad_values", message: `answer is an object of name → value: ${names}` });
    return { ok: false, problems };
  }
  // Own properties only, whatever the names: a key like `__proto__` is reported as unknown, never set as a prototype.
  const values = Object.fromEntries(Object.entries(given as Record<string, unknown>).map(([k, v]) => [k, proposed(v)]));
  const checked = checkRecord(shape.table, values, "update");
  if (!checked.ok) {
    for (const p of checked.problems) {
      problems.push({ key: p.field ? `answer.${p.field}` : "answer", code: p.code, message: p.message });
    }
    return { ok: false, problems };
  }
  const answer: Record<string, unknown> = {};
  for (const f of shape.fields) answer[f.key] = checked.values[f.key] ?? null;
  if (Object.values(answer).every((v) => v === null)) problems.push(EMPTY);
  return problems.length ? { ok: false, problems } : { ok: true, answer, failed: null, why };
}
