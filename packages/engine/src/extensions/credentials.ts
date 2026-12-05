/**
 * An extension's credentials, kept in the Vault (ADR 0276 §3B): adding, picking, replacing and removing the item a
 * connection uses, and what the Connections section reads. Every secret is a Vault item; a binding says where it may
 * go and how. A credential is checked before it is kept, sealed with its binding when it is kept for the extension's
 * calls only, and never returned: the apps get its state, never a value (and a hint only for who manages it).
 */
import { isReservedSecretName, SECRET_NAME } from "@agenteschat/adapters";
import { type CredentialGet, type CredentialSpec, sendTagOf } from "@agenteschat/ato";
import { and, type Database, type Executor, eq, inArray, isNull, schema } from "@agenteschat/db";
import { recordAudit } from "../audit";
import { credentialFingerprint } from "../crypto";
import { ConflictError, ForbiddenError, NotFoundError, TooManyError, ValidationError } from "../errors";
import { publishVaultChanged } from "../events";
import { resolveNotifications } from "../notifications";
import { requirePermission } from "../organizations";
import { cleanAccess, type ItemRow, viewerManages } from "../vault/access";
import { assertRoom, connectionRow, keyHintOf, keyWithName, vaultViewer } from "../vault/items";
import { openItemValue, readItemValue, sealItemValue } from "../vault/seal";
import type { VaultAccess, VaultDeps } from "../vault/service";
import { recordPersonUse } from "../vault/uses";
import { sourceNameOf } from "../vault/views";
import { checkCredential } from "./connections";
import {
  auditBinding,
  type BindingRow,
  type ConnectionDeps,
  type CredentialOwner,
  credentialNoticeGroup,
  currentHost,
  forgetSourceValues,
  partsOf,
  partsText,
  sealBinding,
  siteRuleOf,
} from "./credential-use";
import { type IdentityKeyInfo, identityKeyInfo } from "./identity";
import { activeExtension, bundleOf, extensionRow, type LoadedExtension, textsOf } from "./store";

const { users, vaultBindings, vaultItems } = schema;

export type CredentialDeps = ConnectionDeps & Pick<VaultDeps, "sources">;

/** A connection's credential as the apps show it: never a value. */
export interface CredentialState {
  status: "connected" | "needs_reconnect" | "expired";
  /** Why it needs a person, coded: `refused`, `account_changed`, `expired`… */
  reason: string | null;
  /** "Connected as": what the check named. */
  account: string | null;
  /** A value changed at its source now signs in as this one: held until someone who manages it confirms. */
  pendingAccount: string | null;
  /** A key's last 4, for who manages it only. */
  hint: string | null;
  setBy: { id: string; name: string } | null;
  setAt: string;
  lastUsedAt: string | null;
  /** The Vault item, for who manages it only. */
  itemId: string | null;
  /** The password manager it is read from, or null when the Vault keeps it. */
  source: string | null;
  boundOnly: boolean;
  /** Picked from the Vault (removing it unlinks it and it stays there), not made for this service. */
  picked: boolean;
}

/** One part a pasted credential takes, as the add form words it. */
export interface CredentialPart {
  name: string;
  label: string;
  secret: boolean;
  help: string | null;
}

/** One connection in the extension's settings (§3B.9). */
export interface ExtensionConnectionView {
  name: string;
  label: string;
  host: string | null;
  hostSet: "package" | "workspace" | "token";
  needs: { workspace: CredentialGet | null; person: CredentialGet | null };
  /** The workspace credential's parts, for the add form. */
  parts: CredentialPart[];
  /** A credential is checked with the service when it is saved. */
  checks: boolean;
  workspace: CredentialState | null;
  you: CredentialState | null;
  /** The caller holds `manage_credentials`: they add, replace and remove the workspace's. */
  canManage: boolean;
  /** An identity host's published keys (§6.6), for who manages credentials to give the service. */
  identityKey: IdentityKeyInfo | null;
  help: string | null;
  url: string | null;
}

export type BindInput =
  | { create: { parts: Record<string, string>; access?: VaultAccess }; itemId?: undefined }
  | { itemId: string; boundOnly: boolean; create?: undefined };

/** At most this many checks a minute per person (§3B.6): a check is a request to someone else's service. */
const CHECKS_PER_MINUTE = 10;

const noConnection = () => new NotFoundError("This extension has no such service", "extension.no_connection");

function connectionOf(ext: LoadedExtension, name: string) {
  const spec = Object.hasOwn(ext.bundle.connections, name) ? ext.bundle.connections[name] : undefined;
  if (!spec) throw noConnection();
  return spec;
}

/** The binding of a connection for an owner (null: the team's), with its item. */
async function bindingFor(db: Executor, ext: LoadedExtension, name: string, ownerUserId: string | null) {
  const [row] = await db
    .select({ binding: vaultBindings, item: vaultItems })
    .from(vaultBindings)
    .innerJoin(vaultItems, and(eq(vaultItems.id, vaultBindings.itemId), eq(vaultItems.orgId, vaultBindings.orgId)))
    .where(
      and(
        eq(vaultBindings.orgId, ext.row.orgId),
        eq(vaultBindings.extensionId, ext.row.id),
        eq(vaultBindings.connection, name),
        eq(vaultBindings.role, "credential"),
        ownerUserId ? eq(vaultBindings.ownerUserId, ownerUserId) : isNull(vaultBindings.ownerUserId),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function stateOf(
  db: Executor,
  deps: Pick<CredentialDeps, "sources">,
  found: { binding: BindingRow; item: ItemRow },
  manages: boolean,
): Promise<CredentialState> {
  const { binding, item } = found;
  const [by] = binding.createdByUserId
    ? await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, binding.createdByUserId))
    : [];
  const connection = await connectionRow(db, item.orgId, item.connectionId);
  return {
    status: binding.status as CredentialState["status"],
    reason: binding.lastError,
    account: binding.account,
    pendingAccount: binding.pendingAccount,
    hint: manages ? item.keyHint : null,
    setBy: by ? { id: by.id, name: by.name } : null,
    setAt: binding.createdAt.toISOString(),
    lastUsedAt: item.lastUsedAt?.toISOString() ?? null,
    itemId: manages ? item.id : null,
    source: connection ? sourceNameOf(deps.sources, connection.kind) : null,
    boundOnly: item.boundOnly,
    picked: !binding.createdFor,
  };
}

function partsView(spec: CredentialSpec | null, text: ReturnType<typeof textsOf>): CredentialPart[] {
  if (!spec) return [];
  return Object.entries(spec.parts).map(([name, p]) => ({
    name,
    label: text(p.label, 80) || name,
    secret: p.secret,
    help: p.help ? text(p.help) || null : null,
  }));
}

/** The Connections section (§3B.9): each connection, its state, and what the caller may do. Never a value. */
export async function listExtensionConnections(
  db: Database,
  deps: Pick<CredentialDeps, "sources"> & Partial<Pick<CredentialDeps, "secret" | "issuer" | "now">>,
  actorId: string,
  orgId: string,
  installId: string,
  locale?: string | null,
): Promise<ExtensionConnectionView[]> {
  await requirePermission(db, actorId, orgId, "read");
  const row = await extensionRow(db, orgId, installId);
  const ext: LoadedExtension = { row, bundle: bundleOf(row) };
  const viewer = await vaultViewer(db, actorId, orgId);
  const text = textsOf(ext.bundle, locale);
  const out: ExtensionConnectionView[] = [];
  for (const [name, spec] of Object.entries(ext.bundle.connections)) {
    const team = spec.credentials.workspace ? await bindingFor(db, ext, name, null) : null;
    const mine = spec.credentials.person ? await bindingFor(db, ext, name, actorId) : null;
    const workspace = spec.credentials.workspace;
    out.push({
      name,
      label: text(spec.label, 80) || name,
      host: currentHost(spec),
      hostSet: typeof spec.host === "string" ? "package" : spec.host.from === "settings" ? "workspace" : "token",
      needs: { workspace: workspace?.get ?? null, person: spec.credentials.person?.get ?? null },
      parts: partsView(workspace, text),
      checks: !!workspace?.check,
      workspace: team ? await stateOf(db, deps, team, viewer.manages) : null,
      you: mine ? await stateOf(db, deps, mine, true) : null,
      canManage: viewer.manages,
      identityKey:
        viewer.manages && spec.identity && deps.secret && deps.issuer
          ? await identityKeyInfo(db, { secret: deps.secret, issuer: deps.issuer, now: deps.now }, orgId, row.key)
          : null,
      help: workspace?.help ? text(workspace.help) || null : null,
      url: workspace?.url ?? null,
    });
  }
  return out;
}

/**
 * Who may change an owner's credential (§3B.5): the workspace's, who holds `manage_credentials`; a person's own, only
 * them. v1 keeps pasted workspace keys (ADR 0276 §15); a person's own comes later.
 */
async function assertMayManage(
  db: Database,
  ext: LoadedExtension,
  name: string,
  owner: CredentialOwner,
  actorId: string,
) {
  const spec = connectionOf(ext, name);
  const credential = spec.credentials[owner];
  if (!credential) throw new ValidationError("This service needs no key here", "extension.no_key_needed");
  if (owner === "person" || credential.get !== "paste")
    throw new ValidationError("This kind of credential comes in a later version", "ato.not_supported");
  const viewer = await vaultViewer(db, actorId, ext.row.orgId);
  if (!viewer.manages)
    throw new ForbiddenError("Team keys take the permission to manage credentials", "vault.team_needs_permission");
  const host = currentHost(spec);
  const sendTag = sendTagOf(spec, owner);
  if (!host || !sendTag) throw new ValidationError("Set the service's address first", "extension.bad_host");
  return { spec, credential, viewer, host, sendTag };
}

async function takeCheck(deps: Pick<CredentialDeps, "rateLimiter">, orgId: string, actorId: string) {
  if (!deps.rateLimiter) return;
  const result = await deps.rateLimiter.consume(`extension-check:${orgId}:${actorId}`, {
    limit: CHECKS_PER_MINUTE,
    windowMs: 60_000,
  });
  if (!result.allowed) throw new TooManyError("Too many tries. Wait a minute.", "rate_limited");
}

/** Pasted parts as the declaration names them: every declared part, nothing else, none empty. */
function cleanParts(credential: CredentialSpec, raw: Record<string, string>): Record<string, string> {
  const names = Object.keys(credential.parts);
  for (const k of Object.keys(raw))
    if (!names.includes(k)) throw new ValidationError("Unknown part", "extension.bad_key", { part: k });
  const out: Record<string, string> = {};
  for (const n of names) {
    const v = typeof raw[n] === "string" ? (raw[n] as string).trim() : "";
    if (!v) throw new ValidationError("Fill in every field", "extension.bad_key", { part: n });
    if (v.length > 4096 || /[\r\n]/.test(v))
      throw new ValidationError("This doesn't look like a key", "extension.bad_key", { part: n });
    out[n] = v;
  }
  return out;
}

const refusedCodes = new Set(["key_refused", "forbidden", "account_refused"]);

/** The check before anything is kept (§3B.6): refused keeps nothing; any other problem saves it unchecked. */
async function checkBeforeSave(
  db: Database,
  deps: CredentialDeps,
  ext: LoadedExtension,
  name: string,
  owner: CredentialOwner,
  parts: Record<string, string>,
  actorId: string,
  label: string,
) {
  const result = await checkCredential(db, deps, ext, name, owner, parts, { type: "person", userId: actorId });
  if (!result.ok && refusedCodes.has(result.code))
    throw new ValidationError(`${label} refused this key. Check it and its permissions.`, "extension.key_refused", {
      service: label,
    });
  return result.ok
    ? { checked: true, account: result.account, expiresAt: result.expiresAt ?? null }
    : { checked: false, account: null, expiresAt: null };
}

/** A variable name for a new key, free in its scope: `GITHUB_TOKEN`, then `GITHUB_TOKEN_2`… */
async function freeKeyName(db: Executor, orgId: string, ownerUserId: string | null, connection: string, part: string) {
  const base = `${connection}_${part}`
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, "_")
    .slice(0, 40);
  for (let i = 1; i < 100; i++) {
    const name = i === 1 ? base : `${base}_${i}`;
    if (!SECRET_NAME.test(name) || isReservedSecretName(name)) continue;
    if (!(await keyWithName(db, orgId, ownerUserId, name))) return name;
  }
  return `${base}_${Bun.randomUUIDv7().slice(-6).toUpperCase()}`;
}

/**
 * A binding taken away (§3B.7, §3B.8): an item made for it is deleted; a picked one is unbound, sealed again plain,
 * and stays, no longer kept for the extension only. In the caller's transaction. Returns what happened.
 */
type VaultKeys = Pick<VaultDeps, "keyWrapper" | "keyWrappers">;

export async function dropBinding(
  tx: Executor,
  deps: VaultKeys | (() => VaultKeys),
  ext: LoadedExtension,
  found: { binding: BindingRow; item: ItemRow },
  reason: string,
  actor: { type: "person" | "system"; id: string | null },
): Promise<"removed" | "unbound"> {
  const { binding, item } = found;
  if (binding.createdFor) {
    await tx.delete(vaultItems).where(and(eq(vaultItems.orgId, item.orgId), eq(vaultItems.id, item.id)));
    await auditBinding(tx, ext, binding, "extension.credential_removed", { reason }, actor);
    return "removed";
  }
  const set: Partial<typeof vaultItems.$inferInsert> = { boundOnly: false, updatedAt: new Date() };
  if (item.kind !== "login") {
    set.website = null;
    set.match = "exact";
  }
  if (item.boundOnly && !item.connectionId) {
    const keys = typeof deps === "function" ? deps() : deps;
    let value: string | null = null;
    try {
      value = await openItemValue(keys, item, sealBinding(binding));
    } catch {
      value = null;
    }
    if (value !== null) Object.assign(set, await sealItemValue(keys, item, item.secretVersion + 1, value, null));
  }
  await tx
    .update(vaultItems)
    .set(set)
    .where(and(eq(vaultItems.orgId, item.orgId), eq(vaultItems.id, item.id)));
  await tx.delete(vaultBindings).where(eq(vaultBindings.id, binding.id));
  await auditBinding(tx, ext, binding, "extension.credential_unbound", { reason }, actor);
  return "unbound";
}

/** Every binding of an install, with its item (an update's and a removal's cleanup). */
export async function bindingsOfInstall(db: Executor, orgId: string, installId: string) {
  return db
    .select({ binding: vaultBindings, item: vaultItems })
    .from(vaultBindings)
    .innerJoin(vaultItems, and(eq(vaultItems.id, vaultBindings.itemId), eq(vaultItems.orgId, vaultBindings.orgId)))
    .where(and(eq(vaultBindings.orgId, orgId), eq(vaultBindings.extensionId, installId)));
}

/**
 * Adds the workspace's credential for a connection (§3B.2, §3B.6): a new key made through the Vault's create path
 * (bound-only, sealed with its binding), or a key the person manages picked from the Vault. Checked first: a refusal
 * keeps nothing. A credential already there is replaced: removed if it was made for it, unbound if it was picked.
 */
export async function bindCredential(
  db: Database,
  deps: CredentialDeps,
  actorId: string,
  orgId: string,
  installId: string,
  name: string,
  owner: CredentialOwner,
  input: BindInput,
): Promise<{ connection: ExtensionConnectionView; checked: boolean }> {
  const ext = await activeExtension(db, orgId, installId);
  const { spec, credential, host, sendTag } = await assertMayManage(db, ext, name, owner, actorId);
  const label = textsOf(ext.bundle, null)(spec.label, 80) || name;
  const binding = { extensionId: ext.row.id, connection: name, host, sendTag };
  const ownerUserId = null;

  let item: ItemRow | null = null;
  let parts: Record<string, string>;
  if (input.create) {
    parts = cleanParts(credential, input.create.parts);
    if (Object.keys(credential.parts).length !== 1)
      throw new ValidationError("This kind of credential comes in a later version", "ato.not_supported");
  } else {
    const viewer = await vaultViewer(db, actorId, orgId);
    const [picked] = await db
      .select()
      .from(vaultItems)
      .where(and(eq(vaultItems.orgId, orgId), eq(vaultItems.id, input.itemId)));
    if (!picked || picked.ownerUserId !== ownerUserId || !viewerManages(picked.ownerUserId, viewer))
      throw new NotFoundError("Not found", "vault.not_found");
    if (picked.kind !== "key" || Object.keys(credential.parts).length !== 1)
      throw new ValidationError("Pick a key", "extension.bad_key");
    const [other] = await db
      .select({
        extensionId: vaultBindings.extensionId,
        connection: vaultBindings.connection,
        host: vaultBindings.host,
      })
      .from(vaultBindings)
      .where(and(eq(vaultBindings.orgId, orgId), eq(vaultBindings.itemId, picked.id)));
    if (other && !(other.extensionId === ext.row.id && other.connection === name))
      throw new ConflictError(
        `This key is already used by another extension (${other.host}). Make a new one for this service.`,
        "extension.item_bound",
        { host: other.host },
      );
    if (picked.missing) throw new ValidationError("This key is gone from its password manager", "extension.bad_key");
    const connection = await connectionRow(db, orgId, picked.connectionId);
    let value: string | null;
    try {
      value = picked.connectionId ? await readItemValue(deps, picked, connection) : await openItemValue(deps, picked);
    } catch {
      throw new ValidationError("This key can't be read here. Save it again first.", "extension.bad_key");
    }
    const read = value ? partsOf(credential, picked, value) : null;
    if (!read) throw new ValidationError("This key has no value", "extension.bad_key");
    parts = read;
    item = picked;
  }
  await takeCheck(deps, orgId, actorId);
  const { checked, account, expiresAt } = await checkBeforeSave(db, deps, ext, name, owner, parts, actorId, label);
  const now = new Date();
  const fingerprint = credentialFingerprintOf(deps, parts);

  await db.transaction(async (tx) => {
    const existing = await bindingFor(tx, ext, name, ownerUserId);
    if (existing && existing.item.id !== item?.id)
      await dropBinding(tx, deps, ext, existing, "replaced", { type: "person", id: actorId });
    else if (existing) await tx.delete(vaultBindings).where(eq(vaultBindings.id, existing.binding.id));
    let itemId: string;
    let createdFor: boolean;
    if (input.create) {
      await assertRoom(tx, orgId);
      const partName = Object.keys(credential.parts)[0] as string;
      const value = parts[partName] as string;
      const id = Bun.randomUUIDv7();
      const access = await cleanAccess(tx, orgId, "team", input.create.access);
      const partLabel = textsOf(ext.bundle, null)(credential.parts[partName]?.label, 80) || partName;
      const sealed = await sealItemValue(deps, { orgId, id, ownerUserId }, 1, value, binding);
      const [created] = await tx
        .insert(vaultItems)
        .values({
          id,
          orgId,
          kind: "key",
          ownerUserId,
          title: `${partLabel} · ${ext.row.name}`.slice(0, 120),
          description: "",
          website: siteRuleOf(host),
          match: "exact",
          keyName: await freeKeyName(tx, orgId, ownerUserId, name, partName),
          keyHint: keyHintOf(value),
          boundOnly: true,
          ...sealed,
          ...access,
          createdByUserId: actorId,
        })
        .returning();
      if (!created) throw new Error("vault item insert returned nothing");
      await recordPersonUse(tx, { orgId, itemId: id, userId: actorId, action: "create" });
      await recordAudit(tx, {
        orgId,
        actor: { type: "person", id: actorId },
        action: "vault.item_created",
        target: { type: "vault_item", id },
        details: { kind: "key", title: created.title, scope: "team", extension: ext.row.key },
      });
      itemId = id;
      createdFor = true;
    } else {
      const picked = item as ItemRow;
      const set: Partial<typeof vaultItems.$inferInsert> = {
        website: siteRuleOf(host),
        match: "exact",
        updatedAt: now,
      };
      if (input.boundOnly) {
        set.boundOnly = true;
        if (!picked.connectionId) {
          const value = await openItemValue(deps, picked);
          if (value !== null)
            Object.assign(set, await sealItemValue(deps, picked, picked.secretVersion + 1, value, binding));
        }
      }
      const [updated] = await tx
        .update(vaultItems)
        .set(set)
        .where(
          and(
            eq(vaultItems.orgId, orgId),
            eq(vaultItems.id, picked.id),
            eq(vaultItems.secretVersion, picked.secretVersion),
          ),
        )
        .returning({ id: vaultItems.id });
      if (!updated) throw new ConflictError("It changed meanwhile. Try again.", "vault.changed_meanwhile");
      itemId = picked.id;
      createdFor = false;
    }
    await tx.insert(vaultBindings).values({
      orgId,
      itemId,
      extensionId: ext.row.id,
      connection: name,
      role: "credential",
      ownerUserId,
      host,
      sendTag,
      createdFor,
      status: "connected",
      account,
      fingerprint,
      checkedAt: checked ? now : null,
      expiresAt,
      createdByUserId: actorId,
    });
    await auditBinding(
      tx,
      ext,
      { connection: name, host, ownerUserId },
      existing ? "extension.credential_replaced" : "extension.credential_added",
      { checked, picked: !createdFor },
      { type: "person", id: actorId },
    );
  });
  if (deps.pubsub) await publishVaultChanged(deps.pubsub, orgId);
  return { connection: await connectionView(db, deps, actorId, orgId, installId, name), checked };
}

const credentialFingerprintOf = (deps: Pick<CredentialDeps, "secret">, parts: Record<string, string>) =>
  credentialFingerprint(deps.secret, partsText(parts));

async function connectionView(
  db: Database,
  deps: CredentialDeps,
  actorId: string,
  orgId: string,
  installId: string,
  name: string,
) {
  const all = await listExtensionConnections(db, deps, actorId, orgId, installId);
  const found = all.find((c) => c.name === name);
  if (!found) throw noConnection();
  return found;
}

/**
 * A new value for the workspace's credential (§3B.8 "Replace"): the Vault's "change the value" on the bound item, at
 * its next version, sealed the way it is kept; checked first. A password manager's item is changed there.
 */
export async function replaceCredential(
  db: Database,
  deps: CredentialDeps,
  actorId: string,
  orgId: string,
  installId: string,
  name: string,
  owner: CredentialOwner,
  rawParts: Record<string, string>,
): Promise<{ connection: ExtensionConnectionView; checked: boolean }> {
  const ext = await activeExtension(db, orgId, installId);
  const { spec, credential } = await assertMayManage(db, ext, name, owner, actorId);
  const found = await bindingFor(db, ext, name, null);
  if (!found) throw new NotFoundError("No key is saved for this service", "extension.no_key");
  const { binding, item } = found;
  if (item.connectionId) {
    const connection = await connectionRow(db, orgId, item.connectionId);
    const source = connection ? sourceNameOf(deps.sources, connection.kind) : "its password manager";
    throw new ValidationError(`This key comes from ${source}. Change it there.`, "vault.external_read_only");
  }
  const parts = cleanParts(credential, rawParts);
  if (Object.keys(parts).length !== 1)
    throw new ValidationError("This kind of credential comes in a later version", "ato.not_supported");
  const label = textsOf(ext.bundle, null)(spec.label, 80) || name;
  await takeCheck(deps, orgId, actorId);
  const { checked, account, expiresAt } = await checkBeforeSave(db, deps, ext, name, owner, parts, actorId, label);
  const value = Object.values(parts)[0] as string;
  const now = new Date();
  const sealed = await sealItemValue(
    deps,
    item,
    item.secretVersion + 1,
    value,
    item.boundOnly ? sealBinding(binding) : null,
  );
  await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(vaultItems)
      .set({ ...sealed, keyHint: keyHintOf(value), previousSecrets: [], updatedAt: now })
      .where(
        and(eq(vaultItems.orgId, orgId), eq(vaultItems.id, item.id), eq(vaultItems.secretVersion, item.secretVersion)),
      )
      .returning({ id: vaultItems.id });
    if (!updated) throw new ConflictError("It changed meanwhile. Try again.", "vault.changed_meanwhile");
    await tx
      .update(vaultBindings)
      .set({
        status: "connected",
        lastError: null,
        lastErrorAt: null,
        account,
        pendingAccount: null,
        fingerprint: credentialFingerprintOf(deps, parts),
        checkedAt: checked ? now : null,
        expiresAt,
        expiryNoticedAt: null,
        updatedAt: now,
      })
      .where(eq(vaultBindings.id, binding.id));
    await recordPersonUse(tx, { orgId, itemId: item.id, userId: actorId, action: "edit" });
    await recordAudit(tx, {
      orgId,
      actor: { type: "person", id: actorId },
      action: "vault.item_changed",
      target: { type: "vault_item", id: item.id },
      details: { kind: item.kind, title: item.title, scope: "team", fields: ["secret"] },
    });
    await auditBinding(tx, ext, binding, "extension.credential_replaced", { checked }, { type: "person", id: actorId });
  });
  await resolveNotifications({ db, pubsub: deps.pubsub }, orgId, { groupKey: credentialNoticeGroup(binding.id) });
  if (deps.pubsub) await publishVaultChanged(deps.pubsub, orgId);
  return { connection: await connectionView(db, deps, actorId, orgId, installId, name), checked };
}

/** Takes the workspace's credential away (§3B.8): deleted if it was made for the connection, unbound if picked. */
export async function removeCredential(
  db: Database,
  deps: CredentialDeps,
  actorId: string,
  orgId: string,
  installId: string,
  name: string,
  owner: CredentialOwner,
): Promise<void> {
  const row = await extensionRow(db, orgId, installId);
  const ext: LoadedExtension = { row, bundle: bundleOf(row) };
  connectionOf(ext, name);
  if (owner === "person")
    throw new ValidationError("This kind of credential comes in a later version", "ato.not_supported");
  const viewer = await vaultViewer(db, actorId, orgId);
  if (!viewer.manages)
    throw new ForbiddenError("Team keys take the permission to manage credentials", "vault.team_needs_permission");
  const found = await bindingFor(db, ext, name, null);
  if (!found) throw new NotFoundError("No key is saved for this service", "extension.no_key");
  await db.transaction((tx) => dropBinding(tx, deps, ext, found, "removed", { type: "person", id: actorId }));
  forgetSourceValues();
  await resolveNotifications({ db, pubsub: deps.pubsub }, orgId, { groupKey: credentialNoticeGroup(found.binding.id) });
  if (deps.pubsub) await publishVaultChanged(deps.pubsub, orgId);
}

/**
 * "Use it" (§3B.6): a value changed at its source signs in as another account, and someone who manages it accepts
 * that account. The check runs again now; if it names another account than the one shown, it changed again since.
 */
export async function confirmCredential(
  db: Database,
  deps: CredentialDeps,
  actorId: string,
  orgId: string,
  installId: string,
  name: string,
  owner: CredentialOwner,
  shown: string,
): Promise<{ connection: ExtensionConnectionView }> {
  const ext = await activeExtension(db, orgId, installId);
  const { spec, credential } = await assertMayManage(db, ext, name, owner, actorId);
  const found = await bindingFor(db, ext, name, null);
  if (!found) throw new NotFoundError("No key is saved for this service", "extension.no_key");
  const { binding, item } = found;
  const connection = await connectionRow(db, orgId, item.connectionId);
  let value: string | null;
  try {
    value = item.connectionId
      ? await readItemValue(deps, item, connection)
      : await openItemValue(deps, item, item.boundOnly ? sealBinding(binding) : null);
  } catch {
    throw new ValidationError("This key can't be read here. Save it again first.", "extension.bad_key");
  }
  const parts = value ? partsOf(credential, item, value) : null;
  if (!parts) throw new ValidationError("This key has no value", "extension.bad_key");
  const label = textsOf(ext.bundle, null)(spec.label, 80) || name;
  await takeCheck(deps, orgId, actorId);
  const result = await checkCredential(db, deps, ext, name, owner, parts, { type: "person", userId: actorId });
  if (!result.ok && refusedCodes.has(result.code))
    throw new ValidationError(`${label} refused this key. Check it and its permissions.`, "extension.key_refused", {
      service: label,
    });
  if (!result.ok) throw new ConflictError(`${label} didn't answer. Try again in a moment.`, "extension.check_failed");
  if (result.account !== null && result.account !== shown)
    throw new ConflictError("It changed again since. Look at it again.", "extension.account_moved");
  const now = new Date();
  await db
    .update(vaultBindings)
    .set({
      status: "connected",
      lastError: null,
      lastErrorAt: null,
      account: result.account,
      pendingAccount: null,
      fingerprint: credentialFingerprintOf(deps, parts),
      checkedAt: now,
      updatedAt: now,
    })
    .where(eq(vaultBindings.id, binding.id));
  await auditBinding(
    db,
    ext,
    binding,
    "extension.credential_reconnected",
    { reason: "confirmed" },
    {
      type: "person",
      id: actorId,
    },
  );
  await resolveNotifications({ db, pubsub: deps.pubsub }, orgId, { groupKey: credentialNoticeGroup(binding.id) });
  return { connection: await connectionView(db, deps, actorId, orgId, installId, name) };
}

/**
 * After an update (§3B.7, §6.8), in its transaction: a connection that is gone, or that now sends its credential
 * another way or to another host, loses its bindings, and its setup row goes with a connection that is gone.
 */
export async function cleanBindingsAfterUpdate(
  tx: Executor,
  keys: () => VaultKeys,
  next: LoadedExtension,
  actorId: string,
) {
  const found = await bindingsOfInstall(tx, next.row.orgId, next.row.id);
  for (const f of found) {
    const spec = Object.hasOwn(next.bundle.connections, f.binding.connection)
      ? next.bundle.connections[f.binding.connection]
      : undefined;
    const owner: CredentialOwner = f.binding.ownerUserId ? "person" : "workspace";
    const fits = spec && currentHost(spec) === f.binding.host && sendTagOf(spec, owner) === f.binding.sendTag;
    if (!fits) await dropBinding(tx, keys, next, f, "changed", { type: "person", id: actorId });
  }
  const names = Object.keys(next.bundle.connections);
  const setups = await tx
    .select({ id: schema.extensionConnections.id, connection: schema.extensionConnections.connection })
    .from(schema.extensionConnections)
    .where(eq(schema.extensionConnections.extensionId, next.row.id));
  const gone = setups.filter((s) => !names.includes(s.connection)).map((s) => s.id);
  if (gone.length > 0)
    await tx.delete(schema.extensionConnections).where(inArray(schema.extensionConnections.id, gone));
}

/**
 * Before an install goes (§6.8), in its transaction: items made for its bindings are deleted, picked ones unbound
 * (sealed plain); the bindings themselves cascade with the install.
 */
export async function cleanBindingsBeforeRemoval(
  tx: Executor,
  keys: () => VaultKeys,
  ext: LoadedExtension,
  actorId: string,
) {
  for (const f of await bindingsOfInstall(tx, ext.row.orgId, ext.row.id))
    await dropBinding(tx, keys, ext, f, "extension_removed", { type: "person", id: actorId });
}
