import { CURRENCY, isKey, isName } from "./ids";
import { type IssueList, pathOf } from "./issues";
import { LIMITS } from "./limits";
import { type AtoText, foldText, isMessage } from "./text";

/**
 * An extension's data (ADR 0275 §6): its own tables in `data/schema.json`, stored by the platform per workspace and
 * read through the same rules by people (its screens) and agents (its tools). A record is a JSON object checked
 * against its table here, on the server, before every write; the apps run the same check to point at a field before
 * sending.
 */

export const FIELD_TYPES = [
  "text",
  "number",
  "money",
  "boolean",
  "date",
  "datetime",
  "choice",
  "person",
  "agent",
  "email",
  "url",
  "phone",
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** How a choice option, a status or a notice is colored: always as text color, never a filled pill. */
export const TONES = ["neutral", "info", "success", "warning", "danger"] as const;
export type Tone = (typeof TONES)[number];

export interface ChoiceOption {
  id: string;
  label: AtoText;
  tone?: Tone;
}

export interface FieldSpec {
  type: FieldType;
  label: AtoText;
  /** What the field holds, for agents and for a form's hint. */
  description?: AtoText;
  required?: boolean;
  default?: unknown;
  /** text: several lines in forms. */
  multiline?: boolean;
  /** text: longest value; number/money: bounds. */
  min?: number;
  max?: number;
  /** money: ISO 4217 code. */
  currency?: string;
  /** choice: the options, in the order screens show them. */
  options?: ChoiceOption[];
}

export interface TableSpec {
  label: AtoText;
  /** One record's name: "Deal". */
  item: AtoText;
  description?: AtoText;
  /** The field that names a record in lists, searches and agents' answers. */
  title: string;
  fields: Record<string, FieldSpec>;
  /** What agents with access may do here; reading and writing by default, deleting only when set. */
  agents?: { read?: boolean; write?: boolean; delete?: boolean };
  /**
   * Its records come with the package (`data/content/<table>.json`) and nobody writes them: not its screens, not the
   * API, not agents (ADR 0275 §12).
   */
  content?: true;
}

export interface DataSchema {
  tables: Record<string, TableSpec>;
}

/** Fields every record has, written only by the platform. */
export const SYSTEM_FIELDS = ["id", "createdAt", "updatedAt", "createdBy", "updatedBy"] as const;
export type SystemField = (typeof SYSTEM_FIELDS)[number];
export const isSystemField = (f: string): f is SystemField => (SYSTEM_FIELDS as readonly string[]).includes(f);
/**
 * Names a field can't take besides the system fields: an agent's tool calls carry them for the platform (`why`, the
 * reason an agent gives when a call waits for a person's approval, taken out before the call runs).
 */
export const RESERVED_FIELDS = ["why"] as const;
const isReservedField = (f: string) => (RESERVED_FIELDS as readonly string[]).includes(f);

/** A record as the apps and the tools see it: the system fields, then the table's own. */
export interface AtoRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  /** `user:<id>` or `agent:<id>`; `package:<extension id>` for content that came with the package (ADR 0275 §12). */
  createdBy: string | null;
  updatedBy: string | null;
  [field: string]: unknown;
}

/** What agents may do in a table: never write in a content table (ADR 0275 §12). */
export const agentAccess = (table: TableSpec) => {
  const read = table.agents?.read !== false;
  const write = read && table.content !== true && table.agents?.write !== false;
  return { read, write, delete: write && table.agents?.delete === true };
};

// ── Reading data/schema.json ──────────────────────────────────────────────────────────────────────────────────────

const FILE = "data/schema.json";

export function checkText(v: unknown, issues: IssueList, file: string, path: string, required: boolean): boolean {
  if (v === undefined || v === null) {
    if (required) issues.add(file, path, "ato.required", "a text is required here");
    return !required;
  }
  if (typeof v === "string") {
    if (v.length > LIMITS.textChars) issues.add(file, path, "ato.too_long", `text longer than ${LIMITS.textChars}`);
    return true;
  }
  if (isMessage(v)) return true;
  issues.add(file, path, "ato.bad_text", 'expected a text or { "t": key }');
  return false;
}

export function parseSchema(raw: unknown, issues: IssueList): DataSchema | null {
  if (raw === undefined) return { tables: {} };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    issues.add(FILE, "", "ato.bad_schema", "the data schema must be an object");
    return null;
  }
  const doc = raw as Record<string, unknown>;
  for (const k of Object.keys(doc)) {
    if (k !== "ato" && k !== "tables") issues.add(FILE, k, "ato.unknown_key", `unknown key "${k}"`);
  }
  const tables = doc.tables;
  if (!tables || typeof tables !== "object" || Array.isArray(tables)) {
    issues.add(FILE, "tables", "ato.bad_schema", "tables must be an object of table name → table");
    return null;
  }
  const names = Object.keys(tables);
  if (names.length > LIMITS.tables) issues.add(FILE, "tables", "ato.too_many", `more than ${LIMITS.tables} tables`);
  const out: DataSchema = { tables: {} };
  for (const name of names) {
    const path = pathOf("tables", name);
    if (!isName(name)) {
      issues.add(FILE, path, "ato.bad_name", "a table name is lowercase letters, digits and dashes");
      continue;
    }
    const table = parseTable((tables as Record<string, unknown>)[name], issues, path);
    if (table) out.tables[name] = table;
  }
  return out;
}

const TABLE_KEYS = new Set(["label", "item", "description", "title", "fields", "agents", "content"]);
const FIELD_KEYS = new Set([
  "type",
  "label",
  "description",
  "required",
  "default",
  "multiline",
  "min",
  "max",
  "currency",
  "options",
]);

function parseTable(raw: unknown, issues: IssueList, path: string): TableSpec | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    issues.add(FILE, path, "ato.bad_table", "a table must be an object");
    return null;
  }
  const t = raw as Record<string, unknown>;
  for (const k of Object.keys(t)) {
    if (!TABLE_KEYS.has(k)) issues.add(FILE, pathOf(path, k), "ato.unknown_key", `unknown key "${k}"`);
  }
  checkText(t.label, issues, FILE, pathOf(path, "label"), true);
  checkText(t.item, issues, FILE, pathOf(path, "item"), true);
  checkText(t.description, issues, FILE, pathOf(path, "description"), false);
  const fieldsRaw = t.fields;
  if (!fieldsRaw || typeof fieldsRaw !== "object" || Array.isArray(fieldsRaw)) {
    issues.add(FILE, pathOf(path, "fields"), "ato.bad_table", "fields must be an object of field name → field");
    return null;
  }
  const keys = Object.keys(fieldsRaw);
  if (keys.length === 0) issues.add(FILE, pathOf(path, "fields"), "ato.bad_table", "a table needs a field");
  if (keys.length > LIMITS.fieldsPerTable) {
    issues.add(FILE, pathOf(path, "fields"), "ato.too_many", `more than ${LIMITS.fieldsPerTable} fields`);
  }
  const fields: Record<string, FieldSpec> = {};
  for (const key of keys) {
    const fpath = pathOf(pathOf(path, "fields"), key);
    if (!isKey(key)) {
      issues.add(FILE, fpath, "ato.bad_name", "a field name is a letter, then letters, digits or _");
      continue;
    }
    if (isReservedField(key)) {
      issues.add(FILE, fpath, "ato.reserved", `"${key}" is reserved for agents' tools`);
      continue;
    }
    if (isSystemField(key)) {
      issues.add(FILE, fpath, "ato.reserved", `"${key}" is a field every record already has`);
      continue;
    }
    const field = parseField((fieldsRaw as Record<string, unknown>)[key], issues, fpath);
    if (field) fields[key] = field;
  }
  const title = t.title;
  const titleField = typeof title === "string" && Object.hasOwn(fields, title) ? fields[title] : undefined;
  if (!titleField || !["text", "email", "url", "phone"].includes(titleField.type)) {
    issues.add(FILE, pathOf(path, "title"), "ato.bad_title", "title must name one of the table's text fields");
  }
  if (t.content !== undefined && typeof t.content !== "boolean") {
    issues.add(FILE, pathOf(path, "content"), "ato.bad_value", "content must be true or false");
  }
  const content = t.content === true;
  let agents: TableSpec["agents"];
  if (t.agents !== undefined) {
    const a = t.agents as Record<string, unknown>;
    if (!a || typeof a !== "object" || Array.isArray(a) || Object.values(a).some((v) => typeof v !== "boolean")) {
      issues.add(FILE, pathOf(path, "agents"), "ato.bad_agents", "agents is { read?, write?, delete? } of booleans");
    } else {
      for (const k of Object.keys(a)) {
        if (!["read", "write", "delete"].includes(k)) {
          issues.add(FILE, pathOf(pathOf(path, "agents"), k), "ato.unknown_key", `unknown key "${k}"`);
        } else if (content && k !== "read" && a[k] === true) {
          // Content comes with the package and nobody writes it (ADR 0275 §12): agents may only read it.
          issues.add(FILE, pathOf(pathOf(path, "agents"), k), "ato.content_read_only", "agents only read content");
        }
      }
      agents = a as TableSpec["agents"];
    }
  }
  return {
    label: t.label as AtoText,
    item: t.item as AtoText,
    ...(t.description !== undefined ? { description: t.description as AtoText } : {}),
    title: typeof title === "string" ? title : "",
    fields,
    ...(agents ? { agents } : {}),
    ...(content ? { content: true as const } : {}),
  };
}

function parseField(raw: unknown, issues: IssueList, path: string): FieldSpec | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    issues.add(FILE, path, "ato.bad_field", "a field must be an object");
    return null;
  }
  const f = raw as Record<string, unknown>;
  for (const k of Object.keys(f)) {
    if (!FIELD_KEYS.has(k)) issues.add(FILE, pathOf(path, k), "ato.unknown_key", `unknown key "${k}"`);
  }
  const type = f.type as FieldType;
  if (!FIELD_TYPES.includes(type)) {
    issues.add(FILE, pathOf(path, "type"), "ato.bad_type", `type must be one of ${FIELD_TYPES.join(", ")}`);
    return null;
  }
  checkText(f.label, issues, FILE, pathOf(path, "label"), true);
  checkText(f.description, issues, FILE, pathOf(path, "description"), false);
  for (const k of ["required", "multiline"] as const) {
    if (f[k] !== undefined && typeof f[k] !== "boolean") {
      issues.add(FILE, pathOf(path, k), "ato.bad_value", `${k} must be true or false`);
    }
  }
  for (const k of ["min", "max"] as const) {
    if (f[k] !== undefined && (typeof f[k] !== "number" || !Number.isFinite(f[k]))) {
      issues.add(FILE, pathOf(path, k), "ato.bad_value", `${k} must be a number`);
    }
  }
  if (type === "text" && typeof f.max === "number" && (f.max < 1 || f.max > LIMITS.textFieldMaxChars)) {
    issues.add(FILE, pathOf(path, "max"), "ato.bad_value", `a text's max is 1 to ${LIMITS.textFieldMaxChars}`);
  }
  if (f.currency !== undefined && (type !== "money" || typeof f.currency !== "string" || !CURRENCY.test(f.currency))) {
    issues.add(FILE, pathOf(path, "currency"), "ato.bad_value", "currency is an ISO 4217 code on a money field");
  }
  let options: ChoiceOption[] | undefined;
  if (type === "choice") {
    options = parseOptions(f.options, issues, pathOf(path, "options"));
  } else if (f.options !== undefined) {
    issues.add(FILE, pathOf(path, "options"), "ato.bad_value", "only a choice field has options");
  }
  const field: FieldSpec = {
    type,
    label: f.label as AtoText,
    ...(f.description !== undefined ? { description: f.description as AtoText } : {}),
    ...(f.required === true ? { required: true } : {}),
    ...(f.multiline === true ? { multiline: true } : {}),
    ...(typeof f.min === "number" ? { min: f.min } : {}),
    ...(typeof f.max === "number" ? { max: f.max } : {}),
    ...(typeof f.currency === "string" ? { currency: f.currency } : {}),
    ...(options ? { options } : {}),
  };
  if (f.default !== undefined) {
    const checked = checkValue(field, f.default);
    if (!checked.ok) issues.add(FILE, pathOf(path, "default"), "ato.bad_default", checked.message);
    else field.default = checked.value;
  }
  return field;
}

function parseOptions(raw: unknown, issues: IssueList, path: string): ChoiceOption[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    issues.add(FILE, path, "ato.bad_options", "a choice field needs a list of options");
    return [];
  }
  if (raw.length > LIMITS.optionsPerChoice) {
    issues.add(FILE, path, "ato.too_many", `more than ${LIMITS.optionsPerChoice} options`);
  }
  const out: ChoiceOption[] = [];
  const seen = new Set<string>();
  raw.forEach((o, i) => {
    const p = pathOf(path, i);
    if (!o || typeof o !== "object" || Array.isArray(o)) {
      issues.add(FILE, p, "ato.bad_option", "an option is { id, label, tone? }");
      return;
    }
    const opt = o as Record<string, unknown>;
    if (!isKey(opt.id)) {
      issues.add(FILE, pathOf(p, "id"), "ato.bad_name", "an option id is a letter, then letters, digits or _");
      return;
    }
    if (seen.has(opt.id)) issues.add(FILE, pathOf(p, "id"), "ato.duplicate", `option "${opt.id}" repeats`);
    seen.add(opt.id);
    checkText(opt.label, issues, FILE, pathOf(p, "label"), true);
    if (opt.tone !== undefined && !TONES.includes(opt.tone as Tone)) {
      issues.add(FILE, pathOf(p, "tone"), "ato.bad_tone", `tone must be one of ${TONES.join(", ")}`);
    }
    for (const k of Object.keys(opt)) {
      if (!["id", "label", "tone"].includes(k)) issues.add(FILE, pathOf(p, k), "ato.unknown_key", `unknown key "${k}"`);
    }
    out.push({
      id: opt.id,
      label: opt.label as AtoText,
      ...(TONES.includes(opt.tone as Tone) ? { tone: opt.tone as Tone } : {}),
    });
  });
  return out;
}

// ── Checking values ───────────────────────────────────────────────────────────────────────────────────────────────

const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[^\s@<>()[\]\\,;:"]{1,255}\.[^\s@<>()[\]\\,;:".]{2,63}$/;
const PHONE = /^\+?[0-9 ().-]{3,32}$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export type ValueCheck = { ok: true; value: unknown } | { ok: false; code: string; message: string };

const bad = (code: string, message: string): ValueCheck => ({ ok: false, code, message });

/** A web address that only opens as a page: http or https, no credentials. */
export function safeUrl(v: string): string | null {
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function validDate(v: string) {
  if (!DATE_ONLY.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * One value for one field, normalized (`"12"` for a number becomes 12, a date with time becomes UTC ISO). `null`
 * clears the field; whether that is allowed is the record check's call (required fields).
 */
export function checkValue(field: FieldSpec, v: unknown): ValueCheck {
  if (v === null || v === undefined) return { ok: true, value: null };
  switch (field.type) {
    case "text": {
      if (typeof v !== "string") return bad("ato.expected_text", "expected text");
      const max = Math.min(field.max ?? LIMITS.textFieldChars, LIMITS.textFieldMaxChars);
      if (v.length > max) return bad("ato.too_long", `longer than ${max} characters`);
      if (typeof field.min === "number" && v.trim().length < field.min) {
        return bad("ato.too_short", `shorter than ${field.min} characters`);
      }
      return { ok: true, value: v };
    }
    case "number":
    case "money": {
      const n = typeof v === "string" && v.trim() !== "" ? Number(v.trim()) : v;
      if (typeof n !== "number" || !Number.isFinite(n)) return bad("ato.expected_number", "expected a number");
      if (typeof field.min === "number" && n < field.min) return bad("ato.too_small", `less than ${field.min}`);
      if (typeof field.max === "number" && n > field.max) return bad("ato.too_big", `more than ${field.max}`);
      return { ok: true, value: field.type === "money" ? Math.round(n * 100) / 100 : n };
    }
    case "boolean":
      return typeof v === "boolean" ? { ok: true, value: v } : bad("ato.expected_boolean", "expected true or false");
    case "date":
      return typeof v === "string" && validDate(v)
        ? { ok: true, value: v }
        : bad("ato.expected_date", "expected a date (YYYY-MM-DD)");
    case "datetime": {
      if (typeof v !== "string") return bad("ato.expected_datetime", "expected a date and time");
      const d = new Date(v);
      if (!/^\d{4}-\d{2}-\d{2}T/.test(v) || Number.isNaN(d.getTime())) {
        return bad("ato.expected_datetime", "expected an ISO date and time");
      }
      return { ok: true, value: d.toISOString() };
    }
    case "choice": {
      if (typeof v !== "string") return bad("ato.expected_choice", "expected one of the options");
      if (!field.options?.some((o) => o.id === v)) {
        const ids = (field.options ?? []).map((o) => o.id).join(", ");
        return bad("ato.expected_choice", `expected one of: ${ids}`);
      }
      return { ok: true, value: v };
    }
    case "person":
    case "agent":
      return typeof v === "string" && v.length > 0 && v.length <= 64 && /^[A-Za-z0-9_-]+$/.test(v)
        ? { ok: true, value: v }
        : bad("ato.expected_id", `expected the id of ${field.type === "person" ? "a person" : "an agent"}`);
    case "email":
      return typeof v === "string" && EMAIL.test(v.trim())
        ? { ok: true, value: v.trim() }
        : bad("ato.expected_email", "expected an email address");
    case "url": {
      const url = typeof v === "string" ? safeUrl(v.trim()) : null;
      return url ? { ok: true, value: url } : bad("ato.expected_url", "expected an http or https address");
    }
    case "phone":
      return typeof v === "string" && PHONE.test(v.trim())
        ? { ok: true, value: v.trim() }
        : bad("ato.expected_phone", "expected a phone number");
  }
}

const isBlank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

export interface FieldProblem {
  field: string;
  code: string;
  message: string;
}

export type RecordCheck = { ok: true; values: Record<string, unknown> } | { ok: false; problems: FieldProblem[] };

/**
 * The fields a write sets, checked and normalized. `insert` fills defaults and needs every required field; `update`
 * may set any subset but can't empty a required one. Unknown and system fields are refused.
 */
export function checkRecord(
  table: TableSpec,
  values: unknown,
  mode: "insert" | "update",
  allowed?: ReadonlySet<string>,
): RecordCheck {
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    return { ok: false, problems: [{ field: "", code: "ato.bad_values", message: "values must be an object" }] };
  }
  const problems: FieldProblem[] = [];
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(values as Record<string, unknown>)) {
    const field = Object.hasOwn(table.fields, key) ? table.fields[key] : undefined;
    if (!field) {
      problems.push({
        field: key,
        code: isSystemField(key) ? "ato.read_only" : "ato.unknown_field",
        message: isSystemField(key) ? `"${key}" is set by the platform` : `no field "${key}"`,
      });
      continue;
    }
    if (allowed && !allowed.has(key)) {
      problems.push({ field: key, code: "ato.not_allowed", message: `"${key}" can't be changed from here` });
      continue;
    }
    if (v === undefined) continue;
    const checked = checkValue(field, typeof v === "string" && isBlank(v) && field.type !== "text" ? null : v);
    if (!checked.ok) {
      problems.push({ field: key, code: checked.code, message: checked.message });
      continue;
    }
    if (field.required && isBlank(checked.value)) {
      problems.push({ field: key, code: "ato.required", message: `"${key}" is required` });
      continue;
    }
    out[key] = checked.value;
  }
  if (mode === "insert") {
    for (const [key, field] of Object.entries(table.fields)) {
      if (Object.hasOwn(out, key) || problems.some((p) => p.field === key)) continue;
      if (field.default !== undefined) out[key] = field.default;
      else if (field.required) problems.push({ field: key, code: "ato.required", message: `"${key}" is required` });
    }
  }
  if (JSON.stringify(out).length > LIMITS.recordBytes) {
    problems.push({ field: "", code: "ato.too_big", message: `a record holds at most ${LIMITS.recordBytes} bytes` });
  }
  return problems.length ? { ok: false, problems } : { ok: true, values: out };
}

/** The text a record is found by: its title first, then its other text-like fields, folded (`foldText`). */
export function searchTextOf(table: TableSpec, data: Readonly<Record<string, unknown>>): string {
  const parts: string[] = [];
  const add = (v: unknown) => {
    if (typeof v === "string" && v.trim()) parts.push(v.trim());
  };
  add(data[table.title]);
  for (const [key, field] of Object.entries(table.fields)) {
    if (key === table.title) continue;
    if (["text", "email", "url", "phone"].includes(field.type)) add(data[key]);
  }
  return foldText(parts.join(" • ")).slice(0, 4000);
}
