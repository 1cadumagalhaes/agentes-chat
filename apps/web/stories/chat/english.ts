import type { Message } from "@agenteschat/client";
import type { FakeState } from "../../test/fake-api";
import { ENG_ID, NOW } from "../app";

const ENGLISH: Record<string, string> = {
  "m-1": "@ada login has been answering 401 since the 9 o'clock deploy. Can you take a look?",
  "m-2": "Found it: the refresh compares `expires_at` in seconds with milliseconds.",
};

/** The seeded #eng conversation with its Portuguese words in English. */
export function inEnglish(state: FakeState): FakeState {
  for (const channel of state.channels) if (channel.id === ENG_ID) channel.topic = "Code, bugs and deploys";
  for (const message of state.messages) message.body = ENGLISH[message.id] ?? message.body;
  return state;
}

/** A message in #eng (or `channelId`), `minutes` before the fake clock's now. */
export function said(
  id: string,
  author: Message["author"],
  body: string,
  minutes: number,
  extra: Partial<Message> = {},
  channelId = ENG_ID,
): Message {
  return {
    id,
    channelId,
    threadId: null,
    author,
    body,
    mentionedAgentIds: [],
    agentRunId: null,
    createdAt: new Date(NOW.getTime() - minutes * 60_000).toISOString(),
    ...extra,
  } as Message;
}
