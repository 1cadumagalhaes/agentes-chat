import {
  type AtoRecord,
  type AtoToolSpec,
  type Bundle,
  buildRequest,
  type CallSpec,
  type CallToolSpec,
  type CallValue,
  type ConnectionSpec,
  callToolSpecs,
  cleanLabel,
  LIMITS,
  type ProblemCode,
  toolPrefixes,
  toolSpecs,
} from "@agenteschat/ato";
import { and, type Database, eq, inArray, schema } from "@agenteschat/db";
import { isScreenRun, runAuthorityById } from "../authority";
import { ForbiddenError, NotFoundError, TooManyError, ValidationError } from "../errors";
import { getMembership, requirePermission } from "../organizations";
import { bodyRefusal, outboundRefusal } from "../outbound";
import { routineCreatorOf } from "../requester";
import { soleReader } from "../right-hand";
import type { CallCheck, ToolContext, ToolDefinition, ToolOutput, ToolSource } from "../tools/types";
import { EXTENSION_READ, EXTENSION_WRITE } from "./access";
import { type CallRun, type ConnectionDeps, declaredCall, runCall } from "./connections";
import { credentialAllowed, currentHost } from "./credential-use";
import { workspaceCurrency } from "./currency";
import { type PersonAccessReader, type PersonExtensionAccess, personExtensionAccess } from "./person-access";
import { queryRecords, type RecordDeps, type RecordQuery, tableOf, writeRecord } from "./records";
import { activeExtension, type LoadedExtension, lightExtensions, loadBundle, textsOf } from "./store";

const { agentScopes, agents, users } = schema;

/**
 * An extension's tables as tools for the agents granted it (ADR 0275 §7): `<prefix>_<table>_find`, `_create`,
 * `_update` and `_delete`, from `toolSpecs`, with the install as their connection, so the Tool Gateway checks the
 * agent's grant (`extension:read`, `extension:write`) on every call, asks a person before each call of an operation
 * the extension marked sensitive, and frames every answer as outside data (`external`): records hold whatever people,
 * customers and agents wrote. To the run policy a find is a read and a write an internal change (`toolKind`): the
 * records are the workspace's own, so a routine updates them as it would an issue, and no write is an action outside
 * the workspace for the team's record (ADR 0064). The extension's guide for agents (`agents.md`) reaches a run the same way a connected
 * server's instructions do. A write goes through `writeRecord`, the same rules as a person's screen.
 *
 * Its outside services' calls (ADR 0276 §6.7) are tools too, `<prefix>_<connection>_<call>`: a read at the agent's
 * Read level, a write at Read and write that acts outside the workspace (routines ask, the team's record sees its
 * address), a sensitive write an approval. Each call is checked before it runs or anyone is asked (`checkCallTool`).
 */

/** How much of an extension's guide for agents a run reads. */
const GUIDE_CHARS = 4000;
/** How much of one record, and of one answer, a tool hands the model. */
const RECORD_CHARS = 4000;
const ANSWER_CHARS = 40_000;

const str = (v: unknown) => (typeof v === "string" ? v : "");

function guideOf(bundle: Bundle): string | undefined {
  const guide = bundle.guide?.trim();
  return guide ? guide.slice(0, GUIDE_CHARS) : undefined;
}

/** Names for the people and agents a set of records mentions, so an agent can say who did what. */
async function namesOf(db: Database, records: readonly AtoRecord[], bundle: Bundle, table: string) {
  const userIds = new Set<string>();
  const agentIds = new Set<string>();
  const spec = tableOf(bundle, table);
  const add = (ref: unknown) => {
    const v = str(ref);
    if (v.startsWith("user:")) userIds.add(v.slice(5));
    else if (v.startsWith("agent:")) agentIds.add(v.slice(6));
  };
  for (const r of records) {
    add(r.createdBy);
    add(r.updatedBy);
    for (const [key, field] of Object.entries(spec.fields)) {
      if (field.type === "person" && str(r[key])) userIds.add(str(r[key]));
      if (field.type === "agent" && str(r[key])) agentIds.add(str(r[key]));
    }
  }
  const uuid = /^[0-9a-f-]{36}$/i;
  const people = userIds.size
    ? await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, [...userIds].slice(0, 200)))
    : [];
  const bots = [...agentIds].filter((id) => uuid.test(id));
  const named = bots.length
    ? await db
        .select({ id: agents.id, name: agents.name })
        .from(agents)
        .where(inArray(agents.id, bots.slice(0, 200)))
    : [];
  return [
    ...people.map((p) => `${p.id} (user:${p.id}) = ${cleanLabel(p.name, 80)}`),
    ...named.map((a) => `${a.id} (agent:${a.id}) = ${cleanLabel(a.name, 80)}`),
  ];
}

const recordText = (r: AtoRecord) => JSON.stringify(r).slice(0, RECORD_CHARS);

/** A person who reaches nothing of the extension (no longer a member). */
const NOTHING: PersonExtensionAccess = { readsTable: () => false, seesField: () => false };

/**
 * What a screen's run may read (ADR 0275 §6.2): never more of the extension than the person who asked, as
 * `personExtensionAccess` (the one place a person's access is decided) says. Who is behind the run is the one gate's
 * (`authority.ts`); only a background run can be a screen's, and not one the executor read as no screen's
 * (`ToolContext.screen`). Null for any other run, which reads as its agent.
 */
async function screenReader(
  deps: ExtensionToolDeps,
  ctx: ToolContext,
  ext: LoadedExtension,
): Promise<PersonExtensionAccess | null> {
  if (!ctx.background || !ctx.runId || ctx.screen === null) return null;
  const authority = await runAuthorityById(ctx.db, ctx.orgId, ctx.runId);
  if (!isScreenRun(authority)) return null;
  const membership = await getMembership(ctx.db, authority.personId, ctx.orgId);
  if (!membership) return NOTHING;
  return (deps.personAccess ?? personExtensionAccess)(ctx.db, membership, ext);
}

/**
 * Why a screen's run can't make this find for its person, or null: a table they don't read, or a filter or a search
 * through a field they don't see (it would tell its values all the same).
 */
function findRefusal(ext: LoadedExtension, query: RecordQuery, access: PersonExtensionAccess, item: string) {
  if (!access.readsTable(query.table))
    return `The person you work for can't read ${item} records, so you can't either.`;
  const table = tableOf(ext.bundle, query.table);
  const hidden = (field: string) => Object.hasOwn(table.fields, field) && !access.seesField(query.table, field);
  const filtered = (query.where ?? []).find((c) => hidden(c.field));
  if (filtered) return `The person you work for can't see "${filtered.field}", so you can't filter by it.`;
  // A search looks through the title and every text field (`searchTextOf`).
  const searched = Object.entries(table.fields).filter(
    ([key, f]) => key === table.title || ["text", "email", "url", "phone"].includes(f.type),
  );
  if (query.search !== undefined && searched.some(([key]) => hidden(key))) {
    return "The person you work for can't see some of the fields a search looks through: filter by the fields they see instead.";
  }
  return null;
}

/** A record with only the fields its person sees (the record's own id, times and authors stay). */
function seenBy(r: AtoRecord, table: string, fields: Record<string, unknown>, access: PersonExtensionAccess) {
  return Object.fromEntries(
    Object.entries(r).filter(([key]) => !Object.hasOwn(fields, key) || access.seesField(table, key)),
  ) as AtoRecord;
}

function problemsText(problems: readonly { field: string; message: string }[]) {
  return problems.map((p) => (p.field ? `${p.field}: ${p.message}` : p.message)).join("\n");
}

function findQuery(spec: AtoToolSpec, input: Record<string, unknown>): RecordQuery {
  const filters =
    input.filters && typeof input.filters === "object" && !Array.isArray(input.filters)
      ? (input.filters as Record<string, unknown>)
      : {};
  const limit = typeof input.limit === "number" ? input.limit : 20;
  return {
    table: spec.table,
    ...(typeof input.id === "string" ? { id: input.id } : {}),
    where: Object.entries(filters).map(([field, value]) => ({ field, op: "eq" as const, value })),
    ...(typeof input.search === "string" ? { search: input.search } : {}),
    limit: Math.max(1, Math.min(limit, LIMITS.toolRows)),
  };
}

async function runTool(
  deps: ExtensionToolDeps,
  extensionId: string,
  spec: AtoToolSpec,
  item: string,
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolOutput> {
  try {
    const ext = await activeExtension(ctx.db, ctx.orgId, extensionId);
    if (spec.op === "find") {
      const query = findQuery(spec, input);
      // A screen's run reads for its person: what they can't read never reaches it (and so never its answer).
      const person = await screenReader(deps, ctx, ext);
      const refused = person ? findRefusal(ext, query, person, item) : null;
      if (refused) return { content: refused, isError: true };
      const result = await queryRecords(ctx.db, ext, query);
      const found = "rows" in result ? result.rows : "record" in result && result.record ? [result.record] : [];
      const fields = tableOf(ext.bundle, spec.table).fields;
      const records = person ? found.map((r) => seenBy(r, spec.table, fields, person)) : found;
      if (records.length === 0) {
        return { content: "id" in input ? `No ${item} with that id.` : `No ${item} found.`, data: { count: 0 } };
      }
      const names = await namesOf(ctx.db, records, ext.bundle, spec.table);
      let body = records.map(recordText).join("\n");
      if (body.length > ANSWER_CHARS) body = `${body.slice(0, ANSWER_CHARS)}\n[cut: ask for fewer]`;
      // Content came with the extension, in its own order (ADR 0275 §12).
      const order = tableOf(ext.bundle, spec.table).content ? "as the extension orders them" : "newest first";
      const head = records.length === 1 ? `1 ${item}:` : `${records.length} records (${item}), ${order}:`;
      const tail = names.length ? `\nPeople and agents named: ${names.join("; ")}` : "";
      return { content: `${head}\n${body}${tail}`, data: { count: records.length } };
    }
    const { id, ...values } = input;
    const result = await writeRecord(
      ctx.db,
      deps,
      ext,
      { type: "agent", agentId: ctx.agentId },
      spec.op === "create"
        ? { op: "insert", table: spec.table, values }
        : spec.op === "update"
          ? { op: "update", table: spec.table, id: str(id), values }
          : { op: "delete", table: spec.table, id: str(id) },
    );
    if (!result.ok) return { content: `Not saved:\n${problemsText(result.problems)}`, isError: true };
    if (!result.record) return { content: `Deleted the ${item} ${str(id)}.`, data: { id: str(id) } };
    const verb = spec.op === "create" ? "Created" : "Updated";
    return {
      content: `${verb} the ${item} ${result.record.id}:\n${recordText(result.record)}`,
      data: { id: result.record.id },
    };
  } catch (error) {
    if (
      error instanceof ValidationError ||
      error instanceof NotFoundError ||
      error instanceof ForbiddenError ||
      error instanceof TooManyError
    ) {
      return { content: error.message, isError: true };
    }
    throw error;
  }
}

function describeCall(name: string, spec: AtoToolSpec, item: string, input: Record<string, unknown>) {
  const verb = { find: "find", create: "create", update: "change", delete: "delete" }[spec.op];
  return {
    title: `${name}: ${verb} ${item}`,
    detail: Object.entries(input)
      .map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
      .join(" · "),
  };
}

// ── Calls of outside services (ADR 0276 §6.7) ─────────────────────────────────────────────────────────────────────

/**
 * What a call tool needs besides the records': the Vault's keys, the secret, our address. Without them, no call tools.
 * `personAccess`: what a screen's person reaches (`personExtensionAccess` when absent).
 */
export type ExtensionToolDeps = RecordDeps & Partial<ConnectionDeps> & { personAccess?: PersonAccessReader };

const callDepsOf = (deps: ExtensionToolDeps): ConnectionDeps | null =>
  deps.secret && deps.issuer && deps.keyWrapper && deps.keyWrappers && deps.sources ? (deps as ConnectionDeps) : null;

/** A call's problem for the model, as the apps say it (`extensions.problem.*` in English), naming the service. */
function problemSentence(code: ProblemCode, service: string, retryAt: string | null = null): string {
  switch (code) {
    case "key_missing":
      return `${service} isn't connected yet. Someone who manages credentials adds its key in the extension's settings.`;
    case "key_refused":
      return `${service} refused the workspace's key. Someone who manages credentials can reconnect it.`;
    case "key_not_shared":
      return `The workspace's key for ${service} isn't shared with this agent for this conversation. Ask someone who manages credentials.`;
    case "account_missing":
      return `The person who asked hasn't connected their ${service} account.`;
    case "account_refused":
      return `${service} refused the account of the person who asked. They can reconnect it.`;
    case "person_only":
      return `This uses each person's own ${service} account, so it works only in a DM or a room only the person who asked reads.`;
    case "link_pending":
      return `${service} is waiting for one of its admins to confirm this workspace.`;
    case "forbidden":
      return `${service} says this account doesn't allow this.`;
    case "rate_limited":
      return `${service} asked to wait.${retryAt ? ` Try again after ${retryAt}.` : " Try again in a moment."}`;
    case "busy":
      return "Too many requests from this extension right now. Try again in a minute.";
    case "unavailable":
      return `${service} isn't answering. Try again in a moment.`;
    case "bad_answer":
      return `${service} answered something this extension doesn't understand.`;
    case "moved":
      return `${service} says this moved.`;
    case "not_found":
      return `${service} didn't find it.`;
    case "rejected":
      return `${service} didn't accept the request.`;
  }
}

/**
 * Who is behind the run, as a call reads it (§3A.4, §6.6): the person who asked, else the routine's creator, else
 * nobody; and whether the person who asked is the only one who reads the answer.
 */
async function callRunOf(ctx: ToolContext): Promise<CallRun> {
  const authority = await runAuthorityById(ctx.db, ctx.orgId, ctx.runId);
  const asked = authority.kind === "person" ? authority.personId : null;
  const reader = asked && ctx.channelId ? await soleReader(ctx.db, ctx.channelId, ctx.agentId) : null;
  return {
    runId: ctx.runId,
    channelId: ctx.channelId,
    personId: asked ?? routineCreatorOf(authority),
    behind: authority.kind === "person" ? "person" : authority.kind === "routine" ? "routine" : "unattended",
    soleReader: asked !== null && reader === asked,
  };
}

/** A tool's input as a call's params: plain values only (the schema already says which). */
function callParams(input: Record<string, unknown>): Record<string, string | number | boolean> | null {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === null || v === undefined) continue;
    if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") return null;
    out[k] = v;
  }
  return out;
}

/** The address a call goes to (as `runCall` makes it), and the text a write sends in its body. */
function callUrl(spec: ConnectionSpec, call: CallSpec, params: Record<string, string | number | boolean>) {
  const built = buildRequest(call, params);
  const host = currentHost(spec);
  if (!built.ok || !host) return { built, url: null, bodyTexts: [] };
  const url = new URL(`https://${host}${built.path}`);
  for (const [k, v] of built.query) url.searchParams.append(k, v);
  const bodyTexts = Object.values(built.body ?? {}).filter((v): v is string => typeof v === "string");
  return { built, url, bodyTexts };
}

/** What a write acts on, for the team's record (ADR 0064): its address without the query. */
function callTargetsOf(spec: ConnectionSpec, call: CallSpec, input: Record<string, unknown>): string[] {
  const params = callParams(input);
  const url = params ? callUrl(spec, call, params).url : null;
  if (!url) return [];
  return [`url:${url.host.toLowerCase()}${url.pathname.replace(/\/+$/, "")}`];
}

/** Whose credential a call uses, in the approval card's words (§6.7). */
function whoseWords(spec: ConnectionSpec, call: CallSpec, service: string): string {
  if (call.credential === "workspace" || !spec.credentials.person) return "with the workspace's key";
  return call.credential === "person"
    ? `with the ${service} account of the person who asked`
    : `with the ${service} account of the person who asked, else the workspace's key`;
}

/** The install and the call as they are now; null when either is gone (turned off, removed, or updated without it). */
async function currentCall(ctx: ToolContext, installId: string, tool: CallToolSpec) {
  try {
    const ext = await activeExtension(ctx.db, ctx.orgId, installId);
    return { ext, found: declaredCall(ext, { connection: tool.connection, call: tool.call }) };
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) return null;
    throw error;
  }
}

/**
 * Before a call runs or anyone is asked (the gateway's `checkCall`, again before an approved call runs): still
 * declared and the same kind of call, values the call takes, an address that carries nothing the run read in private,
 * a person behind it who could make it on a screen, and a credential the Vault lets this run use. A call refused here
 * never becomes an approval card.
 */
async function checkCallTool(
  installId: string,
  tool: CallToolSpec,
  service: string,
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<CallCheck> {
  const gone = { ok: false as const, message: "This extension no longer has that." };
  const current = await currentCall(ctx, installId, tool);
  if (!current) return gone;
  const { ext, found } = current;
  // An update since the tool was listed (or since a person approved the call) may have made it a write, or one that
  // asks first: this call runs only as what it was offered as.
  const write = found.call.method !== "GET";
  if (write !== tool.write || (write && found.call.sensitive && !tool.sensitive)) return gone;
  const params = callParams(input);
  if (!params) return { ok: false, message: "Not sent: give each value as text, a number or true/false." };
  const { built, url, bodyTexts } = callUrl(found.spec, found.call, params);
  if (!built.ok) return { ok: false, message: `Not sent: ${built.why}.` };
  if (!url) return { ok: false, message: problemSentence("unavailable", service) };
  // The address check (ADR 0117): the host is declared and reviewed, but a guide or an answer is outside text that
  // could ask the agent to carry the conversation out in a param, in the address or in a write's body.
  const refusal = (await outboundRefusal(ctx, url.href)) ?? (await bodyRefusal(ctx, bodyTexts));
  if (refusal) return { ok: false, message: refusal.content, ...(refusal.data ? { data: refusal.data } : {}) };
  const run = await callRunOf(ctx);
  // The person behind may do it from a screen: an agent never does for someone what they couldn't do themselves.
  if (run.behind === "person" && run.personId) {
    try {
      await requirePermission(ctx.db, run.personId, ctx.orgId, write ? "post" : "read");
    } catch (error) {
      if (!(error instanceof ForbiddenError)) throw error;
      return {
        ok: false,
        message: write
          ? "The person who asked can't make this change in the workspace's extensions."
          : "The person who asked can't read the workspace's extensions.",
      };
    }
  }
  if (found.spec.credentials.workspace || found.spec.credentials.person) {
    const allowed = await credentialAllowed(
      ctx.db,
      ext,
      tool.connection,
      found.spec,
      found.call,
      { type: "agent", agentId: ctx.agentId },
      run,
    );
    if (!allowed.ok)
      return {
        ok: false,
        message: problemSentence(allowed.code, service),
        data: { code: `extension.call_${allowed.code}` },
      };
  }
  return { ok: true };
}

/** A checked call, run (the gateway ran `checkCallTool` first): the mapped answer or the problem, for the model. */
async function runCallTool(
  deps: ConnectionDeps,
  installId: string,
  tool: CallToolSpec,
  names: { service: string; call: string },
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolOutput> {
  try {
    const ext = await activeExtension(ctx.db, ctx.orgId, installId);
    const params = callParams(input) ?? {};
    const run = await callRunOf(ctx);
    const result = await runCall(
      ctx.db,
      deps,
      ext,
      { type: "agent", agentId: ctx.agentId },
      { connection: tool.connection, call: tool.call, params },
      { via: "agent", run },
    );
    if (!result.ok) {
      const p = result.problem;
      return {
        content: problemSentence(p.code, names.service, p.retryAt),
        isError: true,
        data: { code: `extension.call_${p.code}` },
      };
    }
    return answerOutput(ext.bundle, tool, names, result.value);
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError || error instanceof ForbiddenError) {
      return { content: error.message, isError: true };
    }
    throw error;
  }
}

/** The mapped answer for the model; the gateway frames it as outside data (`external`), so no block of our own. */
function answerOutput(
  bundle: Bundle,
  tool: CallToolSpec,
  names: { service: string; call: string },
  value: CallValue,
): ToolOutput {
  const call = bundle.connections[tool.connection]?.calls[tool.call];
  const list = Array.isArray(value) ? value : null;
  const capped = list && call?.result?.kind === "list" && list.length >= call.result.max;
  let body = value === null ? "done" : JSON.stringify(value, null, 1);
  if (body.length > ANSWER_CHARS) body = `${body.slice(0, ANSWER_CHARS)}\n[cut]`;
  const head = `${names.service} answered (${names.call})${capped ? ` (the first ${list.length})` : ""}:`;
  return {
    content: `${head}\n${body}`,
    data: { call: `${tool.connection}.${tool.call}`, ...(list ? { count: list.length } : {}) },
  };
}

/** One tool per call the package offers agents, for an install the agent holds something on (ADR 0276 §6.7). */
function callTools(
  deps: ConnectionDeps,
  install: { id: string },
  bundle: Bundle,
  base: { prefix: string; name: string; guide: string | undefined; text: ReturnType<typeof textsOf> },
): ToolDefinition[] {
  return callToolSpecs(bundle, { prefix: base.prefix }).flatMap((tool): ToolDefinition[] => {
    const spec = bundle.connections[tool.connection];
    const call = spec?.calls[tool.call];
    if (!spec || !call) return [];
    const service = cleanLabel(base.text(spec.label)) || tool.connection;
    const callLabel = cleanLabel(base.text(call.label)) || tool.call;
    const names = { service, call: callLabel };
    return [
      {
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        scope: tool.write ? EXTENSION_WRITE : EXTENSION_READ,
        connectionId: install.id,
        connector: { key: "extension", via: "native", tool: tool.write ? "call_write" : "call_read" },
        connectorLabel: base.name,
        toolPrefix: base.prefix,
        external: true,
        ...(tool.sensitive ? { sensitive: true } : {}),
        ...(base.guide ? { serverInstructions: base.guide } : {}),
        describe: (input) => {
          const params = callParams(input);
          const url = params ? callUrl(spec, call, params).url : null;
          const where = url ? `${call.method} ${url.host}${url.pathname}${url.search}` : `${call.method} ${service}`;
          return {
            title: `${base.name}: ${callLabel}`,
            detail: `${where} · ${whoseWords(spec, call, service)}`.slice(0, 300),
          };
        },
        ...(tool.write ? { targets: (input: Record<string, unknown>) => callTargetsOf(spec, call, input) } : {}),
        checkCall: (input, c) => checkCallTool(install.id, tool, service, input, c),
        execute: (input, c) => runCallTool(deps, install.id, tool, names, input, c),
      },
    ];
  });
}

export function createExtensionToolSource(deps: ExtensionToolDeps = {}): ToolSource {
  const calls = callDepsOf(deps);
  return {
    name: "extensions",
    async tools(ctx) {
      const installs = await lightExtensions(ctx.db, ctx.orgId);
      if (installs.length === 0) return [];
      // Only the installs this agent holds something on: the gateway would hide the others' tools anyway.
      const held = await ctx.db
        .selectDistinct({ id: agentScopes.connectionId })
        .from(agentScopes)
        .where(
          and(
            eq(agentScopes.orgId, ctx.orgId),
            eq(agentScopes.agentId, ctx.agentId),
            inArray(
              agentScopes.connectionId,
              installs.map((i) => i.id),
            ),
          ),
        );
      const heldIds = new Set(held.map((h) => h.id));
      // Every install, on or off, keeps its prefix, so a tool's name doesn't change when another is turned off.
      const prefixes = toolPrefixes(installs.map((i) => i.key));
      const out: ToolDefinition[] = [];
      let currency: string | undefined;
      for (const install of installs) {
        if (install.status !== "active" || !heldIds.has(install.id)) continue;
        currency ??= await workspaceCurrency(ctx.db, ctx.orgId);
        const bundle = await loadBundle(ctx.db, install);
        if (!bundle) continue;
        const prefix = prefixes.get(install.key) ?? "ext";
        const text = textsOf(bundle, bundle.manifest.defaultLocale);
        const name = cleanLabel(text(bundle.manifest.name)) || install.key;
        const guide = guideOf(bundle);
        for (const spec of toolSpecs(bundle, { prefix, currency })) {
          const item = cleanLabel(text(tableOf(bundle, spec.table).item)) || spec.table;
          out.push({
            name: spec.name,
            description: spec.description.slice(0, 1024),
            inputSchema: spec.inputSchema,
            scope: spec.write ? EXTENSION_WRITE : EXTENSION_READ,
            connectionId: install.id,
            connector: { key: "extension", via: "native", tool: spec.op },
            connectorLabel: name,
            toolPrefix: prefix,
            ...(spec.sensitive ? { sensitive: true } : {}),
            external: true,
            ...(guide ? { serverInstructions: guide } : {}),
            describe: (input) => describeCall(name, spec, item, input),
            execute: (input, c) => runTool(deps, install.id, spec, item, input, c),
          });
        }
        if (calls) out.push(...callTools(calls, install, bundle, { prefix, name, guide, text }));
      }
      return out;
    },
  };
}
