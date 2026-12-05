import type { TFunction } from "i18next";
import { ApiError } from "../api/http";
import { errorText, restrictionLine } from "../lib/errors";
import type { ExtensionAgentRun } from "./types";

/*
 * An agent's work in place on a screen in the person's words (ADR 0275): why it can't start, and why it ended without
 * an answer. Apart from `lib/errors` so they load with the screens that ask agents, not with the app's first screen.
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
