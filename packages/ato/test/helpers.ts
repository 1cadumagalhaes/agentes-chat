import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { PackageFile } from "../src/bundle";
import { compare, type Value } from "../src/expr";
import type { AtoHost, ConfirmRequest, QueryInput, WriteInput } from "../src/runtime";
import type { AtoRecord } from "../src/schema";

export const EXAMPLES = join(import.meta.dir, "../../../examples/extensions");

/** Every file under `dir`, as a package's files. */
export function readFolder(dir: string): PackageFile[] {
  const out: PackageFile[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push({ path: relative(dir, p).split("\\").join("/"), bytes: new Uint8Array(readFileSync(p)) });
    }
  };
  walk(dir);
  return out;
}

const encoder = new TextEncoder();

/** A package from JSON values and texts by path. */
export function files(entries: Record<string, unknown>): PackageFile[] {
  return Object.entries(entries).map(([path, v]) => ({
    path,
    bytes: encoder.encode(typeof v === "string" ? v : JSON.stringify(v)),
  }));
}

export const MANIFEST = {
  ato: "2026-12",
  id: "acme.notes",
  version: "1.0.0",
  name: "Notes",
  publisher: { name: "Acme" },
  pages: [{ view: "home", label: "Notes" }],
};

export const SCHEMA = {
  ato: "2026-12",
  tables: {
    notes: {
      label: "Notes",
      item: "Note",
      title: "title",
      fields: {
        title: { type: "text", label: "Title", required: true },
        done: { type: "boolean", label: "Done", default: false },
        stage: {
          type: "choice",
          label: "Stage",
          default: "todo",
          options: [
            { id: "todo", label: "To do" },
            { id: "done", label: "Done", tone: "success" },
          ],
        },
      },
    },
  },
};

export const view = (root: unknown, extra: Record<string, unknown> = {}) => ({ ato: "2026-12", ...extra, root });

/** Lets pending promises and zero-delay timers run: `times` turns of the event loop. */
export const settle = async (times = 6) => {
  for (let i = 0; i < times; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

/** A host over tables in memory (`memoryHost`), with everything the runtime asked of it. */
export interface MemoryHost {
  host: AtoHost;
  /** Records per table, oldest first; tests seed and read them. */
  tables: Map<string, AtoRecord[]>;
  queries: QueryInput[];
  writes: WriteInput[];
  confirms: ConfirmRequest[];
  toasts: string[];
  failures: { kind: "write" | "query" | "link"; error: unknown }[];
  /** What `confirm` answers (true until a test sets it). */
  answer: boolean;
  /** Writes wait for `release()` while held. */
  hold(): void;
  release(): void;
  /** The next write throws `error`. */
  failNext(error: Error): void;
}

const START = Date.parse("2026-12-01T10:00:00.000Z");
const blank = (v: unknown) => v === null || v === undefined || v === "";
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const numberOf = (v: unknown) => (typeof v === "number" ? v : 0);
const hasText = (r: AtoRecord, part: string) =>
  Object.values(r).some((v) => typeof v === "string" && v.toLowerCase().includes(part));

/** One condition as the server reads it (`packages/engine/src/extensions/records.ts`), on a record in memory. */
function matches(r: AtoRecord, w: QueryInput["where"][number]): boolean {
  const v = r[w.field] ?? null;
  switch (w.op) {
    case "eq":
      return same(v, w.value);
    case "ne":
      return !same(v, w.value);
    case "in":
      return Array.isArray(w.value) && w.value.some((x) => same(v, x));
    case "empty":
      return blank(v) === (w.value === true);
    case "contains":
      return typeof v === "string" && v.toLowerCase().includes(String(w.value).toLowerCase());
    default: {
      if (blank(v)) return false;
      const c = compare(v as Value, w.value as Value);
      return w.op === "gt" ? c > 0 : w.op === "gte" ? c >= 0 : w.op === "lt" ? c < 0 : c <= 0;
    }
  }
}

/** The server's order: by `order` (empty values last), else newest first, and newest first on a tie. */
function ordered(rows: AtoRecord[], input: QueryInput): AtoRecord[] {
  const out = [...rows].reverse();
  const field = input.order;
  if (!field) return out;
  return out.sort((a, b) => {
    const x = a[field] ?? null;
    const y = b[field] ?? null;
    if (blank(x) || blank(y)) return blank(x) === blank(y) ? 0 : blank(x) ? 1 : -1;
    return input.desc ? compare(y as Value, x as Value) : compare(x as Value, y as Value);
  });
}

/**
 * A host over in-memory tables: user `u1` ("Ana"), locale en, USD. Reads by id, conditions, search, order, desc,
 * limit, count and sum as the server does; inserts get ids `r1`, `r2`… (seeded records `s1`, `s2`…, unless they
 * name their own); each write moves the record's `updatedAt` one second on.
 */
export function memoryHost(seed: Record<string, Record<string, unknown>[]> = {}): MemoryHost {
  let clock = START;
  const tick = () => {
    clock += 1000;
    return new Date(clock).toISOString();
  };
  const tables = new Map<string, AtoRecord[]>();
  const rowsOf = (table: string) => {
    const rows = tables.get(table) ?? [];
    tables.set(table, rows);
    return rows;
  };
  let seeded = 0;
  for (const [table, rows] of Object.entries(seed)) {
    for (const row of rows) {
      const at = tick();
      const r = {
        id: `s${++seeded}`,
        createdAt: at,
        updatedAt: at,
        createdBy: "user:u1",
        updatedBy: "user:u1",
        ...row,
      } as AtoRecord;
      // A record seeded with its own times: what is written later still comes after it.
      clock = Math.max(clock, Date.parse(r.createdAt) || 0, Date.parse(r.updatedAt) || 0);
      rowsOf(table).push(r);
    }
  }
  const queries: QueryInput[] = [];
  const writes: WriteInput[] = [];
  const confirms: ConfirmRequest[] = [];
  const toasts: string[] = [];
  const failures: MemoryHost["failures"] = [];
  const waiting: (() => void)[] = [];
  let answer = true;
  let held = false;
  let failure: Error | null = null;
  let inserted = 0;
  const host: AtoHost = {
    locales: ["en"],
    currency: "USD",
    user: { id: "u1", name: "Ana" },
    directory: { name: (id, agent) => (!agent && id === "u1" ? "Ana" : null) },
    async query(input) {
      queries.push(input);
      const rows = rowsOf(input.table);
      if (input.id !== undefined) {
        const r = rows.find((x) => x.id === input.id);
        return { record: r ? { ...r } : null };
      }
      const search = input.search?.toLowerCase() ?? "";
      const found = rows.filter((r) => input.where.every((w) => matches(r, w)) && (!search || hasText(r, search)));
      if (input.count) return { value: found.length };
      const sum = input.sum;
      if (sum) return { value: found.reduce((n, r) => n + numberOf(r[sum]), 0) };
      return {
        rows: ordered(found, input)
          .slice(0, input.limit ?? 100)
          .map((r) => ({ ...r })),
      };
    },
    async write(input) {
      writes.push(input);
      if (held) {
        await new Promise<void>((resolve) => {
          waiting.push(resolve);
        });
      }
      if (failure) {
        const error = failure;
        failure = null;
        throw error;
      }
      const rows = rowsOf(input.table);
      if (input.op === "insert") {
        const at = tick();
        const r: AtoRecord = {
          ...input.values,
          id: `r${++inserted}`,
          createdAt: at,
          updatedAt: at,
          createdBy: "user:u1",
          updatedBy: "user:u1",
        };
        rows.push(r);
        return { record: { ...r } };
      }
      const r = rows.find((x) => x.id === input.id);
      if (!r) throw new Error(`no record "${input.id}" in ${input.table}`);
      if (input.op === "delete") {
        rows.splice(rows.indexOf(r), 1);
        return { record: null };
      }
      Object.assign(r, input.values, { updatedAt: tick(), updatedBy: "user:u1" });
      return { record: { ...r } };
    },
    async confirm(request) {
      confirms.push(request);
      return answer;
    },
    toast: (text) => {
      toasts.push(text);
    },
    failed: (kind, error) => {
      failures.push({ kind, error });
    },
    openLink: () => {},
    copy: async () => {},
    ask: async () => true,
  };
  return {
    host,
    tables,
    queries,
    writes,
    confirms,
    toasts,
    failures,
    get answer() {
      return answer;
    },
    set answer(value) {
      answer = value;
    },
    hold: () => {
      held = true;
    },
    release: () => {
      held = false;
      for (const resolve of waiting.splice(0)) resolve();
    },
    failNext: (error) => {
      failure = error;
    },
  };
}
