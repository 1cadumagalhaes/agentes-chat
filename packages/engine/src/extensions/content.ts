import {
  type AtoRecord,
  type Bundle,
  type ContentRecord,
  contentSearchText,
  type FieldSpec,
  isContentId,
  localeChain,
  packageAuthor,
  readContent,
  type TableSpec,
  translationsOf,
  type WhereOp,
} from "@agenteschat/ato";
import {
  type Condition,
  instant,
  orderPlan,
  planConditions,
  type RecordQuery,
  type RecordQueryResult,
  rowLimit,
  type SystemName,
  stored,
  sumField,
  tableOf,
  truthy,
} from "./records";
import type { LoadedExtension } from "./store";

/**
 * A content table's records (ADR 0275 §12) are read from the installed package, never copied into the workspace's
 * records: a query runs the same plan as a table's SQL (`planConditions`, `orderPlan`, `sumField`, `rowLimit`) here, in
 * memory, with the same answers (`extensions-content.test.ts` runs the same queries through both). A record's `id` is
 * its key in the package, its times the install's, and its author the package (`packageAuthor`). With no order, by
 * `id`, or on a tie, it reads in its file's order, as if written from the last to the first (a table's `id` order is
 * the order its records were written in, newest first). Texts compare by code point and fold case as the database
 * does (`C` collation, `C.UTF-8` character type).
 */

/** The package's languages a reader reads its texts in: a person's language, else its default (an agent's). */
export function readerChain(bundle: Bundle, locale: string | null | undefined): string[] {
  const tr = translationsOf(bundle);
  return localeChain([locale || tr.defaultLocale], Object.keys(bundle.locales), tr.defaultLocale);
}

interface Row {
  record: AtoRecord;
  /** Its fields as the reader reads them (nothing empty). */
  data: Record<string, unknown>;
  /** What a search looks in: its texts in every language of the package. */
  search: string;
  createdAt: Date;
  updatedAt: Date;
}

/** Rows per package (kept as long as the package is, `bundleOf`) and table, language and install times. */
const ROWS = new WeakMap<Bundle, Map<string, Row[]>>();

function rowsOf(ext: LoadedExtension, name: string, table: TableSpec, chain: readonly string[]): Row[] {
  const { bundle, row } = ext;
  const key = [name, chain.join(","), row.createdAt.getTime(), row.updatedAt.getTime(), row.key].join("\n");
  const cache = ROWS.get(bundle) ?? new Map<string, Row[]>();
  ROWS.set(bundle, cache);
  const hit = cache.get(key);
  if (hit) return hit;
  const tr = translationsOf(bundle);
  const author = packageAuthor(row.key);
  const rows = (bundle.content?.[name] ?? []).map((c: ContentRecord): Row => {
    const data: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(readContent(c, tr, chain))) {
      if (Object.hasOwn(table.fields, k) && v !== null && v !== undefined) data[k] = v;
    }
    return {
      record: {
        id: c.id,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        createdBy: author,
        updatedBy: author,
        ...data,
      },
      data,
      search: contentSearchText(table, c, tr),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  });
  cache.set(key, rows);
  return rows;
}

// ── Values as the database compares them ──────────────────────────────────────────────────────────────────────────

/** Text by code point, as the `C` collation compares it. */
function compareText(a: string, b: string): number {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = a.codePointAt(i) as number;
    const y = b.codePointAt(j) as number;
    if (x !== y) return x < y ? -1 : 1;
    i += x > 0xffff ? 2 : 1;
    j += y > 0xffff ? 2 : 1;
  }
  return i < a.length ? 1 : j < b.length ? -1 : 0;
}

/** jsonb's order of kinds: null < text < number < true/false < list < object. */
const rank = (v: unknown) =>
  v === null ? 0 : typeof v === "string" ? 1 : typeof v === "number" ? 2 : typeof v === "boolean" ? 3 : 4;

/** Two stored values as jsonb compares them. */
function compareJson(a: unknown, b: unknown): number {
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra < rb ? -1 : 1;
  if (typeof a === "string") return compareText(a, b as string);
  if (typeof a === "number") return a === b ? 0 : a < (b as number) ? -1 : 1;
  if (typeof a === "boolean") return a === b ? 0 : a ? 1 : -1;
  return compareText(JSON.stringify(a), JSON.stringify(b));
}

const sameJson = (a: unknown, b: unknown) => rank(a) === rank(b) && compareJson(a, b) === 0;

/** A number as the database writes it (`->>`): never in exponent form (`1e21` is `1000000000000000000000`). */
function numberText(n: number): string {
  const s = String(n);
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(s);
  if (!m) return s;
  const [, sign = "", lead = "", rest = "", exp = "0"] = m;
  const digits = lead + rest;
  // Where the point goes among the digits.
  const point = 1 + Number(exp);
  if (point <= 0) return `${sign}0.${"0".repeat(-point)}${digits}`;
  if (point >= digits.length) return `${sign}${digits}${"0".repeat(point - digits.length)}`;
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}

/** A value as `->>` gives it, and `coalesce(…, '')` for none. */
const textOf = (v: unknown): string =>
  v === undefined || v === null ? "" : typeof v === "string" ? v : typeof v === "number" ? numberText(v) : String(v);

/** `ilike '%part%'`: the database's case folding, the part taken literally. */
const containsText = (text: string, part: string) => text.toLowerCase().includes(part.toLowerCase());

/** The exact sum of numbers, as `numeric` adds them, then a number as `Number()` reads it. */
function exactSum(values: readonly unknown[]): number {
  const parts: { negative: boolean; digits: string; scale: number }[] = [];
  let scale = 0;
  for (const v of values) {
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    const text = numberText(v);
    const negative = text.startsWith("-");
    const [whole = "0", fraction = ""] = (negative ? text.slice(1) : text).split(".");
    scale = Math.max(scale, fraction.length);
    parts.push({ negative, digits: whole + fraction, scale: fraction.length });
  }
  let total = 0n;
  for (const p of parts) {
    const n = BigInt(p.digits + "0".repeat(scale - p.scale));
    total += p.negative ? -n : n;
  }
  const negative = total < 0n;
  const digits = (negative ? -total : total).toString().padStart(scale + 1, "0");
  const text = scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits;
  const n = Number(`${negative ? "-" : ""}${text}`);
  return Number.isFinite(n) ? n : 0;
}

// ── Conditions, as `records.ts` writes them in SQL ────────────────────────────────────────────────────────────────

const MAX_IN = 100;

/** `dataCondition`: a field of the record. */
function fieldMatches(v: unknown, field: FieldSpec, op: WhereOp, value: unknown): boolean {
  const has = v !== undefined && v !== null;
  switch (op) {
    case "empty":
      return truthy(value) ? textOf(v) === "" : textOf(v) !== "";
    case "contains": {
      const part = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
      return part ? containsText(textOf(v), part.slice(0, 200)) : true;
    }
    case "in": {
      if (!Array.isArray(value)) return false;
      if (value.length === 0) return true;
      const items = value
        .slice(0, MAX_IN)
        .map((x) => stored(field, x))
        .filter((x) => x !== undefined);
      return items.length > 0 && has && items.some((x) => sameJson(x, v));
    }
    default: {
      const want = stored(field, value);
      if (want === undefined) return op === "ne";
      if (op === "ne") return !has || !sameJson(v, want);
      if (!has) return false;
      if (op === "eq") return sameJson(v, want);
      const c = compareJson(v, want);
      return op === "gt" ? c > 0 : op === "gte" ? c >= 0 : op === "lt" ? c < 0 : c <= 0;
    }
  }
}

/** `systemCondition`: a field every record has. */
function systemMatches(row: Row, name: SystemName, op: WhereOp, value: unknown): boolean {
  if (op === "empty") return !truthy(value);
  const list = Array.isArray(value) ? value.slice(0, MAX_IN) : [value];
  if (op === "in" && Array.isArray(value) && value.length === 0) return true;
  if (name === "id") {
    // A content record's id is its key, as a written record's is a UUID.
    const ids = list.filter(isContentId);
    if (op === "in") return ids.includes(row.record.id);
    if (op === "eq") return ids[0] !== undefined && row.record.id === ids[0];
    if (op === "ne") return ids[0] === undefined || row.record.id !== ids[0];
    return false;
  }
  if (name === "createdAt" || name === "updatedAt") {
    const own = row[name].getTime();
    const ats = list.map(instant).filter((d): d is Date => d !== null);
    if (op === "in") return ats.some((d) => d.getTime() === own);
    const at = ats[0];
    if (!at || op === "contains") return op === "ne";
    const t = at.getTime();
    if (op === "eq") return own === t;
    if (op === "ne") return own !== t;
    if (op === "gt") return own > t;
    if (op === "gte") return own >= t;
    if (op === "lt") return own < t;
    return own <= t;
  }
  const own = row.record[name] as string;
  const refs = list.filter((v): v is string => typeof v === "string" && v.length <= 200);
  if (op === "in") return refs.includes(own);
  const ref = refs[0];
  if (ref === undefined) return op === "ne";
  if (op === "contains") return containsText(own, ref);
  const c = compareText(own, ref);
  if (op === "eq") return c === 0;
  if (op === "ne") return c !== 0;
  if (op === "gt") return c > 0;
  if (op === "gte") return c >= 0;
  if (op === "lt") return c < 0;
  return c <= 0;
}

function matches(row: Row, c: Condition): boolean {
  if (c.kind === "word") return row.search.includes(c.word);
  if (c.kind === "system") return systemMatches(row, c.name, c.op, c.value);
  return fieldMatches(row.data[c.name], c.field, c.op, c.value);
}

/** `ordering`: by the field (empty last either way), then in the file's order. */
function sorted(rows: Row[], table: TableSpec, q: RecordQuery): Row[] {
  const order = orderPlan(table, q);
  if (!order) return rows;
  const dir = q.desc ? -1 : 1;
  const keyOf = (r: Row): unknown => {
    if (!order.system) return r.data[order.name];
    if (order.name === "createdAt" || order.name === "updatedAt") return r[order.name].getTime();
    return order.name === "id" ? null : r.record[order.name];
  };
  const at = new Map(rows.map((r, i) => [r, i] as const));
  return [...rows].sort((a, b) => {
    // By `id`: the order records were written in, the file's from its last record to its first.
    if (order.system && order.name === "id") return dir * ((at.get(b) as number) - (at.get(a) as number));
    const x = keyOf(a);
    const y = keyOf(b);
    const none = (v: unknown) => v === undefined || v === null;
    if (none(x) || none(y)) {
      if (none(x) !== none(y)) return none(x) ? 1 : -1;
    } else {
      const c = compareJson(x, y);
      if (c !== 0) return dir * c;
    }
    return (at.get(a) as number) - (at.get(b) as number);
  });
}

/** One query of a content table, answered from the package. */
export function queryContent(ext: LoadedExtension, q: RecordQuery, chain: readonly string[]): RecordQueryResult {
  const table = tableOf(ext.bundle, q.table);
  const rows = rowsOf(ext, q.table, table, chain);
  if (q.id !== undefined) {
    if (typeof q.id !== "string" || !isContentId(q.id)) return { record: null };
    const hit = rows.find((r) => r.record.id === q.id);
    return { record: hit ? { ...hit.record } : null };
  }
  const plan = planConditions(table, q);
  const found = rows.filter((r) => plan.every((c) => matches(r, c)));
  if (q.count) return { value: found.length };
  if (q.sum !== undefined) {
    const name = q.sum;
    sumField(table, name);
    return { value: exactSum(found.map((r) => r.data[name])) };
  }
  return {
    rows: sorted(found, table, q)
      .slice(0, rowLimit(q))
      .map((r) => ({ ...r.record })),
  };
}
