import {
  type AtoText,
  type Bundle,
  type Capabilities,
  localeChain,
  staticText,
  translationsOf,
} from "@agenteschat/ato";
import { and, asc, type Executor, eq, schema } from "@agenteschat/db";
import { UUID } from "../authority";
import { caches } from "../cache";
import { NotFoundError } from "../errors";

const { extensions } = schema;

export type ExtensionRow = typeof extensions.$inferSelect;

/** An install with its package as checked when installed. */
export interface LoadedExtension {
  row: ExtensionRow;
  bundle: Bundle;
}

/**
 * Packages already read in this process, by install and version (`updatedAt` changes on every update), so a run's
 * tool listing or a screen's queries don't parse a few hundred kilobytes of JSON each time.
 */
const BUNDLES = new Map<string, Bundle>();
const MAX_BUNDLES = 64;

const bundleKey = (row: Pick<ExtensionRow, "id" | "updatedAt">) => `${row.id}:${row.updatedAt.getTime()}`;

function cachedBundle(key: string): Bundle | undefined {
  const hit = BUNDLES.get(key);
  if (hit) {
    BUNDLES.delete(key);
    BUNDLES.set(key, hit);
  }
  return hit;
}

function keepBundle(key: string, bundle: Bundle): Bundle {
  BUNDLES.set(key, bundle);
  if (BUNDLES.size > MAX_BUNDLES) BUNDLES.delete(BUNDLES.keys().next().value as string);
  return bundle;
}

/**
 * A stored package as read now: one stored before outside services existed has no `connections` and reads as having
 * none (ADR 0276), so every reader can walk them.
 */
function storedBundle(raw: unknown): Bundle {
  const bundle = raw as Bundle;
  return bundle.connections ? bundle : { ...bundle, connections: {} };
}

export function bundleOf(row: Pick<ExtensionRow, "id" | "updatedAt" | "bundle">): Bundle {
  const key = bundleKey(row);
  return cachedBundle(key) ?? keepBundle(key, storedBundle(row.bundle));
}

/** An install's package when only its id and version time were read (the tool listing's light read). */
export async function loadBundle(db: Executor, row: Pick<ExtensionRow, "id" | "updatedAt">): Promise<Bundle | null> {
  const key = bundleKey(row);
  const hit = cachedBundle(key);
  if (hit) return hit;
  const [found] = await db.select({ bundle: extensions.bundle }).from(extensions).where(eq(extensions.id, row.id));
  return found ? keepBundle(key, storedBundle(found.bundle)) : null;
}

/** The workspace's installs without their packages, oldest first: what a run's tool listing reads first. */
export async function lightExtensions(db: Executor, orgId: string) {
  return db
    .select({ id: extensions.id, key: extensions.key, status: extensions.status, updatedAt: extensions.updatedAt })
    .from(extensions)
    .where(eq(extensions.orgId, orgId))
    .orderBy(asc(extensions.createdAt), asc(extensions.id));
}

/**
 * What an install may do as agreed; capabilities stored before outside services existed read as reaching none, and
 * before agents could work in place on its screens (ADR 0275), as not asking them.
 */
export const capabilitiesOfRow = (row: Pick<ExtensionRow, "capabilities">): Capabilities => {
  const caps = row.capabilities as unknown as Capabilities;
  return { ...caps, connections: caps.connections ?? [], agentRuns: caps.agentRuns === true };
};

/** An install that is on, as `activeExtensionRows` reads it: never its package. */
export type ActiveExtensionRow = Pick<ExtensionRow, "id" | "key" | "name" | "capabilities">;

/**
 * The workspace's installs that are on, by name, without their packages: what every run's prompt and its access
 * requests read (ADR 0275 §7), kept per process (`caches.extensions`) until an install changes (`forgetExtensions`).
 */
export async function activeExtensionRows(db: Executor, orgId: string): Promise<ActiveExtensionRow[]> {
  return caches.extensions.getOrLoad(`${orgId}:active`, () =>
    db
      .select({ id: extensions.id, key: extensions.key, name: extensions.name, capabilities: extensions.capabilities })
      .from(extensions)
      .where(and(eq(extensions.orgId, orgId), eq(extensions.status, "active")))
      .orderBy(asc(extensions.name), asc(extensions.key)),
  ) as Promise<ActiveExtensionRow[]>;
}

/** After an install, an update, a switch or a removal: every process reads the workspace's installs again. */
export const forgetExtensions = (orgId: string) => caches.extensions.delete(`${orgId}:active`);

/** The workspace's install `id`, or a `NotFoundError`. */
export async function extensionRow(db: Executor, orgId: string, id: string): Promise<ExtensionRow> {
  if (!UUID.test(id)) throw new NotFoundError("Extension not found", "extension.not_found");
  const [row] = await db
    .select()
    .from(extensions)
    .where(and(eq(extensions.orgId, orgId), eq(extensions.id, id)));
  if (!row) throw new NotFoundError("Extension not found", "extension.not_found");
  return row;
}

/** An install that is on, with its package: what screens, records and tools read. */
export async function activeExtension(db: Executor, orgId: string, id: string): Promise<LoadedExtension> {
  const row = await extensionRow(db, orgId, id);
  if (row.status !== "active") throw new NotFoundError("Extension not found", "extension.not_found");
  return { row, bundle: bundleOf(row) };
}

/**
 * An install that is on, its package read through this process's cache (`loadBundle`): the light read of a run's
 * tools, which never sends the package again for a version already read. Null when it isn't there or is off.
 */
export async function activeBundle(db: Executor, orgId: string, id: string): Promise<Bundle | null> {
  if (!UUID.test(id)) return null;
  const [row] = await db
    .select({ id: extensions.id, status: extensions.status, updatedAt: extensions.updatedAt })
    .from(extensions)
    .where(and(eq(extensions.orgId, orgId), eq(extensions.id, id)));
  return row?.status === "active" ? loadBundle(db, row) : null;
}

/** The workspace's installs, oldest first (the order tool names are given in, `toolPrefixes`). */
export async function orgExtensions(db: Executor, orgId: string): Promise<ExtensionRow[]> {
  return db
    .select()
    .from(extensions)
    .where(eq(extensions.orgId, orgId))
    .orderBy(asc(extensions.createdAt), asc(extensions.id));
}

/** A package's texts in one language (the person's, else the package's own fallbacks), as plain strings. */
export function textsOf(bundle: Bundle, locale: string | null | undefined) {
  const tr = translationsOf(bundle);
  const chain = localeChain([locale || tr.defaultLocale], Object.keys(bundle.locales), tr.defaultLocale);
  return (text: AtoText | undefined, max = 400) => staticText(text, tr, chain).trim().slice(0, max);
}
