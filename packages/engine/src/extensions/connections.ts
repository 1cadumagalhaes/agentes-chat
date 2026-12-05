/**
 * An extension's calls to outside services (ADR 0276 §6.4): only our server makes them, only as the package declared
 * them, only to the host it named, with the credential the Vault allows. What leaves is exactly the declared request
 * with a fixed set of headers; what comes back is the mapped value or a problem, never the service's raw answer or
 * its words. Every call is audited without content.
 */
import { OutboundAddressError, readCapped } from "@agenteschat/adapters";
import {
  buildRequest,
  type CallInput,
  type CallOutcome,
  type CallProblem,
  type CallSpec,
  type CallValue,
  type ConnectionSpec,
  fillTemplate,
  LIMITS,
  mapResult,
  type ProblemCode,
  pathText,
  problemOf,
} from "@agenteschat/ato";
import { and, type Database, eq, isNull, or, schema } from "@agenteschat/db";
import { recordAudit } from "../audit";
import { ConflictError, ValidationError } from "../errors";
import { publicHttpsFetch } from "../net-guard";
import { requirePermission } from "../organizations";
import {
  type CallActor,
  type CallRun,
  type ConnectionDeps,
  type CredentialOwner,
  currentHost,
  expiryOf,
  noteOutcome,
  type Recheck,
  type ResolvedCredential,
  resolveCredential,
  runLater,
} from "./credential-use";
import { getsStatement, signStatement, statementPerson } from "./identity";
import { activeExtension, type LoadedExtension } from "./store";

const { vaultBindings } = schema;

export type { CallActor, CallRun, ConnectionDeps } from "./credential-use";

export interface CallContext {
  via: "screen" | "agent" | "check";
  /** An agent's call: its run, for the audit row, the Vault check and the identity (§6.6). */
  run?: CallRun;
  /** A credential being saved, tried before it is kept (§3B.6). */
  candidate?: { owner: CredentialOwner; parts: Record<string, string> };
  /** The batch's deadline (ms since 1970): past it, a call not yet sent is `busy`. */
  deadline?: number;
}

/** A call's outcome, with the service's status and answer headers (what the check reads). */
export type CallResult = CallOutcome & { status: number | null; headers?: Headers };

const nowOf = (deps: Pick<ConnectionDeps, "now">) => deps.now?.() ?? new Date();

const problem = (code: ProblemCode, status: number | null = null, retryAt: string | null = null): CallProblem => ({
  code,
  status,
  retryAt,
});

/**
 * Our own server is never a host (§6.8): a package could otherwise reach our public routes from inside (another
 * workspace's webhook address on the same server) or make calls that start more calls.
 */
export function hostIsUs(host: string, issuer: string): boolean {
  let ours: string;
  try {
    ours = new URL(issuer).hostname.toLowerCase();
  } catch {
    return false;
  }
  const h = host.toLowerCase();
  return h === ours || h.endsWith(`.${ours}`);
}

/** Services' own "wait until" from an earlier `rate_limited`, per install and connection, in this process (§6.4). */
const BLOCKED = new Map<string, number>();
const MAX_BLOCKED = 5000;

/** Forget every service's wait (tests). */
export const forgetBlocked = () => BLOCKED.clear();

function blockedUntil(key: string, now: number): number | null {
  const until = BLOCKED.get(key);
  if (until === undefined) return null;
  if (until <= now) {
    BLOCKED.delete(key);
    return null;
  }
  return until;
}

function block(key: string, retryAt: string | null) {
  const until = retryAt ? Date.parse(retryAt) : Number.NaN;
  if (!Number.isFinite(until)) return;
  BLOCKED.delete(key);
  BLOCKED.set(key, until);
  if (BLOCKED.size > MAX_BLOCKED) BLOCKED.delete(BLOCKED.keys().next().value as string);
}

/**
 * Every way a secret part could come back in an answer (§6.4 step 9): as written, as JSON escapes it, and with `/`
 * written `\/`. Parts shorter than 8 characters are left alone: replacing "1234" everywhere would ruin answers and
 * protect nothing.
 */
export function echoForms(spec: ConnectionSpec, owner: CredentialOwner, parts: Record<string, string>): string[] {
  const credential = spec.credentials[owner];
  if (!credential) return [];
  const secrets = Object.entries(parts)
    .filter(([name]) => credential.parts[name]?.secret !== false)
    .map(([, v]) => v);
  for (const p of credential.send) {
    if ("basic" in p) {
      const user = fillTemplate(p.basic.user, parts);
      const password = fillTemplate(p.basic.password, parts);
      if (user !== null && password !== null) secrets.push(Buffer.from(`${user}:${password}`).toString("base64"));
    }
    if ("query" in p) {
      const v = fillTemplate(p.value, parts);
      if (v !== null) secrets.push(encodeURIComponent(v));
    }
  }
  const forms = new Set<string>();
  for (const s of secrets) {
    if (s.length < 8) continue;
    const escaped = JSON.stringify(s).slice(1, -1);
    forms.add(s);
    forms.add(escaped);
    forms.add(escaped.replaceAll("/", "\\/"));
  }
  // Longest first, so a form that holds another is replaced whole.
  return [...forms].sort((a, b) => b.length - a.length);
}

const hideIn = (text: string, forms: readonly string[]) =>
  forms.reduce((out, form) => (out.includes(form) ? out.replaceAll(form, "[hidden]") : out), text);

/** Every string of a mapped value with any secret form left in it hidden: the last check before it leaves (§6.4). */
function hideInValue(value: CallValue, forms: readonly string[]): CallValue {
  if (forms.length === 0 || value === null) return value;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return hideIn(v, forms);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as CallValue;
}

const isJson = (contentType: string | null) =>
  !!contentType && /^application\/(?:[\w.+-]*\+)?json\s*(?:;|$)/i.test(contentType.trim());

/** The headers a call sends, exactly (§6.4 step 6): ours, the package's fixed ones, and the credential's placements. */
function headersOf(
  ext: LoadedExtension,
  spec: ConnectionSpec,
  credential: { owner: CredentialOwner; parts: Record<string, string> } | null,
  requestId: string,
): Record<string, string> | null {
  const headers: Record<string, string> = { "user-agent": `agentes-extension/1 (${ext.row.key})` };
  const fixed = Object.entries(spec.headers).map(([name, value]) => [name.toLowerCase(), value] as const);
  if (!fixed.some(([name]) => name === "accept")) headers.accept = "application/json";
  for (const [name, value] of fixed) headers[name] = value;
  if (credential) {
    const declared = spec.credentials[credential.owner];
    if (!declared) return null;
    for (const p of declared.send) {
      if ("header" in p) {
        const value = fillTemplate(p.value, credential.parts);
        if (value === null) return null;
        headers[p.header.toLowerCase()] = p.scheme ? `${p.scheme} ${value}` : value;
      } else if ("basic" in p) {
        const user = fillTemplate(p.basic.user, credential.parts);
        const password = fillTemplate(p.basic.password, credential.parts);
        if (user === null || password === null) return null;
        headers.authorization = `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
      }
    }
  }
  headers["agentes-request-id"] = requestId;
  return headers;
}

/** The call a screen or an agent names, from the install's package; a name it doesn't declare is a client's bug. */
export function declaredCall(ext: LoadedExtension, input: Pick<CallInput, "connection" | "call">) {
  const spec = Object.hasOwn(ext.bundle.connections, input.connection)
    ? ext.bundle.connections[input.connection]
    : undefined;
  const call = spec && Object.hasOwn(spec.calls, input.call) ? spec.calls[input.call] : undefined;
  if (!spec || !call)
    throw new ValidationError("This extension has no such call", "extension.bad_call", {
      why: `${input.connection}.${input.call} isn't declared`,
    });
  return { spec, call };
}

/**
 * One call for an actor, with every check of §6.4; never throws for what the service did (that is a problem). A
 * request the declaration can't build throws `extension.bad_call`: a screen's bug, an agent's tool error.
 */
export async function runCall(
  db: Database,
  deps: ConnectionDeps,
  ext: LoadedExtension,
  actor: CallActor,
  input: CallInput,
  ctx: CallContext,
): Promise<CallResult> {
  const { spec, call } = declaredCall(ext, input);
  const built = buildRequest(call, input.params);
  if (!built.ok)
    throw new ValidationError("This call can't be made with these values", "extension.bad_call", { why: built.why });
  const started = Date.now();
  const requestId = Bun.randomUUIDv7();
  const host = currentHost(spec) ?? "";
  const write = call.method !== "GET";
  const audit = {
    connection: input.connection,
    call: input.call,
    host,
    method: call.method,
    path: (write ? built.path : pathText(call)).slice(0, 300),
    via: ctx.via,
    requestId,
  };
  let credential: ResolvedCredential | null = null;
  let parts: { owner: CredentialOwner; parts: Record<string, string> } | null = null;
  const finish = async (outcome: CallResult, error: string | null = null): Promise<CallResult> => {
    await recordCall(db, deps, ext, actor, ctx, {
      ...audit,
      status: outcome.status,
      problem: outcome.ok ? null : outcome.problem.code,
      error,
      ms: Date.now() - started,
      credential: credential
        ? { item: credential.item.id, owner: credential.owner === "workspace" ? "team" : "person" }
        : null,
    });
    return outcome;
  };
  const refused = (code: ProblemCode, retryAt: string | null = null, error: string | null = null) =>
    finish({ ok: false, problem: problem(code, null, retryAt), status: null }, error);

  if (spec.credentials.workspace || spec.credentials.person) {
    if (ctx.candidate) parts = ctx.candidate;
    else {
      const recheck: Recheck = (owner, candidate) =>
        checkCredential(db, deps, ext, input.connection, owner, candidate, actor);
      const resolved = await resolveCredential(db, deps, ext, input.connection, spec, call, actor, ctx.run, recheck);
      if (!resolved.ok) return refused(resolved.code);
      credential = resolved.credential;
      parts = { owner: credential.owner, parts: credential.parts };
    }
  }

  const blockKey = `${ext.row.id}:${input.connection}`;
  const now = nowOf(deps).getTime();
  const until = blockedUntil(blockKey, now);
  if (until !== null) return refused("rate_limited", new Date(until).toISOString());
  if (ctx.deadline !== undefined && now > ctx.deadline) return refused("busy", new Date(now + 5000).toISOString());
  if (!host || hostIsUs(host, deps.issuer)) return refused("unavailable", null, "host_is_us");

  const url = new URL(`https://${host}${built.path}`);
  for (const [k, v] of built.query) url.searchParams.append(k, v);
  if (parts) {
    for (const p of spec.credentials[parts.owner]?.send ?? []) {
      if (!("query" in p)) continue;
      const v = fillTemplate(p.value, parts.parts);
      if (v === null) return refused("key_missing");
      url.searchParams.append(p.query, v);
    }
  }
  // In depth: what `buildRequest` made can't name another host, a port or a user (a test pins it never does).
  if (url.hostname !== host || url.port !== "" || url.username || url.password || url.href.length > 8192)
    throw new ValidationError("This call can't be made with these values", "extension.bad_call", { why: "address" });
  const headers = headersOf(ext, spec, parts, requestId);
  if (!headers) return refused("key_missing");
  // Who is asking (§6.6): only to a host its package declares as its author's own service.
  if (getsStatement(spec)) {
    headers["agentes-identity"] = await signStatement(db, deps, {
      orgId: ext.row.orgId,
      packageKey: ext.row.key,
      url,
      method: call.method,
      requestId,
      personId: statementPerson(spec, actor, ctx),
      share: spec.identity?.share ?? [],
      act: actor.type === "agent" ? { agentId: actor.agentId, for: ctx.run?.behind ?? "unattended" } : null,
    });
  }
  let body: string | undefined;
  if (write && built.body) {
    body = JSON.stringify(built.body);
    if (new TextEncoder().encode(body).byteLength > LIMITS.callBodyBytes)
      throw new ValidationError("This call sends too much", "extension.bad_call", { why: "body too large" });
    headers["content-type"] = "application/json";
  }

  const forms = parts ? echoForms(spec, parts.owner, parts.parts) : [];
  let res: Response;
  let bytes: Uint8Array | null;
  try {
    const send = publicHttpsFetch({ publicOnly: true, resolve: deps.resolve, request: deps.request });
    res = await send(url, {
      method: call.method,
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(LIMITS.callTimeoutMs),
    });
    bytes = await readCapped(res, LIMITS.callAnswerBytes);
  } catch (error) {
    const reason =
      error instanceof OutboundAddressError
        ? "refused_address"
        : error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")
          ? "timeout"
          : "network";
    // By name and code only: an error's message or cause may hold the request's options, and so its credential.
    deps.log?.warn("extension call failed", {
      extension: ext.row.id,
      connection: input.connection,
      call: input.call,
      requestId,
      reason,
      error: error instanceof Error ? error.name : "unknown",
      code: (error as { code?: unknown })?.code === undefined ? null : String((error as { code?: unknown }).code),
    });
    return refused("unavailable", null, reason);
  }
  if (bytes === null) {
    if (credential) note(db, deps, ext, spec, credential, res.status, "unavailable", res.headers, actor, ctx, input);
    return finish({ ok: false, problem: problem("unavailable", res.status), status: res.status }, "answer_too_large");
  }
  const text = hideIn(new TextDecoder().decode(bytes), forms);
  let outcome: CallResult;
  if (res.status >= 200 && res.status < 300) {
    outcome = { ok: true, value: null, status: res.status };
    if (call.result) {
      let json: unknown;
      let parsed = isJson(res.headers.get("content-type"));
      if (parsed) {
        try {
          json = JSON.parse(text);
        } catch {
          parsed = false;
        }
      }
      const mapped = parsed ? mapResult(call.result, json) : { ok: false as const };
      outcome = mapped.ok
        ? { ok: true, value: hideInValue(mapped.value, forms), status: res.status }
        : { ok: false, problem: problem("bad_answer", res.status), status: res.status };
    }
  } else {
    const p = problemOf(res.status, res.headers, nowOf(deps), spec.identity ? agentesErrorOf(text) : undefined);
    if (p.code === "rate_limited") block(blockKey, p.retryAt);
    outcome = { ok: false, problem: p, status: res.status };
  }
  if (credential)
    note(
      db,
      deps,
      ext,
      spec,
      credential,
      res.status,
      outcome.ok ? null : outcome.problem.code,
      res.headers,
      actor,
      ctx,
      input,
    );
  return finish({ ...outcome, headers: res.headers });
}

/** An identity host's own error code (§3C.6), read as a code only: never its words. */
function agentesErrorOf(text: string): string | undefined {
  try {
    const parsed = JSON.parse(text) as { agentes_error?: unknown };
    return typeof parsed.agentes_error === "string" ? parsed.agentes_error.slice(0, 64) : undefined;
  } catch {
    return undefined;
  }
}

function note(
  db: Database,
  deps: ConnectionDeps,
  ext: LoadedExtension,
  spec: ConnectionSpec,
  credential: ResolvedCredential,
  status: number,
  code: ProblemCode | null,
  headers: Headers,
  actor: CallActor,
  ctx: CallContext,
  input: CallInput,
) {
  runLater(
    deps,
    noteOutcome(db, deps, ext, spec, {
      credential,
      status,
      problem: code,
      headers,
      actor,
      run: ctx.run,
      detail: `${input.connection}.${input.call}`,
    }),
    "credential note",
  );
}

interface CallAuditDetails {
  connection: string;
  call: string;
  host: string;
  method: string;
  path: string;
  via: CallContext["via"];
  requestId: string;
  status: number | null;
  problem: ProblemCode | null;
  error: string | null;
  ms: number;
  credential: { item: string; owner: "team" | "person" } | null;
}

/** The call's audit row (§6.10), after the answer: never a header, a query value, a body or a credential. */
async function recordCall(
  db: Database,
  deps: ConnectionDeps,
  ext: LoadedExtension,
  actor: CallActor,
  ctx: CallContext,
  details: CallAuditDetails,
) {
  try {
    await recordAudit(db, {
      orgId: ext.row.orgId,
      actor: actor.type === "person" ? { type: "person", id: actor.userId } : { type: "agent", id: actor.agentId },
      action: "extension.call",
      target: { type: "extension", id: ext.row.id },
      details: { key: ext.row.key, ...details },
      runId: ctx.run?.runId ?? null,
      channelId: ctx.run?.channelId ?? null,
      onBehalfOfUserId: ctx.run?.personId ?? null,
      outcome: details.problem ? "failed" : "done",
    });
  } catch (error) {
    deps.log?.warn("extension call audit failed", { error: error instanceof Error ? error.name : "unknown" });
  }
}

/**
 * A credential tried before it is kept, or again after it changed at its source (§3B.6): the connection's `check`
 * call with it. Its `account` field is what the apps show as "Connected as". A connection without a check passes
 * unchecked.
 */
export async function checkCredential(
  db: Database,
  deps: ConnectionDeps,
  ext: LoadedExtension,
  name: string,
  owner: CredentialOwner,
  parts: Record<string, string>,
  actor: CallActor,
): Promise<{ ok: true; account: string | null; expiresAt?: Date | null } | { ok: false; code: ProblemCode }> {
  const spec = ext.bundle.connections[name];
  const check = spec?.credentials[owner]?.check;
  if (!spec || !check) return { ok: true, account: null };
  const result = await runCall(
    db,
    deps,
    ext,
    actor,
    { connection: name, call: check.call, params: {} },
    {
      via: "check",
      candidate: { owner, parts },
    },
  );
  if (!result.ok) return { ok: false, code: result.problem.code };
  const value = result.value;
  const raw = check.account && value && !Array.isArray(value) ? value[check.account] : null;
  const account = typeof raw === "string" || typeof raw === "number" ? String(raw).slice(0, 200) : null;
  // The credential's known expiry, from the header its package names (§3B.8): read on the check, then hourly.
  const header = spec.credentials[owner]?.expiry?.header;
  const expiresAt = header && result.headers ? expiryOf(result.headers.get(header)) : null;
  return { ok: true, account, expiresAt };
}

// ── A screen's batch ──────────────────────────────────────────────────────────────────────────────────────────────

/** Calls running per install in this process, and those waiting their turn (§6.4 step 6). */
const RUNNING = new Map<string, { running: number; waiting: (() => void)[] }>();

async function inTurn<T>(installId: string, work: () => Promise<T>): Promise<T> {
  let slot = RUNNING.get(installId);
  if (!slot) {
    slot = { running: 0, waiting: [] };
    RUNNING.set(installId, slot);
  }
  const s = slot;
  if (s.running >= LIMITS.callsAtOnce) await new Promise<void>((go) => s.waiting.push(go));
  else s.running++;
  try {
    return await work();
  } finally {
    const next = s.waiting.shift();
    if (next) next();
    else {
      s.running--;
      if (s.running === 0) RUNNING.delete(installId);
    }
  }
}

/** How long a screen's batch may take before a call not yet sent answers `busy`. */
const BATCH_DEADLINE_MS = 25_000;

/**
 * `POST …/calls`: a person's calls from a screen, one outcome per input, in order (§6.4). A write goes alone, needs
 * `post`, and a sensitive one needs the app's own confirmation. The batch counts once per rate key, by the inputs that
 * would reach the network.
 */
export async function runExtensionCalls(
  db: Database,
  deps: ConnectionDeps,
  actorId: string,
  orgId: string,
  installId: string,
  inputs: CallInput[],
): Promise<CallOutcome[]> {
  await requirePermission(db, actorId, orgId, "read");
  const ext = await activeExtension(db, orgId, installId);
  if (inputs.length < 1 || inputs.length > LIMITS.callBatch)
    throw new ValidationError(`Send 1 to ${LIMITS.callBatch} calls`, "extension.bad_call", { why: "batch size" });
  const declared = inputs.map((input) => declaredCall(ext, input));
  const writes = declared.filter((d) => d.call.method !== "GET");
  if (writes.length > 0) {
    if (inputs.length > 1)
      throw new ValidationError("A write goes alone", "extension.bad_call", { why: "a write goes alone" });
    await requirePermission(db, actorId, orgId, "post");
    if ((writes[0] as { call: CallSpec }).call.sensitive && inputs[0]?.confirmed !== true)
      throw new ConflictError("Confirm this first", "extension.confirm_needed");
  }

  const actor: CallActor = { type: "person", userId: actorId };
  const now = nowOf(deps).getTime();
  const busy = new Set<number>();
  let retryAt: string | null = null;
  if (deps.rateLimiter) {
    const counted = await reachingInputs(db, ext, actorId, inputs, now);
    if (counted.length > 0) {
      const rule = { limit: LIMITS.callsPerMinute, windowMs: 60_000, take: counted.length };
      const all = await deps.rateLimiter.consume(`extension-calls:${orgId}:${installId}`, rule);
      const mine = all.allowed
        ? await deps.rateLimiter.consume(`extension-calls:${orgId}:${installId}:person:${actorId}`, {
            ...rule,
            limit: LIMITS.callsPerMinutePerActor,
          })
        : all;
      if (!mine.allowed) {
        for (const i of counted) busy.add(i);
        retryAt = new Date(mine.resetAt).toISOString();
      }
    }
  }
  const deadline = now + BATCH_DEADLINE_MS;
  return Promise.all(
    inputs.map(async (input, i): Promise<CallOutcome> => {
      if (busy.has(i)) {
        const outcome = { ok: false as const, problem: problem("busy", null, retryAt) };
        await recordCall(
          db,
          deps,
          ext,
          actor,
          { via: "screen" },
          {
            connection: input.connection,
            call: input.call,
            host: currentHost((declared[i] as { spec: ConnectionSpec }).spec) ?? "",
            method: (declared[i] as { call: CallSpec }).call.method,
            path: pathText((declared[i] as { call: CallSpec }).call).slice(0, 300),
            via: "screen",
            requestId: Bun.randomUUIDv7(),
            status: null,
            problem: "busy",
            error: null,
            ms: 0,
            credential: null,
          },
        );
        return outcome;
      }
      const result = await inTurn(installId, () => runCall(db, deps, ext, actor, input, { via: "screen", deadline }));
      return result.ok ? { ok: true, value: result.value } : { ok: false, problem: result.problem };
    }),
  );
}

/**
 * The inputs that would reach the network (§6.4 step 5): their connection needs no credential or has one bound for
 * the workspace or this person, and its service hasn't said to wait. Only those count against the limits.
 */
async function reachingInputs(db: Database, ext: LoadedExtension, userId: string, inputs: CallInput[], now: number) {
  const bound = await db
    .select({ connection: vaultBindings.connection })
    .from(vaultBindings)
    .where(
      and(
        eq(vaultBindings.orgId, ext.row.orgId),
        eq(vaultBindings.extensionId, ext.row.id),
        or(isNull(vaultBindings.ownerUserId), eq(vaultBindings.ownerUserId, userId)),
      ),
    );
  const withKey = new Set(bound.map((b) => b.connection));
  const out: number[] = [];
  inputs.forEach((input, i) => {
    const spec = ext.bundle.connections[input.connection];
    if (!spec) return;
    const needsKey = !!(spec.credentials.workspace || spec.credentials.person);
    if (needsKey && !withKey.has(input.connection)) return;
    if (blockedUntil(`${ext.row.id}:${input.connection}`, now) !== null) return;
    out.push(i);
  });
  return out;
}
