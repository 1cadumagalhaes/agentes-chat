/**
 * Who is asking (ADR 0276 §6.6): to a host its package declares as its author's own service (`identity`), each call
 * carries `Agentes-Identity`, a JWS (EdDSA over Ed25519, JWT claims) that says which workspace and package it comes
 * from, which agent acts and for whom, and, only when the call runs as one person, that person's pseudonym. The key
 * is derived per workspace, package and key version from AGENTES_SECRET, never stored; a vendor checks statements
 * with the public keys this server publishes, and nothing else.
 */
import { createHash, type KeyObject, randomBytes } from "node:crypto";
import type { CallSpec, ConnectionSpec, IdentityShare } from "@agenteschat/ato";
import { and, type Database, type Executor, eq, schema } from "@agenteschat/db";
import { recordAudit } from "../audit";
import { deriveScopedKey, ed25519FromSeed, ed25519Jwk, jwkThumbprint, signJwtEdDsa } from "../crypto";
import { NotFoundError } from "../errors";
import { requirePermission } from "../organizations";
import { bundleOf, extensionRow } from "./store";

const { extensionIdentities, extensionSubjects, extensions, users } = schema;

/** A call's statement (RFC 8725 §3.11: an explicit type keeps it from being taken for any other JWT). */
export const IDENTITY_TYP = "agentes-identity+jwt";
/** How long a statement is good for: long enough for a slow network, too short to keep and use later. */
const STATEMENT_SECONDS = 90;
/** How long the previous key stays published after a new one is made (§6.6 rotation). */
export const PREVIOUS_KEY_MS = 7 * 24 * 3600_000;

export interface IdentityDeps {
  /** AGENTES_SECRET: every identity key is derived from it. */
  secret: string;
  /** This server's public address: the statements' `iss` and the keys' address. */
  issuer: string;
  now?: () => Date;
}

export interface IdentityJwk {
  kty: "OKP";
  crv: "Ed25519";
  x: string;
  kid: string;
  alg: "EdDSA";
  use: "sig";
}

/** What a manager copies for the vendor (and a vendor link's `jwks`). */
export interface IdentityKeyInfo {
  issuer: string;
  workspace: string;
  extension: string;
  /** The current key, and the previous one until a week after a new one was made. */
  keys: IdentityJwk[];
  jwksUrl: string;
}

const nowOf = (deps: Pick<IdentityDeps, "now">) => deps.now?.() ?? new Date();
const originOf = (issuer: string) => new URL(issuer).origin;
/** 16 random bytes, base64url: a pseudonym that says nothing about whom it stands for. */
const pseudonym = () => randomBytes(16).toString("base64url");

/** Key pairs per scope in this process (deriving one is cheap, but every call needs it). */
const KEYS = new Map<string, { privateKey: KeyObject; jwk: IdentityJwk }>();
const MAX_KEYS = 1000;

function keyFor(secret: string, orgId: string, packageKey: string, version: number) {
  const scope = `${orgId}/${packageKey}/${version}`;
  // The secret's digest in the cache key: a test or a restart with another secret never reuses a key.
  const cacheKey = `${createHash("sha256").update(secret).digest("base64url").slice(0, 12)}/${scope}`;
  const cached = KEYS.get(cacheKey);
  if (cached) return cached;
  const { privateKey, publicKey } = ed25519FromSeed(deriveScopedKey(secret, "extension-identity", scope));
  const base = ed25519Jwk(publicKey);
  const made = { privateKey, jwk: { ...base, kid: jwkThumbprint(base), alg: "EdDSA" as const, use: "sig" as const } };
  if (KEYS.size >= MAX_KEYS) KEYS.delete(KEYS.keys().next().value as string);
  KEYS.set(cacheKey, made);
  return made;
}

/** The workspace's identity for one package: its pseudonym and key version, made the first time it is needed. */
export async function workspaceIdentity(db: Executor, orgId: string, packageKey: string) {
  const find = () =>
    db
      .select()
      .from(extensionIdentities)
      .where(and(eq(extensionIdentities.orgId, orgId), eq(extensionIdentities.packageKey, packageKey)))
      .then((rows) => rows[0]);
  const found = await find();
  if (found) return found;
  await db.insert(extensionIdentities).values({ orgId, packageKey, subject: pseudonym() }).onConflictDoNothing();
  const made = await find();
  if (!made) throw new Error("the workspace's identity wasn't kept");
  return made;
}

/**
 * A person as one package's services know them (§6.6): stored, not derived, so a new AGENTES_SECRET doesn't make
 * everyone a stranger, and never our user id, which every package would see the same.
 */
export async function personSubject(db: Executor, orgId: string, packageKey: string, userId: string) {
  const where = and(
    eq(extensionSubjects.orgId, orgId),
    eq(extensionSubjects.packageKey, packageKey),
    eq(extensionSubjects.userId, userId),
  );
  const find = () =>
    db
      .select({ subject: extensionSubjects.subject })
      .from(extensionSubjects)
      .where(where)
      .then((rows) => rows[0]?.subject);
  const found = await find();
  if (found) return found;
  await db.insert(extensionSubjects).values({ orgId, packageKey, userId, subject: pseudonym() }).onConflictDoNothing();
  const made = await find();
  if (!made) throw new Error("the person's pseudonym wasn't kept");
  return made;
}

export interface StatementInput {
  orgId: string;
  packageKey: string;
  /** The request's address: `aud` is its origin, `htu` it without the query. */
  url: URL;
  method: string;
  /** The request id: also `Agentes-Request-Id` and the audit row's. */
  requestId: string;
  /** The person the call runs as (`statementPerson`), named by pseudonym; null names nobody. */
  personId: string | null;
  /** What else of that person the package's declaration shares. */
  share: readonly IdentityShare[];
  /** The agent acting, and for whom; null for a person on their own screen. */
  act: { agentId: string; for: "person" | "routine" | "unattended" } | null;
}

/** One call's statement, signed with the workspace's current key for the package; makes the pseudonyms it needs. */
export async function signStatement(db: Executor, deps: IdentityDeps, input: StatementInput): Promise<string> {
  const identity = await workspaceIdentity(db, input.orgId, input.packageKey);
  const key = keyFor(deps.secret, input.orgId, input.packageKey, identity.keyVersion);
  const now = Math.floor(nowOf(deps).getTime() / 1000);
  const claims: Record<string, unknown> = {
    iss: originOf(deps.issuer),
    aud: input.url.origin,
    iat: now,
    nbf: now,
    exp: now + STATEMENT_SECONDS,
    jti: input.requestId,
    htm: input.method,
    htu: `${input.url.origin}${input.url.pathname}`,
    workspace: identity.subject,
    extension: input.packageKey,
  };
  if (input.personId) {
    claims.sub = await personSubject(db, input.orgId, input.packageKey, input.personId);
    if (input.share.length > 0) {
      const [person] = await db
        .select({ name: users.name, email: users.email, verified: users.emailVerified })
        .from(users)
        .where(eq(users.id, input.personId));
      if (person && input.share.includes("name")) claims.name = person.name;
      if (person && input.share.includes("email")) {
        claims.email = person.email;
        claims.email_verified = person.verified === true;
      }
    }
  }
  if (input.act) claims.act = { sub: `agent:${input.act.agentId}`, for: input.act.for };
  return signJwtEdDsa({ typ: IDENTITY_TYP, kid: key.jwk.kid }, claims, key.privateKey);
}

/**
 * Whom a call's statement names (§6.6 `sub`): only a connection that declares a person's credential, and only when
 * the call runs as one person: their own screen (or the check of their own credential), or an agent working for the
 * person who asked and alone reads. A shared room, a routine, nobody behind, or the workspace's own key being
 * checked names nobody.
 */
export function statementPerson(
  spec: Pick<ConnectionSpec, "credentials">,
  actor: { type: "person"; userId: string } | { type: "agent"; agentId: string },
  ctx: {
    via: "screen" | "agent" | "check";
    run?: { behind: "person" | "routine" | "unattended"; personId: string | null; soleReader: boolean };
    candidate?: { owner: "workspace" | "person" };
  },
): string | null {
  if (!spec.credentials.person) return null;
  if (actor.type === "person") {
    if (ctx.via === "check" && ctx.candidate?.owner !== "person") return null;
    return actor.userId;
  }
  const run = ctx.run;
  return run && run.behind === "person" && run.soleReader && run.personId ? run.personId : null;
}

/** Whether a call's connection gets the statement: only a host its package declares as its author's own. */
export const getsStatement = (spec: Pick<ConnectionSpec, "identity">, _call?: CallSpec) => spec.identity !== null;

/** The workspace's published keys for one package: the current one, and the previous one for a week after. */
function publishedKeys(
  deps: IdentityDeps,
  row: { orgId: string; packageKey: string; keyVersion: number; previousUntil: Date | null },
): IdentityJwk[] {
  const keys = [keyFor(deps.secret, row.orgId, row.packageKey, row.keyVersion).jwk];
  if (row.keyVersion > 1 && row.previousUntil && row.previousUntil.getTime() > nowOf(deps).getTime())
    keys.push(keyFor(deps.secret, row.orgId, row.packageKey, row.keyVersion - 1).jwk);
  return keys;
}

/** What a manager copies, and a vendor link's `jwks` (§6.6). */
export async function identityKeyInfo(
  db: Executor,
  deps: IdentityDeps,
  orgId: string,
  packageKey: string,
): Promise<IdentityKeyInfo> {
  const row = await workspaceIdentity(db, orgId, packageKey);
  const issuer = originOf(deps.issuer);
  return {
    issuer,
    workspace: row.subject,
    extension: packageKey,
    keys: publishedKeys(deps, row),
    jwksUrl: `${issuer}/api/extension-identity/${row.subject}/jwks.json`,
  };
}

/**
 * `GET /api/extension-identity/{workspace}/jwks.json`, no session (§6.6): the public keys of the workspace's identity
 * for one package, by its pseudonym. Null (a 404) when no installed extension of that package declares an identity
 * host, so a pseudonym alone publishes nothing.
 */
export async function publishedJwks(db: Database, deps: IdentityDeps, workspace: string) {
  const [row] = await db.select().from(extensionIdentities).where(eq(extensionIdentities.subject, workspace));
  if (!row) return null;
  const installed = await db
    .select({ id: extensions.id, updatedAt: extensions.updatedAt, bundle: extensions.bundle })
    .from(extensions)
    .where(and(eq(extensions.orgId, row.orgId), eq(extensions.key, row.packageKey)));
  const declares = installed.some((e) =>
    Object.values(bundleOf(e).connections).some((c) => getsStatement(c as ConnectionSpec)),
  );
  return declares ? { keys: publishedKeys(deps, row) } : null;
}

/**
 * "Make a new key" (§6.6, who manages credentials): the next key version signs from now on, and the previous one
 * stays published for 7 days so statements already on their way still check.
 */
export async function rotateIdentityKey(
  db: Database,
  deps: IdentityDeps,
  actorId: string,
  orgId: string,
  installId: string,
): Promise<IdentityKeyInfo> {
  await requirePermission(db, actorId, orgId, "manage_credentials");
  const row = await extensionRow(db, orgId, installId);
  if (!Object.values(bundleOf(row).connections).some((c) => getsStatement(c as ConnectionSpec)))
    throw new NotFoundError("This extension sends no statement of who is asking", "extension.not_found");
  const identity = await workspaceIdentity(db, orgId, row.key);
  const version = identity.keyVersion + 1;
  await db
    .update(extensionIdentities)
    .set({ keyVersion: version, previousUntil: new Date(nowOf(deps).getTime() + PREVIOUS_KEY_MS) })
    .where(eq(extensionIdentities.id, identity.id));
  await recordAudit(db, {
    orgId,
    actor: { type: "person", id: actorId },
    action: "extension.identity_rotated",
    target: { type: "extension", id: row.id },
    details: { key: row.key, version },
  });
  return identityKeyInfo(db, deps, orgId, row.key);
}
