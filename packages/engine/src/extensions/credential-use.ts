/**
 * Which Vault item an extension's call uses, and what its use leaves behind (ADR 0276 §3A.4, §3B.4, §3B.6, §3B.8).
 * A call uses an item only when the extension allows the call (checked by the caller), the Vault allows the item
 * (checked here, at every call, no cache) and the binding allows the destination. The value is opened in memory for
 * one call and never logged, returned or kept, but for a password manager's value, kept in this process for at most
 * five minutes because those limit reads.
 */

import type { request as httpsRequest } from "node:https";
import type { PubSub, RateLimiter } from "@agenteschat/adapters";
import { type CallSpec, type ConnectionSpec, type CredentialSpec, type ProblemCode, sendTagOf } from "@agenteschat/ato";
import { and, type Database, type Executor, eq, inArray, isNull, schema, sql } from "@agenteschat/db";
import { recordAudit } from "../audit";
import { credentialFingerprint } from "../crypto";
import type { ResolveAddresses } from "../net-guard";
import { adminsOf } from "../notification-producers";
import { notify, resolveNotifications } from "../notifications";
import { getMembership } from "../organizations";
import {
  type ConnectionRow,
  effectiveColumns,
  type ItemRow,
  inAudience,
  runAccess,
  vaultPersonOfRun,
} from "../vault/access";
import { connectionRow } from "../vault/items";
import { openItemValue, readItemValue } from "../vault/seal";
import type { VaultDeps } from "../vault/service";
import { recordCallUse } from "../vault/uses";
import { type LoadedExtension, textsOf } from "./store";

const { vaultBindings, vaultItems } = schema;

export interface ConnectionDeps extends Pick<VaultDeps, "keyWrapper" | "keyWrappers" | "sources"> {
  pubsub?: PubSub;
  /** AGENTES_SECRET: fingerprints and identity keys are derived from it (§3B.6, §6.6). */
  secret: string;
  /** PUBLIC_URL's origin: our own host is never a destination (§6.8), and the identity's `iss`. */
  issuer: string;
  /** Tests give fakes; otherwise the system resolver and `node:https` (§6.2). */
  resolve?: ResolveAddresses;
  request?: typeof httpsRequest;
  rateLimiter?: RateLimiter;
  log?: { warn(message: string, data?: Record<string, unknown>): void };
  now?: () => Date;
  /**
   * Work done after an answer and never awaited by it (the trail, a binding's health). Tests collect it to wait for
   * it; otherwise it runs on its own and its failure is logged.
   */
  later?: (work: Promise<unknown>) => void;
}

/** Who makes a call: a person on a screen, or an agent in a run. */
export type CallActor = { type: "person"; userId: string } | { type: "agent"; agentId: string };

/** An agent's run, as a call reads it. */
export interface CallRun {
  runId: string;
  channelId: string;
  /** Who asked, else the routine's creator; null for nobody. */
  personId: string | null;
  behind: "person" | "routine" | "unattended";
  /** The person who asked is the only one who reads the answer (§6.6); false when unknown. */
  soleReader: boolean;
}

export type BindingRow = typeof vaultBindings.$inferSelect;

export type CredentialOwner = "workspace" | "person";

/** A credential ready for one call. */
export interface ResolvedCredential {
  item: ItemRow;
  binding: BindingRow;
  owner: CredentialOwner;
  /** Each declared part's value, by name; in memory for this call only. */
  parts: Record<string, string>;
}

export type CredentialResult = { ok: true; credential: ResolvedCredential } | { ok: false; code: ProblemCode };

/** A check run again with a value that changed at its source (§3B.6): the caller's `runCall` with a candidate. */
export type Recheck = (
  owner: CredentialOwner,
  parts: Record<string, string>,
) => Promise<{ ok: true; account: string | null } | { ok: false; code: ProblemCode }>;

const nowOf = (deps: Pick<ConnectionDeps, "now">) => deps.now?.() ?? new Date();

/** Background work: given to the caller's collector, or run on its own with its failure logged. */
export function runLater(deps: Pick<ConnectionDeps, "later" | "log">, work: Promise<unknown>, what: string) {
  const guarded = work.catch((error: unknown) => {
    deps.log?.warn(`extension ${what} failed`, { error: error instanceof Error ? error.name : "unknown" });
  });
  if (deps.later) deps.later(guarded);
}

/** The host a connection's calls go to now: v1 has only hosts the package fixes (§3A.5). */
export function currentHost(spec: ConnectionSpec): string | null {
  return typeof spec.host === "string" ? spec.host : null;
}

/** Where a bound item may be sent: the site rule binding sets (§3B.2). */
export const siteRuleOf = (host: string) => `https://${host}`;

/**
 * Whose credential a call uses (§3A.4): the person's own, the workspace's, or a refusal before any item is looked
 * at. A person's own needs the person to have asked and to read the answer alone; a routine never counts as asking.
 */
function ownerFor(
  spec: ConnectionSpec,
  call: Pick<CallSpec, "credential">,
  actor: CallActor,
  run: CallRun | undefined,
): { person: string | null; fallback: boolean } | { refused: ProblemCode } {
  const personAsked =
    actor.type === "person"
      ? actor.userId
      : run && run.behind === "person" && run.soleReader && run.personId
        ? run.personId
        : null;
  if (call.credential === "workspace" || !spec.credentials.person) return { person: null, fallback: false };
  if (call.credential === "person")
    return personAsked ? { person: personAsked, fallback: false } : { refused: "person_only" };
  return { person: personAsked, fallback: true };
}

/** A connection's binding for an owner, joined with its item on the same workspace and owner (§3B.2). */
async function bindingOf(
  db: Database,
  orgId: string,
  extensionId: string,
  connection: string,
  ownerUserId: string | null,
): Promise<{ binding: BindingRow; item: ItemRow } | null> {
  const [row] = await db
    .select({ binding: vaultBindings, item: vaultItems })
    .from(vaultBindings)
    .innerJoin(
      vaultItems,
      and(
        eq(vaultItems.id, vaultBindings.itemId),
        eq(vaultItems.orgId, vaultBindings.orgId),
        sql`${vaultItems.ownerUserId} is not distinct from ${vaultBindings.ownerUserId}`,
      ),
    )
    .where(
      and(
        eq(vaultBindings.orgId, orgId),
        eq(vaultBindings.extensionId, extensionId),
        eq(vaultBindings.connection, connection),
        eq(vaultBindings.role, "credential"),
        ownerUserId ? eq(vaultBindings.ownerUserId, ownerUserId) : isNull(vaultBindings.ownerUserId),
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * The binding still says where and how it is sent now (§3B.2, §3B.7): its host and send tag equal the connection's,
 * and the item's site rule names that host. Any one of them alone moved sends nothing.
 */
export function bindingFits(
  spec: ConnectionSpec,
  owner: CredentialOwner,
  binding: Pick<BindingRow, "host" | "sendTag">,
  item: Pick<ItemRow, "website" | "match">,
): boolean {
  const host = currentHost(spec);
  const tag = sendTagOf(spec, owner);
  return (
    host !== null &&
    tag !== null &&
    binding.host === host &&
    binding.sendTag === tag &&
    item.website === siteRuleOf(host) &&
    item.match === "exact"
  );
}

/** The binding a bound-only item's seal names, as `seal.ts` reads it. */
export const sealBinding = (binding: Pick<BindingRow, "extensionId" | "connection" | "host" | "sendTag">) => ({
  extensionId: binding.extensionId,
  connection: binding.connection,
  host: binding.host,
  sendTag: binding.sendTag,
});

/** Password managers' values read lately, by item and version: at most five minutes, at most 500 (§3B.6). */
const SOURCE_VALUES = new Map<string, { value: string; until: number }>();
const SOURCE_VALUE_MS = 5 * 60_000;
const MAX_SOURCE_VALUES = 500;

/** Forget every kept value (tests, and a replaced item's old one goes by its key anyway). */
export const forgetSourceValues = () => SOURCE_VALUES.clear();

/** An item's value for a call: a built-in one opened with its seal, a source's read (or kept for five minutes). */
export async function openCredentialValue(
  deps: Pick<ConnectionDeps, "keyWrappers" | "sources" | "now">,
  item: ItemRow,
  connection: ConnectionRow | undefined,
  binding: Pick<BindingRow, "extensionId" | "connection" | "host" | "sendTag">,
): Promise<string | null> {
  if (!item.connectionId) return openItemValue(deps, item, item.boundOnly ? sealBinding(binding) : null);
  const key = `${item.id}:${item.updatedAt.getTime()}:${item.secretVersion}`;
  const now = nowOf(deps).getTime();
  const kept = SOURCE_VALUES.get(key);
  if (kept && kept.until > now) return kept.value;
  const value = await readItemValue(deps, item, connection);
  if (value) {
    SOURCE_VALUES.set(key, { value, until: now + SOURCE_VALUE_MS });
    if (SOURCE_VALUES.size > MAX_SOURCE_VALUES) SOURCE_VALUES.delete(SOURCE_VALUES.keys().next().value as string);
  }
  return value;
}

/**
 * The parts a credential's placements fill, from its item's value (§3B.1): a key is its one part; an account holds
 * them as JSON. Null when the value doesn't hold every declared part.
 */
export function partsOf(spec: CredentialSpec, item: Pick<ItemRow, "kind" | "username">, value: string) {
  const names = Object.keys(spec.parts);
  if (item.kind === "key" && names.length === 1) return { [names[0] as string]: value };
  if (item.kind === "login" && names.length === 2) {
    const user = names.find((n) => !spec.parts[n]?.secret);
    const secret = names.find((n) => spec.parts[n]?.secret);
    if (!user || !secret || !item.username) return null;
    return { [user]: item.username, [secret]: value };
  }
  if (item.kind === "account") {
    try {
      const parsed = JSON.parse(value) as { parts?: Record<string, unknown> };
      const out: Record<string, string> = {};
      for (const n of names) {
        const v = parsed.parts?.[n];
        if (typeof v !== "string" || !v) return null;
        out[n] = v;
      }
      return out;
    } catch {
      return null;
    }
  }
  return null;
}

/** The value a fingerprint is taken of: every part, in declaration order, so any one changing shows. */
export const partsText = (parts: Record<string, string>) => JSON.stringify(Object.entries(parts));

type PickedCredential =
  | {
      ok: true;
      binding: BindingRow;
      item: ItemRow;
      owner: CredentialOwner;
      credentialSpec: CredentialSpec;
      connection: Awaited<ReturnType<typeof connectionRow>>;
    }
  | { ok: false; code: ProblemCode };

/**
 * Which item a call would use and whether the Vault lets this actor use it (§3A.4, §3B.4), without opening its value:
 * what an agent's tool checks before it runs or asks anyone (§6.7), and the first half of `resolveCredential`.
 */
export async function credentialAllowed(
  db: Database,
  ext: LoadedExtension,
  name: string,
  spec: ConnectionSpec,
  call: Pick<CallSpec, "credential">,
  actor: CallActor,
  run: CallRun | undefined,
): Promise<{ ok: true; owner: CredentialOwner } | { ok: false; code: ProblemCode }> {
  const picked = await pickCredential(db, ext, name, spec, call, actor, run);
  return picked.ok ? { ok: true, owner: picked.owner } : picked;
}

async function pickCredential(
  db: Database,
  ext: LoadedExtension,
  name: string,
  spec: ConnectionSpec,
  call: Pick<CallSpec, "credential">,
  actor: CallActor,
  run: CallRun | undefined,
): Promise<PickedCredential> {
  const orgId = ext.row.orgId;
  const choice = ownerFor(spec, call, actor, run);
  if ("refused" in choice) return { ok: false, code: choice.refused };
  let found = choice.person ? await bindingOf(db, orgId, ext.row.id, name, choice.person) : null;
  let owner: CredentialOwner = "person";
  if (!found && (!choice.person || choice.fallback)) {
    found = spec.credentials.workspace ? await bindingOf(db, orgId, ext.row.id, name, null) : null;
    owner = "workspace";
  }
  if (!found) return { ok: false, code: choice.person && !choice.fallback ? "account_missing" : "key_missing" };
  const { binding, item } = found;
  const credentialSpec = spec.credentials[owner];
  if (!credentialSpec || !bindingFits(spec, owner, binding, item)) return { ok: false, code: "key_missing" };
  // Held until a person confirms (another account) or gone stale: nothing is sent (§3B.6, §3B.8). A key that was
  // only refused is still tried, so a fixed key at the service comes back on its own.
  if (binding.status === "expired" || (binding.status === "needs_reconnect" && binding.lastError !== "refused"))
    return { ok: false, code: owner === "person" ? "account_refused" : "key_refused" };

  // The Vault, at every call: who the item may be used for, and for an agent, whether it may use it (§3B.4).
  const connection = await connectionRow(db, orgId, item.connectionId);
  const columns = effectiveColumns(item, connection);
  if (actor.type === "person") {
    if (item.ownerUserId) {
      if (item.ownerUserId !== actor.userId) return { ok: false, code: "account_missing" };
    } else {
      const membership = await getMembership(db, actor.userId, orgId);
      if (!membership || !inAudience(columns, { userId: actor.userId, roleIds: membership.roleIds }))
        return { ok: false, code: "key_not_shared" };
    }
  } else {
    if (!run) return { ok: false, code: "key_not_shared" };
    const person = await vaultPersonOfRun(db, { orgId, agentId: actor.agentId, runId: run.runId });
    if (runAccess(item.ownerUserId, columns, person, actor.agentId) !== "use")
      return { ok: false, code: owner === "person" ? "account_missing" : "key_not_shared" };
  }
  if (item.missing) return { ok: false, code: "key_missing" };
  return { ok: true, binding, item, owner, credentialSpec, connection };
}

/**
 * The item a call uses, checked as §3B.4 says, with its parts opened in memory; or the problem that stops the call
 * before anything is sent. A value whose fingerprint moved (changed at its source) is checked again first (§3B.6).
 */
export async function resolveCredential(
  db: Database,
  deps: ConnectionDeps,
  ext: LoadedExtension,
  name: string,
  spec: ConnectionSpec,
  call: Pick<CallSpec, "credential">,
  actor: CallActor,
  run: CallRun | undefined,
  recheck: Recheck,
): Promise<CredentialResult> {
  const picked = await pickCredential(db, ext, name, spec, call, actor, run);
  if (!picked.ok) return picked;
  const { binding, item, owner, credentialSpec, connection } = picked;
  let value: string | null;
  try {
    value = await openCredentialValue(deps, item, connection, binding);
  } catch (error) {
    // A seal that doesn't open (a copied row, a binding moved by a write alone) or a password manager that didn't
    // answer: nothing is sent, and the reason is logged by name only.
    deps.log?.warn("extension credential unreadable", {
      binding: binding.id,
      error: error instanceof Error ? error.name : "unknown",
    });
    return { ok: false, code: item.connectionId ? "unavailable" : "key_missing" };
  }
  const parts = value ? partsOf(credentialSpec, item, value) : null;
  if (!parts) return { ok: false, code: "key_missing" };

  const fingerprint = credentialFingerprint(deps.secret, partsText(parts));
  if (binding.fingerprint && binding.fingerprint !== fingerprint) {
    const checked = await recheckChanged(db, deps, ext, name, binding, item, owner, parts, fingerprint, recheck);
    if (!checked.ok) return checked;
  }
  return { ok: true, credential: { item, binding, owner, parts } };
}

/**
 * A value that changed at its source, checked again before it is sent (§3B.6): refused marks the binding to reconnect;
 * the same account goes on with the new fingerprint; another account holds it until someone confirms. Any other
 * problem sends nothing and keeps the old fingerprint, so the next call checks again.
 */
async function recheckChanged(
  db: Database,
  deps: ConnectionDeps,
  ext: LoadedExtension,
  name: string,
  binding: BindingRow,
  item: ItemRow,
  owner: CredentialOwner,
  parts: Record<string, string>,
  fingerprint: string,
  recheck: Recheck,
): Promise<{ ok: true } | { ok: false; code: ProblemCode }> {
  const result = await recheck(owner, parts);
  const now = nowOf(deps);
  if (!result.ok) {
    if (result.code === "key_refused" || result.code === "forbidden" || result.code === "account_refused") {
      await markBinding(db, deps, ext, binding, { status: "needs_reconnect", lastError: "refused" }, "refused");
      return { ok: false, code: owner === "person" ? "account_refused" : "key_refused" };
    }
    return { ok: false, code: result.code };
  }
  const confirmed = binding.account ?? null;
  if (confirmed !== null && result.account !== null && result.account !== confirmed) {
    await db
      .update(vaultBindings)
      .set({
        status: "needs_reconnect",
        lastError: "account_changed",
        lastErrorAt: now,
        pendingAccount: result.account,
        updatedAt: now,
      })
      .where(eq(vaultBindings.id, binding.id));
    await auditBinding(db, ext, binding, "extension.credential_needs_reconnect", { reason: "account_changed" });
    await tellManagers(db, deps, ext, name, binding, item, "account_changed", result.account);
    return { ok: false, code: owner === "person" ? "account_refused" : "key_refused" };
  }
  await db
    .update(vaultBindings)
    .set({ fingerprint, checkedAt: now, account: result.account ?? confirmed, pendingAccount: null, updatedAt: now })
    .where(eq(vaultBindings.id, binding.id));
  await tellManagers(db, deps, ext, name, binding, item, "changed", null);
  return { ok: true };
}

/** The audit row of a binding's change; never a value or a hint. */
export function auditBinding(
  db: Executor,
  ext: LoadedExtension,
  binding: Pick<BindingRow, "connection" | "host" | "ownerUserId">,
  action: string,
  extra: Record<string, unknown> = {},
  actor: { type: "person" | "agent" | "system"; id: string | null } = { type: "system", id: null },
) {
  return recordAudit(db, {
    orgId: ext.row.orgId,
    actor,
    action,
    target: { type: "extension", id: ext.row.id },
    details: {
      key: ext.row.key,
      connection: binding.connection,
      host: binding.host,
      owner: binding.ownerUserId ? "person" : "team",
      ...extra,
    },
  });
}

export type CredentialNoticeReason =
  | "refused"
  | "refresh_failed"
  | "expires_soon"
  | "expired"
  | "changed"
  | "account_changed";

/** The notification's group: one per binding, so a key refused fifty times is one line (§3B.8). */
export const credentialNoticeGroup = (bindingId: string) => `extension-credential:${bindingId}`;

/**
 * Tells who manages a credential once (§3B.8): a personal item's owner, else who holds `manage_credentials`. Quiet:
 * the kind is in no device category, so it stays in the inbox.
 */
export async function tellManagers(
  db: Database,
  deps: Pick<ConnectionDeps, "pubsub" | "now">,
  ext: LoadedExtension,
  name: string,
  binding: Pick<BindingRow, "id" | "ownerUserId">,
  item: Pick<ItemRow, "id">,
  reason: CredentialNoticeReason,
  /** The account it now signs in as (`account_changed`), or when it expires (`expires_soon`, ISO). */
  detail: string | null,
) {
  const userIds = binding.ownerUserId
    ? [binding.ownerUserId]
    : await adminsOf({ db }, ext.row.orgId, "manage_credentials");
  // The service as the package names it, in its own language: the notice is the same for every manager.
  const spec = Object.hasOwn(ext.bundle.connections, name) ? ext.bundle.connections[name] : undefined;
  const service = (spec && textsOf(ext.bundle, ext.bundle.manifest.defaultLocale)(spec.label, 80)) || name;
  await notify(
    { db, pubsub: deps.pubsub, now: deps.now },
    {
      orgId: ext.row.orgId,
      userIds,
      kind: "extension_credential",
      groupKey: credentialNoticeGroup(binding.id),
      source: { extensionId: ext.row.id, label: ext.row.name, vaultItemId: item.id },
      latest: { reason, title: service, ...(detail ? { text: detail.slice(0, 120) } : {}) },
    },
  );
}

/** A binding's health changed: the row, its audit line and, going bad, its one notification. */
export async function markBinding(
  db: Database,
  deps: ConnectionDeps,
  ext: LoadedExtension,
  binding: BindingRow,
  set: { status: "connected" | "needs_reconnect" | "expired"; lastError: string | null },
  reason: CredentialNoticeReason | null,
) {
  const now = nowOf(deps);
  const [changed] = await db
    .update(vaultBindings)
    .set({ ...set, lastErrorAt: set.lastError ? now : null, updatedAt: now })
    .where(and(eq(vaultBindings.id, binding.id), sql`${vaultBindings.status} <> ${set.status}`))
    .returning({ id: vaultBindings.id });
  if (!changed) return;
  if (set.status === "connected") {
    await auditBinding(db, ext, binding, "extension.credential_reconnected");
    await resolveNotifications({ db, pubsub: deps.pubsub, now: deps.now }, ext.row.orgId, {
      groupKey: credentialNoticeGroup(binding.id),
    });
    return;
  }
  await auditBinding(db, ext, binding, "extension.credential_needs_reconnect", { reason: reason ?? set.lastError });
  if (reason) await tellManagers(db, deps, ext, binding.connection, binding, { id: binding.itemId }, reason, null);
}

/** The last expiry read per binding: answers carry it on every call, it is read at most hourly (§3B.8). */
const EXPIRY_READ = new Map<string, number>();
const EXPIRY_EVERY_MS = 60 * 60_000;

/**
 * When a credential stops working, from the header its package names (§3B.8): an HTTP date, ISO 8601, "2026-12-01
 * 10:00:00 UTC", or seconds since 1970. Null when it says nothing readable.
 */
export function expiryOf(raw: string | null): Date | null {
  const text = raw?.trim();
  if (!text || text.length > 64) return null;
  if (/^\d{9,11}$/.test(text)) return new Date(Number(text) * 1000);
  const spaced = text.match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}(?::\d{2})?)(?: ?(UTC|GMT|Z|[+-]\d{2}:?\d{2}))?$/);
  if (spaced) {
    const zone = !spaced[3] || spaced[3] === "UTC" || spaced[3] === "GMT" ? "Z" : spaced[3];
    const d = new Date(`${spaced[1]}T${spaced[2]}${zone}`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(text);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** What a call's answer says about the credential it used. */
export interface CallOutcomeNote {
  credential: ResolvedCredential;
  /** The service's status; null when nothing came back. */
  status: number | null;
  problem: ProblemCode | null;
  /** The answer's headers, for the package's expiry header. */
  headers: Headers | null;
  actor: CallActor;
  run?: CallRun;
  /** `<connection>.<call>`. */
  detail: string;
}

/**
 * After an answer (§3B.8, §6.4 step 10), never awaited by it: a refusal marks the binding to reconnect, a success
 * after one sets it back, the expiry header is read at most hourly, and the item's trail gets its throttled row.
 */
export async function noteOutcome(
  db: Database,
  deps: ConnectionDeps,
  ext: LoadedExtension,
  spec: ConnectionSpec,
  note: CallOutcomeNote,
) {
  const { binding, item, owner } = note.credential;
  if (note.status === 401 || note.problem === "key_refused" || note.problem === "account_refused") {
    await markBinding(db, deps, ext, binding, { status: "needs_reconnect", lastError: "refused" }, "refused");
  } else if (note.status !== null && note.status >= 200 && note.status < 300) {
    if (binding.status === "needs_reconnect" && binding.lastError === "refused")
      await markBinding(db, deps, ext, binding, { status: "connected", lastError: null }, null);
    const header = spec.credentials[owner]?.expiry?.header;
    const now = nowOf(deps).getTime();
    if (header && note.headers && (EXPIRY_READ.get(binding.id) ?? 0) + EXPIRY_EVERY_MS < now) {
      EXPIRY_READ.set(binding.id, now);
      if (EXPIRY_READ.size > 5000) EXPIRY_READ.delete(EXPIRY_READ.keys().next().value as string);
      const expiresAt = expiryOf(note.headers.get(header));
      if (expiresAt && expiresAt.getTime() !== binding.expiresAt?.getTime())
        await db
          .update(vaultBindings)
          .set({ expiresAt, expiryNoticedAt: null })
          .where(eq(vaultBindings.id, binding.id));
    }
  }
  await recordCallUse(
    { db, now: deps.now },
    {
      orgId: ext.row.orgId,
      itemId: item.id,
      extensionId: ext.row.id,
      detail: note.detail,
      userId: note.actor.type === "person" ? note.actor.userId : null,
      agentId: note.actor.type === "agent" ? note.actor.agentId : null,
      onBehalfOfUserId: note.actor.type === "agent" ? (note.run?.personId ?? null) : null,
      runId: note.run?.runId ?? null,
    },
  );
}

/** Three days before a known expiry, one notice; at it, `expired` and one more (§3B.8). */
const EXPIRY_NOTICE_MS = 3 * 24 * 60 * 60_000;

/**
 * The hourly sweep (`workers.ts`): bindings whose credential expires within three days get one notice, and those
 * past their expiry turn `expired` with one more. Returns how many it told.
 */
export async function sweepExtensionCredentials(
  db: Database,
  deps: Pick<ConnectionDeps, "pubsub" | "now">,
  loadExtension: (orgId: string, id: string) => Promise<LoadedExtension | null>,
): Promise<number> {
  const now = nowOf(deps);
  const soon = new Date(now.getTime() + EXPIRY_NOTICE_MS);
  const due = await db
    .select()
    .from(vaultBindings)
    .where(
      and(
        sql`${vaultBindings.expiresAt} is not null`,
        sql`${vaultBindings.expiresAt} < ${soon.toISOString()}::timestamptz`,
        inArray(vaultBindings.status, ["connected", "needs_reconnect"]),
      ),
    )
    .limit(500);
  let told = 0;
  for (const binding of due) {
    const ext = await loadExtension(binding.orgId, binding.extensionId);
    if (!ext) continue;
    const expired = (binding.expiresAt as Date).getTime() <= now.getTime();
    if (expired) {
      await db
        .update(vaultBindings)
        .set({ status: "expired", lastError: "expired", lastErrorAt: now, updatedAt: now })
        .where(eq(vaultBindings.id, binding.id));
      await auditBinding(db, ext, binding, "extension.credential_needs_reconnect", { reason: "expired" });
      await tellManagers(db, deps, ext, binding.connection, binding, { id: binding.itemId }, "expired", null);
      told++;
    } else if (!binding.expiryNoticedAt) {
      const [marked] = await db
        .update(vaultBindings)
        .set({ expiryNoticedAt: now })
        .where(and(eq(vaultBindings.id, binding.id), isNull(vaultBindings.expiryNoticedAt)))
        .returning({ id: vaultBindings.id });
      if (!marked) continue;
      const at = (binding.expiresAt as Date).toISOString();
      await tellManagers(db, deps, ext, binding.connection, binding, { id: binding.itemId }, "expires_soon", at);
      told++;
    }
  }
  return told;
}
