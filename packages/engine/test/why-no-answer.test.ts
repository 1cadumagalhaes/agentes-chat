import { afterEach, expect, test } from "bun:test";
import { schema } from "@agenteschat/db";
import {
  createChannel,
  insertMessage,
  RouterChainEnd,
  type RouterStrategy,
  routeMessage,
  type ToolContext,
  whyNoAnswerTool,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(() => f?.close());

/** The right hand's run in #general, asked by `userId` (none: a run no person is behind). */
async function ctxFor(userId: string | null): Promise<ToolContext> {
  const ask = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: f.general.id,
    author: userId
      ? { type: "person", userId }
      : { type: "agent", agentId: f.agent.id, runId: null, hop: 1, stretchId: null },
    body: "why didn't dev answer?",
  });
  const [run] = await f.db
    .insert(schema.agentRuns)
    .values({
      orgId: f.org.id,
      agentId: f.agent.id,
      channelId: f.general.id,
      threadRootId: ask.id,
      triggerMessageId: ask.id,
      trigger: "mention",
      hop: 1,
      status: "running",
    })
    .returning();
  if (!run) throw new Error("no run");
  return {
    db: f.db,
    orgId: f.org.id,
    agentId: f.agent.id,
    runId: run.id,
    channelId: f.general.id,
    threadRootId: ask.id,
    triggerMessageId: ask.id,
  };
}

test("why_no_answer says no step reads the room, with the ways out; only for a conversation the asker reads", async () => {
  f = await setup();
  const tool = whyNoAnswerTool({});
  // A second person here: the room's message meets no rule, and no step can read it.
  const bia = await addMember(f.db, f.org.id, "member", "bia");
  await f.db.insert(schema.channelMembers).values({ orgId: f.org.id, channelId: f.general.id, userId: bia.id });
  const said = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: f.general.id,
    author: { type: "person", userId: f.owner.id },
    body: "alguém já fechou as notas de março?",
  });
  const none: RouterStrategy = { name: "none", decide: async () => Promise.reject(new RouterChainEnd([])) };
  await routeMessage(
    { db: f.db, strategy: none, policy: { minScore: 0.5, maxAgents: 2, maxHops: 3 } },
    { orgId: f.org.id, messageId: said.id },
  );

  const out = await tool.execute({ message: said.id, agent: "@dev" }, await ctxFor(f.owner.id));
  expect(out.isError).toBeFalsy();
  expect(out.content).toContain("Nobody was picked");
  expect(out.content).toContain("@mention the agent, make it the channel's responsible agent");
  expect(out.content).toContain("@dev: nothing in its way.");
  // Never the message's words.
  expect(out.content).not.toContain("notas");

  // Not in a routine, nor in a conversation the person who asked doesn't read.
  expect((await tool.execute({ message: said.id }, await ctxFor(null))).isError).toBe(true);
  const board = await createChannel(f.db, f.owner.id, f.org.id, { name: "board", visibility: "private" });
  const hidden = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: board.id,
    author: { type: "person", userId: f.owner.id },
    body: "fechamento",
  });
  expect((await tool.execute({ message: hidden.id }, await ctxFor(bia.id))).content).toStartWith("Not found");
});
