import { afterEach, describe, expect, test } from "bun:test";
import type { RateLimiter } from "@agenteschat/adapters";
import { and, eq, schema, sql } from "@agenteschat/db";
import {
  bindCredential,
  confirmCredential,
  createVaultItem,
  expiryOf,
  listExtensionConnections,
  listUsableVault,
  previewExtension,
  releaseVaultKeys,
  removeCredential,
  removeMember,
  replaceCredential,
  runCall,
  runExtensionCalls,
  setExtensionStatus,
  sweepExtensionCredentials,
  uninstallExtension,
  updateVaultItem,
} from "../src";
import { openItemValue } from "../src/vault/seal";
import {
  bindingRow,
  type ConnectionFixture,
  connectionDeps,
  installDeps,
  installPackage,
  loaded,
  OTHER_TOKEN,
  type Reply,
  SERVICE_HOST,
  type Sent,
  servicePackage,
  TOKEN,
} from "./connection-fixtures";
import { pack } from "./extension-fixtures";
import {
  everythingStored,
  routineRun,
  runAskedBy,
  SOURCE_TOKEN,
  storedValue,
  unattendedRun,
  type VaultFixture,
  vaultSetup,
} from "./vault-fixtures";

/**
 * Credentials of extensions' outside services, kept in the Vault (ADR 0276 §3B): who adds them, how they are sealed
 * and checked, when a call may use one, and what happens to them on updates, removals and refusals. Every test user
 * is a plain member unless the test is about who manages credentials (Ana owns the workspace; Carla is an admin).
 */

let v: VaultFixture;
let c: ConnectionFixture;
afterEach(async () => {
  await v?.f.close();
  v = undefined as never;
});

/** The service: the check answers `octo` for the token, 401 for anything else; reads answer one item. */
function service(sent: Sent): Reply {
  const known = sent.headers.authorization === `Bearer ${TOKEN}` || sent.headers["x-api-key"] === TOKEN;
  if (sent.path === "/me") return known ? { status: 200, body: '{"login":"octo"}' } : { status: 401 };
  if (sent.path.startsWith("/items/")) return { status: 200, body: '{"name":"first","note":"ok"}' };
  return { status: 200, body: "[]" };
}

async function ready(answer: (sent: Sent) => Reply | Promise<Reply> = service) {
  v = await vaultSetup();
  c = connectionDeps(v, answer);
  const summary = await installPackage(v, servicePackage());
  return summary.id;
}

const addKey = (
  id: string,
  userId = v.carla.id,
  token = TOKEN,
  access?: Parameters<typeof createVaultItem>[3]["access"],
) =>
  bindCredential(v.f.db, c.deps, userId, v.f.org.id, id, "svc", "workspace", {
    create: { parts: { token }, ...(access ? { access } : {}) },
  });

const screenCall = (id: string, userId: string, call = "item", params: Record<string, string> = { id: "1" }) =>
  runExtensionCalls(v.f.db, c.deps, userId, v.f.org.id, id, [{ connection: "svc", call, params }]);

const itemsOf = (id: string) =>
  v.f.db
    .select()
    .from(schema.vaultItems)
    .where(and(eq(schema.vaultItems.orgId, v.f.org.id), eq(schema.vaultItems.website, `https://${SERVICE_HOST}`)))
    .then((rows) => rows.filter(() => id !== ""));

describe("adding a key", () => {
  test("only who manages credentials adds the workspace's key; it is checked, kept bound-only, and never returned", async () => {
    const id = await ready();
    await expect(addKey(id, v.bruno.id)).rejects.toMatchObject({ code: "vault.team_needs_permission" });
    // A person's own credential isn't built in this version.
    await expect(
      bindCredential(v.f.db, c.deps, v.bruno.id, v.f.org.id, id, "svc", "person", {
        create: { parts: { token: TOKEN } },
      }),
    ).rejects.toMatchObject({ code: "extension.no_key_needed" });

    const { connection, checked } = await addKey(id);
    expect(checked).toBe(true);
    expect(connection.workspace).toMatchObject({
      status: "connected",
      account: "octo",
      boundOnly: true,
      source: null,
      picked: false,
    });
    // The check went to the declared host with the key as declared.
    expect(c.service.sent.map((s) => [s.hostname, s.path, s.headers.authorization])).toEqual([
      [SERVICE_HOST, "/me", `Bearer ${TOKEN}`],
    ]);
    const [item] = await itemsOf(id);
    expect(item).toMatchObject({
      kind: "key",
      ownerUserId: null,
      boundOnly: true,
      website: `https://${SERVICE_HOST}`,
      match: "exact",
      keyName: "SVC_TOKEN",
      title: "Token · Support",
      keyHint: "6789",
    });
    // A plain member sees the state, never the item or the hint.
    const [seen] = await listExtensionConnections(v.f.db, c.deps, v.bruno.id, v.f.org.id, id);
    expect(seen?.workspace).toMatchObject({ status: "connected", account: "octo", hint: null, itemId: null });
    expect(seen?.canManage).toBe(false);
    const [managed] = await listExtensionConnections(v.f.db, c.deps, v.carla.id, v.f.org.id, id);
    expect(managed?.workspace).toMatchObject({ hint: "6789", itemId: item?.id });

    // The value is nowhere a person, an event, an audit row or a log could read it.
    await screenCall(id, v.bruno.id);
    await c.settle();
    const everything = `${await everythingStored(v)} ${JSON.stringify(c.logs)} ${JSON.stringify([seen, managed])}`;
    for (const form of [TOKEN, JSON.stringify(TOKEN).slice(1, -1)]) expect(everything).not.toContain(form);
  });

  test("a key the service refuses keeps nothing; one it can't check is kept unchecked", async () => {
    const id = await ready((sent) => (sent.path === "/me" ? { status: 401 } : { status: 200, body: "{}" }));
    await expect(addKey(id)).rejects.toMatchObject({ code: "extension.key_refused", params: { service: "Service" } });
    expect(await itemsOf(id)).toHaveLength(0);
    expect(await bindingRow(v, id)).toBeNull();

    c = connectionDeps(v, (sent) => (sent.path === "/me" ? { status: 503 } : { status: 200, body: "{}" }));
    const { checked, connection } = await addKey(id);
    expect(checked).toBe(false);
    expect(connection.workspace).toMatchObject({ status: "connected", account: null });
    expect((await bindingRow(v, id))?.checkedAt).toBeNull();
  });

  test("picking a saved key: only one the person manages, of the right kind, used by nothing else", async () => {
    const id = await ready();
    const mine = await createVaultItem(v.deps, v.bruno.id, v.f.org.id, {
      kind: "key",
      scope: "personal",
      title: "Bruno's",
      keyName: "BRUNO_TOKEN",
      secret: TOKEN,
    });
    await expect(
      bindCredential(v.f.db, c.deps, v.carla.id, v.f.org.id, id, "svc", "workspace", {
        itemId: mine.id,
        boundOnly: true,
      }),
    ).rejects.toMatchObject({ code: "vault.not_found" });
    const login = await createVaultItem(v.deps, v.carla.id, v.f.org.id, {
      kind: "login",
      scope: "team",
      title: "Site",
      website: "https://example.com",
      username: "bot",
      secret: TOKEN,
    });
    await expect(
      bindCredential(v.f.db, c.deps, v.carla.id, v.f.org.id, id, "svc", "workspace", {
        itemId: login.id,
        boundOnly: true,
      }),
    ).rejects.toMatchObject({ code: "extension.bad_key" });

    const team = await createVaultItem(v.deps, v.carla.id, v.f.org.id, {
      kind: "key",
      scope: "team",
      title: "Shared token",
      keyName: "SHARED_TOKEN",
      secret: TOKEN,
    });
    const { connection } = await bindCredential(v.f.db, c.deps, v.carla.id, v.f.org.id, id, "svc", "workspace", {
      itemId: team.id,
      boundOnly: true,
    });
    expect(connection.workspace).toMatchObject({ status: "connected", account: "octo", boundOnly: true, picked: true });
    // Picked and bound-only: sealed again with its binding, at the next version.
    const [row] = await v.f.db.select().from(schema.vaultItems).where(eq(schema.vaultItems.id, team.id));
    expect(row?.secretVersion).toBe(2);
    await expect(openItemValue(v.deps, row as never)).rejects.toThrow();

    // Another extension can't take the same key.
    const other = await installPackage(
      v,
      (() => {
        const files = servicePackage();
        const m = JSON.parse(files.get("extension.json") as string);
        m.id = "acme.other";
        files.set("extension.json", JSON.stringify(m));
        return files;
      })(),
    );
    await expect(
      bindCredential(v.f.db, c.deps, v.carla.id, v.f.org.id, other.id, "svc", "workspace", {
        itemId: team.id,
        boundOnly: true,
      }),
    ).rejects.toMatchObject({ code: "extension.item_bound" });
  });
});

describe("bound-only", () => {
  test("commands, the agents' list and local servers don't get it; turning it off seals it plain and lets them", async () => {
    const id = await ready();
    await addKey(id, v.carla.id, TOKEN, { everyone: true, roleIds: [], userIds: [], allAgents: true, agentIds: [] });
    const [item] = await itemsOf(id);
    const run = await runAskedBy(v, v.dev.id, v.ana.id);
    await expect(releaseVaultKeys(v.deps, run, ["SVC_TOKEN"])).rejects.toMatchObject({
      code: "bound_only",
      message: expect.stringContaining("kept for an extension's calls only"),
    });
    expect((await listUsableVault(v.deps, run)).map((i) => i.id)).not.toContain(item?.id);

    await updateVaultItem(v.deps, v.carla.id, v.f.org.id, item?.id as string, { boundOnly: false });
    expect(await storedValue(v, item?.id as string)).toBe(TOKEN);
    expect(await releaseVaultKeys(v.deps, run, ["SVC_TOKEN"])).toEqual([
      { name: "SVC_TOKEN", value: TOKEN, itemId: item?.id as string },
    ]);
    // The extension still uses it, plain now.
    expect(await screenCall(id, v.ana.id)).toEqual([{ ok: true, value: { name: "first", note: "ok" } }]);
  });

  test("the seal names the binding: a row moved to another workspace, install, connection or host doesn't open", async () => {
    const id = await ready();
    await addKey(id);
    const [item] = await itemsOf(id);
    const binding = await bindingRow(v, id);
    if (!item || !binding) throw new Error("not bound");
    const b = { extensionId: id, connection: "svc", host: SERVICE_HOST, sendTag: binding.sendTag };
    expect(await openItemValue(v.deps, item, b)).toBe(TOKEN);
    for (const moved of [
      [{ ...item, orgId: crypto.randomUUID() }, b],
      [{ ...item, ownerUserId: v.ana.id }, b],
      [item, { ...b, extensionId: crypto.randomUUID() }],
      [item, { ...b, connection: "other" }],
      [item, { ...b, host: "api.example.org" }],
      [item, { ...b, sendTag: "{}" }],
      [item, null],
    ] as const)
      await expect(openItemValue(v.deps, moved[0], moved[1])).rejects.toThrow();

    // A database write that moves the binding, the item's site rule and the package to another host together still
    // sends nothing there: the seal names the host it was saved for.
    await v.f.db.update(schema.vaultBindings).set({ host: "api.example.org" });
    await v.f.db
      .update(schema.vaultItems)
      .set({ website: "https://api.example.org" })
      .where(eq(schema.vaultItems.id, item.id));
    const [ext] = await v.f.db.select().from(schema.extensions).where(eq(schema.extensions.id, id));
    const bundle = ext?.bundle as { connections: { svc: { host: string } } };
    bundle.connections.svc.host = "api.example.org";
    await v.f.db.update(schema.extensions).set({ bundle, updatedAt: new Date() }).where(eq(schema.extensions.id, id));
    const sentBefore = c.service.sent.length;
    expect(await screenCall(id, v.ana.id)).toEqual([
      { ok: false, problem: { code: "key_missing", status: null, retryAt: null } },
    ]);
    expect(c.service.sent.length).toBe(sentBefore);
  });

  test("the site rule: a binding or an item pointing elsewhere than the connection sends nothing", async () => {
    const id = await ready();
    await addKey(id);
    const [item] = await itemsOf(id);
    const sentBefore = c.service.sent.length;
    await v.f.db
      .update(schema.vaultItems)
      .set({ website: "https://elsewhere.example.com" })
      .where(eq(schema.vaultItems.id, item?.id as string));
    expect((await screenCall(id, v.ana.id))[0]).toMatchObject({ ok: false, problem: { code: "key_missing" } });
    await v.f.db
      .update(schema.vaultItems)
      .set({ website: `https://${SERVICE_HOST}` })
      .where(eq(schema.vaultItems.id, item?.id as string));
    await v.f.db.update(schema.vaultBindings).set({ host: "elsewhere.example.com" });
    expect((await screenCall(id, v.ana.id))[0]).toMatchObject({ ok: false, problem: { code: "key_missing" } });
    expect(c.service.sent.length).toBe(sentBefore);
  });
});

describe("the rule for use (§3B.4)", () => {
  const agentCall = (
    id: string,
    agentId: string,
    run: { runId: string },
    behind: "person" | "routine" | "unattended",
    personId: string | null,
  ) =>
    loaded(v, id).then((ext) =>
      runCall(
        v.f.db,
        c.deps,
        ext,
        { type: "agent", agentId },
        { connection: "svc", call: "item", params: { id: "1" } },
        {
          via: "agent",
          run: { runId: run.runId, channelId: v.f.general.id, personId, behind, soleReader: false },
        },
      ),
    );

  test("screens: a team key only for people in its audience; managing credentials alone doesn't count", async () => {
    const id = await ready();
    await addKey(id, v.carla.id, TOKEN, {
      everyone: false,
      roleIds: [v.supportRoleId],
      userIds: [],
      allAgents: false,
      agentIds: [],
    });
    expect((await screenCall(id, v.bruno.id))[0]).toMatchObject({ ok: true });
    expect((await screenCall(id, v.dora.id))[0]).toMatchObject({ ok: false, problem: { code: "key_not_shared" } });
    expect((await screenCall(id, v.carla.id))[0]).toMatchObject({ ok: false, problem: { code: "key_not_shared" } });
  });

  test("agents: the Vault's own rule, at every call, for whoever is behind the run", async () => {
    const id = await ready();
    const support = {
      everyone: false,
      roleIds: [v.supportRoleId],
      userIds: [],
      allAgents: false,
      agentIds: [v.dev.id],
    };
    await addKey(id, v.carla.id, TOKEN, support);
    // Asked by Bruno (in Support), the agent on the item's list: sent.
    const asked = await runAskedBy(v, v.dev.id, v.bruno.id);
    expect(await agentCall(id, v.dev.id, asked, "person", v.bruno.id)).toMatchObject({ ok: true });
    // Another agent, not on its list.
    const infra = await runAskedBy(v, v.infra.id, v.bruno.id);
    expect(await agentCall(id, v.infra.id, infra, "person", v.bruno.id)).toMatchObject({
      ok: false,
      problem: { code: "key_not_shared" },
    });
    // Asked by Dora, outside its audience.
    const dora = await runAskedBy(v, v.dev.id, v.dora.id);
    expect(await agentCall(id, v.dev.id, dora, "person", v.dora.id)).toMatchObject({
      ok: false,
      problem: { code: "key_not_shared" },
    });
    // A routine: its creator is the person behind it, in or out of the audience.
    const byBruno = await routineRun(v, v.dev.id, v.bruno.id);
    expect(await agentCall(id, v.dev.id, byBruno, "routine", v.bruno.id)).toMatchObject({ ok: true });
    const byDora = await routineRun(v, v.dev.id, v.dora.id);
    expect(await agentCall(id, v.dev.id, byDora, "routine", v.dora.id)).toMatchObject({
      ok: false,
      problem: { code: "key_not_shared" },
    });
    // Nobody behind: only a key for everyone.
    const nobody = await unattendedRun(v, v.dev.id);
    expect(await agentCall(id, v.dev.id, nobody, "unattended", null)).toMatchObject({
      ok: false,
      problem: { code: "key_not_shared" },
    });
    const [item] = await itemsOf(id);
    await updateVaultItem(v.deps, v.carla.id, v.f.org.id, item?.id as string, {
      access: { ...support, everyone: true, roleIds: [] },
    });
    expect(await agentCall(id, v.dev.id, nobody, "unattended", null)).toMatchObject({ ok: true });
    // Checked again at each call: Bruno leaves Support (the audience is the role again) and his next call stops.
    await updateVaultItem(v.deps, v.carla.id, v.f.org.id, item?.id as string, { access: support });
    await v.f.db.delete(schema.organizationMemberRoles).where(eq(schema.organizationMemberRoles.userId, v.bruno.id));
    expect(await agentCall(id, v.dev.id, asked, "person", v.bruno.id)).toMatchObject({
      ok: false,
      problem: { code: "key_not_shared" },
    });
  });

  test("whose credential (§3A.4): a person's own only when they asked and read alone; `either` falls back", async () => {
    const id = await ready();
    await addKey(id, v.carla.id, TOKEN, { everyone: true, roleIds: [], userIds: [], allAgents: true, agentIds: [] });
    // The format already says it; this version keeps no person's own key, so the choice is read off a declaration.
    const ext = await loaded(v, id);
    const svc = ext.bundle.connections.svc as NonNullable<(typeof ext.bundle.connections)["svc"]>;
    const withPerson = {
      ...ext,
      bundle: {
        ...ext.bundle,
        connections: {
          svc: {
            ...svc,
            credentials: { workspace: svc.credentials.workspace, person: svc.credentials.workspace },
            calls: {
              ...svc.calls,
              mine: { ...(svc.calls.item as NonNullable<(typeof svc.calls)["item"]>), credential: "person" as const },
              either: { ...(svc.calls.item as NonNullable<(typeof svc.calls)["item"]>), credential: "either" as const },
            },
          },
        },
      },
    };
    const routine = await routineRun(v, v.dev.id, v.bruno.id);
    const run = {
      runId: routine.runId,
      channelId: v.f.general.id,
      personId: v.bruno.id,
      behind: "routine" as const,
      soleReader: false,
    };
    const call = (name: string, actor: Parameters<typeof runCall>[3], ctx: Parameters<typeof runCall>[5]) =>
      runCall(v.f.db, c.deps, withPerson, actor, { connection: "svc", call: name, params: { id: "1" } }, ctx);
    expect(await call("mine", { type: "agent", agentId: v.dev.id }, { via: "agent", run })).toMatchObject({
      ok: false,
      problem: { code: "person_only" },
    });
    expect(await call("mine", { type: "person", userId: v.bruno.id }, { via: "screen" })).toMatchObject({
      ok: false,
      problem: { code: "account_missing" },
    });
    // `either` with nobody's own key: the workspace's.
    expect(await call("either", { type: "agent", agentId: v.dev.id }, { via: "agent", run })).toMatchObject({
      ok: true,
    });
  });
});

describe("changed at its source (§3B.6)", () => {
  async function pickedFromSource(answer: (sent: Sent) => Reply) {
    const id = await ready(answer);
    v.source.items = [{ ref: "k1", kind: "key", title: "Service token", keyName: "SERVICE_TOKEN" }];
    v.source.values.set("k1", TOKEN);
    const { connectVaultSource } = await import("../src");
    await connectVaultSource(v.deps, v.carla.id, v.f.org.id, {
      kind: "fakepass",
      scope: "team",
      input: { token: SOURCE_TOKEN },
    });
    const [item] = await v.f.db.select().from(schema.vaultItems).where(eq(schema.vaultItems.keyName, "SERVICE_TOKEN"));
    await bindCredential(v.f.db, c.deps, v.carla.id, v.f.org.id, id, "svc", "workspace", {
      itemId: item?.id as string,
      boundOnly: true,
    });
    return { id, itemId: item?.id as string };
  }

  test("a changed value is checked again first: refused marks it to reconnect, tells the managers once, sends nothing", async () => {
    const { id } = await pickedFromSource(service);
    v.source.values.set("k1", OTHER_TOKEN);
    await v.f.db
      .update(schema.vaultItems)
      .set({ updatedAt: new Date(Date.now() + 1000) })
      .where(eq(schema.vaultItems.keyName, "SERVICE_TOKEN"));
    c.service.sent.length = 0;
    expect((await screenCall(id, v.ana.id))[0]).toMatchObject({ ok: false, problem: { code: "key_refused" } });
    expect(c.service.sent.map((s) => s.path)).toEqual(["/me"]);
    expect(await bindingRow(v, id)).toMatchObject({ status: "needs_reconnect", lastError: "refused" });
    const notices = await v.f.db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, "extension_credential"));
    expect(notices.map((n) => n.userId).sort()).toEqual([v.ana.id, v.carla.id].sort());
    expect(notices[0]?.latest).toMatchObject({ reason: "refused", title: "Service" });
  });

  test("the same account goes on; another account is held until someone confirms the account shown", async () => {
    let login = "octo";
    const { id } = await pickedFromSource((sent) =>
      sent.path === "/me" ? { status: 200, body: JSON.stringify({ login }) } : { status: 200, body: '{"name":"x"}' },
    );
    v.source.values.set("k1", OTHER_TOKEN);
    await v.f.db
      .update(schema.vaultItems)
      .set({ updatedAt: new Date(Date.now() + 1000) })
      .where(eq(schema.vaultItems.keyName, "SERVICE_TOKEN"));
    expect((await screenCall(id, v.ana.id))[0]).toMatchObject({ ok: true });
    expect(await bindingRow(v, id)).toMatchObject({ status: "connected", account: "octo" });

    v.source.values.set("k1", `${OTHER_TOKEN}-3`);
    await v.f.db
      .update(schema.vaultItems)
      .set({ updatedAt: new Date(Date.now() + 2000) })
      .where(eq(schema.vaultItems.keyName, "SERVICE_TOKEN"));
    login = "someone";
    c.service.sent.length = 0;
    expect((await screenCall(id, v.ana.id))[0]).toMatchObject({ ok: false, problem: { code: "key_refused" } });
    expect(c.service.sent.map((s) => s.path)).toEqual(["/me"]);
    expect(await bindingRow(v, id)).toMatchObject({
      status: "needs_reconnect",
      lastError: "account_changed",
      pendingAccount: "someone",
    });
    const [listed] = await listExtensionConnections(v.f.db, c.deps, v.carla.id, v.f.org.id, id);
    expect(listed?.workspace).toMatchObject({
      status: "needs_reconnect",
      reason: "account_changed",
      pendingAccount: "someone",
    });

    login = "third";
    await expect(
      confirmCredential(v.f.db, c.deps, v.carla.id, v.f.org.id, id, "svc", "workspace", "someone"),
    ).rejects.toMatchObject({
      code: "extension.account_moved",
    });
    await expect(
      confirmCredential(v.f.db, c.deps, v.bruno.id, v.f.org.id, id, "svc", "workspace", "third"),
    ).rejects.toMatchObject({
      code: "vault.team_needs_permission",
    });
    await confirmCredential(v.f.db, c.deps, v.carla.id, v.f.org.id, id, "svc", "workspace", "third");
    expect(await bindingRow(v, id)).toMatchObject({ status: "connected", account: "third", pendingAccount: null });
    expect((await screenCall(id, v.ana.id))[0]).toMatchObject({ ok: true });
  });
});

describe("updates and removal (§3B.7, §6.8)", () => {
  test("an update that sends the key another way removes a made key and unbinds a picked one; one that doesn't keeps both", async () => {
    const id = await ready();
    await addKey(id);
    await installPackage(v, servicePackage(undefined, "1.1.0"));
    expect(await bindingRow(v, id)).not.toBeNull();

    await installPackage(
      v,
      servicePackage((svc) => {
        (svc.credentials as { workspace: { send: unknown } }).workspace.send = [
          { header: "X-Api-Key", value: "{token}" },
        ];
      }, "1.2.0"),
    );
    expect(await bindingRow(v, id)).toBeNull();
    expect(await itemsOf(id)).toHaveLength(0);
    const audit = await v.f.db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "extension.credential_removed"));
    expect(audit[0]?.details).toMatchObject({ key: "acme.support", connection: "svc", reason: "changed" });

    // A picked key: unbound, sealed plain, and still in the Vault.
    const team = await createVaultItem(v.deps, v.carla.id, v.f.org.id, {
      kind: "key",
      scope: "team",
      title: "Shared",
      keyName: "SHARED",
      secret: TOKEN,
    });
    await bindCredential(v.f.db, c.deps, v.carla.id, v.f.org.id, id, "svc", "workspace", {
      itemId: team.id,
      boundOnly: true,
    });
    await installPackage(
      v,
      servicePackage((svc) => {
        svc.host = "api.example.org";
      }, "1.3.0"),
    );
    expect(await bindingRow(v, id)).toBeNull();
    const [row] = await v.f.db.select().from(schema.vaultItems).where(eq(schema.vaultItems.id, team.id));
    expect(row).toMatchObject({ boundOnly: false, website: null });
    expect(await storedValue(v, team.id)).toBe(TOKEN);
  });

  test("removing the extension deletes keys made for it and unbinds picked ones", async () => {
    const id = await ready();
    await addKey(id);
    await uninstallExtension(v.f.db, installDeps(v), v.ana.id, v.f.org.id, id);
    expect(await itemsOf(id)).toHaveLength(0);
    expect(await v.f.db.select().from(schema.vaultBindings)).toHaveLength(0);
  });

  test("removing the key: made → deleted; replacing it checks the new value first", async () => {
    const id = await ready();
    await addKey(id);
    await expect(
      replaceCredential(v.f.db, c.deps, v.carla.id, v.f.org.id, id, "svc", "workspace", { token: OTHER_TOKEN }),
    ).rejects.toMatchObject({
      code: "extension.key_refused",
    });
    expect((await screenCall(id, v.ana.id))[0]).toMatchObject({ ok: true });
    await expect(
      removeCredential(v.f.db, c.deps, v.bruno.id, v.f.org.id, id, "svc", "workspace"),
    ).rejects.toMatchObject({
      code: "vault.team_needs_permission",
    });
    await removeCredential(v.f.db, c.deps, v.carla.id, v.f.org.id, id, "svc", "workspace");
    expect(await itemsOf(id)).toHaveLength(0);
    expect((await screenCall(id, v.ana.id))[0]).toMatchObject({ ok: false, problem: { code: "key_missing" } });
  });

  test("a person leaving takes their pseudonyms with them", async () => {
    const id = await ready();
    await v.f.db
      .insert(schema.extensionSubjects)
      .values({ orgId: v.f.org.id, packageKey: "acme.support", userId: v.dora.id, subject: "s-1" });
    await removeMember(v.f.db, v.ana.id, v.f.org.id, v.dora.id);
    expect(await v.f.db.select().from(schema.extensionSubjects)).toHaveLength(0);
    expect(id).toBeTruthy();
  });
});

describe("lifecycle (§3B.8)", () => {
  test("a 401 marks it to reconnect and tells the managers once; it is still tried, and a success sets it back", async () => {
    let refuse = false;
    const id = await ready((sent) =>
      sent.path === "/me"
        ? { status: 200, body: '{"login":"octo"}' }
        : refuse
          ? { status: 401 }
          : { status: 200, body: '{"name":"a"}' },
    );
    await addKey(id);
    refuse = true;
    expect((await screenCall(id, v.ana.id))[0]).toMatchObject({
      ok: false,
      problem: { code: "key_refused", status: 401 },
    });
    await c.settle();
    expect((await screenCall(id, v.ana.id))[0]).toMatchObject({ ok: false, problem: { code: "key_refused" } });
    await c.settle();
    expect(await bindingRow(v, id)).toMatchObject({ status: "needs_reconnect", lastError: "refused" });
    const notices = () =>
      v.f.db.select().from(schema.notifications).where(eq(schema.notifications.kind, "extension_credential"));
    expect((await notices()).map((n) => [n.userId, n.count, n.doneAt])).toEqual(
      expect.arrayContaining([
        [v.ana.id, 1, null],
        [v.carla.id, 1, null],
      ]),
    );
    refuse = false;
    expect((await screenCall(id, v.ana.id))[0]).toMatchObject({ ok: true });
    await c.settle();
    expect(await bindingRow(v, id)).toMatchObject({ status: "connected", lastError: null });
    expect((await notices()).every((n) => n.doneAt !== null)).toBe(true);
  });

  test("the expiry header in each form; the sweep tells three days before, once, then marks it expired", async () => {
    expect(expiryOf("Wed, 21 Oct 2026 07:28:00 GMT")?.toISOString()).toBe("2026-10-21T07:28:00.000Z");
    expect(expiryOf("2026-12-01T10:00:00Z")?.toISOString()).toBe("2026-12-01T10:00:00.000Z");
    expect(expiryOf("2026-12-01 10:00:00 UTC")?.toISOString()).toBe("2026-12-01T10:00:00.000Z");
    expect(expiryOf("2026-12-01 10:00:00 +0300")?.toISOString()).toBe("2026-12-01T07:00:00.000Z");
    expect(expiryOf("1796429384")?.toISOString()).toBe(new Date(1796429384 * 1000).toISOString());
    expect(expiryOf("soon")).toBeNull();

    const at = new Date(Date.now() + 2 * 24 * 3600_000);
    const id = await ready((sent) =>
      sent.path === "/me"
        ? { status: 200, body: '{"login":"octo"}', headers: { "x-token-expires": at.toUTCString() } }
        : { status: 200, body: '{"name":"a"}', headers: { "x-token-expires": at.toUTCString() } },
    );
    await addKey(id);
    await screenCall(id, v.ana.id);
    await c.settle();
    expect((await bindingRow(v, id))?.expiresAt?.getTime()).toBe(Math.floor(at.getTime() / 1000) * 1000);
    const load = (_orgId: string, extId: string) => loaded(v, extId).catch(() => null);
    expect(await sweepExtensionCredentials(v.f.db, { pubsub: v.f.pubsub }, load)).toBe(1);
    expect(await sweepExtensionCredentials(v.f.db, { pubsub: v.f.pubsub }, load)).toBe(0);
    const notices = await v.f.db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, "extension_credential"));
    expect(notices.map((n) => (n.latest as { reason?: string }).reason)).toEqual(["expires_soon", "expires_soon"]);
    const later = { pubsub: v.f.pubsub, now: () => new Date(at.getTime() + 1000) };
    expect(await sweepExtensionCredentials(v.f.db, later, load)).toBe(1);
    expect(await bindingRow(v, id)).toMatchObject({ status: "expired" });
    expect((await screenCall(id, v.ana.id))[0]).toMatchObject({ ok: false, problem: { code: "key_refused" } });
  });

  test("31 calls in a minute by one person are one line in the item's uses; last used is written at most once a minute", async () => {
    const id = await ready();
    await addKey(id);
    for (let i = 0; i < 31; i++) await screenCall(id, v.ana.id, "item", { id: String(i) });
    await c.settle();
    const [item] = await itemsOf(id);
    const uses = await v.f.db
      .select()
      .from(schema.vaultUses)
      .where(and(eq(schema.vaultUses.itemId, item?.id as string), eq(schema.vaultUses.action, "call")));
    expect(uses).toHaveLength(1);
    expect(uses[0]).toMatchObject({ userId: v.ana.id, extensionId: id, detail: "svc.item" });
    const first = (await itemsOf(id))[0]?.lastUsedAt;
    await screenCall(id, v.ana.id);
    await c.settle();
    expect((await itemsOf(id))[0]?.lastUsedAt?.getTime()).toBe(first?.getTime());
  });
});

// ── Calls (§6.4) ────────────────────────────────────────────────────────────────────────────────────────────────────

const calls = (id: string, userId: string, inputs: Parameters<typeof runExtensionCalls>[5]) =>
  runExtensionCalls(v.f.db, c.deps, userId, v.f.org.id, id, inputs);

const auditCalls = () =>
  v.f.db
    .select()
    .from(schema.auditLog)
    .where(eq(schema.auditLog.action, "extension.call"))
    .then((rows) => rows.map((r) => ({ ...r, details: r.details as Record<string, unknown> })));

/** The forms the token could come back in: as written, JSON-escaped, and with `/` as `\/`. */
const ESCAPED = JSON.stringify(TOKEN).slice(1, -1);
const SLASHED = ESCAPED.replaceAll("/", "\\/");

describe("what leaves (§6.4 steps 5 to 8)", () => {
  test("exactly the declared request: the host, the path, the query, the fixed headers and the key as declared", async () => {
    const id = await ready((sent) =>
      sent.path === "/me"
        ? { status: 200, body: '{"login":"octo"}' }
        : sent.method === "POST"
          ? { status: 201, body: '{"id":"n-1","extra":"x"}' }
          : { status: 200, body: '[{"id":1,"name":"a","secret":"x"},{"id":2,"name":"b"}]' },
    );
    await addKey(id);
    const [read] = await calls(id, v.ana.id, [
      { connection: "svc", call: "items", params: { owner: "acme", q: "x y&z" } },
    ]);
    expect(read).toEqual({
      ok: true,
      value: [expect.objectContaining({ number: 1, name: "a" }), expect.objectContaining({ number: 2, name: "b" })],
    });
    expect(JSON.stringify(read)).not.toContain("secret");
    const get = c.service.sent.at(-1) as Sent;
    expect(get).toMatchObject({
      hostname: SERVICE_HOST,
      method: "GET",
      path: "/repos/acme/items?per_page=20&q=x+y%26z",
    });
    expect(get.body).toBeNull();
    expect(Object.keys(get.headers).sort()).toEqual([
      "accept",
      "agentes-request-id",
      "authorization",
      "user-agent",
      "x-api-version",
    ]);
    expect(get.headers).toMatchObject({
      accept: "application/json",
      authorization: `Bearer ${TOKEN}`,
      "user-agent": "agentes-extension/1 (acme.support)",
      "x-api-version": "7",
    });
    expect(get.headers["agentes-request-id"]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);

    const [write] = await calls(id, v.ana.id, [{ connection: "svc", call: "note", params: { text: "hi" } }]);
    expect(write).toEqual({ ok: true, value: { ref: "n-1" } });
    const post = c.service.sent.at(-1) as Sent;
    expect(post).toMatchObject({ method: "POST", path: "/notes", body: '{"text":"hi"}' });
    expect(post.headers["content-type"]).toBe("application/json");
    expect(Object.keys(post.headers)).not.toContain("cookie");
    expect(Object.keys(post.headers)).not.toContain("accept-encoding");
  });

  test("a service on a private address is refused before any socket opens", async () => {
    const id = await ready();
    await addKey(id);
    const before = c.service.sent.length;
    c.deps.resolve = async () => [{ address: "10.0.0.5", family: 4 }];
    expect((await screenCall(id, v.ana.id))[0]).toEqual({
      ok: false,
      problem: { code: "unavailable", status: null, retryAt: null },
    });
    c.deps.resolve = async () => [{ address: "::ffff:127.0.0.1", family: 6 }];
    expect((await screenCall(id, v.ana.id))[0]).toMatchObject({ ok: false, problem: { code: "unavailable" } });
    expect(c.service.sent.length).toBe(before);
    expect((await auditCalls()).slice(-2).map((r) => r.details.error)).toEqual(["refused_address", "refused_address"]);
  });

  test("this server is never a host: refused at the preview, the install and the call", async () => {
    v = await vaultSetup();
    c = connectionDeps(v, service);
    const ours = { ...installDeps(v), issuer: "https://example.com" };
    const p = pack(servicePackage());
    await expect(
      previewExtension(v.f.db, ours, v.ana.id, v.f.org.id, { source: { file: p.base64 } }),
    ).rejects.toMatchObject({ code: "extension.host_is_us" });
    const id = (await installPackage(v, servicePackage())).id;
    await addKey(id);
    const before = c.service.sent.length;
    c.deps.issuer = "https://example.com";
    expect((await screenCall(id, v.ana.id))[0]).toMatchObject({ ok: false, problem: { code: "unavailable" } });
    expect(c.service.sent.length).toBe(before);
    expect((await auditCalls()).at(-1)?.details.error).toBe("host_is_us");
  });
});

describe("what comes back (§6.4 steps 9 and 10)", () => {
  test("a redirect isn't followed; too big, too slow or not JSON is a problem, never the service's own words", async () => {
    let reply: Reply = { status: 200, body: "{}" };
    const id = await ready((sent) => (sent.path === "/me" ? { status: 200, body: '{"login":"octo"}' } : reply));
    await addKey(id);
    const sentNow = () => c.service.sent.length;

    reply = { status: 301, headers: { location: "https://elsewhere.example/steal" } };
    let before = sentNow();
    expect((await screenCall(id, v.ana.id))[0]).toEqual({
      ok: false,
      problem: { code: "moved", status: 301, retryAt: null },
    });
    expect(sentNow()).toBe(before + 1);

    reply = { status: 200, body: `{"name":"${"x".repeat(2 * 1024 * 1024)}"}` };
    expect((await screenCall(id, v.ana.id))[0]).toMatchObject({ ok: false, problem: { code: "unavailable" } });
    expect((await auditCalls()).at(-1)?.details.error).toBe("answer_too_large");

    // What the guarded fetch rejects with when the call's own timer fires (`AbortSignal.timeout`'s reason).
    reply = { error: new DOMException("The operation timed out.", "TimeoutError") };
    expect((await screenCall(id, v.ana.id))[0]).toMatchObject({ ok: false, problem: { code: "unavailable" } });
    expect((await auditCalls()).at(-1)?.details.error).toBe("timeout");

    reply = { status: 200, headers: { "content-type": "text/html" }, body: "<html>name</html>" };
    expect((await screenCall(id, v.ana.id))[0]).toEqual({
      ok: false,
      problem: { code: "bad_answer", status: 200, retryAt: null },
    });
    reply = { status: 422, body: '{"message":"Validation failed: you did it wrong"}' };
    const rejected = (await screenCall(id, v.ana.id))[0];
    expect(rejected).toEqual({ ok: false, problem: { code: "rejected", status: 422, retryAt: null } });
    before = sentNow();
    expect(before).toBeGreaterThan(0);
  });

  test("a key the service echoes is hidden in every form it could come back in", async () => {
    const id = await ready((sent) =>
      sent.path === "/me"
        ? { status: 200, body: '{"login":"octo"}' }
        : { status: 200, body: `{"name":"${ESCAPED} and ${SLASHED}","note":"key=${ESCAPED}"}` },
    );
    await addKey(id);
    const [out] = await screenCall(id, v.ana.id);
    expect(out).toEqual({ ok: true, value: { name: "[hidden] and [hidden]", note: "key=[hidden]" } });
    for (const form of [TOKEN, ESCAPED, SLASHED]) expect(JSON.stringify(out)).not.toContain(form);
  });

  test("a service's wait is honored: nothing is sent to it until then", async () => {
    let limited = true;
    const id = await ready((sent) =>
      sent.path === "/me"
        ? { status: 200, body: '{"login":"octo"}' }
        : limited
          ? {
              status: 403,
              headers: {
                "x-ratelimit-remaining": "0",
                "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 600),
              },
            }
          : { status: 200, body: '{"name":"a"}' },
    );
    await addKey(id);
    const [first] = await screenCall(id, v.ana.id);
    expect(first).toMatchObject({ ok: false, problem: { code: "rate_limited", status: 403 } });
    const retryAt = (first as { problem: { retryAt: string } }).problem.retryAt;
    expect(Date.parse(retryAt)).toBeGreaterThan(Date.now());
    limited = false;
    const before = c.service.sent.length;
    expect((await screenCall(id, v.ana.id))[0]).toEqual({
      ok: false,
      problem: { code: "rate_limited", status: null, retryAt },
    });
    expect(c.service.sent.length).toBe(before);
  });

  test("a socket's error is logged by name and code only: no key, header or address in the logs", async () => {
    const id = await ready((sent) =>
      sent.path === "/me"
        ? { status: 200, body: '{"login":"octo"}' }
        : {
            error: Object.assign(new Error(`connect failed with Authorization: Bearer ${TOKEN}`), {
              code: "ECONNRESET",
              cause: { headers: sent.headers },
            }),
          },
    );
    await addKey(id);
    expect((await screenCall(id, v.ana.id))[0]).toMatchObject({ ok: false, problem: { code: "unavailable" } });
    expect(c.logs.at(-1)?.data).toMatchObject({ reason: "network", error: "TypeError" });
    const logged = JSON.stringify(c.logs);
    for (const form of [TOKEN, ESCAPED, "Bearer"]) expect(logged).not.toContain(form);
    expect(JSON.stringify(await auditCalls())).not.toContain(ESCAPED);
  });
});

describe("limits and people (§6.4 steps 1 to 6)", () => {
  /** A rate limiter that writes down every key and how much it took. */
  function counting(allowed = true): { limiter: RateLimiter; taken: [string, number][] } {
    const taken: [string, number][] = [];
    const limiter: RateLimiter = {
      consume: async (key, rule) => {
        taken.push([key, rule.take ?? 1]);
        return { allowed, remaining: allowed ? 99 : 0, resetAt: new Date(Date.now() + 42_000) };
      },
      release: async () => {},
    };
    return { limiter, taken };
  }

  test("a batch takes from each limit once, by the calls that would reach the service", async () => {
    const id = await ready();
    await addKey(id);
    const { limiter, taken } = counting();
    c.deps.rateLimiter = limiter;
    const inputs = ["1", "2", "3"].map((n) => ({ connection: "svc", call: "item", params: { id: n } }));
    const out = await calls(id, v.ana.id, inputs);
    expect(out.map((o) => o.ok)).toEqual([true, true, true]);
    expect(taken).toEqual([
      [`extension-calls:${v.f.org.id}:${id}`, 3],
      [`extension-calls:${v.f.org.id}:${id}:person:${v.ana.id}`, 3],
    ]);
  });

  test("with no key, nothing is sent and nothing is taken", async () => {
    const id = await ready();
    const { limiter, taken } = counting();
    c.deps.rateLimiter = limiter;
    expect((await screenCall(id, v.ana.id))[0]).toEqual({
      ok: false,
      problem: { code: "key_missing", status: null, retryAt: null },
    });
    expect(taken).toEqual([]);
    expect(c.service.sent).toEqual([]);
  });

  test("past the limit, every call that would go is busy until the window ends, and each is audited", async () => {
    const id = await ready();
    await addKey(id);
    const before = c.service.sent.length;
    c.deps.rateLimiter = counting(false).limiter;
    const out = await calls(id, v.ana.id, [
      { connection: "svc", call: "item", params: { id: "1" } },
      { connection: "svc", call: "item", params: { id: "2" } },
    ]);
    for (const o of out) expect(o).toMatchObject({ ok: false, problem: { code: "busy", status: null } });
    expect(Date.parse((out[0] as { problem: { retryAt: string } }).problem.retryAt)).toBeGreaterThan(Date.now());
    expect(c.service.sent.length).toBe(before);
    expect((await auditCalls()).slice(-2).map((r) => r.details.problem)).toEqual(["busy", "busy"]);
  });

  test("at most 4 calls of one install at once; answers come back in the order asked", async () => {
    const waiting: (() => void)[] = [];
    const id = await ready((sent) =>
      sent.path === "/me"
        ? { status: 200, body: '{"login":"octo"}' }
        : new Promise<Reply>((answer) =>
            waiting.push(() => answer({ status: 200, body: `{"name":"${sent.path.split("/")[2]}"}` })),
          ),
    );
    await addKey(id);
    const before = c.service.sent.length;
    const inputs = ["1", "2", "3", "4", "5", "6"].map((n) => ({ connection: "svc", call: "item", params: { id: n } }));
    const pending = calls(id, v.ana.id, inputs);
    const sentNow = () => c.service.sent.length - before;
    for (let i = 0; i < 50 && sentNow() < 4; i++) await Bun.sleep(5);
    await Bun.sleep(20);
    expect(sentNow()).toBe(4);
    while (waiting.length || sentNow() < 6) {
      waiting.shift()?.();
      await Bun.sleep(5);
    }
    const out = await pending;
    expect(out.map((o) => (o.ok ? (o.value as { name: string }).name : null))).toEqual(["1", "2", "3", "4", "5", "6"]);
  });

  test("past the batch's deadline, a call not yet sent is busy", async () => {
    let clock = Date.now();
    const id = await ready((sent) => {
      if (sent.path !== "/me") clock += 30_000;
      return sent.path === "/me" ? { status: 200, body: '{"login":"octo"}' } : { status: 200, body: '{"name":"a"}' };
    });
    await addKey(id);
    c.deps.now = () => new Date(clock);
    const inputs = ["1", "2", "3", "4", "5"].map((n) => ({ connection: "svc", call: "item", params: { id: n } }));
    const out = await calls(id, v.ana.id, inputs);
    expect(out[4]).toMatchObject({ ok: false, problem: { code: "busy" } });
    expect(out.filter((o) => o.ok).length).toBeGreaterThan(0);
  });

  test("a write goes alone, needs posting, and a sensitive one needs the app's confirmation", async () => {
    const id = await ready();
    await addKey(id);
    const rerun = { connection: "svc", call: "rerun", params: { id: "7" } };
    await expect(
      calls(id, v.ana.id, [rerun, { connection: "svc", call: "item", params: { id: "1" } }]),
    ).rejects.toMatchObject({ code: "extension.bad_call" });
    await expect(calls(id, v.ana.id, [rerun])).rejects.toMatchObject({ code: "extension.confirm_needed" });
    const before = c.service.sent.length;
    expect((await calls(id, v.ana.id, [{ ...rerun, confirmed: true }]))[0]).toEqual({ ok: true, value: null });
    expect(c.service.sent.at(-1)).toMatchObject({ method: "POST", path: "/items/7/rerun" });
    expect(c.service.sent.length).toBe(before + 1);
    // Without posting (the everyone role loses it), a write is refused and a read still goes.
    await v.f.db.execute(
      sql`update org_roles set permissions = array_remove(permissions, 'post') where org_id = ${v.f.org.id}`,
    );
    await expect(calls(id, v.dora.id, [{ ...rerun, confirmed: true }])).rejects.toMatchObject({
      name: "ForbiddenError",
    });
    expect((await screenCall(id, v.dora.id))[0]).toMatchObject({ ok: true });
  });

  test("an undeclared call, a bad batch size, values the call can't take, and an install that is off", async () => {
    const id = await ready();
    await addKey(id);
    const one = { connection: "svc", call: "item", params: { id: "1" } };
    await expect(calls(id, v.ana.id, [])).rejects.toMatchObject({ code: "extension.bad_call" });
    await expect(calls(id, v.ana.id, Array(33).fill(one))).rejects.toMatchObject({ code: "extension.bad_call" });
    await expect(calls(id, v.ana.id, [{ ...one, call: "deleteAll" }])).rejects.toMatchObject({
      code: "extension.bad_call",
    });
    await expect(
      calls(id, v.ana.id, [{ connection: "svc", call: "items", params: { owner: "x".repeat(101) } }]),
    ).rejects.toMatchObject({ code: "extension.bad_call" });
    // A value can't leave its segment: it is sent encoded, inside it.
    await calls(id, v.ana.id, [{ ...one, params: { id: "../../admin?x=1#y" } }]);
    expect(c.service.sent.at(-1)?.path).toBe("/items/..%2F..%2Fadmin%3Fx%3D1%23y");
    await setExtensionStatus(v.f.db, installDeps(v), v.ana.id, v.f.org.id, id, "disabled");
    await expect(calls(id, v.ana.id, [one])).rejects.toMatchObject({ code: "extension.not_found" });
  });
});

describe("the audit (§6.10)", () => {
  test("every call is a row with the call's template for reads and its filled path for writes, never content", async () => {
    const id = await ready();
    await addKey(id);
    await calls(id, v.ana.id, [
      { connection: "svc", call: "items", params: { owner: "secret-org", q: "private words" } },
    ]);
    await calls(id, v.ana.id, [{ connection: "svc", call: "rerun", params: { id: "7" }, confirmed: true }]);
    const asked = await runAskedBy(v, v.dev.id, v.ana.id);
    const ext = await loaded(v, id);
    await runCall(
      v.f.db,
      c.deps,
      ext,
      { type: "agent", agentId: v.dev.id },
      { connection: "svc", call: "item", params: { id: "9" } },
      {
        via: "agent",
        run: { runId: asked.runId, channelId: v.f.general.id, personId: v.ana.id, behind: "person", soleReader: false },
      },
    );
    const rows = (await auditCalls()).filter((r) => r.details.via !== "check");
    expect(rows.map((r) => [r.details.method, r.details.path, r.details.via])).toEqual([
      ["GET", "/repos/{owner}/items", "screen"],
      ["POST", "/items/7/rerun", "screen"],
      ["GET", "/items/{id}", "agent"],
    ]);
    expect(rows[0]).toMatchObject({
      actorType: "person",
      details: { key: "acme.support", connection: "svc", call: "items", host: SERVICE_HOST, status: 200 },
    });
    expect(rows[0]?.details.credential).toMatchObject({ owner: "team" });
    expect(rows[2]).toMatchObject({ runId: asked.runId, channelId: v.f.general.id, onBehalfOfUserId: v.ana.id });
    const text = JSON.stringify(rows);
    for (const leak of ["secret-org", "private words", TOKEN, ESCAPED, "Bearer"]) expect(text).not.toContain(leak);
  });
});
