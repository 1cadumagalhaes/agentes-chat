import type { PubSub } from "@agenteschat/adapters";
import {
  type Bundle,
  type Capabilities,
  type CredentialGet,
  capabilitiesOf,
  capabilityChanges,
  capabilityHost,
  connectionCapabilities,
  IDENTITY_SHARES,
  type IdentityShare,
  LIMITS,
  readmeFor,
  updateProblem,
} from "@agenteschat/ato";
import { and, count, type Database, eq, schema } from "@agenteschat/db";
import { recordAudit } from "../audit";
import { caches } from "../cache";
import { ConflictError, isUniqueViolation, NotFoundError, TooManyError, ValidationError } from "../errors";
import { can, requirePermission } from "../organizations";
import type { VaultDeps } from "../vault/service";
import { stopExtensionAgentRuns } from "./agent-runs";
import { hostIsUs } from "./connections";
import { cleanBindingsAfterUpdate, cleanBindingsBeforeRemoval } from "./credentials";
import { workspaceCurrency } from "./currency";
import { publishExtensionChanged } from "./events";
import {
  type CheckedPackage,
  checkPackage,
  downloadPackage,
  fetchPackageFile,
  keyFingerprint,
  type PackageFetcher,
  packageUrl,
} from "./package";
import {
  bundleOf,
  capabilitiesOfRow,
  type ExtensionRow,
  extensionRow,
  forgetExtensions,
  orgExtensions,
  textsOf,
} from "./store";

const { extensions, extensionRecords, agentScopes } = schema;

/**
 * Installing, updating and removing extensions (ADR 0275 §3). Only who manages the workspace's connectors does it.
 * Installing is two steps, both stateless on the server: `previewExtension` reads the package and says what it would
 * be allowed to do; `installExtension` gets the same package again (the file re-sent, or the address fetched again)
 * with the SHA-256 the person saw and the changes they agreed to, and refuses if either moved. An update keeps the
 * install's data and agents' access, needs a newer version of the same package, the same publisher key when the
 * install was signed, and a new yes for anything it may do that the install couldn't (`capabilityChanges`).
 */

export interface ExtensionDeps {
  pubsub?: PubSub;
  /** Downloads a package by address; tests pass their own. */
  fetchPackage?: PackageFetcher;
  /**
   * Seals and opens Vault values: an update or a removal unbinds the keys a person picked for its connections, sealed
   * again plain (ADR 0276 §3B.7). Needed only when an install has credentials.
   */
  vault?: Pick<VaultDeps, "keyWrapper" | "keyWrappers">;
  /** PUBLIC_URL's origin: a package may not name our own host as an outside service (ADR 0276 §6.8). */
  issuer?: string;
}

/** A host of the package's outside services that is this server's own, or under it (ADR 0276 §6.8). */
export function ownHostIn(bundle: Bundle, issuer: string | undefined): string | null {
  if (!issuer) return null;
  for (const spec of Object.values(bundle.connections ?? {})) {
    const hosts = [
      typeof spec.host === "string" ? spec.host : spec.host.under,
      ...[spec.credentials.workspace, spec.credentials.person].flatMap((c) =>
        c?.oauth ? [c.oauth.authorize, c.oauth.token, c.oauth.revoke] : [],
      ),
      spec.link?.personPage ?? null,
    ];
    for (const raw of hosts) {
      if (!raw) continue;
      let host = raw;
      try {
        if (raw.includes("://")) host = new URL(raw).hostname;
      } catch {
        continue;
      }
      if (hostIsUs(host, issuer)) return host;
    }
  }
  return null;
}

/** Refuses a package that names our own server as an outside service. */
function assertNotUs(bundle: Bundle, issuer: string | undefined) {
  const host = ownHostIn(bundle, issuer);
  if (host) throw new ValidationError("An extension can't call this server itself", "extension.host_is_us", { host });
}

/** The keys a cleanup needs; asked for only when an install has a credential to unbind. */
function vaultKeys(deps: ExtensionDeps): Pick<VaultDeps, "keyWrapper" | "keyWrappers"> {
  if (!deps.vault) throw new Error("extension cleanup needs the Vault's keys");
  return deps.vault;
}

/** A package to read: a file the person picked (base64) or a public https address. */
export type PackageSource = { file: string; url?: undefined } | { url: string; file?: undefined };

/** At most this many extensions per workspace. */
export const MAX_EXTENSIONS = 50;

/** The longest base64 text a package of `LIMITS.packageBytes` takes. */
const MAX_BASE64 = Math.ceil(LIMITS.packageBytes / 3) * 4 + 4;

export interface ExtensionPage {
  view: string;
  label: string;
  icon: string | null;
}

/**
 * One outside service a package reaches, as the install review says it (ADR 0276 §6.8): where, what will be asked for,
 * what it reads and changes, what it sends, what agents may use, and who learns who is asking. Texts in the preview's
 * language.
 */
export interface ConnectionInfo {
  name: string;
  label: string;
  /** The fixed host; null when the workspace sets it (`hostSet`), with `under` the parent it must be under. */
  host: string | null;
  hostSet: "package" | "workspace" | "token";
  under: string | null;
  asks: { workspace: CredentialGet | null; person: CredentialGet | null };
  /** A `basic` placement sends a secret password. */
  password: boolean;
  /** A placement sends a secret in the address. */
  queryKey: boolean;
  /** Calls carry the signed statement of who is asking (§6.6), with these of the person. */
  identity: boolean;
  /** In one order whatever the package's (name, then email), so the review reads the same for every package. */
  shares: IdentityShare[];
  link: { personPage: string | null } | null;
  /** Some call uses the person's own account, else the workspace's key. */
  fallback: boolean;
  reads: { name: string; label: string }[];
  writes: { name: string; label: string; sensitive: boolean }[];
  /** The params' labels across its calls, without repeats, in declaration order. */
  sends: string[];
  agents: { name: string; label: string; write: boolean; sensitive: boolean }[];
}

/** An outside service on an install's settings row and agent page (ADR 0276 §6.8); keys' state is `…/connections`. */
export interface ExtensionConnectionSummary {
  name: string;
  label: string;
  host: string | null;
  needs: { workspace: CredentialGet | null; person: CredentialGet | null };
}

export interface ExtensionSummary {
  id: string;
  key: string;
  version: string;
  name: string;
  description: string | null;
  publisher: { name: string; url: string | null };
  icon: string | null;
  status: "active" | "disabled";
  /** The publisher key it was signed with, as a fingerprint people compare; null when unsigned. */
  signed: { fingerprint: string } | null;
  source: "file" | "url";
  sourceUrl: string | null;
  pages: ExtensionPage[];
  /** The levels its tools come in for agents (ADR 0275 §7): none when it gives agents nothing. */
  agentLevels: ("read" | "write")[];
  /** Some table lets agents delete records: its write level deletes too, and the apps say so. */
  agentDeletes: boolean;
  /** Its outside services (ADR 0276). */
  connections: ExtensionConnectionSummary[];
  /** The hosts an agent reaches at each level (ADR 0276 §7.5), sorted. */
  agentHosts: { read: string[]; write: string[] };
  installedAt: string;
  updatedAt: string;
}

export interface ExtensionTableInfo {
  name: string;
  label: string;
  item: string;
  fields: number;
  agents: { read: boolean; write: boolean; delete: boolean };
  /** A content table's records that come with the package (ADR 0275 §12); null for a table the workspace writes. */
  content: number | null;
}

export interface ExtensionPreview {
  sha256: string;
  key: string;
  version: string;
  name: string;
  description: string | null;
  publisher: { name: string; url: string | null; email: string | null };
  icon: string | null;
  homepage: string | null;
  license: string | null;
  signed: { fingerprint: string } | null;
  pages: ExtensionPage[];
  tables: ExtensionTableInfo[];
  /** Its outside services, as the review says them (ADR 0276 §7.3). */
  connections: ConnectionInfo[];
  capabilities: Capabilities;
  /** The install it would update, when the workspace has this extension. */
  current: { id: string; version: string; signed: { fingerprint: string } | null } | null;
  /**
   * What it may do that the install it updates can't (everything, on a first install): `table:deals`,
   * `agents.write:deals`, `writes:deals.update`, `links`, `ask`, `unsensitive:deals.delete`. Install takes them back.
   */
  changes: string[];
  /** Why it can't be installed as it is, or null. */
  blocked: { code: string; message: string } | null;
  /** Its README in the person's language when it has one (`README.<tag>.md`), else `README.md` (`readmeFor`). */
  readme: string | null;
}

const person = (id: string) => ({ type: "person" as const, id });
const fingerprintOf = (key: string | null) => (key ? { fingerprint: keyFingerprint(key) } : null);

async function readSource(
  deps: ExtensionDeps,
  source: PackageSource,
): Promise<{ checked: CheckedPackage; url: string | null }> {
  if (typeof source.url === "string") {
    const url = packageUrl(source.url);
    const bytes = await downloadPackage(deps.fetchPackage ?? fetchPackageFile, url);
    return { checked: checkPackage(bytes), url: url.toString() };
  }
  if (typeof source.file !== "string" || !source.file) {
    throw new ValidationError("Pick a .agentes file or give its address", "extension.no_package");
  }
  if (source.file.length > MAX_BASE64) {
    throw new ValidationError(`A package has at most ${LIMITS.packageBytes} bytes`, "extension.too_large", {
      max: LIMITS.packageBytes,
    });
  }
  const bytes = Buffer.from(source.file, "base64");
  return { checked: checkPackage(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)), url: null };
}

/** Why `next` can't replace `current`, or null. */
function blockedUpdate(current: ExtensionRow, next: CheckedPackage): { code: string; message: string } | null {
  if (current.packageSha256 === next.sha256) {
    return { code: "extension.already_installed", message: "This version is already installed" };
  }
  const problem = updateProblem(bundleOf(current).manifest, next.bundle.manifest);
  if (problem) return { code: "extension.not_newer", message: `It can't replace the installed one: ${problem}` };
  if (current.signingKey && current.signingKey !== next.signingKey) {
    return {
      code: "extension.key_changed",
      message: next.signingKey
        ? "It is signed by another publisher key than the installed one"
        : "The installed one is signed and this one isn't",
    };
  }
  return null;
}

function tablesOf(bundle: Bundle, locale: string | null | undefined): ExtensionTableInfo[] {
  const text = textsOf(bundle, locale);
  const caps = new Map(capabilitiesOf(bundle).tables.map((t) => [t.name, t.agents]));
  return Object.entries(bundle.schema.tables).map(([name, table]) => ({
    name,
    label: text(table.label, 60) || name,
    item: text(table.item, 60) || name,
    fields: Object.keys(table.fields).length,
    agents: caps.get(name) ?? { read: false, write: false, delete: false },
    content: table.content === true ? (bundle.content?.[name]?.length ?? 0) : null,
  }));
}

/** A package's outside services as the review says them, in its declaration's order (ADR 0276 §6.8). */
export function connectionsInfoOf(bundle: Bundle, locale: string | null | undefined): ConnectionInfo[] {
  const text = textsOf(bundle, locale);
  const caps = new Map(connectionCapabilities(bundle.connections ?? {}).map((c) => [c.name, c]));
  return Object.entries(bundle.connections ?? {}).map(([name, spec]) => {
    const cap = caps.get(name);
    const calls = Object.entries(spec.calls);
    const label = (t: Parameters<typeof text>[0], fallback: string) => text(t, 80) || fallback;
    const sends: string[] = [];
    for (const [, call] of calls)
      for (const [param, p] of Object.entries(call.params)) {
        const said = p.label ? label(p.label, param) : param;
        if (!sends.includes(said)) sends.push(said);
      }
    return {
      name,
      label: label(spec.label, name),
      host: typeof spec.host === "string" ? spec.host : null,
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

/** The hosts an agent reaches at each level (ADR 0276 §7.5): a read at Read, a write at Read and write. */
function agentHostsOf(bundle: Bundle): { read: string[]; write: string[] } {
  const read = new Set<string>();
  const write = new Set<string>();
  for (const spec of Object.values(bundle.connections ?? {})) {
    const host = capabilityHost(spec.host) || null;
    if (!host) continue;
    for (const call of Object.values(spec.calls)) {
      if (!call.agents) continue;
      (call.method === "GET" ? read : write).add(host);
    }
  }
  return { read: [...read].sort(), write: [...write].sort() };
}

function pagesOf(bundle: Bundle, locale: string | null | undefined): ExtensionPage[] {
  const text = textsOf(bundle, locale);
  return bundle.manifest.pages.map((p) => ({ view: p.view, label: text(p.label, 60) || p.view, icon: p.icon ?? null }));
}

/** Read where any table lets agents read; Read and write where any lets them write or delete. */
export function agentLevelsOf(capabilities: Capabilities): ("read" | "write")[] {
  const tables = capabilities.tables;
  // An outside service's calls offered to agents count too (ADR 0276 §6.7): a read at Read, a write at Read and write.
  const calls = capabilities.connections ?? [];
  const agentCall = (names: string[], c: (typeof calls)[number]) => names.some((n) => c.agents.includes(n));
  return [
    ...(tables.some((t) => t.agents.read) || calls.some((c) => agentCall(c.reads, c)) ? (["read"] as const) : []),
    ...(tables.some((t) => t.agents.write || t.agents.delete) || calls.some((c) => agentCall(c.writes, c))
      ? (["write"] as const)
      : []),
  ];
}

export function extensionSummary(row: ExtensionRow, locale?: string | null): ExtensionSummary {
  const bundle = bundleOf(row);
  const text = textsOf(bundle, locale);
  const m = bundle.manifest;
  const capabilities = capabilitiesOfRow(row);
  return {
    id: row.id,
    key: row.key,
    version: row.version,
    name: text(m.name, 60) || row.name,
    description: text(m.description) || null,
    publisher: { name: m.publisher.name, url: m.publisher.url ?? null },
    icon: m.icon ?? null,
    status: row.status,
    signed: fingerprintOf(row.signingKey),
    source: row.source,
    sourceUrl: row.sourceUrl,
    pages: pagesOf(bundle, locale),
    agentLevels: agentLevelsOf(capabilities),
    agentDeletes: capabilities.tables.some((t) => t.agents.delete),
    connections: Object.entries(bundle.connections ?? {}).map(([name, spec]) => ({
      name,
      label: text(spec.label, 80) || name,
      host: typeof spec.host === "string" ? spec.host : null,
      needs: { workspace: spec.credentials.workspace?.get ?? null, person: spec.credentials.person?.get ?? null },
    })),
    agentHosts: agentHostsOf(bundle),
    installedAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The README a person reads, in their language when the package has one in it (ADR 0275 §3). */
function readmeOf(bundle: Bundle, locale: string | null | undefined): string | null {
  return readmeFor(bundle, locale ? [locale] : []);
}

/** `POST …/extensions/preview`: what the package is and what it would be allowed to do. Stores nothing. */
export async function previewExtension(
  db: Database,
  deps: ExtensionDeps,
  actorId: string,
  orgId: string,
  input: { source: PackageSource; locale?: string | null },
): Promise<ExtensionPreview> {
  await requirePermission(db, actorId, orgId, "manage_connectors");
  const { checked } = await readSource(deps, input.source);
  const { bundle } = checked;
  assertNotUs(bundle, deps.issuer);
  const m = bundle.manifest;
  const text = textsOf(bundle, input.locale);
  const [current] = await db
    .select()
    .from(extensions)
    .where(and(eq(extensions.orgId, orgId), eq(extensions.key, m.id)));
  const capabilities = capabilitiesOf(bundle);
  return {
    sha256: checked.sha256,
    key: m.id,
    version: m.version,
    name: text(m.name, 60) || m.id,
    description: text(m.description) || null,
    publisher: { name: m.publisher.name, url: m.publisher.url ?? null, email: m.publisher.email ?? null },
    icon: m.icon ?? null,
    homepage: m.homepage ?? null,
    license: m.license ?? null,
    signed: fingerprintOf(checked.signingKey),
    pages: pagesOf(bundle, input.locale),
    tables: tablesOf(bundle, input.locale),
    connections: connectionsInfoOf(bundle, input.locale),
    capabilities,
    current: current ? { id: current.id, version: current.version, signed: fingerprintOf(current.signingKey) } : null,
    changes: capabilityChanges(current ? capabilitiesOfRow(current) : null, capabilities),
    blocked: current ? blockedUpdate(current, checked) : null,
    readme: readmeOf(bundle, input.locale),
  };
}

/**
 * `POST …/extensions`: installs the package, or updates the workspace's install of it. `sha256` is the preview's and
 * `accept` the changes the person agreed to; a package that changed since, or a change they didn't see, is refused.
 */
export async function installExtension(
  db: Database,
  deps: ExtensionDeps,
  actorId: string,
  orgId: string,
  input: { source: PackageSource; sha256: string; accept: readonly string[]; locale?: string | null },
): Promise<ExtensionSummary> {
  await requirePermission(db, actorId, orgId, "manage_connectors");
  const { checked, url } = await readSource(deps, input.source);
  if (checked.sha256 !== input.sha256.toLowerCase()) {
    throw new ConflictError("The package changed since it was shown: look at it again", "extension.package_changed");
  }
  const { bundle } = checked;
  assertNotUs(bundle, deps.issuer);
  const m = bundle.manifest;
  const capabilities = capabilitiesOf(bundle);
  const name = textsOf(bundle, m.defaultLocale)(m.name, 60) || m.id;
  const accepted = new Set(input.accept);
  let row: ExtensionRow;
  try {
    row = await db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(extensions)
        .where(and(eq(extensions.orgId, orgId), eq(extensions.key, m.id)))
        .for("update");
      const changes = capabilityChanges(current ? capabilitiesOfRow(current) : null, capabilities);
      const unseen = changes.filter((c) => !accepted.has(c));
      if (unseen.length > 0) {
        throw new ConflictError("It may do more than what was agreed: look at it again", "extension.consent_needed", {
          changes: unseen,
        });
      }
      const values = {
        version: m.version,
        name,
        publisher: m.publisher.name,
        bundle: bundle as unknown as Record<string, unknown>,
        capabilities: capabilities as unknown as Record<string, unknown>,
        packageSha256: checked.sha256,
        source: url ? ("url" as const) : ("file" as const),
        sourceUrl: url,
        updatedByUserId: actorId,
        updatedAt: new Date(),
      };
      if (current) {
        const blocked = blockedUpdate(current, checked);
        if (blocked) throw new ConflictError(blocked.message, blocked.code);
        const [updated] = await tx
          .update(extensions)
          .set({ ...values, signingKey: checked.signingKey ?? current.signingKey })
          .where(eq(extensions.id, current.id))
          .returning();
        // A credential is never sent another way, or to another host, than the one it was saved for (§3B.7).
        await cleanBindingsAfterUpdate(tx, () => vaultKeys(deps), { row: updated as ExtensionRow, bundle }, actorId);
        await recordAudit(tx, {
          orgId,
          actor: person(actorId),
          action: "extension.updated",
          target: { type: "extension", id: current.id },
          details: {
            key: m.id,
            from: current.version,
            version: m.version,
            sha256: checked.sha256,
            signed: !!checked.signingKey,
            changes,
          },
        });
        return updated as ExtensionRow;
      }
      const [{ n }] = (await tx.select({ n: count() }).from(extensions).where(eq(extensions.orgId, orgId))) as [
        { n: number },
      ];
      if (n >= MAX_EXTENSIONS) {
        throw new TooManyError(`A workspace has at most ${MAX_EXTENSIONS} extensions`, "extension.too_many", {
          max: MAX_EXTENSIONS,
        });
      }
      const [inserted] = await tx
        .insert(extensions)
        .values({
          ...values,
          orgId,
          key: m.id,
          signingKey: checked.signingKey,
          status: "active",
          installedByUserId: actorId,
        })
        .returning();
      const created = inserted as ExtensionRow;
      await recordAudit(tx, {
        orgId,
        actor: person(actorId),
        action: "extension.installed",
        target: { type: "extension", id: created.id },
        details: { key: m.id, version: m.version, sha256: checked.sha256, signed: !!checked.signingKey, source: url },
      });
      return created;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError("Someone installed it at the same time", "extension.already_installed");
    }
    throw error;
  }
  forgetExtensions(orgId);
  await publishExtensionChanged(deps.pubsub, orgId, row.id);
  return extensionSummary(row, input.locale);
}

/** `GET …/extensions`: every member sees the installs that are on; who manages connectors sees the others too. */
export async function listExtensions(
  db: Database,
  actorId: string,
  orgId: string,
  locale?: string | null,
): Promise<ExtensionSummary[]> {
  const membership = await requirePermission(db, actorId, orgId, "read");
  const manages = can(membership, "manage_connectors");
  return (await orgExtensions(db, orgId))
    .filter((r) => manages || r.status === "active")
    .map((r) => extensionSummary(r, locale));
}

/** What a screen needs to run an extension: its package, without the agents' guide, and the workspace's money. */
export interface ExtensionDetail extends ExtensionSummary {
  bundle: Bundle;
  tables: ExtensionTableInfo[];
  capabilities: Capabilities;
  /** ISO 4217: what a money field that names no currency is in (`workspaceCurrency`). */
  currency: string;
  /** Its README in the person's language when it has one, else `README.md` (`readmeFor`). */
  readme: string | null;
}

/** `GET …/extensions/{id}`: an install with its package, for its screens (or its settings, for who manages it). */
export async function getExtension(
  db: Database,
  actorId: string,
  orgId: string,
  extensionId: string,
  locale?: string | null,
): Promise<ExtensionDetail> {
  const membership = await requirePermission(db, actorId, orgId, "read");
  const row = await extensionRow(db, orgId, extensionId);
  if (row.status !== "active" && !can(membership, "manage_connectors")) {
    throw new NotFoundError("Extension not found", "extension.not_found");
  }
  const bundle = bundleOf(row);
  return {
    ...extensionSummary(row, locale),
    // Its READMEs in every language aren't sent: the person's own is `readme`. Its content is read by its queries.
    bundle: { ...bundle, guide: null, readmes: {}, content: {} },
    tables: tablesOf(bundle, locale),
    capabilities: capabilitiesOfRow(row),
    currency: await workspaceCurrency(db, orgId),
    readme: readmeOf(bundle, locale),
  };
}

/** `PATCH …/extensions/{id}`: turns an install off (no screens, no tools, its data kept) or on again. */
export async function setExtensionStatus(
  db: Database,
  deps: ExtensionDeps,
  actorId: string,
  orgId: string,
  extensionId: string,
  status: "active" | "disabled",
  locale?: string | null,
): Promise<ExtensionSummary> {
  await requirePermission(db, actorId, orgId, "manage_connectors");
  const row = await extensionRow(db, orgId, extensionId);
  if (row.status === status) return extensionSummary(row, locale);
  // Agents working in place on its screens stop first (ADR 0275): nobody could use their answers.
  if (status === "disabled") await stopExtensionAgentRuns({ db, pubsub: deps.pubsub }, orgId, row.id);
  const updated = await db.transaction(async (tx) => {
    const [next] = await tx
      .update(extensions)
      .set({ status, updatedByUserId: actorId, updatedAt: new Date() })
      .where(eq(extensions.id, row.id))
      .returning();
    await recordAudit(tx, {
      orgId,
      actor: person(actorId),
      action: status === "active" ? "extension.enabled" : "extension.disabled",
      target: { type: "extension", id: row.id },
      details: { key: row.key, version: row.version },
    });
    return next as ExtensionRow;
  });
  forgetExtensions(orgId);
  await publishExtensionChanged(deps.pubsub, orgId, row.id);
  return extensionSummary(updated, locale);
}

/** `DELETE …/extensions/{id}`: removes the install, its records and every agent's access to it. */
export async function uninstallExtension(
  db: Database,
  deps: ExtensionDeps,
  actorId: string,
  orgId: string,
  extensionId: string,
): Promise<void> {
  await requirePermission(db, actorId, orgId, "manage_connectors");
  const row = await extensionRow(db, orgId, extensionId);
  // Agents working in place on its screens stop first (ADR 0275): the removal takes their ledgers with it.
  await stopExtensionAgentRuns({ db, pubsub: deps.pubsub }, orgId, row.id);
  const agentIds = await db.transaction(async (tx) => {
    // Keys made for its services go with it; keys picked from the Vault stay there, sealed plain (ADR 0276 §6.8).
    await cleanBindingsBeforeRemoval(tx, () => vaultKeys(deps), { row, bundle: bundleOf(row) }, actorId);
    const [{ n }] = (await tx
      .select({ n: count() })
      .from(extensionRecords)
      .where(and(eq(extensionRecords.orgId, orgId), eq(extensionRecords.extensionId, row.id)))) as [{ n: number }];
    const dropped = await tx
      .delete(agentScopes)
      .where(and(eq(agentScopes.orgId, orgId), eq(agentScopes.connectionId, row.id)))
      .returning({ agentId: agentScopes.agentId });
    await tx.delete(extensions).where(and(eq(extensions.orgId, orgId), eq(extensions.id, row.id)));
    const agents = [...new Set(dropped.map((d) => d.agentId))];
    await recordAudit(tx, {
      orgId,
      actor: person(actorId),
      action: "extension.removed",
      target: { type: "extension", id: row.id },
      details: { key: row.key, version: row.version, records: n, agents: agents.length },
    });
    return agents;
  });
  for (const agentId of agentIds) caches.scopes.delete(`${orgId}:${agentId}`);
  forgetExtensions(orgId);
  await publishExtensionChanged(deps.pubsub, orgId, row.id, { deleted: true });
}
