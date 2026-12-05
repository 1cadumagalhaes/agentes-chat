import { handleOf } from "./agents";
import { type AgentAi, type AiStatusDeps, agentAiStates } from "./ai-status";
import { personReach } from "./channels";
import { messageIdOf } from "./message-links";
import { operatorExplainMessage } from "./operator-runs";
import { LEAD } from "./reply-policy";
import { personBehindCall } from "./requester";
import { DEFAULT_CAP, UNDER_NEED_GATE } from "./router";
import type { ToolDefinition } from "./tools/types";

export const WHY_NO_ANSWER_TOOL = "why_no_answer";

type Explained = NonNullable<Awaited<ReturnType<typeof operatorExplainMessage>>>;

const VERDICTS: Record<Explained["verdict"], string> = {
  run: "It started a run.",
  joined: "It joined a run already at work in the conversation.",
  answered_question: "It answered a question a run at work had asked.",
  mission_suggestion: "It became a mission suggestion, not a run.",
  kept_on_hold: "The agent's AI plan is at its usage limit, so its run waits for the plan to come back.",
  no_ai: "No agent here had an AI that could think when it came.",
  platform_cap:
    "The workspace's included AI for picking agents ran out this month, so only mentions, replies and follow-ups were answered.",
  blocked: "It named an agent its author may not talk to.",
  referenced_only: "It only referred to an agent by name, without an @mention.",
  nobody_picked: "Nobody was picked to answer it.",
  picked_not_started: "An agent was picked, but no run started.",
  job_pending: "It is still waiting to be routed.",
  job_failed: "Routing it failed.",
  not_routed: "It was never routed.",
};

const SKIPS: Record<NonNullable<Explained["skipped"]>, string> = {
  workspace_deleting: "The workspace is being deleted.",
  workspace_paused: "The workspace is paused, so no agent works until it is active again.",
  never_queued: "It was never queued for routing.",
  direct_conversation:
    "It is in a direct conversation, where the agent there answers every message itself: see its AI and run below.",
  hop_limit: "Agents had passed it between them too many times in a row.",
  no_candidates: "No agent in the conversation answers on its own for this person (see each one below).",
  unknown: "The records don't say why.",
};

const MARKERS: Record<string, string> = {
  [LEAD]: "the channel's responsible agent took it",
  "held back": "it read as a thanks or an ok, so the agent reacted instead of answering",
  "for people": "it was for the people it mentions, not the agents",
  "already answered by another agent": "another agent had already answered it",
  [UNDER_NEED_GATE]: "the router judged it needed no agent",
  [DEFAULT_CAP]: "the hour's quota of picks nobody asked for in this conversation was used up",
};

function aiLine(ai: AgentAi | undefined) {
  if (!ai) return null;
  if (ai.signedOut && !ai.signedOut.via) return "its AI account is signed out: sign it in again";
  if (ai.state === "no_ai") return `no AI can think for it now (${ai.reason ?? "unknown"}): connect or sign in its AI`;
  if (ai.state === "waiting") return "its computer is away, so its runs wait for it";
  return null;
}

/** Plain facts and one way out per cause, for the right hand to tell the person: codes and states, never message text. */
export function whyNoAnswerText(found: Explained, ai: Map<string, AgentAi>, focus: string | null) {
  const { message, routing, verdict, skipped } = found;
  const lines = [
    `Message ${message.id}, by ${message.authorType === "person" ? "a person" : "an agent"}, at ${message.at.toISOString()}.`,
    VERDICTS[verdict],
  ];
  if (skipped) lines.push(SKIPS[skipped]);
  if (routing) {
    const picked = routing.selectedAgentIds
      .map((id) => found.agents.find((a) => a.agentId === id)?.handle)
      .filter(Boolean);
    lines.push(
      `Routing: ${routing.strategy}, picked ${picked.length ? picked.map((h) => `@${h}`).join(", ") : "nobody"}.`,
    );
    for (const code of routing.reasonCodes) if (MARKERS[code]) lines.push(`- ${MARKERS[code]}`);
    if (routing.strategy === "none" && routing.selectedAgentIds.length === 0)
      lines.push(
        routing.error
          ? "Every step that picks agents failed on it, so only mentions, replies and follow-ups were answered."
          : "Nothing in this workspace reads messages that mention nobody (no small-model API key, no TypeSafe or OpenRouter key), so agents answer only mentions, replies and follow-ups. Ways out: @mention the agent, make it the channel's responsible agent, or add one of those keys in Settings › AI accounts.",
      );
  }
  const agents = focus ? found.agents.filter((a) => a.handle === focus) : found.agents;
  if (focus && agents.length === 0)
    lines.push(`@${focus} isn't in that conversation: add it to the channel or mention it.`);
  for (const a of agents) {
    const facts = [
      a.now.archived ? "archived" : null,
      a.now.held ? "held by the server's operator" : null,
      !a.now.inChannel ? "not in the conversation: add it or mention it" : null,
      a.now.inChannel && a.now.autoReply === false
        ? 'answers only when mentioned: turn on "On its own" for this channel'
        : null,
      a.now.mayTalk === false ? "the author isn't in its audience: add them to who may talk to it" : null,
      a.now.overBudget ? "its monthly budget is spent: raise it" : null,
      aiLine(ai.get(a.agentId)),
      a.mentioned ? "was mentioned" : null,
      a.run ? `run ${a.run.id} ${a.run.status}${a.run.errorCode ? ` (${a.run.errorCode})` : ""}` : null,
    ].filter(Boolean);
    lines.push(`@${a.handle}: ${facts.length ? facts.join(", ") : "nothing in its way"}.`);
  }
  return lines.join("\n");
}

/**
 * The right hand's answer to "why didn't @ada answer?": the stored explanation of one message (`operatorExplainMessage`)
 * with each agent's AI now, for a message in a conversation the person behind the call reads. Never in a routine (no
 * person behind it), and never the message's words.
 */
export function whyNoAnswerTool(deps: { ai?: Omit<AiStatusDeps, "db">; maxHops?: number }): ToolDefinition {
  return {
    name: WHY_NO_ANSWER_TOOL,
    description:
      "Why an agent did or didn't answer a message: what routing decided, each agent's state there (reply mode, audience, AI, budget) and its run's end, with a way out per cause. Use it whenever a person asks why an agent stayed silent or stopped, never a guess. Give the message's id or link (read_conversation finds it).",
    scope: "",
    inputSchema: {
      type: "object",
      properties: {
        message: { type: "string", minLength: 1, maxLength: 500, description: "The message's id or link." },
        agent: { type: "string", maxLength: 64, description: "Only this agent (@handle). Default: every agent there." },
      },
      required: ["message"],
      additionalProperties: false,
    },
    describe: () => ({ title: "Check why an agent didn't answer" }),
    async execute(input, ctx) {
      const person = await personBehindCall(ctx);
      if (!person) return { content: "Only a person's request checks why an agent didn't answer.", isError: true };
      const notFound = { content: "Not found, or not in a conversation the person who asked reads.", isError: true };
      const id = messageIdOf(String(input.message ?? ""), ctx.orgId);
      if (!id) return notFound;
      const found = await operatorExplainMessage(ctx.db, id, { maxHops: deps.maxHops ?? Number.POSITIVE_INFINITY });
      if (!found || found.message.orgId !== ctx.orgId) return notFound;
      if (!(await personReach(ctx.db, ctx.orgId, person)).includes(found.message.channelId)) return notFound;
      const ai = deps.ai
        ? await agentAiStates(
            { ...deps.ai, db: ctx.db },
            ctx.orgId,
            found.agents.map((a) => a.agentId),
          )
        : new Map<string, AgentAi>();
      const focus = String(input.agent ?? "").trim() ? handleOf(String(input.agent).trim()) : null;
      return { content: whyNoAnswerText(found, ai, focus) };
    },
  };
}
