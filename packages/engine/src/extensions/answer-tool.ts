import type { PubSub } from "@agenteschat/adapters";
import { answerSchema, answerShape, checkAnswer } from "@agenteschat/ato";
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
import { activeExtension, textsOf } from "./store";

/**
 * `answer_screen` (ADR 0275): the one way a screen's run speaks. Listed only on a run whose trigger is a person's
 * request from an extension's screen (`meta.screenRun`, background), with the input schema of the answer's shape
 * (`answerSchema`, the package's labels in its default language). What the agent sends is checked like a record write
 * (`checkAnswer`); a refused answer comes back with its problems, by where, once: the second ends the run
 * (`bad_answer`). An answer, or the agent's words when it can't, closes the run's ledger; its person sees it on the
 * screen. Nothing is written anywhere else.
 */

export interface ScreenAnswerToolDeps {
  pubsub?: PubSub;
}

const DESCRIPTION =
  "Give the person your answer. They see it on the screen, can change it, and decide whether to use it. Call it once, then stop.";

/** At most this many of a refused answer's problems go back to the agent. */
const PROBLEMS_SHOWN = 12;

const said = (content: string, isError = false): ToolOutput => ({ content, ...(isError ? { isError: true } : {}) });

export function createScreenAnswerToolSource(deps: ScreenAnswerToolDeps = {}): ToolSource {
  return {
    name: "screen",
    async tools(ctx) {
      // Only a background run can be a screen's: every other run lists nothing here, without a read.
      if (!ctx.background || !ctx.runId) return [];
      const screen = await screenRunOfRun(ctx.db, {
        orgId: ctx.orgId,
        triggerMessageId: ctx.triggerMessageId,
        background: true,
      });
      if (!screen) return [];
      const ext = await activeExtension(ctx.db, ctx.orgId, screen.extensionId).catch(() => null);
      const shape = ext ? answerShape(screen.returns, ext.bundle.schema.tables) : null;
      if (!ext || !shape) return [];
      const labels = textsOf(ext.bundle, ext.bundle.manifest.defaultLocale);
      const currency = await workspaceCurrency(ctx.db, ctx.orgId).catch(() => undefined);
      /** The run's ledger while it waits for this answer, or what the agent hears instead. */
      const waiting = async (c: ToolContext): Promise<{ ledger: AgentRunRow } | { said: ToolOutput }> => {
        const ledger = await screenLedgerOf(c.db, c.orgId, c.runId, screen.id);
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
    },
  };
}
