/**
 * Test fake — extensions (ADR 0275), same shapes as the server's `…/extensions*` routes. Empty until a test installs
 * a package (`fake.add`, with a bundle read by `@agenteschat/ato`) or sets the next preview (`fake.nextPreview`, made
 * by `fake.previewOf` as the server makes one). Names are in the tests' language (pt-BR), as the server answers in the
 * person's; a package of an installed extension updates it in place, keeping its id and its records. Records live in
 * memory per install and table, written through the same checks as the server's (`checkRecord`, the fields the
 * extension's screens write, sensitive operations confirmed) and read with the same conditions, search, order, count
 * and sum; a content table's records come from its package, read in the language asked (ADR 0275 §12). Changes are
 * logged; reads are not. Calls of a package's outside services (ADR 0276) are all logged and answered by
 * `fake.answerCall`, as the server answers them; a write goes alone and a sensitive one only confirmed. A service's
 * workspace key is kept as the server says it (`fake.keys`, never a value): saving one is checked by `fake.checkKey`
 * first (a refusal keeps nothing), only who manages credentials (`fake.canManage`) changes it, and the log has each
 * part's length, never its value. An agent asked to work in place on a screen (ADR 0275) is taken running by
 * `fake.startRun` (a test refuses it by throwing there); the test ends it with `fake.endRun`, as the agent's answer
 * would, and says so on the socket as the server does.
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
  type HostSpec,
  IDENTITY_SHARES,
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
  ExtensionConnection,
  ExtensionConnectionInfo,
  ExtensionCredentialState,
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
  /** Per install, per service: its workspace key's state, as the server answers it to who manages credentials. */
  keys: Map<string, Map<string, ExtensionCredentialState>>;
  /**
   * How a service answers the check of a key being saved (by default it accepts it as `octo`): an account, accepted
   * without naming one, `refused` (nothing is kept) or `silent` (kept, unchecked).
   */
  checkKey: (name: string, parts: Record<string, string>) => { account: string | null } | "refused" | "silent";
  /** The person manages credentials (the server's `canManage`): only then a key's hint and item, and changes. */
  canManage: boolean;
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

/**
 * As the server says it: Read where any table lets agents read or a service offers them a read, Read and write where
 * any lets them write or a service offers them a write (ADR 0276 §6.7).
 */
function agentLevelsOf(bundle: Bundle): ("read" | "write")[] {
  const { tables, connections = [] } = capabilitiesOf(bundle);
  const offers = (names: (c: (typeof connections)[number]) => string[]) =>
    connections.some((c) => names(c).some((n) => c.agents.includes(n)));
  return [
    ...(tables.some((t) => t.agents.read) || offers((c) => c.reads) ? (["read"] as const) : []),
    ...(tables.some((t) => t.agents.write || t.agents.delete) || offers((c) => c.writes) ? (["write"] as const) : []),
  ];
}

/** The fixed host a service reaches; null when the workspace sets it. */
const hostOf = (host: HostSpec) => (typeof host === "string" ? host : null);

/** The hosts an agent reaches at each level, as the server says them (ADR 0276 §7.5). */
function agentHostsOf(bundle: Bundle): ExtensionSummary["agentHosts"] {
  const read = new Set<string>();
  const write = new Set<string>();
  for (const spec of Object.values(bundle.connections ?? {})) {
    const host = hostOf(spec.host);
    if (!host) continue;
    for (const call of Object.values(spec.calls)) if (call.agents) (call.method === "GET" ? read : write).add(host);
  }
  return { read: [...read].sort(), write: [...write].sort() };
}

/** A package's outside services as the install review says them (the server's `connectionsInfoOf`). */
function connectionsInfoOf(bundle: Bundle): ExtensionConnectionInfo[] {
  const caps = new Map((capabilitiesOf(bundle).connections ?? []).map((c) => [c.name, c]));
  return Object.entries(bundle.connections ?? {}).map(([name, spec]) => {
    const cap = caps.get(name);
    const calls = Object.entries(spec.calls);
    const label = (t: AtoText, fallback: string) => textOf(bundle, t) || fallback;
    const sends: string[] = [];
    for (const [, call] of calls)
      for (const [param, p] of Object.entries(call.params)) {
        const said = p.label ? label(p.label, param) : param;
        if (!sends.includes(said)) sends.push(said);
      }
    return {
      name,
      label: label(spec.label, name),
      host: hostOf(spec.host),
      hostSet: typeof spec.host === "string" ? "package" : spec.host.from === "settings" ? "workspace" : "token",
      under: typeof spec.host === "string" ? null : spec.host.under,
      asks: { workspace: spec.credentials.workspace?.get ?? null, person: spec.credentials.person?.get ?? null },
      password: cap?.password ?? false,
      queryKey: cap?.queryKey ?? false,
      identity: cap?.identity ?? false,
      shares: IDENTITY_SHARES.filter((s) => cap?.shares.includes(s)),
      link: cap?.link ?? null,
      fallback:
        spec.credentials.workspace !== null &&
        spec.credentials.person !== null &&
        calls.some(([, c]) => c.credential === "either"),
      reads: calls.filter(([, c]) => c.method === "GET").map(([n, c]) => ({ name: n, label: label(c.label, n) })),
      writes: calls
        .filter(([, c]) => c.method !== "GET")
        .map(([n, c]) => ({ name: n, label: label(c.label, n), sensitive: c.sensitive })),
      sends,
      agents: calls
        .filter(([, c]) => c.agents)
        .map(([n, c]) => ({
          name: n,
          label: label(c.label, n),
          write: c.method !== "GET",
          sensitive: c.method !== "GET" && c.sensitive,
        })),
    };
  });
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
    connections: Object.entries(bundle.connections ?? {}).map(([name, spec]) => ({
      name,
      label: textOf(bundle, spec.label) || name,
      host: hostOf(spec.host),
      needs: { workspace: spec.credentials.workspace?.get ?? null, person: spec.credentials.person?.get ?? null },
    })),
    agentHosts: agentHostsOf(bundle),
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
    keys: new Map(),
    checkKey: () => ({ account: "octo" }),
    canManage: true,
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
        connections: connectionsInfoOf(bundle),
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
  /** An install's services as its settings show them (the server's `listExtensionConnections`), never a value. */
  const connectionsOf = (ext: ExtensionDetail): ExtensionConnection[] =>
    Object.entries(ext.bundle.connections ?? {}).map(([name, spec]) => {
      const workspace = spec.credentials.workspace;
      const state = fake.keys.get(ext.id)?.get(name) ?? null;
      return {
        name,
        label: textOf(ext.bundle, spec.label) || name,
        host: hostOf(spec.host),
        hostSet: typeof spec.host === "string" ? "package" : spec.host.from === "settings" ? "workspace" : "token",
        needs: { workspace: workspace?.get ?? null, person: spec.credentials.person?.get ?? null },
        parts: Object.entries(workspace?.parts ?? {}).map(([part, p]) => ({
          name: part,
          label: textOf(ext.bundle, p.label) || part,
          secret: p.secret,
          help: p.help ? textOf(ext.bundle, p.help) || null : null,
        })),
        checks: Boolean(workspace?.check),
        workspace: state && (fake.canManage ? state : { ...state, hint: null, itemId: null }),
        you: null,
        canManage: fake.canManage,
        identityKey:
          fake.canManage && spec.identity
            ? {
                issuer: "https://agentes.test",
                workspace: "w-pseudo",
                extension: "e-pseudo",
                keys: [{ kty: "OKP", crv: "Ed25519", x: "pub-key", kid: "k1", alg: "EdDSA", use: "sig" }],
                jwksUrl: "https://agentes.test/api/extension-identity/w-pseudo/jwks.json",
              }
            : null,
        help: workspace?.help ? textOf(ext.bundle, workspace.help) || null : null,
        url: workspace?.url ?? null,
      };
    });
  /** A service of an install that takes a workspace key, for who manages credentials only. */
  const keyedService = (ext: ExtensionDetail, name: string) => {
    if (!fake.canManage)
      throw new ApiError(403, "vault.team_needs_permission", "Team keys take the permission to manage credentials");
    const spec = Object.hasOwn(ext.bundle.connections ?? {}, name) ? ext.bundle.connections[name] : undefined;
    if (!spec) throw new ApiError(404, "extension.no_connection", "The extension has no such service");
    if (!spec.credentials.workspace)
      throw new ApiError(400, "extension.no_key_needed", "This service needs no key here");
    return spec;
  };
  /** Saves a key as the server does: checked first, nothing kept when refused. */
  const keep = (
    ext: ExtensionDetail,
    name: string,
    parts: Record<string, string>,
    patch: Partial<ExtensionCredentialState>,
  ) => {
    const answer = fake.checkKey(name, parts);
    if (answer === "refused") throw new ApiError(400, "extension.key_refused", "The service refused this key");
    const keys = fake.keys.get(ext.id) ?? new Map<string, ExtensionCredentialState>();
    fake.keys.set(ext.id, keys);
    const was = keys.get(name);
    const secret = Object.values(parts).at(-1) ?? "";
    keys.set(name, {
      status: "connected",
      reason: null,
      account: answer === "silent" ? null : answer.account,
      pendingAccount: null,
      hint: secret ? secret.slice(-4) : (was?.hint ?? null),
      setBy: was?.setBy ?? { id: "u-walter", name: "Walter" },
      setAt: was?.setAt ?? now().toISOString(),
      lastUsedAt: null,
      itemId: was?.itemId ?? `vi-key-${++seq}`,
      source: null,
      boundOnly: true,
      picked: false,
      ...patch,
    });
    const connection = connectionsOf(ext).find((c) => c.name === name);
    return clone({ connection: connection as ExtensionConnection, checked: answer !== "silent" });
  };
  /** What a request sent of a key: each part's length, never its value. */
  const lengths = (parts: Record<string, string>) =>
    Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.length]));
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
      fake.keys.delete(id);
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
    connections: async (_orgId, id) => clone(connectionsOf(one(id))),
    bindCredential: async (_orgId, id, name, input) => {
      log(
        "extensions.bindCredential",
        id,
        name,
        "create" in input
          ? { create: { parts: lengths(input.create.parts), access: input.create.access ?? null } }
          : input,
      );
      const ext = one(id);
      keyedService(ext, name);
      if ("create" in input) return keep(ext, name, input.create.parts, {});
      return keep(ext, name, {}, { itemId: input.itemId, boundOnly: input.boundOnly, picked: true, hint: null });
    },
    replaceCredential: async (_orgId, id, name, parts) => {
      log("extensions.replaceCredential", id, name, lengths(parts));
      const ext = one(id);
      keyedService(ext, name);
      if (!fake.keys.get(id)?.get(name)) throw new ApiError(400, "extension.no_key", "This service has no key yet");
      return keep(ext, name, parts, {});
    },
    confirmCredential: async (_orgId, id, name, account) => {
      log("extensions.confirmCredential", id, name, account);
      const ext = one(id);
      keyedService(ext, name);
      const state = fake.keys.get(id)?.get(name);
      if (!state || state.pendingAccount !== account)
        throw new ApiError(409, "extension.account_moved", "It changed again meanwhile");
      fake.keys.get(id)?.set(name, { ...state, status: "connected", account, pendingAccount: null });
      return clone({ connection: connectionsOf(ext).find((c) => c.name === name) as ExtensionConnection });
    },
    removeCredential: async (_orgId, id, name) => {
      log("extensions.removeCredential", id, name);
      keyedService(one(id), name);
      fake.keys.get(id)?.delete(name);
    },
    rotateIdentityKey: async (_orgId, id) => {
      log("extensions.rotateIdentityKey", id);
      const info = connectionsOf(one(id)).find((c) => c.identityKey)?.identityKey;
      if (!info) throw new ApiError(400, "extension.no_identity", "No service of this extension is told who asks");
      return clone({ ...info, keys: [...info.keys, { kty: "OKP", crv: "Ed25519", x: "new-key", kid: "k2" }] });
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
