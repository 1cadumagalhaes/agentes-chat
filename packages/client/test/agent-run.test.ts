import { describe, expect, mock, test } from "bun:test";
import { type AgentRunRequest, type AnswerShape, answerShape, type TableSpec } from "@agenteschat/ato";
import { AtoWriteError } from "@agenteschat/ato/runtime";
import { resources } from "@agenteschat/i18n";
import i18next from "i18next";
import type { OrgSummary } from "../src/api/types";
import {
  AGENT_RUN_POLL_MS,
  type AgentRunDeps,
  type AgentRunEvent,
  type AgentRunState,
  type AgentRunStep,
  agentRunActions,
  agentRunCan,
  agentRunNow,
  agentRunPick,
  agentRunPrimary,
  agentRunReducer,
  agentRunState,
  createAgentRun,
  draftOf,
  type ExtensionAgentRun,
} from "../src/extensions";
import {
  agentRunBlockOf,
  agentRunBlockText,
  agentRunEndText,
  agentRunHead,
  agentRunProblems,
  agentRunRetryNote,
  agentRunSteps,
  agentRunStepsFoldText,
  agentRunStepsView,
} from "../src/extensions/agent-run-words";
import { ApiError, NetworkError } from "../src/index";
import { errorText } from "../src/lib/errors";
import { fieldProblemText } from "../src/lib/extensions";

const TABLES: Record<string, TableSpec> = {
  tickets: {
    label: "Tickets",
    item: "Ticket",
    title: "subject",
    fields: {
      subject: { type: "text", label: "Subject" },
      priority: {
        type: "choice",
        label: "Priority",
        options: [
          { id: "low", label: "Low" },
          { id: "normal", label: "Normal" },
          { id: "high", label: "High" },
        ],
      },
      closeDate: { type: "date", label: "Close date" },
    },
  },
};

const shapeOf = (returns: unknown) => answerShape(returns, TABLES) as AnswerShape;
const KEYS = {
  priority: "tickets.priority",
  close: "tickets.closeDate",
  reply: { type: "text" as const, label: "Reply" },
};
const keysShape = shapeOf(KEYS);
const textShape = shapeOf("text");
const valueShape = shapeOf("tickets.priority");

const view = (over: Partial<ExtensionAgentRun> = {}): ExtensionAgentRun => ({
  id: "l1",
  extensionId: "ext",
  agentId: "ag",
  runId: "run1",
  roomId: "room1",
  status: "running",
  code: null,
  answer: null,
  why: null,
  failedText: null,
  current: null,
  continuedChannelId: null,
  createdAt: "2026-12-05T10:00:00.000Z",
  endedAt: null,
  ...over,
});

const answered = (over: Partial<ExtensionAgentRun> = {}) =>
  view({
    status: "answered",
    answer: { priority: "high", close: null, reply: null },
    why: "Checkout is down for everyone",
    current: { priority: "normal", close: "2026-12-19" },
    endedAt: "2026-12-05T10:01:00.000Z",
    ...over,
  });

function request(over: Partial<AgentRunRequest> = {}): AgentRunRequest {
  return {
    text: "Set this ticket's priority",
    agent: null,
    record: { table: "tickets", id: "t1" },
    item: "Ticket",
    tables: { tickets: "Tickets" },
    returns: KEYS as AgentRunRequest["returns"],
    shape: keysShape,
    fields: [],
    display: (_key, value) => ({ kind: "text", text: String(value) }),
    applyLabel: null,
    apply: null,
    mayApply: false,
    ...over,
  };
}

/** The room's events of a screen run, as the engine's test pins them (packages/engine/test/screen-run.test.ts). */
const at = { channelId: "room1", threadId: null, agentId: "ag", runId: "run1" };
const PINNED = [
  { type: "agent.thinking", ...at, background: true },
  { type: "message.claimed", channelId: "room1", messageId: "m1", agentId: "ag", runId: "run1" },
  { type: "agent.run", ...at, status: "running", background: true },
  // One of the extension's finds: its name and the extension's, what it wrote before it, and its end by id.
  {
    type: "agent.tool",
    ...at,
    tool: "sup_tickets_find",
    connector: "Support",
    said: "Looking at earlier ones",
    toolUseId: "tu1",
  },
  { type: "agent.tool", ...at, tool: null, toolUseId: "tu1" },
  { type: "agent.tool", ...at, tool: "answer_screen", toolUseId: "tu2" },
  { type: "agent.tool", ...at, tool: null, toolUseId: "tu2" },
  { type: "agent.run", ...at, status: "done", background: true },
  { type: "agent.idle", ...at, background: true },
  { type: "run.finished", ...at, status: "done", background: true },
  { type: "message.handled", channelId: "room1", messageId: "m1", agentId: "ag", runId: "run1", status: "done" },
];

const reduce = (state: AgentRunState, ...events: AgentRunEvent[]) => events.reduce(agentRunReducer, state);
const live = (event: Record<string, unknown>): AgentRunEvent => ({ kind: "live", event: event as never });
const working = () => reduce(agentRunState("ag"), { kind: "started", run: view(), draft: null });
const ledger = (run: ExtensionAgentRun, shape = keysShape): AgentRunEvent => ({
  kind: "ledger",
  run,
  draft: draftOf(shape, run),
});

describe("a screen run's state", () => {
  test("the room's events make its work, without the answer's own tool", () => {
    const s = reduce(working(), ...PINNED.map(live));
    expect(s.phase).toBe("working");
    expect(s.work).toHaveLength(1);
    expect(s.work[0]).toMatchObject({ kind: "call", id: "tu1", tool: "sup_tickets_find", running: false });
    // What it wrote before the call can name its tools: never kept for the person.
    expect(s.work[0]).not.toHaveProperty("said");
    // Its end says nothing of the answer: only the ledger has that.
    expect(s.draft).toBeNull();
    expect(s.answered).toBeNull();
  });

  test("a call's end says how it went: done, failed, or refused by the gateway with why", () => {
    const start = (tool: string, id: string) => live({ type: "agent.tool", ...at, tool, toolUseId: id });
    const end = (id: string, more: Record<string, unknown> = {}) =>
      live({ type: "agent.tool", ...at, tool: null, toolUseId: id, ...more });
    const s = reduce(
      working(),
      start("sup_tickets_find", "a"),
      end("a"),
      start("sup_messages_find", "b"),
      end("b", { failed: true }),
      start("web_fetch", "c"),
      end("c", { failed: true, refusal: "policy" }),
    );
    expect(s.work.map((w) => w.kind === "call" && [w.id, w.running, w.failed ?? false, w.refusal ?? null])).toEqual([
      ["a", false, false, null],
      ["b", false, true, null],
      ["c", false, true, "policy"],
    ]);
    // A new call means the one before ended; the end of a call that isn't listed changes nothing.
    const two = reduce(working(), start("sup_tickets_find", "a"), start("sup_messages_find", "b"));
    expect(two.work.map((w) => w.kind === "call" && w.running)).toEqual([false, true]);
    expect(reduce(two, end("zz"))).toBe(two);
    // Events no screen run gets are no work.
    expect(reduce(two, live({ type: "agent.step", ...at, tool: "Read" }))).toBe(two);
  });

  test("only its own run's events count, and nothing before the server took the request", () => {
    const other = { ...PINNED[3], runId: "run2", toolUseId: "x" };
    expect(reduce(working(), live(other)).work).toEqual([]);
    expect(reduce(agentRunState("ag"), ...PINNED.map(live)).work).toEqual([]);
  });

  test("waiting for its computer, then at work", () => {
    const waiting = reduce(working(), live({ type: "agent.run", ...at, status: "waiting_input", computer: "queued" }));
    expect(waiting.phase).toBe("waiting");
    expect(reduce(waiting, live({ type: "agent.run", ...at, status: "running" })).phase).toBe("working");
    // Its first call says it is at it, too.
    expect(reduce(waiting, live(PINNED[3] as Record<string, unknown>)).phase).toBe("working");
  });

  test("an ended ledger decides over live events, and a late read that still says running changes nothing", () => {
    const s = reduce(working(), live(PINNED[3] as Record<string, unknown>), ledger(answered()));
    expect(s.phase).toBe("answered");
    // A call whose end never came isn't at work any more.
    expect(s.work[0]).toMatchObject({ running: false });
    expect(reduce(s, live({ ...PINNED[3], toolUseId: "late" } as Record<string, unknown>))).toBe(s);
    expect(reduce(s, ledger(view()))).toBe(s);
    // Another request's ledger is never this one's.
    expect(reduce(working(), ledger(answered({ id: "other" }))).phase).toBe("working");
  });

  test("the draft: each named value the agent proposed, else the record's value now, else nothing", () => {
    expect(draftOf(keysShape, answered())).toEqual({ priority: "high", close: "2026-12-19", reply: null });
    expect(draftOf(textShape, view({ status: "answered", answer: "Hi Marta" }))).toBe("Hi Marta");
    expect(draftOf(valueShape, view({ status: "answered", answer: "low" }))).toBe("low");
    expect(draftOf(keysShape, view())).toBeNull();
    // Own keys only: a value named like Object's own is no proposal.
    const odd = answered({ answer: { priority: "low" }, current: { close: "2026-12-01", toString: "x" } });
    expect(draftOf(keysShape, odd)).toEqual({ priority: "low", close: "2026-12-01", reply: null });
  });

  test("what the record holds now shows under a value only when it holds one, on both apps", () => {
    const current = { priority: "normal", close: null, reply: "", tags: [], seats: 0, done: false };
    expect(agentRunNow(current, "priority")).toEqual({ value: "normal" });
    // A zero and a false are values; nothing, an empty text and an empty list say nothing beside a suggestion.
    expect(agentRunNow(current, "seats")).toEqual({ value: 0 });
    expect(agentRunNow(current, "done")).toEqual({ value: false });
    for (const key of ["close", "reply", "tags", "missing", "toString"]) expect(agentRunNow(current, key)).toBeNull();
    expect(agentRunNow(null, "priority")).toBeNull();
  });

  test("an edit is told from the answer the agent gave", () => {
    const s = reduce(working(), ledger(answered()));
    const edited = reduce(s, { kind: "edit", draft: { priority: "low", close: "2026-12-19", reply: null } });
    expect(edited.edited).toBe(true);
    const back = reduce(edited, { kind: "edit", draft: { priority: "high", close: "2026-12-19", reply: null } });
    expect(back.edited).toBe(false);
    // Nothing to edit while it works.
    expect(reduce(working(), { kind: "edit", draft: "x" })).toEqual(working());
  });

  test("a try again keeps the answer until the new one; one that ends without one keeps it and says why", () => {
    const first = reduce(working(), ledger(answered()));
    const again = reduce(first, { kind: "retry" });
    expect(again).toMatchObject({ phase: "starting", run: null, work: [], answered: first.answered });
    expect(again.draft).toEqual(first.draft);
    const second = view({ id: "l2", runId: "run2" });
    const at2 = reduce(again, { kind: "started", run: second, draft: null });
    expect(at2.phase).toBe("working");
    const failed = reduce(at2, ledger(view({ id: "l2", runId: "run2", status: "failed", code: "no_answer" })));
    expect(failed).toMatchObject({ phase: "answered", answered: first.answered, retryEnded: { id: "l2" } });
    expect(failed.draft).toEqual(first.draft);
    // A new answer replaces the earlier one.
    const better = answered({ id: "l2", runId: "run2", answer: { priority: "low", close: null, reply: "On it" } });
    const replaced = reduce(at2, ledger(better));
    expect(replaced).toMatchObject({ phase: "answered", answered: { id: "l2" }, retryEnded: null });
    expect(replaced.draft).toEqual({ priority: "low", close: "2026-12-19", reply: "On it" });
  });

  test("a refused start blocks by its code; a failure on the server's side, or none, can be tried again", () => {
    const refused = (error: unknown) => reduce(agentRunState("ag"), { kind: "refused", error });
    expect(refused(new ApiError(409, "extension.agent_run.busy", "x", { max: 2 }))).toMatchObject({
      phase: "blocked",
      blocked: { code: "busy", agentId: "ag" },
    });
    expect(refused(new ApiError(409, "extension.agent_run.agent_off", "x", { agentId: "other" })).blocked).toEqual({
      code: "agent_off",
      agentId: "other",
    });
    expect(refused(new ApiError(500, "internal_error", "x"))).toMatchObject({ phase: "failed", blocked: null });
    expect(refused(new NetworkError(new TypeError("Failed to fetch"))).phase).toBe("failed");
    // Over an answer, the answer stays and the refusal is said beside it.
    const over = reduce(working(), ledger(answered()), { kind: "retry" });
    const tooMany = reduce(over, { kind: "refused", error: new ApiError(429, "extension.agent_run.too_many", "x") });
    expect(tooMany).toMatchObject({ phase: "answered", blocked: { code: "too_many" } });
    expect(tooMany.draft).toEqual(over.draft);
  });

  test("applying: a refusal keeps the answer and what came back; applied, it stays until the app closes it", () => {
    const s = reduce(working(), ledger(answered()), { kind: "applying" });
    expect(s.phase).toBe("applying");
    const error = new Error("refused");
    const refused = reduce(s, { kind: "applied", result: { ok: false, error } });
    expect(refused).toMatchObject({ phase: "answered", applyError: { error } });
    expect(refused.draft).toEqual(s.draft);
    expect(reduce(s, { kind: "applied", result: { ok: true } })).toBe(s);
    expect(reduce(s, { kind: "applied", result: { ok: false, gone: true } })).toMatchObject({
      phase: "answered",
      applyError: null,
    });
  });

  test("a ledger that is gone ends the wait", () => {
    const gone = new ApiError(404, "extension.agent_run.not_found", "Not found");
    expect(reduce(working(), { kind: "lost", error: gone })).toMatchObject({
      phase: "failed",
      failure: { error: gone },
    });
  });
});

describe("a screen run's buttons", () => {
  const can = { talk: true, grant: true };
  const applying = request({ apply: async () => ({ ok: true }), mayApply: true });

  test("at work: Stop from the moment it goes out, nothing else", () => {
    expect(agentRunActions(agentRunState("ag"), applying, can)).toMatchObject({ stop: true, retry: false });
    expect(agentRunActions(working(), applying, can)).toMatchObject({ stop: true, apply: false, retry: false });
  });

  test("answered: Apply, Try again and Continue; Copy for a text answer the screen doesn't apply", () => {
    const s = reduce(working(), ledger(answered()));
    expect(agentRunActions(s, applying, can)).toEqual({
      apply: true,
      mayApply: true,
      copy: false,
      retry: true,
      continue: true,
      stop: false,
      grant: false,
    });
    const text = request({ shape: textShape });
    expect(agentRunActions(s, text, can)).toMatchObject({ apply: false, copy: true });
    // Continue needs a conversation the person may write in.
    expect(agentRunActions(s, applying, { talk: false, grant: true }).continue).toBe(false);
  });

  test("can't apply: Apply is there but can't be pressed, and a text answer can be copied", () => {
    const s = reduce(working(), ledger(answered()));
    const refused = request({ shape: textShape, apply: async () => ({ ok: true }), mayApply: false });
    expect(agentRunActions(s, refused, can)).toMatchObject({ apply: true, mayApply: false, copy: true, retry: true });
  });

  test("a value cleared to nothing can't be applied until the person gives one", () => {
    const one = request({
      shape: valueShape,
      returns: "tickets.priority",
      apply: async () => ({ ok: true }),
      mayApply: true,
    });
    const s = reduce(working(), ledger(answered({ answer: "high", current: null }), valueShape));
    expect(agentRunActions(s, one, can).mayApply).toBe(true);
    const cleared = reduce(s, { kind: "edit", draft: null });
    expect(agentRunActions(cleared, one, can)).toMatchObject({ apply: true, mayApply: false, retry: true });
  });

  test("failed: Continue only when the agent said why; stopped: Try again", () => {
    const failed = (run: ExtensionAgentRun) => reduce(working(), ledger(run));
    const said = failed(view({ status: "failed", code: "agent", failedText: "The ticket has no messages" }));
    expect(agentRunActions(said, applying, can)).toMatchObject({ retry: true, continue: true });
    const silent = failed(view({ status: "failed", code: "too_long" }));
    expect(agentRunActions(silent, applying, can)).toMatchObject({ retry: true, continue: false });
    expect(agentRunActions(failed(view({ status: "stopped", code: "stopped" })), applying, can)).toMatchObject({
      retry: true,
      continue: false,
    });
  });

  test("blocked: Give access for nobody who reads it, only for whoever may give it", () => {
    const none = agentRunState(null, { code: "no_agent", agentId: null });
    expect(agentRunActions(none, applying, can).grant).toBe(true);
    expect(agentRunActions(none, applying, { talk: true, grant: false }).grant).toBe(false);
    const busy = agentRunState("ag", { code: "busy", agentId: "ag" });
    expect(agentRunActions(busy, applying, can)).toEqual({
      apply: false,
      mayApply: false,
      copy: false,
      retry: false,
      continue: false,
      stop: false,
      grant: false,
    });
  });

  test("one main button: the screen's Apply, else Copy, else Give access, else Try again", () => {
    const off = {
      apply: false,
      mayApply: false,
      copy: false,
      retry: false,
      continue: false,
      stop: false,
      grant: false,
    };
    expect(agentRunPrimary({ ...off, apply: true, copy: true, grant: true })).toBe("apply");
    expect(agentRunPrimary({ ...off, copy: true, grant: true, retry: true })).toBe("copy");
    expect(agentRunPrimary({ ...off, grant: true, retry: true })).toBe("grant");
    expect(agentRunPrimary({ ...off, retry: true })).toBe("retry");
  });
});

describe("who may do what from a screen run's dialog", () => {
  const org = (permissions: string[], role = "member") =>
    ({ id: "o1", name: "Acme", role, permissions }) as unknown as OrgSummary;
  const agents: Record<string, { canTalk?: boolean; builtin?: "right_hand" | null; canManage?: boolean }> = {
    ag: { canTalk: true, canManage: true },
    quiet: { canTalk: false, canManage: true },
    other: { canTalk: true, canManage: false },
    rh: { canTalk: true, builtin: "right_hand" },
  };
  const of = (id: string) => agents[id] as never;
  const ext = { agentLevels: ["read"] };
  const at = (agentId: string | null, blocked: AgentRunState["blocked"] = null) => ({ agentId, blocked });

  test("Continue: the person writes to the agent in a DM; the right hand takes anyone who talks to agents", () => {
    const talks = org(["talk_to_agents", "dm_agents"]);
    expect(agentRunCan(talks, at("ag"), of, ext).talk).toBe(true);
    // An agent that doesn't take their requests, no agent, one the directory doesn't know, or no DMs with agents.
    expect(agentRunCan(talks, at("quiet"), of, ext).talk).toBe(false);
    expect(agentRunCan(talks, at(null), of, ext).talk).toBe(false);
    expect(agentRunCan(talks, at("gone"), of, ext).talk).toBe(false);
    expect(agentRunCan(org(["talk_to_agents"]), at("ag"), of, ext).talk).toBe(false);
    expect(agentRunCan(org(["talk_to_agents"]), at("rh"), of, ext).talk).toBe(true);
    expect(agentRunCan(org(["dm_agents"]), at("ag"), of, ext).talk).toBe(false);
  });

  test("Give access: manage_agents, an extension that gives agents something, and the named agent managed", () => {
    const admin = org(["manage_agents"]);
    expect(agentRunCan(admin, at(null, { code: "no_agent", agentId: null }), of, ext).grant).toBe(true);
    expect(agentRunCan(admin, at("ag", { code: "no_access", agentId: "ag" }), of, ext).grant).toBe(true);
    // The agent the screen named is someone else's to manage.
    expect(agentRunCan(admin, at("other", { code: "no_access", agentId: "other" }), of, ext).grant).toBe(false);
    expect(agentRunCan(admin, at(null, { code: "no_agent", agentId: null }), of, { agentLevels: [] }).grant).toBe(
      false,
    );
    expect(agentRunCan(org([]), at(null, { code: "no_agent", agentId: null }), of, ext).grant).toBe(false);
  });
});

describe("who a screen's request goes to", () => {
  const asks = (id: string) => id !== "quiet";
  const base = { wanted: null, named: undefined, talks: true, asks, rightHand: "rh" };
  const reads = (...ids: string[]) => ids.map((agentId) => ({ agentId, level: "read" as const, name: agentId }));

  test("before who reads it is known: someone who can't ask, or not the agent named, hears it at once", () => {
    expect(agentRunPick({ ...base, levels: null })).toBeNull();
    expect(agentRunPick({ ...base, talks: false, levels: null })).toEqual({
      agentId: null,
      blocked: { code: "cant_talk", agentId: null },
    });
    // A named agent the directory doesn't have, and one that doesn't take their requests.
    expect(agentRunPick({ ...base, wanted: "@nobody", levels: null })).toEqual({
      agentId: null,
      blocked: { code: "cant_talk", agentId: null },
    });
    expect(agentRunPick({ ...base, wanted: "quiet", named: { id: "quiet" }, levels: reads("quiet") })).toEqual({
      agentId: "quiet",
      blocked: { code: "cant_talk", agentId: "quiet" },
    });
    expect(agentRunPick({ ...base, wanted: "ag", named: { id: "ag" }, levels: null })).toBeNull();
  });

  test("the agent named when it reads it; else no_access for that one, never another", () => {
    const named = { ...base, wanted: "@ana", named: { id: "ag" } };
    expect(agentRunPick({ ...named, levels: reads("ag", "rh") })).toEqual({ agentId: "ag" });
    expect(agentRunPick({ ...named, levels: reads("rh") })).toEqual({
      agentId: "ag",
      blocked: { code: "no_access", agentId: "ag" },
    });
  });

  test("none named: the right hand when it reads it, else the first by name that the person may ask", () => {
    expect(agentRunPick({ ...base, levels: reads("zed", "rh") })).toEqual({ agentId: "rh" });
    expect(agentRunPick({ ...base, levels: reads("zed", "bea") })).toEqual({ agentId: "bea" });
    // An agent that doesn't take their requests is never picked, even when it reads the extension.
    expect(agentRunPick({ ...base, levels: reads("quiet", "zed") })).toEqual({ agentId: "zed" });
    expect(agentRunPick({ ...base, rightHand: "quiet", levels: reads("quiet", "zed") })).toEqual({ agentId: "zed" });
  });

  test("nobody reads it: no_agent, with the right hand suggested for access when the person may ask it", () => {
    expect(agentRunPick({ ...base, levels: reads("quiet") })).toEqual({
      agentId: null,
      blocked: { code: "no_agent", agentId: "rh" },
    });
    expect(agentRunPick({ ...base, rightHand: "quiet", levels: [] })).toEqual({
      agentId: null,
      blocked: { code: "no_agent", agentId: null },
    });
    const none = [{ agentId: "zed", level: "none" as const, name: "zed" }];
    expect(agentRunPick({ ...base, rightHand: null, levels: none })).toEqual({
      agentId: null,
      blocked: { code: "no_agent", agentId: null },
    });
  });
});

/** A live connection's surface: rooms, the person's events and confirmed subscriptions, pushed by the test. */
function fakeConnection() {
  const rooms = new Map<string, Set<(event: unknown) => void>>();
  const users = new Set<(event: unknown) => void>();
  const subscribed = new Set<(channelId: string) => void>();
  const log: string[] = [];
  const connection = {
    subscribe(channelId: string, listener: (event: unknown) => void) {
      log.push(`subscribe ${channelId}`);
      const set = rooms.get(channelId) ?? new Set();
      set.add(listener);
      rooms.set(channelId, set);
      return () => {
        log.push(`unsubscribe ${channelId}`);
        set.delete(listener);
      };
    },
    onUserEvent(listener: (event: unknown) => void) {
      users.add(listener);
      return () => users.delete(listener);
    },
    onSubscribed(listener: (channelId: string) => void) {
      subscribed.add(listener);
      return () => subscribed.delete(listener);
    },
  };
  return {
    connection: connection as unknown as AgentRunDeps["connection"],
    log,
    room: (channelId: string, event: unknown) => {
      for (const l of rooms.get(channelId) ?? []) l(event);
    },
    user: (event: unknown) => {
      for (const l of users) l(event);
    },
    confirmed: (channelId: string) => {
      for (const l of subscribed) l(channelId);
    },
    hearing: () => [...rooms.values()].reduce((n, s) => n + s.size, 0) + users.size + subscribed.size,
  };
}

function fakeTimers() {
  let next = 0;
  const pending = new Map<number, { fn: () => void; ms: number }>();
  return {
    timers: {
      setTimeout: (fn: () => void, ms: number) => {
        pending.set(++next, { fn, ms });
        return next;
      },
      clearTimeout: (id: unknown) => {
        pending.delete(id as number);
      },
    },
    pending,
    fire() {
      const due = [...pending.values()];
      pending.clear();
      for (const t of due) t.fn();
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(over: { start?: () => Promise<ExtensionAgentRun>; read?: () => Promise<ExtensionAgentRun> } = {}) {
  const live = fakeConnection();
  const clock = fakeTimers();
  const api = {
    startAgentRun: mock(over.start ?? (async () => view())),
    getAgentRun: mock(over.read ?? (async () => view())),
    stopAgentRun: mock(async () => view({ status: "stopped", code: "stopped" })),
    continueAgentRun: mock(async () => ({ channelId: "dm1" })),
  };
  const deps: AgentRunDeps = {
    api,
    connection: live.connection,
    orgId: "org",
    extensionId: "ext",
    timers: clock.timers,
  };
  return { live, clock, api, deps };
}

describe("a screen run's handle", () => {
  test("goes out at once with the request, hears its room for its run, and reads the ledger when told", async () => {
    const { live, api, deps } = setup();
    const handle = createAgentRun(deps, request(), { agentId: "ag" });
    expect(handle.state().phase).toBe("starting");
    await flush();
    expect(api.startAgentRun).toHaveBeenCalledWith("org", "ext", {
      agentId: "ag",
      request: "Set this ticket's priority",
      returns: KEYS,
      record: { table: "tickets", id: "t1" },
    });
    expect(live.log).toEqual(["subscribe room1"]);
    expect(handle.state().phase).toBe("working");
    live.room("room1", PINNED[3]);
    live.room("room1", { ...PINNED[3], runId: "run9", toolUseId: "x" });
    expect(handle.state().work).toHaveLength(1);
    // Another request's change, or another extension's, reads nothing.
    live.user({ type: "extension.agent_run", id: "l9", extensionId: "ext", status: "answered" });
    live.user({ type: "extension.agent_run", id: "l1", extensionId: "other", status: "answered" });
    expect(api.getAgentRun).not.toHaveBeenCalled();
    api.getAgentRun.mockImplementation(async () => answered());
    live.user({ type: "extension.agent_run", id: "l1", extensionId: "ext", status: "answered" });
    await flush();
    expect(api.getAgentRun).toHaveBeenCalledWith("org", "ext", "l1");
    expect(handle.state()).toMatchObject({ phase: "answered", draft: { priority: "high", close: "2026-12-19" } });
  });

  test("its end in the room, or a subscription confirmed again, reads the ledger", async () => {
    const { live, api, deps } = setup();
    createAgentRun(deps, request(), { agentId: "ag" });
    await flush();
    live.room("room1", PINNED[9]);
    await flush();
    expect(api.getAgentRun).toHaveBeenCalledTimes(1);
    live.confirmed("room1");
    live.confirmed("elsewhere");
    await flush();
    expect(api.getAgentRun).toHaveBeenCalledTimes(2);
  });

  test("reads the ledger every few seconds while the agent works, and stops once it ended", async () => {
    const { clock, api, deps } = setup();
    const handle = createAgentRun(deps, request(), { agentId: "ag" });
    await flush();
    expect([...clock.pending.values()].map((t) => t.ms)).toEqual([AGENT_RUN_POLL_MS]);
    clock.fire();
    await flush();
    expect(api.getAgentRun).toHaveBeenCalledTimes(1);
    expect(clock.pending.size).toBe(1);
    api.getAgentRun.mockImplementation(async () => answered());
    clock.fire();
    await flush();
    expect(handle.state().phase).toBe("answered");
    expect(clock.pending.size).toBe(0);
  });

  test("closing while it works stops it and hears nothing more", async () => {
    const { live, clock, api, deps } = setup();
    const handle = createAgentRun(deps, request(), { agentId: "ag" });
    await flush();
    handle.dispose();
    expect(api.stopAgentRun).toHaveBeenCalledWith("org", "ext", "l1");
    expect(live.log).toEqual(["subscribe room1", "unsubscribe room1"]);
    expect(live.hearing()).toBe(0);
    expect(clock.pending.size).toBe(0);
    handle.dispose();
    expect(api.stopAgentRun).toHaveBeenCalledTimes(1);
  });

  test("closing once it answered stops nothing", async () => {
    const { deps, api } = setup({ start: async () => answered() });
    const handle = createAgentRun(deps, request(), { agentId: "ag" });
    await flush();
    expect(handle.state().phase).toBe("answered");
    handle.dispose();
    expect(api.stopAgentRun).not.toHaveBeenCalled();
  });

  test("closed while the request is on its way: the run it started stops when it answers, unheard", async () => {
    let answer: (run: ExtensionAgentRun) => void = () => undefined;
    const { live, api, deps } = setup({ start: () => new Promise((resolve) => (answer = resolve)) });
    const handle = createAgentRun(deps, request(), { agentId: "ag" });
    handle.dispose();
    answer(view());
    await flush();
    expect(api.stopAgentRun).toHaveBeenCalledWith("org", "ext", "l1");
    expect(live.log).toEqual([]);
  });

  test("Stop before the server took the request stops it as soon as it did", async () => {
    let answer: (run: ExtensionAgentRun) => void = () => undefined;
    const { api, deps } = setup({ start: () => new Promise((resolve) => (answer = resolve)) });
    const handle = createAgentRun(deps, request(), { agentId: "ag" });
    await handle.stop();
    expect(handle.state().stopping).toBe(true);
    answer(view());
    await flush();
    expect(api.stopAgentRun).toHaveBeenCalledTimes(1);
    expect(handle.state()).toMatchObject({ phase: "stopped", stopping: false });
  });

  test("a try again goes with the earlier request and what should change", async () => {
    const { api, deps } = setup({ start: async () => answered() });
    const handle = createAgentRun(deps, request(), { agentId: "ag" });
    await flush();
    api.startAgentRun.mockImplementation(async () => view({ id: "l2", runId: "run2" }));
    await handle.retry("  Keep it short  ");
    expect(api.startAgentRun).toHaveBeenLastCalledWith("org", "ext", {
      agentId: "ag",
      request: "Set this ticket's priority",
      returns: KEYS,
      record: { table: "tickets", id: "t1" },
      previous: { id: "l1", note: "Keep it short" },
    });
    expect(handle.state()).toMatchObject({ phase: "working", answered: { id: "l1" } });
    // Nothing to try again while it works.
    await handle.retry(null);
    expect(api.startAgentRun).toHaveBeenCalledTimes(2);
  });

  test("Continue goes on in the DM with what the person typed: the note, else the text as they edited it", async () => {
    const text = request({ shape: textShape, returns: "text" });
    const { api, deps } = setup({ start: async () => view({ status: "answered", answer: "Hi Marta" }) });
    const handle = createAgentRun(deps, text, { agentId: "ag" });
    await flush();
    expect(await handle.continueInChat()).toEqual({ channelId: "dm1", draft: null });
    expect(api.continueAgentRun).toHaveBeenCalledWith("org", "ext", "l1");
    handle.edit("Hi Marta, sorry");
    expect(await handle.continueInChat()).toEqual({ channelId: "dm1", draft: "Hi Marta, sorry" });
    expect(await handle.continueInChat(" Why so formal? ")).toEqual({ channelId: "dm1", draft: "Why so formal?" });
  });

  test("Apply runs the screen's own apply with the answer as edited; a refusal keeps it", async () => {
    const apply = mock(async (_answer: unknown) => ({ ok: false as const, error: new Error("refused") }));
    const { deps } = setup({ start: async () => answered() });
    const handle = createAgentRun(deps, request({ apply, mayApply: true }), { agentId: "ag" });
    await flush();
    handle.edit({ priority: "low", close: "2026-12-19", reply: null });
    expect(await handle.apply()).toMatchObject({ ok: false });
    expect(apply).toHaveBeenCalledWith({ priority: "low", close: "2026-12-19", reply: null });
    expect(handle.state()).toMatchObject({ phase: "answered", draft: { priority: "low" } });
    expect(handle.state().applyError?.error).toBeInstanceOf(Error);
    apply.mockImplementation(async () => ({ ok: true }) as never);
    expect(await handle.apply()).toEqual({ ok: true });
  });

  test("Apply does nothing when the person can't make the screen's writes", async () => {
    const apply = mock(async () => ({ ok: true as const }));
    const { deps } = setup({ start: async () => answered() });
    const handle = createAgentRun(deps, request({ apply, mayApply: false }), { agentId: "ag" });
    await flush();
    expect(await handle.apply()).toEqual({ ok: false });
    expect(apply).not.toHaveBeenCalled();
  });

  test("with nobody to ask nothing goes out, until an agent is given access", async () => {
    const { api, deps } = setup();
    const handle = createAgentRun(deps, request(), { agentId: null });
    await flush();
    expect(handle.state()).toMatchObject({ phase: "blocked", blocked: { code: "no_agent" } });
    expect(api.startAgentRun).not.toHaveBeenCalled();
    handle.begin("ag");
    await flush();
    expect(api.startAgentRun).toHaveBeenCalledTimes(1);
    expect(handle.state().phase).toBe("working");
  });

  test("without a live connection the ledger is still read", async () => {
    const { clock, api, deps } = setup();
    createAgentRun({ ...deps, connection: null }, request(), { agentId: "ag" });
    await flush();
    clock.fire();
    await flush();
    expect(api.getAgentRun).toHaveBeenCalledTimes(1);
  });
});

describe("a screen run's words", () => {
  const i18n = i18next.createInstance();
  void i18n.init({ lng: "en", resources, initAsync: false, interpolation: { escapeValue: false } });
  const pt = i18next.createInstance();
  void pt.init({ lng: "pt-BR", resources, initAsync: false, interpolation: { escapeValue: false } });
  const names = { agent: "Ada", extension: "Support" };

  test("a refused start: its kind by code (own keys only), the agent it names; none for no answer or 5xx", () => {
    expect(agentRunBlockOf(new ApiError(409, "extension.agent_run.budget", "x", { agentId: "a2" }), "a1")).toEqual({
      code: "budget",
      agentId: "a2",
    });
    expect(agentRunBlockOf(new ApiError(409, "extension.agent_run.agent_no_access", "x"), "a1")).toEqual({
      code: "no_access",
      agentId: "a1",
    });
    const odd = new ApiError(400, "toString", "x");
    expect(agentRunBlockOf(odd)).toEqual({ code: "refused", agentId: null, error: odd });
    expect(agentRunBlockOf(new ApiError(503, "http_503", "x"))).toBeNull();
    expect(agentRunBlockOf(new NetworkError(new TypeError("Failed to fetch")))).toBeNull();
  });

  test("each block in the person's words, naming the agent and the extension", () => {
    const text = (code: Parameters<typeof agentRunBlockText>[1]["code"], t = i18n.t) =>
      agentRunBlockText(t, { code, agentId: "a1" }, names);
    expect(text("no_agent")).toEqual({
      title: "No agent has access to Support yet",
      text: "Give an agent access so it can work here.",
    });
    expect(text("no_access").title).toBe("Ada doesn't have access to Support yet");
    expect(text("budget")).toEqual({
      title: "Ada reached its spending limit",
      text: "Whoever manages Ada can raise it.",
    });
    expect(text("plan", pt.t).title).toBe("O plano de IA de Ada acabou por enquanto");
    expect(text("agent_off")).toEqual({ title: "Ada can't work right now.", text: null });
    expect(text("busy").title).toBe("You already have two agents working here. Wait for one to finish.");
    expect(text("cant_talk").title).toBe("You can't write to this agent here.");
    const refused = new ApiError(404, "extension.record_not_found", "Record not found");
    expect(agentRunBlockText(i18n.t, { code: "refused", agentId: null, error: refused }, names).title).toBe(
      errorText(i18n.t, refused),
    );
  });

  test("every refusal of a screen run has words that name nobody, for anywhere else", () => {
    for (const code of [
      "cant_talk",
      "not_offered",
      "bad_returns",
      "bad_request",
      "agent_off",
      "budget",
      "plan",
      "agent_no_access",
      "hidden_field",
      "busy",
      "too_many",
      "nothing_to_continue",
      "not_found",
    ]) {
      const said = errorText(i18n.t, new ApiError(409, `extension.agent_run.${code}`, "English", { agentId: "a1" }));
      expect(said).not.toContain("English");
      expect(said).not.toContain("{{");
      expect(said).not.toContain("a1");
    }
  });

  test("an end without an answer: stopped, the agent's own words, or the reason by code", () => {
    const end = (over: Partial<ExtensionAgentRun>) =>
      agentRunEndText(i18n.t, { status: "failed", code: null, failedText: null, ...over }, "Ada");
    expect(end({ status: "stopped", code: "stopped" })).toEqual({ text: "Stopped. Nothing was changed.", said: null });
    expect(end({ code: "agent", failedText: " The ticket has no messages " })).toEqual({
      text: "Ada couldn't do it:",
      said: "The ticket has no messages",
    });
    expect(end({ code: "no_answer" }).text).toBe("Ada finished without an answer.");
    expect(end({ code: "too_long" }).text).toBe("This took too long, so it stopped.");
    expect(end({ code: "agent_away" }).text).toBe("Ada's computer is offline.");
    expect(end({ code: "person_limit" }).text).toBe("You reached your AI usage limit for this month.");
    expect(end({ code: "budget" }).text).toBe("Ada reached its spending limit");
    expect(end({ code: "interrupted" }).text).toBe("Ada couldn't finish.");
    expect(end({ code: "error" }).text).toBe("Ada couldn't finish.");
    expect(end({ code: "agent", failedText: null }).text).toBe("Ada couldn't finish.");
  });

  test("the dialog's title by where the request stands, and what goes under it", () => {
    const head = (state: AgentRunState) => agentRunHead(i18n.t, "en", state, names);
    expect(head(agentRunState("ag"))).toEqual({ title: "Starting…", text: null, said: null });
    expect(head(working()).title).toBe("Ada is working on it");
    const waiting = reduce(working(), live({ type: "agent.run", ...at, status: "waiting_input", computer: "queued" }));
    expect(head(waiting).title).toBe("Waiting for Ada's computer…");
    const first = reduce(working(), ledger(answered()));
    expect(head(first).title).toBe("Ada's answer");
    // A try again over an answer: at it again, its answer still there.
    expect(head(reduce(first, { kind: "retry" })).title).toBe("Ada is working on it");
    expect(head(reduce(working(), ledger(view({ status: "stopped", code: "stopped" })))).title).toBe(
      "Stopped. Nothing was changed.",
    );
    const said = reduce(working(), ledger(view({ status: "failed", code: "agent", failedText: "No messages" })));
    expect(head(said)).toEqual({ title: "Ada couldn't do it:", text: null, said: "No messages" });
    const lost = new NetworkError(new TypeError("Failed to fetch"));
    expect(head(reduce(agentRunState("ag"), { kind: "refused", error: lost })).title).toBe(errorText(i18n.t, lost));
    expect(head(agentRunState(null, { code: "no_agent", agentId: null }))).toEqual({
      title: "No agent has access to Support yet",
      text: "Give an agent access so it can work here.",
      said: null,
    });
  });

  test("a try again that gave nothing: why, beside the answer that stays", () => {
    const note = (state: AgentRunState) => agentRunRetryNote(i18n.t, "en", state, names);
    const kept = i18n.t("extensions.agentRun.retryKept");
    const first = reduce(working(), ledger(answered()));
    expect(note(first)).toBeNull();
    const again = reduce(
      first,
      { kind: "retry" },
      { kind: "started", run: view({ id: "l2", runId: "run2" }), draft: null },
    );
    const ended = reduce(
      again,
      ledger(view({ id: "l2", runId: "run2", status: "failed", code: "agent", failedText: "No" })),
    );
    expect(note(ended)).toEqual({ lines: ["Ada couldn't do it:", kept], said: "No" });
    const busy = reduce(
      first,
      { kind: "retry" },
      { kind: "refused", error: new ApiError(409, "extension.agent_run.budget", "x") },
    );
    expect(note(busy)).toEqual({
      lines: ["Ada reached its spending limit", "Whoever manages Ada can raise it.", kept],
      said: null,
    });
    const lost = new NetworkError(new TypeError("Failed to fetch"));
    const failed = reduce(first, { kind: "retry" }, { kind: "refused", error: lost });
    expect(note(failed)).toEqual({ lines: [errorText(i18n.t, lost), kept], said: null });
  });

  test("applying refused: a field's problem under its value, by the answer's key or the field it is typed like", () => {
    const problems = [
      { field: "priority", code: "ato.expected_choice", message: "Not one of the options" },
      { field: "closeDate", code: "ato.required", message: "Required" },
      { field: "elsewhere", code: "ato.required", message: "Required" },
      { field: "priority", code: "ato.required", message: "Required" },
    ];
    const out = agentRunProblems(i18n.t, "en", request(), { error: new AtoWriteError("Refused", problems) });
    const say = (i: number) => fieldProblemText(i18n.t, problems[i] as (typeof problems)[number]);
    expect([...out.byKey]).toEqual([
      ["priority", say(0)],
      ["close", say(1)],
    ]);
    // A field the answer doesn't have, and a second problem for a value, go as lines.
    expect(out.rest).toEqual([say(2), say(3)]);
    const refused = new ApiError(403, "forbidden", "Forbidden");
    expect(agentRunProblems(i18n.t, "en", request(), { error: refused })).toEqual({
      byKey: new Map(),
      rest: [errorText(i18n.t, refused)],
    });
    expect(agentRunProblems(i18n.t, "en", request(), null)).toEqual({ byKey: new Map(), rest: [] });
  });
});

describe("a screen run's steps", () => {
  const i18n = i18next.createInstance();
  void i18n.init({ lng: "en", resources, initAsync: false, interpolation: { escapeValue: false } });
  const pt = i18next.createInstance();
  void pt.init({ lng: "pt-BR", resources, initAsync: false, interpolation: { escapeValue: false } });
  const names = { tables: { tickets: "Tickets", messages: "Messages", "follow-ups": "" }, extension: "Support" };
  const call = (tool: string, id: string, over: Record<string, unknown> = {}) =>
    ({ kind: "call", id, tool, connector: "Support", running: false, output: [], ...over }) as never;
  const words = (steps: AgentRunStep[]) =>
    steps.map((s) => [s.text, s.running ? "running" : s.failed ? "failed" : "done"]);

  test("the room's events as plain words: the table looked through, by its own name, nothing internal", () => {
    const s = reduce(working(), ...PINNED.slice(0, 4).map(live));
    expect(words(agentRunSteps(i18n.t, s.work, names))).toEqual([["Searching Tickets…", "running"]]);
    const done = reduce(working(), ...PINNED.map(live));
    const steps = agentRunSteps(i18n.t, done.work, names);
    expect(words(steps)).toEqual([["Searched Tickets", "done"]]);
    // No tool, table or operation name, not its words before the call, not the connector.
    for (const inside of ["sup_", "tickets", "find", "Looking", "answer_screen"])
      expect(steps.map((x) => x.text).join(" ")).not.toContain(inside);
    // In the reader's language, with the table's name in it as the screen sent it.
    const ptNames = { tables: { tickets: "Chamados", messages: "Mensagens" }, extension: "Suporte" };
    expect(words(agentRunSteps(pt.t, done.work, ptNames))).toEqual([["Buscou em Chamados", "done"]]);
    expect(words(agentRunSteps(pt.t, s.work, ptNames))).toEqual([["Buscando em Chamados…", "running"]]);
  });

  test("a search that failed says so; a call the gateway refused is said as just that, with nothing of why", () => {
    const steps = agentRunSteps(
      i18n.t,
      [
        call("sup_messages_find", "a", { failed: true }),
        call("sup_tickets_update", "b", { failed: true, refusal: "policy", why: "This run only reads." }),
      ],
      names,
    );
    expect(words(steps)).toEqual([
      ["Couldn't search Messages", "failed"],
      ["Tried something it can't do here", "failed"],
    ]);
    expect(words(agentRunSteps(pt.t, [call("x_y", "c", { failed: true, refusal: "noAccess" })], names))).toEqual([
      ["Tentou algo que não pode fazer aqui", "failed"],
    ]);
  });

  test("left out: arguments refused, the answer itself, an unknown tool's error, any other call, and other work", () => {
    const steps = agentRunSteps(
      i18n.t,
      [
        call("sup_tickets_find", "a", { failed: true, slip: true }),
        call("answer_screen", "b", { failed: true }),
        call("answer_screen", "c"),
        call("made_up_tool", "d", { failed: true }),
        call("web_fetch", "e"),
        { kind: "text", text: "Looking at sup_tickets_find" } as never,
      ],
      names,
    );
    expect(steps).toEqual([]);
  });

  test("the same search again right after is one step, done when one worked; another table is another step", () => {
    const steps = agentRunSteps(
      i18n.t,
      [
        call("sup_tickets_find", "a", { failed: true }),
        call("sup_tickets_find", "b"),
        call("sup_messages_find", "c"),
        call("mcp__agentes__sup_messages_find", "d", { running: true }),
        call("sup_tickets_find", "e", { failed: true }),
        call("sup_tickets_find", "f", { failed: true }),
      ],
      names,
    );
    expect(steps.map((s) => s.key)).toEqual(["a", "c", "e"]);
    expect(words(steps)).toEqual([
      ["Searched Tickets", "done"],
      ["Searching Messages…", "running"],
      ["Couldn't search Tickets", "failed"],
    ]);
  });

  test("a table with no name of its own is said by the extension's", () => {
    expect(words(agentRunSteps(i18n.t, [call("sup_follow_ups_find", "a")], names))).toEqual([
      ["Searched Support", "done"],
    ]);
  });

  test("which show: the last few while it works after a line for the ones before, all behind it once answered", () => {
    const steps = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ key: `s${i}`, text: `Step ${i}`, running: false, failed: false }));
    expect(agentRunStepsView([], { folded: false })).toEqual({ fold: null, folded: [], shown: [] });
    expect(agentRunStepsView([], { folded: true })).toEqual({ fold: null, folded: [], shown: [] });
    expect(agentRunStepsView(steps(4), { folded: false })).toEqual({ fold: null, folded: [], shown: steps(4) });
    const six = agentRunStepsView(steps(6), { folded: false });
    expect(six.fold).toEqual({ kind: "earlier", count: 2 });
    expect(six.folded.map((s) => s.key)).toEqual(["s0", "s1"]);
    expect(six.shown.map((s) => s.key)).toEqual(["s2", "s3", "s4", "s5"]);
    expect(agentRunStepsView(steps(3), { folded: true })).toEqual({
      fold: { kind: "folded", count: 3 },
      folded: steps(3),
      shown: [],
    });
  });

  test("the line that opens them, in the reader's words, the same open or closed", () => {
    expect(agentRunStepsFoldText(i18n.t, { kind: "folded", count: 1 })).toBe("1 step");
    expect(agentRunStepsFoldText(i18n.t, { kind: "folded", count: 3 })).toBe("3 steps");
    expect(agentRunStepsFoldText(i18n.t, { kind: "earlier", count: 2 })).toBe("2 earlier steps");
    expect(agentRunStepsFoldText(pt.t, { kind: "folded", count: 3 })).toBe("3 passos");
    expect(agentRunStepsFoldText(pt.t, { kind: "earlier", count: 1 })).toBe("1 passo anterior");
    expect(agentRunStepsFoldText(pt.t, { kind: "earlier", count: 2 })).toBe("2 passos anteriores");
  });
});
