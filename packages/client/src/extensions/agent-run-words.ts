import { findToolTable } from "@agenteschat/ato";
import { type AgentRunRequest, AtoWriteError } from "@agenteschat/ato/runtime";
import type { TFunction } from "i18next";
import { ApiError } from "../api/http";
import { errorText, noAnswer, restrictionLine } from "../lib/errors";
import { fieldProblemText } from "../lib/extensions";
import type { LiveWork } from "../realtime/streams";
import type { AgentRunState } from "./agent-run";
import type { ExtensionAgentRun } from "./types";

/*
 * An agent's work in place on a screen in the person's words (ADR 0275): the dialog's title and the line under it,
 * the agent's steps, why it can't start, why it ended without an answer, and why applying was refused. The web's dialog
 * and the phone's sheet both say these, so the same moment reads the same on both. Apart from `lib/errors` so they load
 * with the screens that ask agents, not with the app's first screen.
 */

/**
 * Why a screen's request to an agent can't start (ADR 0275), as its dialog says it. The app finds the first three before
 * anything goes out: nobody who reads the extension (`no_agent`), the agent the screen names can't read it
 * (`no_access`, also the server's `agent_no_access`), or the person can't write to that agent (`cant_talk`). The rest
 * are the server's refusals (`extension.agent_run.*`); `refused` is any other, in `errorText`'s words.
 */
export type AgentRunBlockCode =
  | "no_agent"
  | "no_access"
  | "cant_talk"
  | "agent_off"
  | "budget"
  | "plan"
  | "busy"
  | "too_many"
  | "hidden_field"
  | "refused";

export interface AgentRunBlock {
  code: AgentRunBlockCode;
  /** The agent it is about: the one asked, or the one the refusal names. */
  agentId: string | null;
  /** The server's refusal, for `refused`'s words. */
  error?: unknown;
}

const AGENT_RUN_BLOCKS: Readonly<Record<string, AgentRunBlockCode>> = {
  "extension.agent_run.cant_talk": "cant_talk",
  "extension.agent_run.agent_off": "agent_off",
  "extension.agent_run.budget": "budget",
  "extension.agent_run.plan": "plan",
  "extension.agent_run.agent_no_access": "no_access",
  "extension.agent_run.busy": "busy",
  "extension.agent_run.too_many": "too_many",
  "extension.agent_run.hidden_field": "hidden_field",
};

/**
 * A refused start as the dialog's block, by its code (own keys only), with the agent the refusal names, else
 * `agentId`. Null when the server never answered or failed on its side (5xx): worth trying again, not a block.
 */
export function agentRunBlockOf(error: unknown, agentId: string | null = null): AgentRunBlock | null {
  if (!(error instanceof ApiError) || error.status >= 500) return null;
  const named = typeof error.params?.agentId === "string" ? error.params.agentId : agentId;
  const code = Object.hasOwn(AGENT_RUN_BLOCKS, error.code) ? AGENT_RUN_BLOCKS[error.code] : undefined;
  return code ? { code, agentId: named } : { code: "refused", agentId: named, error };
}

/**
 * A block in the person's words: a title, and the line under it when it has one (what to do, or why). `agent` is the
 * agent's name, `extension` the extension's.
 */
export function agentRunBlockText(
  t: TFunction,
  block: AgentRunBlock,
  names: { agent: string; extension: string },
  locale?: string,
): { title: string; text: string | null } {
  const agent = { agent: names.agent };
  switch (block.code) {
    case "no_agent":
      return {
        title: t("extensions.agentRun.blocked.no_agent.title", { name: names.extension }),
        text: t("extensions.agentRun.blocked.no_agent.text"),
      };
    case "no_access":
      return {
        title: t("extensions.screen.askNoAccess.title", { agent: names.agent, name: names.extension }),
        text: t("extensions.screen.askNoAccess.text"),
      };
    case "budget":
      return {
        title: t("extensions.agentRun.blocked.budget.title", agent),
        text: t("extensions.agentRun.blocked.budget.text", agent),
      };
    case "plan":
      return {
        title: t("extensions.agentRun.blocked.plan.title", agent),
        text: t("extensions.agentRun.blocked.plan.text"),
      };
    case "agent_off":
      return { title: t("extensions.agentRun.blocked.agent_off", agent), text: null };
    case "cant_talk":
      return { title: t("extensions.screen.cantAsk"), text: null };
    case "busy":
      return { title: t("extensions.agentRun.blocked.busy"), text: null };
    case "too_many":
      return { title: t("extensions.agentRun.blocked.tooMany"), text: null };
    case "hidden_field":
      return { title: t("extensions.agentRun.blocked.hidden_field"), text: null };
    default:
      return { title: errorText(t, block.error, locale), text: null };
  }
}

/** The words an end without an answer is said in (`agentRunEndText`). */
type AgentRunEndKey =
  | "extensions.agentRun.stopped"
  | "extensions.agentRun.failed.generic"
  | `extensions.agentRun.failed.${"no_answer" | "bad_answer" | "too_long" | "agent_away" | "person_limit"}`
  | `extensions.agentRun.blocked.${"budget" | "plan"}.title`
  | "extensions.agentRun.blocked.agent_off";

/**
 * Why a screen's request ended without an answer (ADR 0275), from its ledger: stopped, the agent's own words
 * (`said`, after "{{agent}} couldn't do it:"), or the reason by its code in the person's words.
 */
export function agentRunEndText(
  t: TFunction,
  run: Pick<ExtensionAgentRun, "status" | "code" | "failedText">,
  agent: string,
): { text: string; said: string | null } {
  const words = (key: AgentRunEndKey) => ({ text: t(key, { agent }), said: null });
  if (run.status === "stopped" || run.code === "stopped") return words("extensions.agentRun.stopped");
  switch (run.code) {
    case "agent":
      return run.failedText?.trim()
        ? { text: t("extensions.agentRun.failed.agent", { agent }), said: run.failedText.trim() }
        : words("extensions.agentRun.failed.generic");
    case "no_answer":
    case "bad_answer":
    case "too_long":
    case "agent_away":
    case "person_limit":
      return words(`extensions.agentRun.failed.${run.code}`);
    case "budget":
    case "plan":
      return words(`extensions.agentRun.blocked.${run.code}.title`);
    case "agent_off":
      return words("extensions.agentRun.blocked.agent_off");
    case "paused":
      return { text: restrictionLine(t, "org.paused") ?? t("standing.paused"), said: null };
    default:
      return words("extensions.agentRun.failed.generic");
  }
}

/** The dialog's head (ADR 0275): its title by where the request stands, and what goes under it. */
export interface AgentRunHead {
  title: string;
  /** The line under the title: a block's what to do. */
  text: string | null;
  /** The agent's own words when it said why it couldn't, after the title's "couldn't do it:". */
  said: string | null;
}

/** The title for where the request stands, the line under it, and the agent's words when it said why it couldn't. */
export function agentRunHead(
  t: TFunction,
  locale: string,
  state: Pick<AgentRunState, "phase" | "answered" | "run" | "failure" | "blocked">,
  names: { agent: string; extension: string },
): AgentRunHead {
  const words = (title: string, text: string | null = null, said: string | null = null) => ({ title, text, said });
  switch (state.phase) {
    case "starting":
      // A try again over an answer: the agent is at it again, its answer still there.
      return words(state.answered ? t("extensions.agentRun.working", names) : t("extensions.agentRun.starting"));
    case "working":
      return words(t("extensions.agentRun.working", names));
    case "waiting":
      return words(t("extensions.agentRun.waitingComputer", names));
    case "answered":
    case "applying":
      return words(t("extensions.agentRun.answered", names));
    case "stopped":
      return words(t("extensions.agentRun.stopped"));
    case "failed": {
      if (!state.run) return words(errorText(t, state.failure?.error, locale));
      const end = agentRunEndText(t, state.run, names.agent);
      return words(end.text, null, end.said);
    }
    case "blocked": {
      const shown = agentRunBlockText(t, state.blocked ?? { code: "no_agent" as const, agentId: null }, names, locale);
      return words(shown.title, shown.text);
    }
  }
}

/**
 * Why a try again over an answer gave nothing (ADR 0275), said beside the answer that stays: its end's reason, why it
 * was refused, or that it failed, then that the answer before it is still here; with the agent's own words when it said
 * why. Null when the latest try gave nothing to say.
 */
export function agentRunRetryNote(
  t: TFunction,
  locale: string,
  state: Pick<AgentRunState, "retryEnded" | "blocked" | "failure">,
  names: { agent: string; extension: string },
): { lines: string[]; said: string | null } | null {
  const kept = t("extensions.agentRun.retryKept");
  if (state.retryEnded) {
    const end = agentRunEndText(t, state.retryEnded, names.agent);
    return { lines: [end.text, kept], said: end.said };
  }
  if (state.blocked) {
    const shown = agentRunBlockText(t, state.blocked, names, locale);
    return { lines: shown.text ? [shown.title, shown.text, kept] : [shown.title, kept], said: null };
  }
  if (state.failure) return { lines: [errorText(t, state.failure.error, locale), kept], said: null };
  return null;
}

/**
 * Why applying was refused, in the person's words: a field's problem under the value it is about, by the answer's key
 * (a key, or the table's field the key is typed like); the rest, and a refusal that names no field, as lines.
 */
export function agentRunProblems(
  t: TFunction,
  locale: string,
  request: Pick<AgentRunRequest, "shape">,
  applyError: AgentRunState["applyError"],
): { byKey: ReadonlyMap<string, string>; rest: string[] } {
  const byKey = new Map<string, string>();
  const rest: string[] = [];
  const error = applyError?.error;
  if (error instanceof AtoWriteError) {
    for (const p of error.problems) {
      const key = request.shape.fields.find((f) => f.key === p.field || f.source?.field === p.field)?.key;
      const text = fieldProblemText(t, p);
      if (key && !byKey.has(key)) byKey.set(key, text);
      else rest.push(text);
    }
  } else if (error instanceof ApiError || noAnswer(error)) rest.push(errorText(t, error, locale));
  return { byKey, rest };
}

/** One of the agent's steps on a screen as a person reads it (`agentRunSteps`). */
export interface AgentRunStep {
  /** Its first call's id, for lists. */
  key: string;
  /** What it does or did, in the reader's language: never a tool's, table's or operation's own name. */
  text: string;
  /** Under way: its words say so ("Searching Messages…"). */
  running: boolean;
  /** It didn't work: it couldn't search, or it tried something a screen's work can't do. */
  failed: boolean;
}

/** A search on one of the extension's tables, or a call the work on a screen can't make. */
type StepKind = { kind: "search"; table: string } | { kind: "refused" };

/**
 * The agent's work (`AgentRunState.work`) as steps a person reads (ADR 0275): each search of one of the extension's
 * tables by that table's own name in the reader's language (`tables`, the request's; the extension's name when the
 * table has none), and a call the gateway refused (the work on a screen can't make it) as just that. Nothing else: no
 * tool, table or operation names, no timings, no marks. A call whose arguments were refused (the agent tries again),
 * the answer itself (shown as the answer; one that didn't fit goes back to the agent) and any other call tell a person
 * nothing, and are left out; so are the agent's words before a call, which can name its tools and aren't always in the
 * reader's language. The same step again right after is one step: at work while any of them is, and done when one of
 * them worked.
 */
export function agentRunSteps(
  t: TFunction,
  work: readonly LiveWork[],
  names: { tables: Readonly<Record<string, string>>; extension: string },
): AgentRunStep[] {
  const tables = Object.keys(names.tables);
  const steps: { kind: StepKind; key: string; running: boolean; worked: boolean; failed: boolean }[] = [];
  for (const w of work) {
    if (w.kind !== "call" || w.slip) continue;
    const table = findToolTable(w.tool, tables);
    const kind: StepKind | null = table
      ? { kind: "search", table }
      : w.failed && w.refusal
        ? { kind: "refused" }
        : null;
    if (!kind) continue;
    const last = steps.at(-1);
    const same =
      last &&
      last.kind.kind === kind.kind &&
      (kind.kind !== "search" || (last.kind.kind === "search" && last.kind.table === kind.table));
    const worked = !w.running && !w.failed;
    if (last && same) {
      last.running ||= w.running;
      last.worked ||= worked;
      last.failed = !last.worked && !last.running && Boolean(w.failed);
      continue;
    }
    steps.push({ kind, key: w.id, running: w.running, worked, failed: !w.running && Boolean(w.failed) });
  }
  return steps.map((s) => {
    const failed = s.kind.kind === "refused" || (!s.running && !s.worked && s.failed);
    if (s.kind.kind === "refused")
      return { key: s.key, text: t("extensions.agentRun.step.refused"), running: false, failed: true };
    const what = names.tables[s.kind.table] || names.extension;
    const text = s.running
      ? t("extensions.agentRun.step.searching", { what })
      : failed
        ? t("extensions.agentRun.step.searchFailed", { what })
        : t("extensions.agentRun.step.searched", { what });
    return { key: s.key, text, running: s.running, failed };
  });
}

/** How many steps show while the agent works: the ones before fold into a line that opens them. */
export const AGENT_RUN_STEPS_SHOWN = 4;

/**
 * The line that opens or closes the steps: `folded` (once it answered, every step behind "3 steps"), `earlier` (the
 * steps before the last few), `open` (all on show: "Hide steps").
 */
export type AgentRunStepsToggle = { kind: "folded" | "earlier"; count: number } | { kind: "open" };

/** The steps on show and the line that opens or closes the rest (`toggle`, drawn before them), on both apps. */
export interface AgentRunStepsView {
  shown: AgentRunStep[];
  toggle: AgentRunStepsToggle | null;
}

/**
 * Which steps show (ADR 0275): while the agent works, or once it ended without an answer, the last few, with a line
 * for the ones before; once it answered they fold into one line ("3 steps"), and the answer has the room. `open`: the
 * person opened them, and all show until they close them.
 */
export function agentRunStepsView(
  steps: readonly AgentRunStep[],
  view: { folded: boolean; open: boolean },
): AgentRunStepsView {
  if (steps.length === 0) return { shown: [], toggle: null };
  if (view.open)
    return {
      shown: [...steps],
      toggle: view.folded || steps.length > AGENT_RUN_STEPS_SHOWN ? { kind: "open" } : null,
    };
  if (view.folded) return { shown: [], toggle: { kind: "folded", count: steps.length } };
  if (steps.length <= AGENT_RUN_STEPS_SHOWN) return { shown: [...steps], toggle: null };
  return {
    shown: steps.slice(-AGENT_RUN_STEPS_SHOWN),
    toggle: { kind: "earlier", count: steps.length - AGENT_RUN_STEPS_SHOWN },
  };
}

/** The steps' line in the person's words: "3 steps", "2 earlier steps", "Hide steps". */
export function agentRunStepsToggleText(t: TFunction, toggle: AgentRunStepsToggle): string {
  if (toggle.kind === "open") return t("extensions.agentRun.hideSteps");
  return toggle.kind === "folded"
    ? t("extensions.agentRun.steps", { count: toggle.count })
    : t("extensions.agentRun.earlierSteps", { count: toggle.count });
}
