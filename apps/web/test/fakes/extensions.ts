/**
 * Test fake — extensions (ADR 0275), same shapes as the server's `…/extensions*` routes. Empty until a test installs
 * a package (`fake.add`, with a bundle read by `@agenteschat/ato`) or sets the next preview (`fake.nextPreview`, made
 * by `fake.previewOf` as the server makes one). Names are in the tests' language (pt-BR), as the server answers in the
 * person's; a package of an installed extension updates it in place, keeping its id and its records. Records live in
 * memory per install and table, written through the same checks as the server's (`checkRecord`, the fields the
 * extension's screens write, sensitive operations confirmed) and read with the same conditions, search, order, count
 * and sum; a content table's records come from its package, read in the language asked (ADR 0275 §12). Changes are
 * logged; reads are not. Calls of a package's outside services (ADR 0276) are all logged and answered by
 * `fake.answerCall`, as the server answers them; a write goes alone and a sensitive one only confirmed. An agent asked
 * to work in place on a screen (ADR 0275) is taken running by `fake.startRun` (a test refuses it by throwing there);
 * the test ends it with `fake.endRun`, as the agent's answer would, and says so on the socket as the server does.
 */
import {
  type AtoRecord,
  type AtoText,
  type Bundle,
  type CallInput,
  type CallOutcome,
  capabilitiesOf,
  capabilityChanges,
  checkRecord,
  checkValue,
  foldText,
  localeChain,
  packageAuthor,
  readContent,
  searchTextOf,
  staticText,
  type TableSpec,
  translationsOf,
} from "@agenteschat/ato";
import type { QueryInput, QueryResult } from "@agenteschat/ato/runtime";
import type {
  ApiClient,
  ExtensionAgentRun,
  ExtensionDetail,
  ExtensionLevel,
  ExtensionPreview,
  ExtensionQueryResult,
  ExtensionSummary,
  StartAgentRunInput,
} from "@agenteschat/client";
import { ApiError } from "@agenteschat/client";
import { clone } from "./context";

export interface FakeExtensions {
  client: ApiClient["extensions"];
  installs: ExtensionDetail[];
  /** Per install, per table, newest last. */
  records: Map<string, Map<string, AtoRecord[]>>;
  /** Per install, per agent. */
  levels: Map<string, Map<string, ExtensionLevel>>;
  /** What the next preview answers (an install of it adds `bundle`). */
  nextPreview: (ExtensionPreview & { bundle: Bundle }) | null;
  /** How the server answers each call of a package's outside service (by default: the service isn't connected). */
  answerCall: (input: CallInput) => CallOutcome;
  /** Agents' work in place on its screens, newest last, as the server keeps each request's ledger. */
  agentRuns: ExtensionAgentRun[];
  /** How the server takes a request (by default: running, under a new id); throw an `ApiError` to refuse it. */
  startRun: (extensionId: string, input: StartAgentRunInput) => ExtensionAgentRun;
  /** Ends a request as the agent's answer, or its failure, would; returns the ledger as it reads now. */
  endRun(id: string, patch: Partial<ExtensionAgentRun>): ExtensionAgentRun;
  /** Installs a package as the server would after a preview (an update of the same extension in place), and returns it. */
  add(bundle: Bundle, patch?: Partial<ExtensionSummary>): ExtensionDetail;
  /** The preview the server would answer for `bundle`: against the install of the same extension, if there is one. */
  previewOf(bundle: Bundle, patch?: Partial<ExtensionPreview>): ExtensionPreview & { bundle: Bundle };
}

/** A package's text in the tests' language, falling back as the server does. */
const textOf = (bundle: Bundle, t: AtoText | undefined) =>
  staticText(
    t,
    translationsOf(bundle),
    localeChain(["pt-BR"], Object.keys(bundle.locales), bundle.manifest.defaultLocale),
  );

/** As the server says it: Read where any table lets agents read, Read and write where any lets them write. */
function agentLevelsOf(bundle: Bundle): ("read" | "write")[] {
  const tables = capabilitiesOf(bundle).tables;
  return [
    ...(tables.some((t) => t.agents.read) ? (["read"] as const) : []),
    ...(tables.some((t) => t.agents.write || t.agents.delete) ? (["write"] as const) : []),
  ];
}

function tablesOf(bundle: Bundle): ExtensionDetail["tables"] {
  const caps = capabilitiesOf(bundle);
  return Object.entries(bundle.schema.tables).map(([name, t]) => ({
    name,
    label: textOf(bundle, t.label),
    item: textOf(bundle, t.item),
    fields: Object.keys(t.fields).length,
    agents: caps.tables.find((x) => x.name === name)?.agents ?? { read: false, write: false, delete: false },
    content: t.content === true ? (bundle.content?.[name]?.length ?? 0) : null,
  }));
}

function summaryOf(
  bundle: Bundle,
  id: string,
  times: { installedAt: string; updatedAt: string },
  patch: Partial<ExtensionSummary>,
): ExtensionDetail {
  const m = bundle.manifest;
  return {
    id,
    key: m.id,
    version: m.version,
    name: textOf(bundle, m.name),
    description: m.description === undefined ? null : textOf(bundle, m.description),
    publisher: { name: m.publisher.name, url: m.publisher.url ?? null },
    icon: m.icon ?? null,
    status: "active",
    signed: null,
    source: "file",
    sourceUrl: null,
    pages: m.pages.map((p) => ({ view: p.view, label: textOf(bundle, p.label), icon: p.icon ?? null })),
    agentLevels: agentLevelsOf(bundle),
    agentDeletes: capabilitiesOf(bundle).tables.some((t) => t.agents.delete),
    ...times,
    bundle: { ...bundle, guide: null },
    tables: tablesOf(bundle),
    capabilities: capabilitiesOf(bundle),
    currency: "BRL",
    readme: null,
    ...patch,
  };
}

const blank = (v: unknown) => v === null || v === undefined || v === "";

function compare(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

function matches(table: TableSpec, row: AtoRecord, c: QueryInput["where"][number]): boolean {
  if (blank(c.value)) return true;
  const field = Object.hasOwn(table.fields, c.field) ? table.fields[c.field] : undefined;
  const norm = (v: unknown) => {
    if (!field) return v;
    const r = checkValue(field, v);
    return r.ok ? r.value : undefined;
  };
  const v = row[c.field];
  switch (c.op) {
    case "empty":
      return c.value ? blank(v) : !blank(v);
    case "contains":
      return foldText(String(v ?? "")).includes(foldText(String(c.value)));
    case "in":
      return Array.isArray(c.value) && (c.value.length === 0 || c.value.map(norm).includes(v));
    case "eq":
      return v === norm(c.value);
    case "ne":
      return v !== norm(c.value);
    default: {
      const want = norm(c.value);
      if (blank(v) || want === undefined) return false;
      const d = compare(v, want);
      return c.op === "gt" ? d > 0 : c.op === "gte" ? d >= 0 : c.op === "lt" ? d < 0 : d <= 0;
    }
  }
}

export function createFakeExtensions(log: (method: string, ...args: unknown[]) => void, now: () => Date) {
  let seq = 0;
  const fake: FakeExtensions = {
    installs: [],
    records: new Map(),
    levels: new Map(),
    nextPreview: null,
    answerCall: () => ({ ok: false, problem: { code: "key_missing", status: null, retryAt: null } }),
    agentRuns: [],
    startRun: (extensionId, input) => {
      const n = ++seq;
      return {
        id: `ar-${n}`,
        extensionId,
        agentId: input.agentId,
        runId: `run-${n}`,
        roomId: `room-${n}`,
        status: "running",
        code: null,
        answer: null,
        why: null,
        failedText: null,
        current: null,
        continuedChannelId: null,
        createdAt: now().toISOString(),
        endedAt: null,
      };
    },
    endRun(id, patch) {
      const run = fake.agentRuns.find((r) => r.id === id);
      if (!run) throw new Error(`no agent run ${id}`);
      Object.assign(run, { endedAt: now().toISOString() }, patch);
      return clone(run);
    },
    add(bundle, patch = {}) {
      const was = fake.installs.find((i) => i.key === bundle.manifest.id);
      const at = now().toISOString();
      const detail = summaryOf(
        bundle,
        was?.id ?? `ext-${++seq}`,
        { installedAt: was?.installedAt ?? at, updatedAt: at },
        { ...(was ? { status: was.status, source: was.source, sourceUrl: was.sourceUrl } : {}), ...patch },
      );
      fake.installs = was ? fake.installs.map((i) => (i.id === was.id ? detail : i)) : [...fake.installs, detail];
      if (!was) fake.records.set(detail.id, new Map());
      return detail;
    },
    previewOf(bundle, patch = {}) {
      const m = bundle.manifest;
      const current = fake.installs.find((i) => i.key === m.id) ?? null;
      const capabilities = capabilitiesOf(bundle);
      return {
        sha256: `sha-${m.id}-${m.version}`,
        key: m.id,
        version: m.version,
        name: textOf(bundle, m.name),
        description: m.description === undefined ? null : textOf(bundle, m.description),
        publisher: { name: m.publisher.name, url: m.publisher.url ?? null, email: null },
        icon: m.icon ?? null,
        homepage: m.homepage ?? null,
        license: m.license ?? null,
        signed: null,
        pages: m.pages.map((p) => ({ view: p.view, label: textOf(bundle, p.label), icon: p.icon ?? null })),
        tables: tablesOf(bundle),
        capabilities,
        current: current && { id: current.id, version: current.version, signed: current.signed },
        changes: capabilityChanges(current ? current.capabilities : null, capabilities),
        blocked: null,
        readme: null,
        bundle,
        ...patch,
      };
    },
    client: undefined as unknown as ApiClient["extensions"],
  };
  const one = (id: string) => {
    const found = fake.installs.find((i) => i.id === id);
    if (!found) throw new ApiError(404, "extension.not_found", "Extension not found");
    return found;
  };
  const agentRunOf = (extensionId: string, id: string) => {
    const run = fake.agentRuns.find((r) => r.id === id && r.extensionId === extensionId);
    if (!run) throw new ApiError(404, "extension.agent_run.not_found", "Not found");
    return run;
  };
  const tableOf = (ext: ExtensionDetail, name: string) => {
    const t = Object.hasOwn(ext.bundle.schema.tables, name) ? ext.bundle.schema.tables[name] : undefined;
    if (!t) throw new ApiError(400, "extension.no_table", `The extension has no table "${name}"`);
    return t;
  };
  /** A content table's records as the server serves them: newest first reads them in their file's order. */
  const contentOf = (ext: ExtensionDetail, table: string, locale: string | undefined): AtoRecord[] => {
    const tr = translationsOf(ext.bundle);
    const chain = localeChain([locale || tr.defaultLocale], Object.keys(ext.bundle.locales), tr.defaultLocale);
    const by = packageAuthor(ext.key);
    return (ext.bundle.content?.[table] ?? [])
      .map((c) => ({
        id: c.id,
        createdAt: ext.installedAt,
        updatedAt: ext.updatedAt,
        createdBy: by,
        updatedBy: by,
        ...readContent(c, tr, chain),
      }))
      .reverse();
  };
  const rowsOf = (ext: ExtensionDetail, table: string) => {
    const tables = fake.records.get(ext.id) ?? new Map<string, AtoRecord[]>();
    fake.records.set(ext.id, tables);
    const rows = tables.get(table) ?? [];
    tables.set(table, rows);
    return rows;
  };
  const run = (ext: ExtensionDetail, q: QueryInput, locale?: string): QueryResult => {
    const table = tableOf(ext, q.table);
    const rows = table.content === true ? contentOf(ext, q.table, locale) : rowsOf(ext, q.table);
    if (q.id !== undefined) return { record: clone(rows.find((r) => r.id === q.id) ?? null) };
    const words = foldText(q.search ?? "")
      .split(/\s+/)
      .filter(Boolean);
    let found = rows.filter(
      (r) =>
        (q.where ?? []).every((c) => matches(table, r, c)) && words.every((w) => searchTextOf(table, r).includes(w)),
    );
    if (q.count) return { value: found.length };
    if (q.sum)
      return {
        value: found.reduce((n, r) => n + (typeof r[q.sum ?? ""] === "number" ? Number(r[q.sum ?? ""]) : 0), 0),
      };
    const order = q.order;
    found = order
      ? [...found].sort((a, b) => {
          if (blank(a[order]) !== blank(b[order])) return blank(a[order]) ? 1 : -1;
          const d = compare(a[order], b[order]);
          return q.desc ? -d : d;
        })
      : [...found].reverse();
    return { rows: clone(found.slice(0, Math.min(q.limit ?? 100, 500))) };
  };
  fake.client = {
    list: async () =>
      clone(fake.installs.map(({ bundle: _b, tables: _t, capabilities: _c, currency: _m, readme: _r, ...s }) => s)),
    // Its content isn't sent: its queries read it (ADR 0275 §12).
    get: async (_orgId, id) => {
      const ext = one(id);
      return clone({ ...ext, bundle: { ...ext.bundle, content: {} } });
    },
    preview: async (_orgId, source) => {
      log("extensions.preview", source);
      if (!fake.nextPreview) throw new ApiError(400, "extension.not_a_package", "This file isn't a .agentes package");
      const { bundle: _b, ...preview } = fake.nextPreview;
      return clone(preview);
    },
    install: async (_orgId, input) => {
      log("extensions.install", input);
      const next = fake.nextPreview;
      if (!next) throw new ApiError(400, "extension.no_package", "Pick a .agentes file or give its address");
      if (input.sha256 !== next.sha256) throw new ApiError(409, "extension.package_changed", "The package changed");
      const unseen = next.changes.filter((c) => !input.accept.includes(c));
      if (unseen.length) throw new ApiError(409, "extension.consent_needed", "It may do more", { changes: unseen });
      const { bundle: _b, tables: _t, capabilities: _c, currency: _m, readme: _r, ...summary } = fake.add(next.bundle);
      return clone(summary);
    },
    setStatus: async (_orgId, id, status) => {
      log("extensions.setStatus", id, status);
      const ext = one(id);
      fake.installs = fake.installs.map((i) => (i.id === id ? { ...i, status } : i));
      const { bundle: _b, tables: _t, capabilities: _c, currency: _m, readme: _r, ...summary } = { ...ext, status };
      return clone(summary);
    },
    remove: async (_orgId, id) => {
      log("extensions.remove", id);
      one(id);
      fake.installs = fake.installs.filter((i) => i.id !== id);
      fake.records.delete(id);
      fake.levels.delete(id);
    },
    query: async (_orgId, id, queries, locale) => {
      const ext = one(id);
      return queries.map((q): ExtensionQueryResult => {
        try {
          return { ok: true, result: run(ext, q, locale) };
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          return { ok: false, error: { code: error.code, message: error.message } };
        }
      });
    },
    write: async (_orgId, id, w, options) => {
      log("extensions.write", id, w, options);
      const ext = one(id);
      const table = tableOf(ext, w.table);
      const op = `${w.table}.${w.op}`;
      const fields = ext.bundle.ops[op];
      if (!fields) throw new ApiError(403, "extension.op_not_allowed", "The extension's screens don't do this");
      if (ext.bundle.manifest.sensitive.includes(op) && !w.confirmed) {
        throw new ApiError(409, "extension.confirm_needed", "This needs a confirmation");
      }
      const rows = rowsOf(ext, w.table);
      const at = now().toISOString();
      if (w.op === "delete") {
        const i = rows.findIndex((r) => r.id === w.id);
        if (i < 0) throw new ApiError(404, "extension.record_not_found", "Record not found");
        rows.splice(i, 1);
        return null;
      }
      const checked = checkRecord(table, w.values ?? {}, w.op, new Set(fields));
      if (!checked.ok) {
        throw new ApiError(422, "extension.invalid_record", "Some fields need a fix", { problems: checked.problems });
      }
      if (w.op === "insert") {
        const record: AtoRecord = {
          ...checked.values,
          id: `rec-${++seq}`,
          createdAt: at,
          updatedAt: at,
          createdBy: "user:me",
          updatedBy: "user:me",
        };
        rows.push(record);
        return clone(record);
      }
      const i = rows.findIndex((r) => r.id === w.id);
      const current = rows[i];
      if (!current) throw new ApiError(404, "extension.record_not_found", "Record not found");
      const next: AtoRecord = { ...current, updatedAt: at };
      for (const [k, v] of Object.entries(checked.values)) {
        if (v === null) delete next[k];
        else next[k] = v;
      }
      rows[i] = next;
      return clone(next);
    },
    runCalls: async (_orgId, id, calls) => {
      log("extensions.runCalls", id, calls);
      const ext = one(id);
      const specs = calls.map((c) => ext.bundle.connections[c.connection]?.calls[c.call]);
      if (specs.some((s) => !s))
        throw new ApiError(400, "extension.bad_call", "The extension doesn't declare this call");
      const writes = specs.filter((s) => s?.method !== "GET");
      if (writes.length > 0 && calls.length > 1) throw new ApiError(400, "extension.bad_call", "A write goes alone");
      if (writes[0]?.sensitive && calls[0]?.confirmed !== true) {
        throw new ApiError(409, "extension.confirm_needed", "Confirm this first");
      }
      return calls.map((c) => fake.answerCall(c));
    },
    agents: async (_orgId, id) =>
      [...(fake.levels.get(id) ?? new Map<string, ExtensionLevel>())]
        .filter(([, level]) => level !== "none")
        .map(([agentId, level]) => ({ agentId, level })),
    agentExtensions: async (_orgId, agentId) =>
      fake.installs.map((i) => ({ extensionId: i.id, level: fake.levels.get(i.id)?.get(agentId) ?? "none" })),
    setAgentLevel: async (_orgId, agentId, extensionId, level) => {
      log("extensions.setAgentLevel", agentId, extensionId, level);
      one(extensionId);
      const levels = fake.levels.get(extensionId) ?? new Map<string, ExtensionLevel>();
      levels.set(agentId, level);
      fake.levels.set(extensionId, levels);
      return { extensionId, level };
    },
    startAgentRun: async (_orgId, extensionId, input) => {
      log("extensions.startAgentRun", extensionId, input);
      one(extensionId);
      const run = fake.startRun(extensionId, input);
      fake.agentRuns.push(run);
      return clone(run);
    },
    // Only the person's own request, by its id; another's, or one gone, isn't there.
    getAgentRun: async (_orgId, extensionId, id) => clone(agentRunOf(extensionId, id)),
    stopAgentRun: async (_orgId, extensionId, id) => {
      log("extensions.stopAgentRun", id);
      const run = agentRunOf(extensionId, id);
      // One that already ended comes back as it is.
      if (run.status === "running")
        Object.assign(run, { status: "stopped", code: "stopped", endedAt: now().toISOString() });
      return clone(run);
    },
    continueAgentRun: async (_orgId, extensionId, id) => {
      log("extensions.continueAgentRun", id);
      const run = agentRunOf(extensionId, id);
      if (run.status === "running")
        throw new ApiError(409, "extension.agent_run.nothing_to_continue", "It is still working");
      run.continuedChannelId ??= `dm-${run.agentId}`;
      return { channelId: run.continuedChannelId };
    },
    // The server's own address for a cover's picture, as the real client builds it (ADR 0275 §11).
    coverUrl: (orgId, extensionId, source, width) =>
      `/api/app/organizations/${orgId}/extensions/${extensionId}/cover?${new URLSearchParams({ source, width: String(width) })}`,
  };
  return fake;
}
