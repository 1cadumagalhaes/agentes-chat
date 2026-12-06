import type { PubSub } from "@agenteschat/adapters";
import { answerSchema, answerShape, checkAnswer, LIMITS } from "@agenteschat/ato";
import type { ToolContext, ToolDefinition, ToolOutput, ToolSource } from "../tools/types";
import {
  type AgentRunRow,
  noteBadAnswer,
  recordScreenAnswer,
  recordScreenFailure,
  SCREEN_STOPS,
  screenLedgerOf,
  screenRunOfRun,
} from "./agent-run-ledger";
import { stopScreenRun } from "./agent-runs";
import { workspaceCurrency } from "./currency";
import { SCREEN_ANSWER_TOOL } from "./screen-run";
import { activeBundle, textsOf } from "./store";

/**
 * `answer_screen` (ADR 0275): the one way a screen's run speaks. Listed only on a run whose trigger is a person's
 * request from an extension's screen (`meta.screenRun`, background), with the input schema of the answer's shape
 * (`answerSchema`, the package's labels in its default language). What the agent sends is checked like a record write
 * (`checkAnswer`); a refused answer comes back with its problems, by where, once: the second ends the run
 * (`bad_answer`). An answer, or the agent's words when it can't, closes the run's ledger; its person sees it on the
 * screen. Nothing is written anywhere else. Built once per run (the gateway lists its tools on every call), from the
 * screen request the executor read with the trigger (`ToolContext.screen`) and the package's cached copy.
 */

export interface ScreenAnswerToolDeps {
  pubsub?: PubSub;
}

const DESCRIPTION =
  "Give the person your answer. They see it on the screen, can change it, and decide whether to use it. Call it once, then stop.";

/** At most this many of a refused answer's problems go back to the agent. */
const PROBLEMS_SHOWN = 12;

/** A run's tools are kept built this long: past the deadline that stops any screen's run (`LIMITS.agentRunSeconds`). */
const KEEP_MS = (LIMITS.agentRunSeconds + 60) * 1000;
/** At most this many runs' tools kept at once, the oldest dropped first. */
const MAX_KEPT = 256;

const said = (content: string, isError = false): ToolOutput => ({ content, ...(isError ? { isError: true } : {}) });

export function createScreenAnswerToolSource(deps: ScreenAnswerToolDeps = {}): ToolSource {
  /**
   * Each run's list, built once: its shape can't change while it runs (turning its extension off stops it, and every
   * call still reads its ledger), and it goes when its ledger closes. A background run that is no screen's keeps its
   * empty list, so its later listings read nothing. A read that failed is never kept.
   */
  const kept = new Map<string, { at: number; tools: Promise<ToolDefinition[]> }>();
  const forget = (key: string) => kept.delete(key);

  const build = async (ctx: ToolContext, key: string): Promise<ToolDefinition[]> => {
    const screen =
      ctx.screen ??
      (await screenRunOfRun(ctx.db, { orgId: ctx.orgId, triggerMessageId: ctx.triggerMessageId, background: true }));
    if (!screen) return [];
    const bundle = await activeBundle(ctx.db, ctx.orgId, screen.extensionId);
    const shape = bundle ? answerShape(screen.returns, bundle.schema.tables) : null;
    if (!bundle || !shape) return [];
    const labels = textsOf(bundle, bundle.manifest.defaultLocale);
    const currency = await workspaceCurrency(ctx.db, ctx.orgId).catch(() => undefined);
    /** The run's ledger while it waits for this answer, or what the agent hears instead. */
    const waiting = async (c: ToolContext): Promise<{ ledger: AgentRunRow } | { said: ToolOutput }> => {
      const ledger = await screenLedgerOf(c.db, c.orgId, c.runId, screen.id);
      if (ledger?.status !== "running") forget(key);
      if (!ledger) return { said: said("This run answers no screen now. Stop here.", true) };
      if (ledger.status === "answered") return { said: said("You already answered. Stop here.") };
      if (ledger.status !== "running") return { said: said("This run is over. Stop here.") };
      return { ledger };
    };
    /**
     * A refused answer, whoever refused it (the gateway's schema check or `checkAnswer`), counted: it goes back with
     * its problems once; the second ends the run (`bad_answer`) and the person sees that the agent couldn't answer.
     */
    const refuse = async (c: ToolContext, problems: string[]): Promise<ToolOutput> => {
      const open = await waiting(c);
      if ("said" in open) return open.said;
      const bad = await noteBadAnswer(c.db, open.ledger);
      if (bad === null) return said("This run is over. Stop here.");
      if (bad >= 2) {
        forget(key);
        await recordScreenFailure({ db: c.db, pubsub: deps.pubsub }, open.ledger, "bad_answer");
        await stopScreenRun({ db: c.db, pubsub: deps.pubsub }, c.orgId, c.runId, SCREEN_STOPS.badAnswer).catch(
          () => false,
        );
        return said("Your answer didn't fit again, so the person sees that you couldn't answer. Stop here.", true);
      }
      const listed = problems
        .slice(0, PROBLEMS_SHOWN)
        .map((p) => `- ${p}`)
        .join("\n");
      return said(`Not given. Fix these and call ${SCREEN_ANSWER_TOOL} again:\n${listed}`, true);
    };
    const tool: ToolDefinition = {
      name: SCREEN_ANSWER_TOOL,
      description: DESCRIPTION,
      scope: "",
      inputSchema: answerSchema(shape, labels, currency),
      refusedInput: (problems, c) => refuse(c, problems),
      async execute(input, c) {
        const open = await waiting(c);
        if ("said" in open) return open.said;
        const checked = checkAnswer(shape, input);
        if (!checked.ok)
          return refuse(
            c,
            checked.problems.map((p) => `${p.key || "answer"}: ${p.message}`),
          );
        forget(key);
        if (checked.failed !== null) {
          await recordScreenFailure({ db: c.db, pubsub: deps.pubsub }, open.ledger, "agent", checked.failed);
          return said("Done. Stop here.");
        }
        const recorded = await recordScreenAnswer(
          { db: c.db, pubsub: deps.pubsub },
          open.ledger,
          checked.answer,
          checked.why,
        );
        return recorded
          ? said("Done. The person has your answer. Stop here.")
          : said("You already answered. Stop here.");
      },
    };
    return [tool];
  };

  return {
    name: "screen",
    tools(ctx) {
      // Only a background run can be a screen's: every other run lists nothing here, without a read; nor does one the
      // executor read as no screen's.
      if (!ctx.background || !ctx.runId || ctx.screen === null) return Promise.resolve([]);
      const key = `${ctx.orgId}:${ctx.runId}`;
      const hit = kept.get(key);
      if (hit && Date.now() - hit.at < KEEP_MS) return hit.tools;
      const tools = build(ctx, key);
      kept.delete(key);
      kept.set(key, { at: Date.now(), tools });
      if (kept.size > MAX_KEPT) forget(kept.keys().next().value as string);
      tools.catch(() => {
        if (kept.get(key)?.tools === tools) forget(key);
      });
      return tools;
    },
  };
}
