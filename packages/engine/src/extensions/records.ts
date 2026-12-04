import { type PubSub, type RateLimiter, retryInSeconds } from "@agenteschat/adapters";
import {
  type AtoRecord,
  agentAccess,
  type Bundle,
  checkRecord,
  checkValue,
  type FieldProblem,
  type FieldSpec,
  foldText,
  LIMITS,
  searchTextOf,
  type TableSpec,
  WHERE_OPS,
  type WhereOp,
} from "@agenteschat/ato";
import {
  and,
  count,
  type Database,
  type Executor,
  eq,
  gt,
  gte,
  inArray,
  lt,
  lte,
  ne,
  type SQL,
  schema,
  sql,
} from "@agenteschat/db";
import { UUID } from "../authority";
import { ConflictError, ForbiddenError, NotFoundError, TooManyError, ValidationError } from "../errors";
import { requirePermission } from "../organizations";
import { queryContent, readerChain } from "./content";
import { publishExtensionRecords } from "./events";
import { activeExtension, type LoadedExtension } from "./store";

const R = schema.extensionRecords;

/**
 * An extension's records (ADR 0275 §6): the queries its screens and agents' tools make, turned into SQL over the
 * records' JSON with every name checked against the package's schema and every value sent as a parameter, and the
 * writes, each checked by the same rules a person's screen and an agent's tool share (`checkRecord`). What a person
 * may write is what the extension's screens write (`bundle.ops`); what an agent may, what its table lets agents do
 * (`agentAccess`), on top of its grant, which the Tool Gateway checks. A content table's records come with the
 * package and are read from it (`content.ts`, ADR 0275 §12), through the same query plan (`planConditions`).
 */

export interface RecordQuery {
  table: string;
  id?: string;
  where?: { field: string; op: WhereOp; value: unknown }[];
  search?: string;
  order?: string;
  desc?: boolean;
  limit?: number;
  count?: boolean;
  sum?: string;
}

export type RecordQueryResult = { rows: AtoRecord[] } | { record: AtoRecord | null } | { value: number };

export interface RecordWrite {
  op: "insert" | "update" | "delete";
  table: string;
  id?: string;
  values?: Record<string, unknown>;
  /** The person confirmed an operation the extension marked sensitive. */
  confirmed?: boolean;
}

export type RecordWriteResult = { ok: true; record: AtoRecord | null } | { ok: false; problems: FieldProblem[] };

/** Who writes: a person from a screen, or an agent through its tools. */
export type RecordActor = { type: "person"; userId: string } | { type: "agent"; agentId: string };

/**
 * Who reads, for a content table's texts in the package's languages (ADR 0275 §12): a person's language; none (an
 * agent) reads them as agents read the extension's other texts, in its default language.
 */
export interface RecordReader {
  locale?: string | null;
}

export interface RecordDeps {
  pubsub?: PubSub;
  rateLimiter?: RateLimiter;
}

/** Rows a query returns when it doesn't say. */
export const DEFAULT_ROWS = 100;
/** At most this many conditions, values in an `in` list, and words searched. */
const MAX_CONDITIONS = 20;
const MAX_IN = 100;
const MAX_WORDS = 8;

export const actorRef = (a: RecordActor) => (a.type === "person" ? `user:${a.userId}` : `agent:${a.agentId}`);

const SYSTEM = {
  id: R.id,
  createdAt: R.createdAt,
  updatedAt: R.updatedAt,
  createdBy: R.createdBy,
  updatedBy: R.updatedBy,
} as const;
export type SystemName = keyof typeof SYSTEM;
const isSystem = (name: string): name is SystemName => Object.hasOwn(SYSTEM, name);

export function tableOf(bundle: Bundle, name: string): TableSpec {
  const table = Object.hasOwn(bundle.schema.tables, name) ? bundle.schema.tables[name] : undefined;
  if (!table) throw new ValidationError(`The extension has no table "${name}"`, "extension.no_table", { table: name });
  return table;
}

type RecordRow = typeof R.$inferSelect;

/** A record as screens and tools see it: its system fields and the fields its table declares now. */
export function recordOut(table: TableSpec, row: RecordRow): AtoRecord {
  const out: AtoRecord = {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
  };
  for (const key of Object.keys(table.fields)) {
    if (Object.hasOwn(row.data, key) && row.data[key] !== null) out[key] = row.data[key];
  }
  return out;
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const blank = (v: unknown) => v === null || v === undefined || v === "";
export const truthy = (v: unknown) => !(v === false || v === 0 || blank(v));

/** A value as the field stores it, or undefined when no record could hold it. */
export function stored(field: FieldSpec, v: unknown): unknown {
  if (blank(v)) return undefined;
  const r = checkValue(field, v);
  return r.ok && r.value !== null ? r.value : undefined;
}

function dataCondition(name: string, field: FieldSpec, op: WhereOp, value: unknown): SQL | null {
  const path = sql`(${R.data} -> ${name})`;
  const textOf = sql`coalesce(${R.data} ->> ${name}, '')`;
  switch (op) {
    case "empty":
      return truthy(value) ? sql`${textOf} = ''` : sql`${textOf} <> ''`;
    case "contains": {
      const part = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
      return part ? sql`${textOf} ilike ${`%${escapeLike(part.slice(0, 200))}%`}` : null;
    }
    case "in": {
      if (!Array.isArray(value)) return sql`false`;
      if (value.length === 0) return null;
      const items = value
        .slice(0, MAX_IN)
        .map((v) => stored(field, v))
        .filter((v) => v !== undefined);
      return items.length ? sql`${JSON.stringify(items)}::jsonb @> jsonb_build_array(${path})` : sql`false`;
    }
    default: {
      const v = stored(field, value);
      if (v === undefined) return op === "ne" ? sql`true` : sql`false`;
      const json = sql`${JSON.stringify(v)}::jsonb`;
      if (op === "eq") return sql`${path} = ${json}`;
      if (op === "ne") return sql`${path} is distinct from ${json}`;
      if (op === "gt") return sql`${path} > ${json}`;
      if (op === "gte") return sql`${path} >= ${json}`;
      if (op === "lt") return sql`${path} < ${json}`;
      return sql`${path} <= ${json}`;
    }
  }
}

export function instant(v: unknown): Date | null {
  if (typeof v !== "string" || v.length > 40) return null;
  const at = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00Z` : v);
  return Number.isNaN(at.getTime()) ? null : at;
}

function systemCondition(name: SystemName, op: WhereOp, value: unknown): SQL | null {
  if (op === "empty") return truthy(value) ? sql`false` : sql`true`;
  const list = Array.isArray(value) ? value.slice(0, MAX_IN) : [value];
  if (op === "in" && Array.isArray(value) && value.length === 0) return null;
  if (name === "id") {
    const ids = list.filter((v): v is string => typeof v === "string" && UUID.test(v));
    if (op === "in") return ids.length ? inArray(R.id, ids) : sql`false`;
    if (op === "eq") return ids[0] ? eq(R.id, ids[0]) : sql`false`;
    if (op === "ne") return ids[0] ? ne(R.id, ids[0]) : sql`true`;
    return sql`false`;
  }
  if (name === "createdAt" || name === "updatedAt") {
    const col = SYSTEM[name];
    const ats = list.map(instant).filter((d): d is Date => d !== null);
    if (op === "in") return ats.length ? inArray(col, ats) : sql`false`;
    const at = ats[0];
    if (!at || op === "contains") return op === "ne" ? sql`true` : sql`false`;
    if (op === "eq") return eq(col, at);
    if (op === "ne") return ne(col, at);
    if (op === "gt") return gt(col, at);
    if (op === "gte") return gte(col, at);
    if (op === "lt") return lt(col, at);
    return lte(col, at);
  }
  const col = SYSTEM[name];
  const refs = list.filter((v): v is string => typeof v === "string" && v.length <= 200);
  if (op === "in") return refs.length ? inArray(col, refs) : sql`false`;
  const ref = refs[0];
  if (ref === undefined) return op === "ne" ? sql`true` : sql`false`;
  if (op === "contains") return sql`${col} ilike ${`%${escapeLike(ref)}%`}`;
  if (op === "eq") return eq(col, ref);
  if (op === "ne") return ne(col, ref);
  if (op === "gt") return gt(col, ref);
  if (op === "gte") return gte(col, ref);
  if (op === "lt") return lt(col, ref);
  return lte(col, ref);
}

/**
 * One condition of a query with its names checked against the table, and the search's words: what both a table's SQL
 * (`conditions`) and a content table in memory (`content.ts`) run, so they refuse and keep the same things.
 */
export type Condition =
  | { kind: "system"; name: SystemName; op: WhereOp; value: unknown }
  | { kind: "field"; name: string; field: FieldSpec; op: WhereOp; value: unknown }
  | { kind: "word"; word: string };

export function planConditions(table: TableSpec, q: RecordQuery): Condition[] {
  const out: Condition[] = [];
  const where = q.where ?? [];
  if (where.length > MAX_CONDITIONS) {
    throw new ValidationError(`A query has at most ${MAX_CONDITIONS} conditions`, "extension.bad_query");
  }
  for (const c of where) {
    if (!(WHERE_OPS as readonly string[]).includes(c.op)) {
      throw new ValidationError(`No operator "${c.op}"`, "extension.bad_query", { op: String(c.op) });
    }
    // An empty value means no condition: a search box left blank filters nothing.
    if (blank(c.value)) continue;
    if (isSystem(c.field)) out.push({ kind: "system", name: c.field, op: c.op, value: c.value });
    else {
      const field = Object.hasOwn(table.fields, c.field) ? table.fields[c.field] : undefined;
      if (!field) throw new ValidationError(`No field "${c.field}"`, "extension.bad_query", { field: c.field });
      out.push({ kind: "field", name: c.field, field, op: c.op, value: c.value });
    }
  }
  if (typeof q.search === "string") {
    for (const word of foldText(q.search).split(/\s+/).filter(Boolean).slice(0, MAX_WORDS)) {
      out.push({ kind: "word", word: word.slice(0, 100) });
    }
  }
  return out;
}

function conditions(table: TableSpec, q: RecordQuery): SQL[] {
  const out: SQL[] = [];
  for (const c of planConditions(table, q)) {
    const condition =
      c.kind === "system"
        ? systemCondition(c.name, c.op, c.value)
        : c.kind === "field"
          ? dataCondition(c.name, c.field, c.op, c.value)
          : sql`${R.searchText} like ${`%${escapeLike(c.word)}%`}`;
    if (condition) out.push(condition);
  }
  return out;
}

/** What a list is sorted by (null: newest first), its name checked against the table. */
export function orderPlan(table: TableSpec, q: RecordQuery): { name: string; system: boolean } | null {
  if (!q.order) return null;
  if (isSystem(q.order)) return { name: q.order, system: true };
  if (!Object.hasOwn(table.fields, q.order)) {
    throw new ValidationError(`No field "${q.order}"`, "extension.bad_query", { field: q.order });
  }
  return { name: q.order, system: false };
}

function ordering(table: TableSpec, q: RecordQuery): SQL[] {
  const order = orderPlan(table, q);
  if (!order) return [sql`${R.id} desc`];
  const dir = q.desc ? sql`desc nulls last` : sql`asc nulls last`;
  if (order.system) return [sql`${SYSTEM[order.name as SystemName]} ${dir}`, sql`${R.id} desc`];
  return [sql`(${R.data} -> ${order.name}) ${dir}`, sql`${R.id} desc`];
}

/** The number field a sum adds up, or a refusal. */
export function sumField(table: TableSpec, name: string): FieldSpec {
  const field = Object.hasOwn(table.fields, name) ? table.fields[name] : undefined;
  if (!field || (field.type !== "number" && field.type !== "money")) {
    throw new ValidationError(`"${name}" isn't a number field`, "extension.bad_query", { field: name });
  }
  return field;
}

/** How many rows a list gives: what it asks, 1 to `LIMITS.queryRows`, else `DEFAULT_ROWS`. */
export const rowLimit = (q: RecordQuery) =>
  Math.max(1, Math.min(Math.floor(q.limit ?? DEFAULT_ROWS), LIMITS.queryRows));

/**
 * Runs one query of an extension's screen or tool. Names are checked against the package; values are parameters. A
 * content table is read from the package in the reader's language (ADR 0275 §12).
 */
export async function queryRecords(
  db: Executor,
  ext: LoadedExtension,
  q: RecordQuery,
  reader: RecordReader = {},
): Promise<RecordQueryResult> {
  const table = tableOf(ext.bundle, q.table);
  if (table.content === true) return queryContent(ext, q, readerChain(ext.bundle, reader.locale));
  const scope = [eq(R.orgId, ext.row.orgId), eq(R.extensionId, ext.row.id), eq(R.tableName, q.table)];
  if (q.id !== undefined) {
    if (typeof q.id !== "string" || !UUID.test(q.id)) return { record: null };
    const [row] = await db
      .select()
      .from(R)
      .where(and(...scope, eq(R.id, q.id)));
    return { record: row ? recordOut(table, row) : null };
  }
  const where = and(...scope, ...conditions(table, q));
  if (q.count) {
    const [row] = await db.select({ n: count() }).from(R).where(where);
    return { value: Number(row?.n ?? 0) };
  }
  if (q.sum !== undefined) {
    sumField(table, q.sum);
    const [row] = await db
      .select({
        total: sql<
          string | null
        >`sum(case when jsonb_typeof(${R.data} -> ${q.sum}) = 'number' then (${R.data} ->> ${q.sum})::numeric end)`,
      })
      .from(R)
      .where(where);
    const total = Number(row?.total ?? 0);
    return { value: Number.isFinite(total) ? total : 0 };
  }
  const rows = await db
    .select()
    .from(R)
    .where(where)
    .orderBy(...ordering(table, q))
    .limit(rowLimit(q));
  return { rows: rows.map((r) => recordOut(table, r)) };
}

async function limitWrites(deps: RecordDeps, orgId: string, actor: RecordActor) {
  if (!deps.rateLimiter) return;
  const r = await deps.rateLimiter.consume(`extension-writes:${orgId}:${actorRef(actor)}`, {
    limit: LIMITS.writesPerMinute,
    windowMs: 60_000,
  });
  if (!r.allowed) {
    throw new TooManyError("Too many changes in a minute: try again in a moment", "extension.too_many_writes", {
      retryIn: retryInSeconds(r.resetAt),
    });
  }
}

/** The fields `actor` may set in this operation (undefined: every field), or a refusal. */
function allowedFields(ext: LoadedExtension, table: TableSpec, actor: RecordActor, w: RecordWrite) {
  const op = `${w.table}.${w.op}`;
  if (actor.type === "agent") {
    const access = agentAccess(table);
    if (!(w.op === "delete" ? access.delete : access.write)) {
      throw new ForbiddenError("Agents can't do this in this table", "extension.op_not_allowed", { op });
    }
    return undefined;
  }
  const fields = Object.hasOwn(ext.bundle.ops, op) ? ext.bundle.ops[op] : undefined;
  if (!fields) throw new ForbiddenError("The extension's screens don't do this", "extension.op_not_allowed", { op });
  if (ext.bundle.manifest.sensitive.includes(op) && w.confirmed !== true) {
    throw new ConflictError("This needs a confirmation", "extension.confirm_needed", { op });
  }
  return new Set(fields);
}

/**
 * Writes one record. Field problems come back as a result (the screen shows them by its fields; an agent reads them
 * and tries again); anything else throws.
 */
export async function writeRecord(
  db: Database,
  deps: RecordDeps,
  ext: LoadedExtension,
  actor: RecordActor,
  w: RecordWrite,
): Promise<RecordWriteResult> {
  if (w.op !== "insert" && w.op !== "update" && w.op !== "delete") {
    throw new ValidationError(`No operation "${String(w.op)}"`, "extension.bad_write");
  }
  const table = tableOf(ext.bundle, w.table);
  if (table.content === true) {
    // It came with the package: nobody writes it, from a screen, the API or a tool (ADR 0275 §12).
    throw new ForbiddenError("This came with the extension and can't be changed", "extension.op_not_allowed", {
      op: `${w.table}.${w.op}`,
    });
  }
  const allowed = allowedFields(ext, table, actor, w);
  await limitWrites(deps, ext.row.orgId, actor);
  const by = actorRef(actor);
  const scope = [eq(R.orgId, ext.row.orgId), eq(R.extensionId, ext.row.id), eq(R.tableName, w.table)];

  if (w.op === "insert") {
    const checked = checkRecord(table, w.values ?? {}, "insert", allowed);
    if (!checked.ok) return { ok: false, problems: checked.problems };
    const row = await db.transaction(async (tx) => {
      const [held] = await tx
        .select({ n: count() })
        .from(R)
        .where(and(eq(R.extensionId, ext.row.id), eq(R.tableName, w.table)));
      if (Number(held?.n ?? 0) >= LIMITS.recordsPerTable) {
        throw new TooManyError(`A table holds at most ${LIMITS.recordsPerTable} records`, "extension.table_full", {
          max: LIMITS.recordsPerTable,
        });
      }
      const [inserted] = await tx
        .insert(R)
        .values({
          orgId: ext.row.orgId,
          extensionId: ext.row.id,
          tableName: w.table,
          data: checked.values,
          searchText: searchTextOf(table, checked.values),
          createdBy: by,
          updatedBy: by,
        })
        .returning();
      return inserted as RecordRow;
    });
    await publishExtensionRecords(deps.pubsub, ext.row.orgId, ext.row.id, w.table);
    return { ok: true, record: recordOut(table, row) };
  }

  const id = w.id;
  if (typeof id !== "string" || !UUID.test(id)) {
    throw new NotFoundError("Record not found", "extension.record_not_found");
  }

  if (w.op === "delete") {
    const [gone] = await db
      .delete(R)
      .where(and(...scope, eq(R.id, id)))
      .returning({ id: R.id });
    if (!gone) throw new NotFoundError("Record not found", "extension.record_not_found");
    await publishExtensionRecords(deps.pubsub, ext.row.orgId, ext.row.id, w.table);
    return { ok: true, record: null };
  }

  const checked = checkRecord(table, w.values ?? {}, "update", allowed);
  if (!checked.ok) return { ok: false, problems: checked.problems };
  const result = await db.transaction(async (tx): Promise<RecordWriteResult> => {
    const [current] = await tx
      .select()
      .from(R)
      .where(and(...scope, eq(R.id, id)))
      .for("update");
    if (!current) throw new NotFoundError("Record not found", "extension.record_not_found");
    const data: Record<string, unknown> = { ...current.data };
    for (const [key, value] of Object.entries(checked.values)) {
      if (value === null) delete data[key];
      else data[key] = value;
    }
    if (JSON.stringify(data).length > LIMITS.recordBytes) {
      return {
        ok: false,
        problems: [{ field: "", code: "ato.too_big", message: `a record holds at most ${LIMITS.recordBytes} bytes` }],
      };
    }
    const [updated] = await tx
      .update(R)
      .set({ data, searchText: searchTextOf(table, data), updatedBy: by, updatedAt: new Date() })
      .where(eq(R.id, id))
      .returning();
    return { ok: true, record: recordOut(table, updated as RecordRow) };
  });
  if (result.ok) await publishExtensionRecords(deps.pubsub, ext.row.orgId, ext.row.id, w.table);
  return result;
}

/** At most this many queries in one request (a screen's, ADR 0275 §6). */
export const MAX_BATCH = 12;

export type BatchQueryResult =
  | { ok: true; result: RecordQueryResult }
  | { ok: false; error: { code: string; message: string } };

/**
 * `POST …/extensions/{id}/query`: a screen's queries in one request, each answered on its own (one bad query doesn't
 * blank the others). Every member reads an installed extension's records; content in `locale` (ADR 0275 §12).
 */
export async function queryExtensionRecords(
  db: Database,
  actorId: string,
  orgId: string,
  extensionId: string,
  queries: readonly RecordQuery[],
  locale?: string | null,
): Promise<BatchQueryResult[]> {
  await requirePermission(db, actorId, orgId, "read");
  if (queries.length > MAX_BATCH) {
    throw new ValidationError(`At most ${MAX_BATCH} queries at once`, "extension.bad_query", { max: MAX_BATCH });
  }
  const ext = await activeExtension(db, orgId, extensionId);
  const out: BatchQueryResult[] = [];
  for (const q of queries) {
    try {
      out.push({ ok: true, result: await queryRecords(db, ext, q, { locale }) });
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      out.push({ ok: false, error: { code: error.code, message: error.message } });
    }
  }
  return out;
}

/** `POST …/extensions/{id}/records`: a person's write from one of the extension's screens. */
export async function writeExtensionRecord(
  db: Database,
  deps: RecordDeps,
  actorId: string,
  orgId: string,
  extensionId: string,
  write: RecordWrite,
): Promise<RecordWriteResult> {
  await requirePermission(db, actorId, orgId, "post");
  const ext = await activeExtension(db, orgId, extensionId);
  return writeRecord(db, deps, ext, { type: "person", userId: actorId }, write);
}
