import {
  type AtoRecord,
  type AtoToolSpec,
  type Bundle,
  cleanLabel,
  LIMITS,
  toolPrefixes,
  toolSpecs,
} from "@agenteschat/ato";
import { and, type Database, eq, inArray, schema } from "@agenteschat/db";
import { ForbiddenError, NotFoundError, TooManyError, ValidationError } from "../errors";
import type { ToolContext, ToolDefinition, ToolOutput, ToolSource } from "../tools/types";
import { EXTENSION_READ, EXTENSION_WRITE } from "./access";
import { workspaceCurrency } from "./currency";
import { queryRecords, type RecordDeps, type RecordQuery, tableOf, writeRecord } from "./records";
import { activeExtension, lightExtensions, loadBundle, textsOf } from "./store";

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
  deps: RecordDeps,
  extensionId: string,
  spec: AtoToolSpec,
  item: string,
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolOutput> {
  try {
    const ext = await activeExtension(ctx.db, ctx.orgId, extensionId);
    if (spec.op === "find") {
      const result = await queryRecords(ctx.db, ext, findQuery(spec, input));
      const records = "rows" in result ? result.rows : "record" in result && result.record ? [result.record] : [];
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

export function createExtensionToolSource(deps: RecordDeps = {}): ToolSource {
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
      }
      return out;
    },
  };
}
