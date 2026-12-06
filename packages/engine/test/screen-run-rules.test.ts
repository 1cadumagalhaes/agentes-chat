import { afterEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { answerShape } from "@agenteschat/ato";
import { and, eq, schema } from "@agenteschat/db";
import {
  agentDmKey,
  dmPeople,
  isAgentOnlyDm,
  isHiddenRoomKey,
  isScreenRun,
  listDms,
  type PolicyTool,
  personAgentDmKey,
  personReach,
  REFUSALS,
  type RunAuthority,
  restoreDms,
  routineRoomKey,
  runAuthorityById,
  screenRoomKey,
  screenRoomUser,
  screenRunOf,
  screenUpFront,
  storedReturns,
  type ToolKind,
  toolKind,
  toolPolicy,
  turnLock,
  writtenReturns,
} from "../src";
import { SANDBOX_SCOPE } from "../src/sandbox-scope";
import { type Fixture, setup } from "./fixtures";
import { installScreen, ledgerRow, runRow, startOn } from "./screen-run-fixtures";

/**
 * The rules a screen's run (ADR 0275) lives by, each on its own: what its policy lets it use (the table, every kind of
 * tool), who is behind it, its computer turn's lock, and its room, which no person reads and no DM parser takes for a
 * person's.
 */

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const EXT = "00000000-0000-4000-8000-0000000000e1";
const OTHER_EXT = "00000000-0000-4000-8000-0000000000e2";
const AGENT = "00000000-0000-4000-8000-0000000000a1";
const screen: RunAuthority = {
  kind: "person",
  personId: "user_ana",
  relayed: true,
  screen: { id: "00000000-0000-4000-8000-0000000000f1", extensionId: EXT },
};
const ref = { id: "00000000-0000-4000-8000-0000000000f1", extensionId: EXT };

const builtIn = (name: string, scope = "", sensitive = false): PolicyTool => ({
  name,
  scope,
  connectionId: null,
  ...(sensitive ? { sensitive } : {}),
});
/** An extension's own tool (`tools.ts`): its install as connection, its verb as the connector's tool. */
const extTool = (name: string, op: string, write: boolean, connectionId: string | null = EXT): PolicyTool => ({
  name,
  scope: write ? "extension:write" : "extension:read",
  connectionId,
  connector: { key: "extension", via: "native", tool: op },
});

/** One tool of every kind the table knows: a `Record` over `ToolKind`, so a kind added later fails to compile here. */
const ONE_OF_EACH: Record<ToolKind["kind"], PolicyTool> = {
  directory: builtIn("run_approved_action"),
  read: builtIn("search_context", "context:read"),
  hand_off: builtIn("hand_off"),
  pass: builtIn("pass"),
  self: builtIn("set_status"),
  here: builtIn("react"),
  elsewhere: builtIn("post_message"),
  internal: builtIn("remember", "memory:write"),
  external: { name: "github_create_issue", scope: "github:issues.write", connectionId: "conn_1" },
  computer: builtIn("permission_prompt"),
  mission: builtIn("upload_artifact"),
  widget: builtIn("update_widget"),
  screen: builtIn("answer_screen"),
  unknown: builtIn("brand_new_tool"),
};

describe("a screen run's policy (ADR 0275)", () => {
  test("the samples are of the kind they stand for", () => {
    for (const [kind, tool] of Object.entries(ONE_OF_EACH)) expect([kind, toolKind(tool).kind]).toEqual([kind, kind]);
    // `answer_screen` is ours only by name and no scope: a tool of the same name with one is not it.
    expect(toolKind(builtIn("answer_screen", "context:read")).kind).not.toBe("screen");
    expect(toolKind({ name: "answer_screen", scope: "", connectionId: "conn_1" }).kind).not.toBe("screen");
  });

  test("allows answer_screen and its extension's finds; refuses every other kind, at every approvals level", () => {
    for (const level of ["always", "risky", "never"] as const) {
      expect(toolPolicy(screen, builtIn("answer_screen"), level)).toEqual({ action: "allow" });
      expect(toolPolicy(screen, extTool("support_tickets_find", "find", false), level)).toEqual({ action: "allow" });
      for (const [kind, tool] of Object.entries(ONE_OF_EACH)) {
        if (kind === "screen") continue;
        expect([kind, toolPolicy(screen, tool, level)]).toEqual([
          kind,
          { action: "refuse", reason: REFUSALS.screenOnly },
        ]);
      }
    }
  });

  test("an extension's find is its own install's only, and only a find", () => {
    const refused = { action: "refuse" as const, reason: REFUSALS.screenOnly };
    // Another install's find, even of the same package's tables.
    expect(toolPolicy(screen, extTool("support_2_tickets_find", "find", false, OTHER_EXT))).toEqual(refused);
    // The same install's other tools: its writes and its outside services' calls, reads included.
    for (const [name, op, write] of [
      ["support_tickets_create", "create", true],
      ["support_tickets_update", "update", true],
      ["support_tickets_delete", "delete", true],
      ["support_crm_lookup", "call_read", false],
      ["support_crm_note", "call_write", true],
    ] as const) {
      expect([name, toolPolicy(screen, extTool(name, op, write))]).toEqual([name, refused]);
    }
    // A tool that only looks like one: the name and scope of a find without the extension's connector, the connector
    // without its install, or another source's read on the same connection.
    expect(toolPolicy(screen, { name: "support_tickets_find", scope: "extension:read", connectionId: EXT })).toEqual(
      refused,
    );
    expect(toolPolicy(screen, extTool("support_tickets_find", "find", false, null))).toEqual(refused);
    expect(
      toolPolicy(screen, {
        name: "support_tickets_find",
        scope: "extension:read",
        connectionId: EXT,
        connector: { key: "github", via: "native", tool: "find" },
      }),
    ).toEqual(refused);
    // A find the extension marks sensitive is no read: refused too.
    expect(toolPolicy(screen, { ...extTool("support_tickets_find", "find", false), sensitive: true })).toEqual(refused);
  });

  test("answer_screen is no other run's", () => {
    const others: RunAuthority[] = [
      { kind: "person", personId: "user_ana" },
      { kind: "person", personId: "user_ana", relayed: true },
      { kind: "routine", personId: null, brief: null },
      { kind: "unattended", personId: null, reason: "agent" },
      { kind: "unattended", personId: null, reason: "app", appId: "app_1" } as RunAuthority,
    ];
    for (const authority of others) {
      expect(toolPolicy(authority, builtIn("answer_screen"))).toEqual({
        action: "refuse",
        reason: REFUSALS.screenToolOnly,
      });
    }
  });

  test("starts with everything it may use in hand, and nothing else", () => {
    expect(screenUpFront(builtIn("answer_screen"), ref)).toBe(true);
    expect(screenUpFront(extTool("support_tickets_find", "find", false), ref)).toBe(true);
    expect(screenUpFront(extTool("support_2_tickets_find", "find", false, OTHER_EXT), ref)).toBe(false);
    expect(screenUpFront(extTool("support_tickets_create", "create", true), ref)).toBe(false);
    for (const tool of Object.values(ONE_OF_EACH)) {
      if (tool.name !== "answer_screen") expect([tool.name, screenUpFront(tool, ref)]).toEqual([tool.name, false]);
    }
  });
});

describe("who is behind a screen's run", () => {
  test("the person who asked, relayed, with the screen; never anyone for a forged or agent-written trigger", async () => {
    f = await setup();
    const { ext, ticket } = await installScreen(f);
    const view = await startOn(f, ext.id, ticket.id);
    const authority = await runAuthorityById(f.db, f.org.id, view.runId);
    expect(authority).toEqual({
      kind: "person",
      personId: f.owner.id,
      relayed: true,
      screen: { id: view.id, extensionId: ext.id },
    });
    expect(isScreenRun(authority)).toBe(true);
    expect(isScreenRun({ kind: "person", personId: f.owner.id, relayed: true })).toBe(false);
    expect(isScreenRun(null)).toBe(false);

    // The same trigger written by an agent is no person's request: the background run is nobody's (a routine's).
    const run = await runRow(f, view.runId);
    if (!run) throw new Error("no run");
    await f.db
      .update(schema.messages)
      .set({ authorType: "agent", authorUserId: null, authorAgentId: f.agent.id })
      .where(eq(schema.messages.id, run.triggerMessageId));
    const agentWritten = await runAuthorityById(f.db, f.org.id, view.runId);
    expect(agentWritten.kind).toBe("routine");
    expect(isScreenRun(agentWritten)).toBe(false);

    // A screen request on a run in a conversation (not background) is that conversation's, as any message is.
    await f.db
      .update(schema.messages)
      .set({ authorType: "person", authorUserId: f.owner.id, authorAgentId: null })
      .where(eq(schema.messages.id, run.triggerMessageId));
    await f.db.update(schema.agentRuns).set({ background: false }).where(eq(schema.agentRuns.id, run.id));
    expect(isScreenRun(await runAuthorityById(f.db, f.org.id, view.runId))).toBe(false);
  });

  test("a malformed screen request reads as none", async () => {
    f = await setup();
    const { ext, ticket } = await installScreen(f);
    const view = await startOn(f, ext.id, ticket.id);
    const run = await runRow(f, view.runId);
    if (!run) throw new Error("no run");
    const [trigger] = await f.db.select().from(schema.messages).where(eq(schema.messages.id, run.triggerMessageId));
    const meta = trigger?.meta as { screenRun: Record<string, unknown> };
    for (const broken of [
      { ...meta, screenRun: { ...meta.screenRun, id: "not-a-uuid" } },
      { ...meta, screenRun: { ...meta.screenRun, extensionId: 7 } },
      { ...meta, screenRun: { ...meta.screenRun, returns: null } },
      { ...meta, screenRun: { ...meta.screenRun, record: { table: "tickets", id: "1 or 1=1" } } },
      { ...meta, screenRun: "screen" },
      // Only a background request the server wrote: the flag it sets with it.
      { ...meta, background: false },
    ]) {
      await f.db.update(schema.messages).set({ meta: broken }).where(eq(schema.messages.id, run.triggerMessageId));
      expect([broken, isScreenRun(await runAuthorityById(f.db, f.org.id, view.runId))]).toEqual([broken, false]);
    }
  });
});

describe("a screen request's named values (ADR 0275 §13)", () => {
  // jsonb sorts an object's keys by length, then bytes: kept as an object, `body` would come before `subject`.
  const SUBJECT_AND_BODY = { subject: "tickets.subject", body: "messages.body" };
  const OWN = { type: "text", label: "Reply" };

  test("are stored as pairs in the order the screen wrote them, and read back in it", () => {
    expect(storedReturns(SUBJECT_AND_BODY)).toEqual([
      ["subject", "tickets.subject"],
      ["body", "messages.body"],
    ]);
    expect(Object.keys(writtenReturns(storedReturns(SUBJECT_AND_BODY)) as object)).toEqual(["subject", "body"]);
    // One text, or one field's value, is stored as it is.
    for (const one of ["text", "tickets.priority"]) {
      expect(storedReturns(one)).toBe(one);
      expect(writtenReturns(one)).toBe(one);
    }
    // An object stored before pairs reads as it is.
    expect(writtenReturns({ priority: "tickets.priority" })).toEqual({ priority: "tickets.priority" });
  });

  test("anything but pairs comes back as it is, so the shape check refuses it; no name reaches a prototype", () => {
    expect(answerShape(writtenReturns([["reply", OWN]]), {})?.fields.map((f) => f.key)).toEqual(["reply"]);
    for (const bad of [
      [["reply"]],
      [["reply", OWN, OWN]],
      [[1, OWN]],
      ["reply"],
      [
        ["reply", OWN],
        ["reply", OWN],
      ],
    ]) {
      expect(writtenReturns(bad)).toBe(bad);
      expect(answerShape(writtenReturns(bad), {})).toBeNull();
    }
    const read = writtenReturns([["__proto__", { polluted: true }]]) as Record<string, unknown>;
    expect(Object.hasOwn(read, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(read)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    // Not a name a package can write, so the shape check refuses it too.
    expect(answerShape(read, {})).toBeNull();
  });

  test("the request's trigger and its ledger keep them in order, and the run reads them in it", async () => {
    f = await setup();
    const { ext, ticket } = await installScreen(f);
    const view = await startOn(f, ext.id, ticket.id, { returns: SUBJECT_AND_BODY });
    const pairs = [
      ["subject", "tickets.subject"],
      ["body", "messages.body"],
    ];
    const run = await runRow(f, view.runId);
    const [trigger] = await f.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.id, run?.triggerMessageId ?? ""));
    if (!trigger) throw new Error("no trigger");
    expect((trigger.meta as { screenRun: { returns: unknown } }).screenRun.returns).toEqual(pairs);
    expect((await ledgerRow(f, view.id))?.returns).toEqual(pairs);
    expect(Object.keys(screenRunOf(trigger.meta)?.returns as object)).toEqual(["subject", "body"]);
  });
});

describe("a screen run's computer turn", () => {
  test("is locked to our tools even for a computer brain with Run code on and the Commands switch on", async () => {
    f = await setup();
    const [machine] = await f.db
      .insert(schema.machines)
      .values({
        orgId: f.org.id,
        name: "Workstation",
        access: { folders: [], tools: { claude: true, codex: true, commands: true } },
      })
      .returning();
    await f.db
      .update(schema.agents)
      .set({ brain: "claude_code", machineId: machine?.id ?? null })
      .where(eq(schema.agents.id, f.agent.id));
    await f.db.insert(schema.agentScopes).values({ orgId: f.org.id, agentId: f.agent.id, scope: SANDBOX_SCOPE });
    const [agent] = await f.db.select().from(schema.agents).where(eq(schema.agents.id, f.agent.id));
    // Any other run of this agent keeps its shell.
    expect(await turnLock(f.db, agent, { orgId: f.org.id, runId: "run-without-a-row" })).toBeNull();

    const { ext, ticket } = await installScreen(f);
    const view = await startOn(f, ext.id, ticket.id);
    expect(await turnLock(f.db, agent, { orgId: f.org.id, runId: view.runId })).toBe("chat");
    expect(await turnLock(f.db, agent, { orgId: f.org.id, runId: view.runId, computer: true })).toBe("chat");
  });
});

describe("a screen room (ADR 0275)", () => {
  const user = "user_Ana-01";

  test("names no person to any DM parser, reads as agents only, and is hidden", () => {
    const key = screenRoomKey(AGENT, user);
    expect(key).toBe(`screen|a:${AGENT}|p:${user}`);
    expect(dmPeople(key)).toEqual([]);
    expect(isAgentOnlyDm({ kind: "dm", dmKey: key })).toBe(true);
    expect(isHiddenRoomKey(key)).toBe(true);
    expect(isHiddenRoomKey(routineRoomKey(AGENT, "00000000-0000-4000-8000-0000000000b1"))).toBe(true);
    for (const visible of [personAgentDmKey(user, AGENT), agentDmKey(AGENT, OTHER_EXT), null, undefined, ""]) {
      expect(isHiddenRoomKey(visible)).toBe(false);
    }
  });

  test("screenRoomUser reads only a key exactly as screenRoomKey writes it", () => {
    expect(screenRoomUser(screenRoomKey(AGENT, user))).toBe(user);
    for (const forged of [
      `${screenRoomKey(AGENT, user)}|u:someone`,
      `screen|a:${AGENT}|p:`,
      `screen|a:not-an-agent|p:${user}`,
      `screen|a:${AGENT}|u:${user}`,
      `screen|p:${user}|a:${AGENT}`,
      `xscreen|a:${AGENT}|p:${user}`,
      routineRoomKey(AGENT, "00000000-0000-4000-8000-0000000000b1"),
      personAgentDmKey(user, AGENT),
      null,
      undefined,
    ]) {
      expect([forged, screenRoomUser(forged)]).toEqual([forged, null]);
    }
  });

  test("its person is never readmitted, listed, or given its room as their reach", async () => {
    f = await setup();
    const { ext, ticket } = await installScreen(f);
    const view = await startOn(f, ext.id, ticket.id);
    const [room] = await f.db.select().from(schema.channels).where(eq(schema.channels.id, view.roomId));
    expect(room).toMatchObject({ kind: "dm", dmKey: screenRoomKey(f.agent.id, f.owner.id) });
    await restoreDms(f.db, f.org.id, f.owner.id);
    const members = await f.db
      .select()
      .from(schema.channelMembers)
      .where(and(eq(schema.channelMembers.channelId, view.roomId), eq(schema.channelMembers.userId, f.owner.id)));
    expect(members).toEqual([]);
    expect((await listDms(f.db, f.owner.id, f.org.id)).map((d) => d.channelId)).not.toContain(view.roomId);
    expect(await personReach(f.db, f.org.id, f.owner.id)).not.toContain(view.roomId);
  });
});

describe("routine rooms' call sites", () => {
  /**
   * Where a routine's room alone is meant, each with why a screen's room is not: anything else that tests for a
   * routine's room must test for a hidden one (`isHiddenRoomKey`), or a screen's room would read as a person's DM or a
   * listed conversation.
   */
  const ROUTINE_ONLY: Record<string, string> = {
    // Only a routine's room reports somewhere (`deliverTo`): a screen's reads nothing past its own room.
    "packages/engine/src/search.ts": "report lookup",
    // A routine's room is direct only by where it reports; a screen's room is direct like any DM.
    "packages/engine/src/operator-reveal.ts": "direct conversations",
    // Both read only runs in a conversation (`not background`): a screen room holds background runs alone.
    "packages/engine/src/task-manager.ts": "handed work",
    "packages/engine/src/agent-work.ts": "handed work",
    // Leaves out both kinds of hidden room by their prefixes.
    "packages/engine/src/consultations.ts": "agents' own DMs",
  };
  const ROUTINE_ROOM = /isRoutineRoomKey\(|routine\|%|ROUTINE_ROOM_PREFIX/;

  test("only files that mean a routine's room alone test for one", () => {
    const root = join(import.meta.dir, "../../..");
    const dirs = ["packages", "apps"];
    const found: string[] = [];
    for (const top of dirs) {
      for (const entry of readdirSync(join(root, top), { recursive: true }) as string[]) {
        if (!/\.(ts|tsx)$/.test(entry) || entry.includes("node_modules") || /(^|\/)(test|dist|eval)\//.test(entry)) {
          continue;
        }
        const path = `${top}/${entry}`;
        if (/^routine-[a-z-]+\.ts$/.test(basename(path)) && path.startsWith("packages/engine/src/")) continue;
        if (ROUTINE_ROOM.test(readFileSync(join(root, path), "utf8"))) found.push(path);
      }
    }
    expect(found.sort()).toEqual(Object.keys(ROUTINE_ONLY).sort());
  });
});
