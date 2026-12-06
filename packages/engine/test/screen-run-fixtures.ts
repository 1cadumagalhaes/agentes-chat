import { and, eq, schema } from "@agenteschat/db";
import {
  installExtension,
  type PersonAccessReader,
  previewExtension,
  setAgentExtension,
  startExtensionAgentRun,
  writeExtensionRecord,
} from "../src";
import { editJson, exampleFiles, pack } from "./extension-fixtures";
import type { Fixture } from "./fixtures";

/**
 * Agents working in place on an extension's screen (ADR 0275), for the tests: the support example with a button that
 * asks an agent for a ticket's priority (`agent.run`), installed with every change agreed to, the fixture's agent at
 * `read` on it, and one ticket.
 */

/** The `returns` of the example's button: one named value typed like the ticket's priority. */
export const PRIORITY = { priority: "tickets.priority" } as const;

/** The support example with an `agent.run` button on a ticket (`edit` changes the files after). */
export function screenPackage(edit?: (files: Map<string, string>) => void) {
  const files = exampleFiles("support");
  editJson(files, "views/ticket.json", (view) => {
    const root = view.root as { actions: unknown[] };
    root.actions.push({
      type: "Button",
      label: "Suggest a priority",
      on: {
        press: {
          "agent.run": "Suggest this ticket's priority",
          table: "tickets",
          id: "=params.id",
          returns: PRIORITY,
          apply: [{ "data.update": "tickets", id: "=params.id", values: { priority: "=answer.priority" } }],
        },
      },
    });
  });
  edit?.(files);
  return files;
}

/** Installs `files` as the owner, agreeing to every change, and returns the install. */
export async function installFiles(f: Fixture, files: Map<string, string>) {
  const p = pack(files);
  const deps = { pubsub: f.pubsub };
  const preview = await previewExtension(f.db, deps, f.owner.id, f.org.id, { source: { file: p.base64 } });
  return installExtension(f.db, deps, f.owner.id, f.org.id, {
    source: { file: p.base64 },
    sha256: preview.sha256,
    accept: preview.changes,
  });
}

/** The example installed, the fixture's agent at `level` on it, and one ticket written by the owner. */
export async function installScreen(
  f: Fixture,
  options: { files?: Map<string, string>; level?: "none" | "read" | "write"; ticket?: Record<string, unknown> } = {},
) {
  const ext = await installFiles(f, options.files ?? screenPackage());
  const level = options.level ?? "read";
  if (level !== "none") {
    await setAgentExtension(f.db, { pubsub: f.pubsub }, f.owner.id, f.org.id, f.agent.id, ext.id, level);
  }
  const written = await writeExtensionRecord(f.db, { pubsub: f.pubsub }, f.owner.id, f.org.id, ext.id, {
    op: "insert",
    table: "tickets",
    values: options.ticket ?? { subject: "Checkout is down for every customer", customer: "Rita Lima" },
  });
  if (!written.ok || !written.record) throw new Error("the ticket wasn't written");
  return { ext, ticket: written.record as { id: string } & Record<string, unknown> };
}

/** Starts a screen run for the ticket as `userId` (the owner by default). */
export function startOn(
  f: Fixture,
  extId: string,
  ticketId: string,
  input: {
    userId?: string;
    agentId?: string;
    request?: string;
    returns?: unknown;
    previous?: { id: string; note?: string | null };
    personAccess?: PersonAccessReader;
  } = {},
) {
  return startExtensionAgentRun(
    { db: f.db, pubsub: f.pubsub, ...(input.personAccess ? { personAccess: input.personAccess } : {}) },
    input.userId ?? f.owner.id,
    f.org.id,
    extId,
    {
      agentId: input.agentId ?? f.agent.id,
      request: input.request ?? "Suggest this ticket's priority",
      returns: input.returns ?? PRIORITY,
      record: { table: "tickets", id: ticketId },
      ...(input.previous ? { previous: input.previous } : {}),
    },
  );
}

/** A ledger row by id. */
export async function ledgerRow(f: Fixture, id: string) {
  const [row] = await f.db.select().from(schema.extensionAgentRuns).where(eq(schema.extensionAgentRuns.id, id));
  return row;
}

/** An agent run by id. */
export async function runRow(f: Fixture, id: string) {
  const [row] = await f.db
    .select()
    .from(schema.agentRuns)
    .where(and(eq(schema.agentRuns.orgId, f.org.id), eq(schema.agentRuns.id, id)));
  return row;
}

/** The agent's month's spending (`agent_budget_periods`, what the gateway and the start read), set to `nanoUsd`. */
export async function spendBudget(f: Fixture, nanoUsd: number) {
  const now = new Date();
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  await f.db
    .insert(schema.agentBudgetPeriods)
    .values({ orgId: f.org.id, agentId: f.agent.id, periodStart, spentNanoUsd: nanoUsd })
    .onConflictDoUpdate({
      target: [schema.agentBudgetPeriods.agentId, schema.agentBudgetPeriods.periodStart],
      set: { spentNanoUsd: nanoUsd },
    });
}
