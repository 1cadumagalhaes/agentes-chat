import {
  type AgentAnswer,
  type AgentRunApplied,
  type AgentRunRequest,
  type AnswerShape,
  LIMITS,
} from "@agenteschat/ato";
import type { Agent, OrgSummary } from "../api/types";
import { managesAgent, mayAsk, writesDm } from "../lib/audience";
import { isGone } from "../lib/errors";
import { type AskCandidate, askTarget } from "../lib/extensions";
import { can } from "../lib/permissions";
import type { RealtimeConnection, Timers } from "../realtime/connection";
import type { LiveWork } from "../realtime/streams";
import { type AgentRunBlock, agentRunBlockOf } from "./agent-run-words";
import type { ExtensionsApi } from "./api";
import type { ExtensionAgentRun } from "./types";

/**
 * An agent working in place on an extension's screen (ADR 0275): the logic of its dialog on the web and its sheet on
 * the phone, which draw this state with their own parts. The request goes to the server (`startAgentRun`), which runs
 * the agent in the background in a room of the person's own; the steps come live from that room's events, and the
 * answer from the request's ledger (`getAgentRun`), read when the server says it changed (`extension.agent_run`),
 * when the room's subscription is confirmed, and every few seconds while it works. The person edits the answer and
 * applies it through the screen (`request.apply`, their own writes); nothing else is written. Closing stops the work
 * (`dispose`): nobody would see its answer.
 */

/** How often the ledger is read while the agent works, whatever the live events say. */
export const AGENT_RUN_POLL_MS = 5000;

/** The tool the agent answers through: how it answers, never one of its steps. */
const ANSWER_TOOL = "answer_screen";

/**
 * The room's one event that is part of a screen run's work: its calls (`agent.tool`, started and ended). Its policy
 * offers no tool with output of its own, and a background run publishes no other step.
 */
const WORK_EVENT = "agent.tool";

/**
 * Where the request stands (ADR 0275): on its way, the agent at work or waiting for its computer, answered,
 * the answer being applied, ended without one (failed, stopped), or never started (blocked: why in `blocked`).
 */
export type AgentRunPhase =
  | "starting"
  | "working"
  | "waiting"
  | "answered"
  | "applying"
  | "failed"
  | "stopped"
  | "blocked";

export interface AgentRunState {
  phase: AgentRunPhase;
  /** The agent asked: null while nobody could be (`blocked` with `no_agent`). */
  agentId: string | null;
  /** The latest request's ledger, once the server took it. */
  run: ExtensionAgentRun | null;
  /**
   * The latest request's work, in the chat's shape for a run's (`LiveWork`): its calls in order, never the answer's own
   * tool (`agentRunSteps` says them in plain words).
   */
  work: LiveWork[];
  /** The request whose answer the draft started from: it stays while a try again works, and if that one has none. */
  answered: ExtensionAgentRun | null;
  /** The answer as the person is editing it: null until one came. */
  draft: AgentAnswer | null;
  /** The answer as the agent gave it (`draftOf`), to tell an edit. */
  proposed: AgentAnswer | null;
  /** The person changed the answer. */
  edited: boolean;
  /** A try again over an answer that ended without one (failed or stopped): said beside the answer that stays. */
  retryEnded: ExtensionAgentRun | null;
  /** Why it never started (`blocked`), or why a try again over an answer was refused. */
  blocked: AgentRunBlock | null;
  /** The request failed before any work (no answer from the server, its side failed): worth trying again. */
  failure: { error: unknown } | null;
  /** Applying was refused: what came back, for the person's words (`error` undefined: no reason given). */
  applyError: { error: unknown } | null;
  /** Stop was pressed and the server hasn't answered yet. */
  stopping: boolean;
}

/** An event of the request's room, as its socket brings it (only those of its run are taken). */
export type AgentRunRoomEvent = { type: string; runId?: unknown } & Record<string, unknown>;

/** What changes a request's state: the person's steps, the server's answers and its room's events. */
export type AgentRunEvent =
  /** The request goes out with this agent: the first time, or once the person gave it access. */
  | { kind: "begin"; agentId: string }
  /** A try again goes out. */
  | { kind: "retry" }
  /** The server took the request: its ledger (`draft` from `draftOf`). */
  | { kind: "started"; run: ExtensionAgentRun; draft: AgentAnswer | null }
  /** The server didn't take it, or never answered. */
  | { kind: "refused"; error: unknown }
  /** A read of its ledger (a stop answers with one too). */
  | { kind: "ledger"; run: ExtensionAgentRun; draft: AgentAnswer | null }
  /** Its ledger is gone (a read answered 404): it can't end any other way. */
  | { kind: "lost"; error: unknown }
  | { kind: "live"; event: AgentRunRoomEvent }
  | { kind: "stopping"; on: boolean }
  | { kind: "edit"; draft: AgentAnswer }
  | { kind: "applying" }
  | { kind: "applied"; result: AgentRunApplied };

const OPEN: ReadonlySet<AgentRunPhase> = new Set(["starting", "working", "waiting"]);

/** Whether the request is on its way or the agent is at it (the dialog's Stop, closing stops it). */
export const agentRunOpen = (state: Pick<AgentRunState, "phase">) => OPEN.has(state.phase);

/** A new request's state: on its way to `agentId`, or blocked before anything goes out. */
export function agentRunState(agentId: string | null, blocked: AgentRunBlock | null = null): AgentRunState {
  return {
    phase: blocked ? "blocked" : "starting",
    agentId,
    run: null,
    work: [],
    answered: null,
    draft: null,
    proposed: null,
    edited: false,
    retryEnded: null,
    blocked,
    failure: null,
    applyError: null,
    stopping: false,
  };
}

/**
 * The answer as the dialog starts editing it: the text, the value, or for named values each one the agent proposed,
 * else what the record holds now (`current`), else nothing. Null before an answer.
 */
export function draftOf(shape: AnswerShape, run: Pick<ExtensionAgentRun, "answer" | "current">): AgentAnswer | null {
  const current = run.current ?? {};
  const now = (key: string) => (Object.hasOwn(current, key) ? (current[key] ?? null) : null);
  if (shape.kind !== "keys") {
    if (run.answer !== null && run.answer !== undefined) return run.answer;
    return shape.kind === "value" ? (now(shape.fields[0]?.key ?? "") as AgentAnswer) : null;
  }
  if (!run.answer || typeof run.answer !== "object") return null;
  const given = run.answer;
  const draft: Record<string, unknown> = {};
  for (const f of shape.fields) {
    const proposed = Object.hasOwn(given, f.key) ? given[f.key] : null;
    draft[f.key] = proposed ?? now(f.key);
  }
  return draft;
}

/**
 * What the record holds now for one of the answer's values, shown under the agent's (`current`): only for a value typed
 * like one of its fields (the only ones the server sends), and only when it holds one. An empty value says nothing
 * beside a suggestion, on both apps.
 */
export function agentRunNow(current: Record<string, unknown> | null, key: string): { value: unknown } | null {
  if (!current || !Object.hasOwn(current, key)) return null;
  const value = current[key];
  const empty = value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
  return empty ? null : { value };
}

const sameAnswer = (a: AgentAnswer | null, b: AgentAnswer | null) => JSON.stringify(a) === JSON.stringify(b);

/** Its calls, ended: once the request ended, none is still at work, even if its end was never heard. */
const settled = (work: LiveWork[]) =>
  work.some((w) => w.kind === "call" && w.running)
    ? work.map((w) => (w.kind === "call" && w.running ? { ...w, running: false } : w))
    : work;

/** A ledger read: an ended one decides over anything live, and a late one that still says running changes nothing. */
function fromLedger(state: AgentRunState, run: ExtensionAgentRun, draft: AgentAnswer | null): AgentRunState {
  if (run.status === "running")
    return state.run?.status === "running" && JSON.stringify(state.run) !== JSON.stringify(run)
      ? { ...state, run }
      : state;
  // Already settled (answered, applying, or ended): only the view changes (where it went on, say).
  if (!OPEN.has(state.phase)) return { ...state, run };
  const base = { ...state, run, work: settled(state.work), stopping: false };
  if (run.status === "answered") {
    return {
      ...base,
      phase: "answered",
      answered: run,
      draft,
      proposed: draft,
      edited: false,
      retryEnded: null,
      blocked: null,
      failure: null,
      applyError: null,
    };
  }
  // Failed or stopped. Over an earlier answer that answer stays, and the end is said beside it.
  if (state.answered) return { ...base, phase: "answered", retryEnded: run };
  return { ...base, phase: run.status };
}

/** An event of the room: the phase (at work, waiting for its computer) and the work, only for the run under way. */
function fromRoom(state: AgentRunState, event: AgentRunRoomEvent): AgentRunState {
  const run = state.run;
  if (run?.status !== "running" || !OPEN.has(state.phase) || event.runId !== run.runId) return state;
  if (event.type === "agent.run") {
    // In line for its computer, or waiting for it to come back: no work yet.
    if (typeof event.computer === "string" && event.computer) return { ...state, phase: "waiting" };
    return event.status === "running" && state.phase !== "working" ? { ...state, phase: "working" } : state;
  }
  if (event.type !== WORK_EVENT) return state;
  // How the agent answers is no step: its start is left out, and so is an end of a call that isn't listed.
  if (event.tool === ANSWER_TOOL) return state;
  const work = withCall(state.work, event);
  if (work === state.work && state.phase === "working") return state;
  return { ...state, phase: "working", work };
}

/**
 * A call of the run (`agent.tool`): its start adds it at work, after the ones before it, which have ended; its end (by
 * its id) marks it done, or failed with why when the gateway refused it. An end of a call that isn't listed, or still
 * at work, changes nothing.
 */
function withCall(work: LiveWork[], event: AgentRunRoomEvent): LiveWork[] {
  if (typeof event.tool === "string" && event.tool) {
    const id = typeof event.toolUseId === "string" && event.toolUseId ? event.toolUseId : `call-${work.length}`;
    const call: LiveWork = {
      kind: "call",
      id,
      tool: event.tool,
      connector: null,
      detail: null,
      code: null,
      output: [],
      running: true,
    };
    return [...settled(work), call];
  }
  if (event.tool !== null || typeof event.toolUseId !== "string") return work;
  const at = work.findIndex((w) => w.kind === "call" && w.id === event.toolUseId && w.running);
  if (at < 0) return work;
  const ended = work[at] as Extract<LiveWork, { kind: "call" }>;
  const next = [...work];
  next[at] = {
    ...ended,
    running: false,
    ...(event.failed === true ? { failed: true } : {}),
    ...(event.slip === true ? { slip: true } : {}),
    ...(typeof event.refusal === "string" && event.refusal ? { refusal: event.refusal } : {}),
  };
  return next;
}

/** Pure: the request's next state for an event (the handle's, and the tests'). */
export function agentRunReducer(state: AgentRunState, event: AgentRunEvent): AgentRunState {
  switch (event.kind) {
    case "begin":
      if (state.phase !== "blocked") return state;
      return {
        ...state,
        phase: "starting",
        agentId: event.agentId,
        run: null,
        work: [],
        blocked: null,
        failure: null,
        retryEnded: null,
        stopping: false,
      };
    case "retry":
      if (!state.agentId || !(state.phase === "answered" || state.phase === "failed" || state.phase === "stopped"))
        return state;
      return {
        ...state,
        phase: "starting",
        run: null,
        work: [],
        blocked: null,
        failure: null,
        retryEnded: null,
        applyError: null,
        stopping: false,
      };
    case "started":
      if (state.phase !== "starting" || state.run) return state;
      return fromLedger({ ...state, phase: "working", run: event.run }, event.run, event.draft);
    case "refused": {
      if (state.phase !== "starting" || state.run) return state;
      const block = agentRunBlockOf(event.error, state.agentId);
      // A try again refused over an answer: the answer stays, and the refusal is said beside it.
      if (state.answered)
        return {
          ...state,
          phase: "answered",
          stopping: false,
          blocked: block,
          failure: block ? null : { error: event.error },
        };
      return block
        ? { ...state, phase: "blocked", stopping: false, blocked: block }
        : { ...state, phase: "failed", stopping: false, failure: { error: event.error } };
    }
    case "ledger":
      if (!state.run || state.run.id !== event.run.id) return state;
      return fromLedger(state, event.run, event.draft);
    case "lost":
      if (!OPEN.has(state.phase) || !state.run) return state;
      return state.answered
        ? { ...state, phase: "answered", stopping: false, failure: { error: event.error } }
        : { ...state, phase: "failed", work: settled(state.work), stopping: false, failure: { error: event.error } };
    case "live":
      return fromRoom(state, event.event);
    case "stopping":
      return state.stopping === event.on ? state : { ...state, stopping: event.on };
    case "edit":
      if (state.phase !== "answered") return state;
      return { ...state, draft: event.draft, edited: !sameAnswer(event.draft, state.proposed), applyError: null };
    case "applying":
      if (state.phase !== "answered" || state.draft === null) return state;
      return { ...state, phase: "applying", applyError: null };
    case "applied":
      // Applied, it stays as it is until the app closes it.
      if (state.phase !== "applying" || event.result.ok) return state;
      return { ...state, phase: "answered", applyError: event.result.gone ? null : { error: event.result.error } };
  }
}

/** Which buttons a request's dialog offers now (ADR 0275), the same on the web and the phone. */
export interface AgentRunActions {
  /** "Use this" (the screen's own words when it gave some): there when the screen applies the answer. */
  apply: boolean;
  /** Apply can be pressed: the person may make the screen's writes, there is a value to apply, nothing is under way. */
  mayApply: boolean;
  /** Copy: a text answer the screen doesn't apply. */
  copy: boolean;
  retry: boolean;
  /** Continue in the conversation with the agent: after an answer, or a failure the agent said why. */
  continue: boolean;
  /** Stop: from the moment the request goes out (one still on its way stops as soon as the server takes it). */
  stop: boolean;
  /** Give access: nobody, or not the agent asked, reads the extension, and the person may give it. */
  grant: boolean;
}

/**
 * The dialog's buttons for `state`. `talk`: the person may write to the agent in a DM (Continue needs it); `grant`:
 * they may give agents access to the extension.
 */
export function agentRunActions(
  state: AgentRunState,
  request: Pick<AgentRunRequest, "apply" | "mayApply" | "shape">,
  can: { talk: boolean; grant: boolean },
): AgentRunActions {
  const none = { apply: false, mayApply: false, copy: false, retry: false, continue: false, stop: false, grant: false };
  const hasAnswer = state.draft !== null && state.answered !== null;
  switch (state.phase) {
    case "starting":
    case "working":
    case "waiting":
      // A try again over an answer: the answer shows, and waits for the new one.
      return { ...none, apply: hasAnswer && request.apply !== null, stop: true };
    case "answered":
    case "applying": {
      const idle = state.phase === "answered";
      const apply = request.apply !== null;
      return {
        ...none,
        apply,
        mayApply: apply && request.mayApply && idle && state.draft !== null,
        copy: request.shape.kind === "text" && (!apply || !request.mayApply),
        retry: idle,
        continue: idle && can.talk,
      };
    }
    case "failed": {
      const said = state.run?.code === "agent" && Boolean(state.run.failedText?.trim());
      return { ...none, retry: true, continue: said && can.talk };
    }
    case "stopped":
      return { ...none, retry: true };
    case "blocked": {
      const code = state.blocked?.code;
      return { ...none, grant: can.grant && (code === "no_agent" || code === "no_access") };
    }
  }
}

/** The dialog's one main button: the screen's Apply, else Copy, else Give access, else Try again. */
export type AgentRunPrimary = "apply" | "copy" | "grant" | "retry";

export const agentRunPrimary = (actions: AgentRunActions): AgentRunPrimary =>
  actions.apply ? "apply" : actions.copy ? "copy" : actions.grant ? "grant" : "retry";

/** An agent as the dialog's checks read it (the directory's). */
type RunAgent = Pick<Agent, "canTalk" | "builtin"> & { canManage?: boolean };

/**
 * What the person may do from a request's dialog (`agentRunActions`' `can`), the same on both apps: Continue needs them
 * to write to the agent in a DM; Give access needs `manage_agents` and an extension that gives agents something, and
 * for the agent the screen named, that they manage it (with nobody named, any agent they manage can be given access).
 */
export function agentRunCan(
  org: OrgSummary | null | undefined,
  state: Pick<AgentRunState, "agentId" | "blocked">,
  agentOf: (agentId: string) => RunAgent | undefined,
  extension: { agentLevels: readonly unknown[] },
): { talk: boolean; grant: boolean } {
  const agent = state.agentId ? agentOf(state.agentId) : undefined;
  const named = state.blocked?.code === "no_access" ? state.blocked.agentId : null;
  return {
    talk: Boolean(agent && mayAsk(org, agent) && writesDm(org, agent)),
    grant:
      can(org, "manage_agents") && extension.agentLevels.length > 0 && (named ? managesAgent(agentOf(named)) : true),
  };
}

/** Who a screen's request goes to: an agent, or why nobody can take it yet (`blocked`). */
export interface AgentRunPick {
  agentId: string | null;
  blocked?: AgentRunBlock;
}

/**
 * Who a screen's request goes to (ADR 0275), as both apps pick it before anything goes out, by the "ask" rules: the
 * agent the screen names, else one that reads the extension (`askTarget`), only among agents the person may ask. Someone
 * who doesn't talk to agents here, an agent named that isn't there or doesn't take their requests: `cant_talk`. A named
 * agent that can't read it: `no_access`. Nobody that reads it: `no_agent`, with the agent it would go to once it can
 * (the one suggested for access). Null when that needs who reads the extension and `levels` isn't known yet: the app
 * loads it and asks again. The server checks it all again.
 */
export function agentRunPick(input: {
  /** The agent the screen names (`agent`: an id or a handle), or null. */
  wanted: string | null;
  /** That agent in the directory; undefined when it isn't there. */
  named: { id: string } | undefined;
  /** The person may talk to agents here (`talk_to_agents`). */
  talks: boolean;
  /** Whether the person may ask this agent (`mayAsk`). */
  asks: (agentId: string) => boolean;
  /** The workspace's right hand (`rightHandOf`), first among the agents that read it. */
  rightHand: string | null;
  /** Who reads the extension, each with its name; null while it isn't known. */
  levels: readonly AskCandidate[] | null;
}): AgentRunPick | null {
  const named = input.wanted ? input.named : undefined;
  const cantTalk = (agentId: string | null): AgentRunPick => ({ agentId, blocked: { code: "cant_talk", agentId } });
  if (!input.talks || (input.wanted && !named)) return cantTalk(named?.id ?? null);
  if (named && !input.asks(named.id)) return cantTalk(named.id);
  if (!input.levels) return null;
  const target = askTarget({
    named: named?.id ?? null,
    // A screen is no agent's conversation.
    current: null,
    rightHand: input.rightHand && input.asks(input.rightHand) ? input.rightHand : null,
    levels: input.levels.filter((l) => input.asks(l.agentId)),
  });
  if (target.agentId && target.hasAccess) return { agentId: target.agentId };
  if (named) return { agentId: named.id, blocked: { code: "no_access", agentId: named.id } };
  return { agentId: null, blocked: { code: "no_agent", agentId: target.agentId } };
}

export interface AgentRunDeps {
  api: Pick<ExtensionsApi, "startAgentRun" | "getAgentRun" | "stopAgentRun" | "continueAgentRun">;
  /** The app's live connection; null before it starts (the ledger is still read every few seconds). */
  connection: Pick<RealtimeConnection, "subscribe" | "onSubscribed" | "onUserEvent"> | null;
  orgId: string;
  extensionId: string;
  timers?: Pick<Timers, "setTimeout" | "clearTimeout">;
}

export interface AgentRunHandle {
  state(): AgentRunState;
  subscribe(listener: () => void): () => void;
  /** Starts the request with `agentId` after it was blocked (the person gave an agent access). */
  begin(agentId: string): void;
  edit(draft: AgentAnswer): void;
  /** Applies the answer as the person left it, through the screen: a refusal keeps the answer and says why. */
  apply(): Promise<AgentRunApplied>;
  /** Stops the work; pressed before the server took the request, it stops as soon as it did. */
  stop(): Promise<void>;
  /** A new request with the earlier one (`previous`) and what should change: the answer stays until the new one. */
  retry(note: string | null): Promise<void>;
  /**
   * Goes on in the person's DM with the agent, which reads what it did here. `draft`: what the person typed and didn't
   * send here (the try again's note, or the text answer as they edited it), for the DM's field.
   */
  continueInChat(note?: string | null): Promise<{ channelId: string; draft: string | null }>;
  /** Closes it: stops work still under way, and hears nothing more. */
  dispose(): void;
}

const defaultTimers: Pick<Timers, "setTimeout" | "clearTimeout"> = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/**
 * One request of a screen to an agent. With `agentId` it goes out at once; without one, or `blocked`, it waits for
 * `begin`. It hears its room only while open (`connection.subscribe(roomId)`, the events of its run), reads its ledger
 * as said above, and stops on `dispose` while open.
 */
export function createAgentRun(
  deps: AgentRunDeps,
  request: AgentRunRequest,
  pick: { agentId: string | null; blocked?: AgentRunBlock | null },
): AgentRunHandle {
  const { api, connection, orgId, extensionId } = deps;
  const timers = deps.timers ?? defaultTimers;
  const blocked = pick.blocked ?? (pick.agentId ? null : { code: "no_agent" as const, agentId: null });
  let state = agentRunState(pick.agentId, blocked);
  const listeners = new Set<() => void>();
  let disposed = false;
  /** Stop was pressed before the server took the request. */
  let stopWanted = false;
  let room: { id: string; stop: () => void } | null = null;
  let poll: unknown = null;

  const open = () => state.run?.status === "running" && OPEN.has(state.phase);
  /** Reads the ledger every few seconds while the work is under way, and no more once it isn't. */
  const keepReading = () => {
    if (disposed || !open()) {
      if (poll !== null) timers.clearTimeout(poll);
      poll = null;
      return;
    }
    if (poll !== null) return;
    poll = timers.setTimeout(() => {
      poll = null;
      void read().finally(keepReading);
    }, AGENT_RUN_POLL_MS);
  };
  const dispatch = (event: AgentRunEvent) => {
    if (disposed) return;
    const next = agentRunReducer(state, event);
    if (next === state) return;
    state = next;
    for (const listener of [...listeners]) listener();
    keepReading();
  };
  const ledger = (run: ExtensionAgentRun) => dispatch({ kind: "ledger", run, draft: draftOf(request.shape, run) });
  async function read() {
    const id = state.run?.id;
    if (!id || disposed) return;
    try {
      ledger(await api.getAgentRun(orgId, extensionId, id));
    } catch (error) {
      // Gone: it can't end any other way. Anything else, the next read tries again.
      if (isGone(error) && state.run?.id === id) dispatch({ kind: "lost", error });
    }
  }
  const watch = (roomId: string) => {
    if (!connection || room?.id === roomId) return;
    room?.stop();
    const stop = connection.subscribe(roomId, (event) => {
      const e = event as unknown as AgentRunRoomEvent;
      if (disposed || e.runId !== state.run?.runId) return;
      dispatch({ kind: "live", event: e });
      // Its end is in the room before the answer is: the ledger has it.
      const ended =
        e.type === "run.finished" ||
        (e.type === "agent.run" && !e.computer && e.status !== "running" && e.status !== "queued");
      if (ended) void read();
    });
    room = { id: roomId, stop };
  };
  const stopHearing = [
    connection?.onUserEvent((event) => {
      const e = event as { type: string; id?: unknown; extensionId?: unknown };
      if (e.type === "extension.agent_run" && e.extensionId === extensionId && e.id === state.run?.id) void read();
    }),
    // Subscribed again (a reconnect): what was missed meanwhile is in the ledger.
    connection?.onSubscribed((channelId) => {
      if (channelId === room?.id) void read();
    }),
  ];

  async function start(previous?: { id: string; note: string | null }) {
    const agentId = state.agentId;
    if (!agentId || disposed) return;
    try {
      const run = await api.startAgentRun(orgId, extensionId, {
        agentId,
        request: request.text,
        returns: request.returns,
        record: request.record,
        ...(previous ? { previous } : {}),
      });
      if (disposed) {
        // Closed while it was on its way: the work it started stops.
        void api.stopAgentRun(orgId, extensionId, run.id).catch(() => undefined);
        return;
      }
      watch(run.roomId);
      dispatch({ kind: "started", run, draft: draftOf(request.shape, run) });
      if (stopWanted) {
        stopWanted = false;
        await stop().catch(() => undefined);
      }
    } catch (error) {
      stopWanted = false;
      dispatch({ kind: "refused", error });
    }
  }

  async function stop() {
    if (disposed) return;
    if (state.phase === "starting" && !state.run) {
      stopWanted = true;
      dispatch({ kind: "stopping", on: true });
      return;
    }
    const run = state.run;
    if (!run || !open()) return;
    dispatch({ kind: "stopping", on: true });
    try {
      ledger(await api.stopAgentRun(orgId, extensionId, run.id));
    } catch (error) {
      dispatch({ kind: "stopping", on: false });
      throw error;
    }
  }

  if (state.phase === "starting") void start();

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    begin(agentId) {
      if (disposed || state.phase !== "blocked") return;
      dispatch({ kind: "begin", agentId });
      void start();
    },
    edit(draft) {
      dispatch({ kind: "edit", draft });
    },
    async apply() {
      const draft = state.draft;
      if (disposed || !request.apply || !request.mayApply || state.phase !== "answered" || draft === null)
        return { ok: false };
      dispatch({ kind: "applying" });
      let result: AgentRunApplied;
      try {
        result = await request.apply(draft);
      } catch (error) {
        result = { ok: false, error };
      }
      dispatch({ kind: "applied", result });
      return result;
    },
    stop,
    async retry(note) {
      if (disposed) return;
      const previous = state.answered ?? state.run;
      const was = state;
      dispatch({ kind: "retry" });
      if (state === was) return;
      const said = note?.trim().slice(0, LIMITS.agentRunNoteChars) || null;
      await start(previous ? { id: previous.id, note: said } : undefined);
    },
    async continueInChat(note = null) {
      const run = state.answered ?? state.run;
      if (!run) throw new Error("nothing to continue");
      const { channelId } = await api.continueAgentRun(orgId, extensionId, run.id);
      const typed = note?.trim() ?? "";
      const edited = state.edited && typeof state.draft === "string" ? state.draft.trim() : "";
      return { channelId, draft: typed || edited || null };
    },
    dispose() {
      if (disposed) return;
      const run = state.run;
      const working = run !== null && open();
      disposed = true;
      if (poll !== null) timers.clearTimeout(poll);
      poll = null;
      room?.stop();
      room = null;
      for (const stopOne of stopHearing) stopOne?.();
      listeners.clear();
      // Nobody would see its answer, and it costs: closing stops it (a start on its way stops when it answers).
      if (working && run) void api.stopAgentRun(orgId, extensionId, run.id).catch(() => undefined);
    },
  };
}
