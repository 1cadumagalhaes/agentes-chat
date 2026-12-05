import type { PubSub } from "@agenteschat/adapters";
import { type AgentAnswer, answerShape, checkAnswer } from "@agenteschat/ato";
import { and, type Database, type Executor, eq, schema, sql } from "@agenteschat/db";
import { UUID } from "../authority";
import { publishExtensionAgentRunChanged } from "../events";
import type { RoutineRunEnd } from "../routine-ledger";
import type { AgentRun } from "../runs";
import { standingErrorDetail } from "../standing";
import { screenRunOf, writtenReturns } from "./screen-run";
import { activeExtension } from "./store";

const { extensionAgentRuns, outbox } = schema;

/**
 * The ledger of agents working in place on an extension's screen (ADR 0275, `extension_agent_runs`): how a row ends,
 * once, on every path (`answer_screen`, the run's own end, a stop, the deadline), with its person's event. Kept apart
 * from the requests themselves (`agent-runs.ts`) so the routine ledger, which closes every background run, reads it
 * without the paths that start or stop runs.
 */

export type LedgerDeps = { db: Database; pubsub?: PubSub };
export type AgentRunRow = typeof extensionAgentRuns.$inferSelect;

export type ExtensionAgentRunStatus = schema.ExtensionAgentRunStatus;

/**
 * Why a run failed or stopped, closed, for the apps to say: it ended without an answer (`no_answer`), its answers
 * didn't fit twice (`bad_answer`), it said it couldn't (`agent`, its words in `failedText`), it took too long
 * (`too_long`), the agent's budget or plan ran out (`budget`, `plan`), the person's own monthly AI limit did
 * (`person_limit`, ADR 0141), its computer was away (`agent_away`), it had no AI or was turned off or held
 * (`agent_off`), the workspace was put on hold (`paused`), the server restarted mid-run (`interrupted`), anything else
 * (`error`); stopped by the person or with the extension (`stopped`).
 */
export const AGENT_RUN_CODES = [
  "no_answer",
  "bad_answer",
  "agent",
  "too_long",
  "budget",
  "plan",
  "person_limit",
  "agent_away",
  "agent_off",
  "paused",
  "interrupted",
  "error",
  "stopped",
] as const;
export type AgentRunCode = (typeof AGENT_RUN_CODES)[number];

/** The outbox job that ends a run still going after `LIMITS.agentRunSeconds` (`extensionAgentRunDeadline`). */
export const AGENT_RUN_DEADLINE_JOB = "extension.agent_run.deadline";
export const deadlineKey = (id: string) => `${AGENT_RUN_DEADLINE_JOB}:${id}`;

/**
 * The system's reasons for stopping a screen's run (`stopRun`'s actor, kept as the run's error): it took too long, its
 * answers didn't fit twice, its extension was turned off or removed. Its ledger reads them back (`agentRunCodeOf`).
 */
export const SCREEN_STOPS = {
  tooLong: "screen_too_long",
  badAnswer: "screen_bad_answer",
  extensionOff: "screen_extension_off",
} as const;

/** The person's event: their run moved (`publishExtensionAgentRunChanged`). */
export const publishAgentRunEvent = (
  pubsub: PubSub | undefined,
  row: Pick<AgentRunRow, "id" | "orgId" | "userId" | "extensionId" | "status">,
) => publishExtensionAgentRunChanged(pubsub, row.orgId, row.userId, row);

/** An ended row's change, guarded so only the first end counts: then its event goes out and its deadline goes. */
export async function closeRow(
  deps: LedgerDeps,
  row: Pick<AgentRunRow, "id" | "runId">,
  set: {
    status: Exclude<ExtensionAgentRunStatus, "running">;
    code?: AgentRunCode | null;
    answer?: AgentAnswer;
    why?: string | null;
    failedText?: string | null;
  },
): Promise<AgentRunRow | null> {
  const [closed] = await deps.db
    .update(extensionAgentRuns)
    .set({
      status: set.status,
      code: set.code ?? null,
      ...(set.answer !== undefined ? { answer: set.answer } : {}),
      ...(set.why !== undefined ? { why: set.why } : {}),
      ...(set.failedText !== undefined ? { failedText: set.failedText } : {}),
      endedAt: new Date(),
    })
    .where(
      and(
        eq(extensionAgentRuns.id, row.id),
        eq(extensionAgentRuns.runId, row.runId),
        eq(extensionAgentRuns.status, "running"),
      ),
    )
    .returning();
  if (!closed) return null;
  await publishAgentRunEvent(deps.pubsub, closed);
  await deps.db
    .delete(outbox)
    .where(and(eq(outbox.dedupeKey, deadlineKey(closed.id)), eq(outbox.status, "pending")))
    .catch(() => {});
  return closed;
}

/** The ledger row of a run (`agent_runs.id`), whatever its state. */
export async function rowOfRun(db: Executor, orgId: string, runId: string) {
  const [row] = await db
    .select()
    .from(extensionAgentRuns)
    .where(and(eq(extensionAgentRuns.orgId, orgId), eq(extensionAgentRuns.runId, runId)));
  return row ?? null;
}

/**
 * A run's coded reason (`routineFailureCode`'s, a stop's) as the ledger says it (`AgentRunCode`): a screen's own stops
 * (`SCREEN_STOPS`), its computer away (`machine_offline`, `machine_paused`), the agent off (no AI, archived, held,
 * deleted), the workspace on hold or closing, a run out of steps or going in circles (it ended without an answer);
 * anything else is `error`.
 */
export function agentRunCodeOf(code: string): AgentRunCode {
  if ((AGENT_RUN_CODES as readonly string[]).includes(code)) return code as AgentRunCode;
  if (code === SCREEN_STOPS.tooLong) return "too_long";
  if (code === SCREEN_STOPS.badAnswer) return "bad_answer";
  if (code === SCREEN_STOPS.extensionOff) return "stopped";
  // A refusal by standing (the workspace on hold or suspended, the agent held), as its text or its code says it.
  const standing = standingErrorDetail(code)?.errorCode;
  if (standing === "run.agent_paused") return "agent_off";
  if (standing?.startsWith("run.org_") || code.startsWith("workspace_")) return "paused";
  if (code === "budget_exceeded" || code === "waiting_budget") return "budget";
  if (code === "plan_limit" || code === "model_limit" || code === "waiting_plan") return "plan";
  if (code === "machine_offline" || code === "machine_paused") return "agent_away";
  if (
    code === "no_ai" ||
    code === "agent_archived" ||
    code === "agent_held" ||
    code === "agent_paused" ||
    code === "deleted" ||
    code.startsWith("agent.")
  ) {
    return "agent_off";
  }
  if (code.startsWith("org.") || code.startsWith("org_")) return "paused";
  if (code === "too_many_tool_calls" || code === "stuck") return "no_answer";
  return "error";
}

/**
 * A screen's background run ended (the executor, a stop, a restart): its ledger closes, on every path. With `done`, a
 * run that already answered stays answered; a text answer's plain reply counts as its answer when it fits
 * (`checkAnswer`); anything else ended without one (`no_answer`). A person's stop is `stopped`; the system's stop for
 * taking too long or for bad answers is a failure with that code, any other (the extension turned off, the workspace
 * paused) is `stopped` with its code. Null when the run isn't a screen's, or its ledger had already ended.
 */
export async function closeExtensionAgentRun(
  deps: LedgerDeps,
  run: Pick<AgentRun, "id" | "orgId" | "background">,
  end: RoutineRunEnd,
): Promise<AgentRunRow | null> {
  if (!run.background) return null;
  const row = await rowOfRun(deps.db, run.orgId, run.id);
  if (row?.status !== "running") return null;
  if (end.status === "done") {
    const answer = await plainAnswer(deps.db, row, end.text);
    return answer
      ? closeRow(deps, row, { status: "answered", answer: answer.answer, why: answer.why })
      : closeRow(deps, row, { status: "failed", code: "no_answer" });
  }
  if (end.status === "failed") return closeRow(deps, row, { status: "failed", code: agentRunCodeOf(end.code) });
  if (end.byUserId || end.code === "stopped") return closeRow(deps, row, { status: "stopped", code: "stopped" });
  const code = agentRunCodeOf(end.code);
  if (code === "too_long" || code === "bad_answer") return closeRow(deps, row, { status: "failed", code });
  // Any other stop by the system (its extension turned off, its agent archived, its room gone) is a stop, with why
  // when the apps have words for it.
  return closeRow(deps, row, { status: "stopped", code: code === "error" || code === "no_answer" ? "stopped" : code });
}

/** A text answer's plain final reply, when it fits the shape: agents often reply instead of calling the tool. */
async function plainAnswer(db: Database, row: AgentRunRow, text: string) {
  const said = text.trim();
  if (!said) return null;
  const ext = await activeExtension(db, row.orgId, row.extensionId).catch(() => null);
  const shape = ext ? answerShape(writtenReturns(row.returns), ext.bundle.schema.tables) : null;
  if (shape?.kind !== "text") return null;
  const checked = checkAnswer(shape, { answer: said });
  return checked.ok && checked.failed === null ? { answer: checked.answer, why: checked.why } : null;
}

/** `answer_screen` gave a checked answer: the run's ledger says so (only while it runs, and only once). */
export async function recordScreenAnswer(
  deps: LedgerDeps,
  row: Pick<AgentRunRow, "id" | "runId">,
  answer: AgentAnswer,
  why: string | null,
) {
  return closeRow(deps, row, { status: "answered", answer, why });
}

/** The run ends without an answer: it said it couldn't (`agent`, its words), or its answers didn't fit twice. */
export async function recordScreenFailure(
  deps: LedgerDeps,
  row: Pick<AgentRunRow, "id" | "runId">,
  code: "bad_answer" | "agent",
  text?: string | null,
) {
  return closeRow(deps, row, { status: "failed", code, ...(text ? { failedText: text } : {}) });
}

/** One more answer the check refused, while the run still runs: how many now, or null when it had already ended. */
export async function noteBadAnswer(db: Executor, row: Pick<AgentRunRow, "id" | "runId">): Promise<number | null> {
  const [updated] = await db
    .update(extensionAgentRuns)
    .set({ badAnswers: sql`${extensionAgentRuns.badAnswers} + 1` })
    .where(
      and(
        eq(extensionAgentRuns.id, row.id),
        eq(extensionAgentRuns.runId, row.runId),
        eq(extensionAgentRuns.status, "running"),
      ),
    )
    .returning({ n: extensionAgentRuns.badAnswers });
  return updated ? updated.n : null;
}

/** The ledger row a screen's run answers into: the trigger's `screenRun.id`, bound to that very run. */
export async function screenLedgerOf(db: Executor, orgId: string, runId: string, ledgerId: string) {
  if (!UUID.test(ledgerId)) return null;
  const [row] = await db
    .select()
    .from(extensionAgentRuns)
    .where(
      and(
        eq(extensionAgentRuns.orgId, orgId),
        eq(extensionAgentRuns.id, ledgerId),
        eq(extensionAgentRuns.runId, runId),
      ),
    );
  return row ?? null;
}

/** The screen request of a run's trigger (`meta.screenRun`), for a background run only. */
export async function screenRunOfRun(db: Executor, run: Pick<AgentRun, "orgId" | "triggerMessageId" | "background">) {
  if (!run.background) return null;
  const [trigger] = await db
    .select({ meta: schema.messages.meta })
    .from(schema.messages)
    .where(and(eq(schema.messages.orgId, run.orgId), eq(schema.messages.id, run.triggerMessageId)));
  return screenRunOf(trigger?.meta);
}
