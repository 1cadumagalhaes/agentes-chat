import { afterEach, describe, expect, test } from "bun:test";
import { createPublicKey, verify } from "node:crypto";
import { eq, schema } from "@agenteschat/db";
import {
  bindCredential,
  type IdentityJwk,
  identityKeyInfo,
  PREVIOUS_KEY_MS,
  publishedJwks,
  rotateIdentityKey,
  runCall,
  runExtensionCalls,
  signStatement,
  statementPerson,
  workspaceIdentity,
} from "../src";
import {
  type ConnectionFixture,
  connectionDeps,
  installPackage,
  loaded,
  SERVICE_HOST,
  type Sent,
  servicePackage,
  TOKEN,
} from "./connection-fixtures";
import { routineRun, runAskedBy, type VaultFixture, vaultSetup } from "./vault-fixtures";

/**
 * Who is asking (ADR 0276 §6.6): the signed statement an extension's own service gets on each call, checked here the
 * way a vendor checks it: with stock `node:crypto` and the keys this server publishes, nothing else.
 */

let v: VaultFixture;
let c: ConnectionFixture;
afterEach(async () => {
  await v?.f.close();
  v = undefined as never;
});

const service = (sent: Sent) =>
  sent.path === "/me" ? { status: 200, body: '{"login":"octo"}' } : { status: 200, body: '{"name":"a"}' };

/** The support example with its service declared as its author's own (`identity`), sharing name and email. */
const identityPackage = () =>
  servicePackage((svc) => {
    svc.identity = { share: ["name", "email"] };
  });

async function ready(files = identityPackage()) {
  v = await vaultSetup();
  c = connectionDeps(v, service);
  const { id } = await installPackage(v, files);
  // Shared with everyone and every agent, so agents' calls go too.
  const access = { everyone: true, roleIds: [], userIds: [], allAgents: true, agentIds: [] };
  await bindCredential(v.f.db, c.deps, v.carla.id, v.f.org.id, id, "svc", "workspace", {
    create: { parts: { token: TOKEN }, access },
  });
  return id;
}

/** What a vendor does (docs/extensions.md): the header's `alg`, `typ` and `kid`, the key it names, the signature. */
function verifyWith(keys: readonly IdentityJwk[], token: string): Record<string, unknown> | null {
  const [h = "", p = "", s = ""] = token.split(".");
  const head = JSON.parse(Buffer.from(h, "base64url").toString()) as Record<string, unknown>;
  if (head.alg !== "EdDSA" || head.typ !== "agentes-identity+jwt" || typeof head.kid !== "string") return null;
  const jwk = keys.find((k) => k.kid === head.kid);
  if (!jwk) return null;
  const key = createPublicKey({ key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x }, format: "jwk" });
  if (!verify(null, Buffer.from(`${h}.${p}`), key, Buffer.from(s, "base64url"))) return null;
  return JSON.parse(Buffer.from(p, "base64url").toString()) as Record<string, unknown>;
}

const statementOf = (sent: Sent | undefined) => sent?.headers["agentes-identity"] as string;

describe("the statement on each call", () => {
  test("only an identity host gets it; a vendor checks it with the published keys, bound to that one request", async () => {
    // A third party's API learns only whose token it is.
    const plain = await ready(servicePackage());
    await runExtensionCalls(v.f.db, c.deps, v.ana.id, v.f.org.id, plain, [
      { connection: "svc", call: "item", params: { id: "1" } },
    ]);
    expect(c.service.sent.every((s) => s.headers["agentes-identity"] === undefined)).toBe(true);
    await v.f.close();

    const id = await ready();
    const info = await identityKeyInfo(v.f.db, c.deps, v.f.org.id, "acme.support");
    // The check of the key being saved: who is asking, nobody named, no agent.
    const check = verifyWith(info.keys, statementOf(c.service.sent[0]));
    expect(check).toMatchObject({ htm: "GET", htu: `https://${SERVICE_HOST}/me` });
    expect(check).not.toHaveProperty("sub");
    expect(check).not.toHaveProperty("act");

    await runExtensionCalls(v.f.db, c.deps, v.ana.id, v.f.org.id, id, [
      { connection: "svc", call: "items", params: { owner: "acme", q: "x" } },
    ]);
    const sent = c.service.sent.at(-1) as Sent;
    const claims = verifyWith(info.keys, statementOf(sent));
    expect(claims).toMatchObject({
      iss: "https://agentes.test",
      aud: `https://${SERVICE_HOST}`,
      htm: "GET",
      // The address without its query: a statement says which request, not what it asked.
      htu: `https://${SERVICE_HOST}/repos/acme/items`,
      jti: sent.headers["agentes-request-id"],
      workspace: info.workspace,
      extension: "acme.support",
    });
    const { iat, nbf, exp } = claims as { iat: number; nbf: number; exp: number };
    expect([nbf - iat, exp - iat]).toEqual([0, 90]);
    expect(Math.abs(iat - Date.now() / 1000)).toBeLessThan(5);
    // v1 declares no person's credential: nobody is named, whatever the package shares.
    for (const claim of ["sub", "name", "email", "act"]) expect(claims).not.toHaveProperty(claim);

    // Each request its own: another call, another id; a changed byte, no signature.
    await runExtensionCalls(v.f.db, c.deps, v.ana.id, v.f.org.id, id, [
      { connection: "svc", call: "note", params: { text: "hi" } },
    ]);
    const post = verifyWith(info.keys, statementOf(c.service.sent.at(-1)));
    expect(post).toMatchObject({ htm: "POST", htu: `https://${SERVICE_HOST}/notes` });
    expect(post?.jti).not.toBe(claims?.jti);
    const [h, p, s] = statementOf(sent).split(".");
    const forged = Buffer.from(
      JSON.stringify({ ...claims, aud: "https://elsewhere.example", exp: (exp as number) + 3600 }),
    ).toString("base64url");
    expect(verifyWith(info.keys, `${h}.${forged}.${s}`)).toBeNull();
    expect(verifyWith(info.keys, `${h}.${p}.${s}`)).not.toBeNull();
    // Nothing else checks it: a key of another package of the same workspace doesn't.
    const other = await identityKeyInfo(v.f.db, c.deps, v.f.org.id, "acme.other");
    expect(other.keys[0]?.x).not.toBe(info.keys[0]?.x);
    expect(
      verifyWith([{ ...(other.keys[0] as IdentityJwk), kid: info.keys[0]?.kid as string }], statementOf(sent)),
    ).toBeNull();
  });

  test("an agent's call says which agent acts and for whom", async () => {
    const id = await ready();
    const ext = await loaded(v, id);
    const info = await identityKeyInfo(v.f.db, c.deps, v.f.org.id, "acme.support");
    const call = (run: { runId: string }, behind: "person" | "routine" | "unattended", personId: string | null) =>
      runCall(
        v.f.db,
        c.deps,
        ext,
        { type: "agent", agentId: v.dev.id },
        { connection: "svc", call: "item", params: { id: "1" } },
        { via: "agent", run: { runId: run.runId, channelId: v.f.general.id, personId, behind, soleReader: true } },
      );
    expect(await call(await runAskedBy(v, v.dev.id, v.ana.id), "person", v.ana.id)).toMatchObject({ ok: true });
    expect(verifyWith(info.keys, statementOf(c.service.sent.at(-1)))).toMatchObject({
      act: { sub: `agent:${v.dev.id}`, for: "person" },
    });
    await call(await routineRun(v, v.dev.id, v.ana.id), "routine", v.ana.id);
    const routine = verifyWith(info.keys, statementOf(c.service.sent.at(-1)));
    expect(routine).toMatchObject({ act: { sub: `agent:${v.dev.id}`, for: "routine" } });
    expect(routine).not.toHaveProperty("sub");
  });
});

describe("who is named", () => {
  const withPerson = {
    credentials: {
      workspace: null,
      person: { get: "statement", parts: {}, send: [] },
    },
  } as unknown as Parameters<typeof statementPerson>[0];
  const workspaceOnly = { credentials: { workspace: {}, person: null } } as unknown as Parameters<
    typeof statementPerson
  >[0];
  const person = { type: "person" as const, userId: "u-ana" };
  const agent = { type: "agent" as const, agentId: "a-dev" };
  const run = (behind: "person" | "routine" | "unattended", soleReader: boolean) => ({
    behind,
    soleReader,
    personId: behind === "unattended" ? null : "u-ana",
  });

  test("only when the call runs as the person, and only where a person's credential is declared", () => {
    expect(statementPerson(withPerson, person, { via: "screen" })).toBe("u-ana");
    expect(statementPerson(withPerson, person, { via: "check", candidate: { owner: "person" } })).toBe("u-ana");
    expect(statementPerson(withPerson, person, { via: "check", candidate: { owner: "workspace" } })).toBeNull();
    // An agent for the person who asked and alone reads; never in a shared room, for a routine or nobody.
    expect(statementPerson(withPerson, agent, { via: "agent", run: run("person", true) })).toBe("u-ana");
    expect(statementPerson(withPerson, agent, { via: "agent", run: run("person", false) })).toBeNull();
    expect(statementPerson(withPerson, agent, { via: "agent", run: run("routine", true) })).toBeNull();
    expect(statementPerson(withPerson, agent, { via: "agent", run: run("unattended", true) })).toBeNull();
    expect(statementPerson(withPerson, agent, { via: "agent" })).toBeNull();
    // A connection with the workspace's key only names nobody.
    expect(statementPerson(workspaceOnly, person, { via: "screen" })).toBeNull();
    expect(statementPerson(workspaceOnly, agent, { via: "agent", run: run("person", true) })).toBeNull();
  });

  test("a person is a pseudonym per package, never our id, with only what the package shares", async () => {
    v = await vaultSetup();
    c = connectionDeps(v, service);
    const deps = c.deps;
    const sign = (packageKey: string, share: ("name" | "email")[] = ["name", "email"]) =>
      signStatement(v.f.db, deps, {
        orgId: v.f.org.id,
        packageKey,
        url: new URL(`https://${SERVICE_HOST}/x`),
        method: "GET",
        requestId: Bun.randomUUIDv7(),
        personId: v.bruno.id,
        share,
        act: null,
      });
    const keysOf = async (packageKey: string) => (await identityKeyInfo(v.f.db, deps, v.f.org.id, packageKey)).keys;
    const a = verifyWith(await keysOf("acme.one"), await sign("acme.one"));
    const again = verifyWith(await keysOf("acme.one"), await sign("acme.one", []));
    const b = verifyWith(await keysOf("acme.two"), await sign("acme.two"));
    expect(typeof a?.sub).toBe("string");
    expect(a).toMatchObject({ name: "bruno", email_verified: false });
    expect(a?.email).toContain("bruno");
    expect(a?.sub).not.toBe(v.bruno.id);
    expect(JSON.stringify(a)).not.toContain(v.bruno.id);
    // The same person to the same package; another package can't join its logs with the first's.
    expect(again?.sub).toBe(a?.sub);
    expect(again).not.toHaveProperty("name");
    expect(again).not.toHaveProperty("email");
    expect(b?.sub).not.toBe(a?.sub);
    expect(b?.workspace).not.toBe(a?.workspace);
    // A statement made for one package doesn't check with another's keys.
    expect(verifyWith(await keysOf("acme.two"), await sign("acme.one"))).toBeNull();
    expect(await v.f.db.select().from(schema.extensionSubjects)).toHaveLength(2);
  });
});

describe("the keys", () => {
  test("a new key signs from then on; the previous one is published for 7 days; only who manages credentials", async () => {
    const id = await ready();
    const before = await identityKeyInfo(v.f.db, c.deps, v.f.org.id, "acme.support");
    expect(before.jwksUrl).toBe(`https://agentes.test/api/extension-identity/${before.workspace}/jwks.json`);
    expect(await publishedJwks(v.f.db, c.deps, before.workspace)).toEqual({ keys: before.keys });
    const old = statementOf(c.service.sent[0]);

    await expect(rotateIdentityKey(v.f.db, c.deps, v.bruno.id, v.f.org.id, id)).rejects.toMatchObject({
      name: "ForbiddenError",
    });
    const after = await rotateIdentityKey(v.f.db, c.deps, v.carla.id, v.f.org.id, id);
    expect(after.workspace).toBe(before.workspace);
    expect(after.keys.map((k) => k.kid)).toEqual([expect.any(String), before.keys[0]?.kid]);
    expect(after.keys[0]?.kid).not.toBe(before.keys[0]?.kid);
    expect(verifyWith(after.keys, old)).not.toBeNull();
    await runExtensionCalls(v.f.db, c.deps, v.ana.id, v.f.org.id, id, [
      { connection: "svc", call: "item", params: { id: "1" } },
    ]);
    const fresh = statementOf(c.service.sent.at(-1));
    expect(JSON.parse(Buffer.from(fresh.split(".")[0] as string, "base64url").toString()).kid).toBe(after.keys[0]?.kid);
    expect(verifyWith(before.keys, fresh)).toBeNull();

    const later = { ...c.deps, now: () => new Date(Date.now() + PREVIOUS_KEY_MS + 1000) };
    const week = await identityKeyInfo(v.f.db, later, v.f.org.id, "acme.support");
    expect(week.keys.map((k) => k.kid)).toEqual([after.keys[0]?.kid as string]);
    expect(verifyWith(week.keys, old)).toBeNull();
    const [audit] = await v.f.db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "extension.identity_rotated"));
    expect(audit?.details).toEqual({ key: "acme.support", version: 2 });
  });

  test("published only while an installed package declares an identity host; a pseudonym alone publishes nothing", async () => {
    const id = await ready(servicePackage());
    // A workspace identity for a package with no identity host (or none installed) answers nothing.
    const none = await workspaceIdentity(v.f.db, v.f.org.id, "acme.support");
    expect(await publishedJwks(v.f.db, c.deps, none.subject)).toBeNull();
    const ghost = await workspaceIdentity(v.f.db, v.f.org.id, "acme.ghost");
    expect(await publishedJwks(v.f.db, c.deps, ghost.subject)).toBeNull();
    expect(await publishedJwks(v.f.db, c.deps, "no-such-workspace-pseudonym")).toBeNull();
    await expect(rotateIdentityKey(v.f.db, c.deps, v.carla.id, v.f.org.id, id)).rejects.toMatchObject({
      code: "extension.not_found",
    });
    // Updated to declare one: published.
    await installPackage(
      v,
      servicePackage((svc) => (svc.identity = true), "1.1.0"),
    );
    expect(await publishedJwks(v.f.db, c.deps, none.subject)).toMatchObject({ keys: [{ alg: "EdDSA" }] });
  });
});
