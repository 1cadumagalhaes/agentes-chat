import type { ApiClient, Message } from "@agenteschat/client";
import type { FakeState } from "../../test/fake-api";
import { ENG_ID, NOW, ORG_ID } from "../app";

const ENGLISH: Record<string, string> = {
  "m-1": "@ada login has been answering 401 since the 9 o'clock deploy. Can you take a look?",
  "m-2": "Found it: the refresh compares `expires_at` in seconds with milliseconds.",
};

/** The seeded workspace with its Portuguese words in English: #eng's conversation, the agents' instructions, emails. */
export function inEnglish(state: FakeState): FakeState {
  for (const channel of state.channels) if (channel.id === ENG_ID) channel.topic = "Code, bugs and deploys";
  for (const message of state.messages) message.body = ENGLISH[message.id] ?? message.body;
  for (const agent of state.agents) if (agent.instructions) agent.instructions = `Instructions for ${agent.name}.`;
  for (const member of state.members) member.email = `${member.userId.replace("u-", "")}@example.com`;
  if (state.me) state.me.user.email = `${state.me.user.id.replace("u-", "")}@example.com`;
  return state;
}

const TASKS: Record<string, string> = {
  "Organizar o roadmap do trimestre": "Plan the quarter's roadmap",
  "Resumo semanal de erros do Sentry no #eng": "Weekly Sentry error summary in #eng",
  "Login devolve 401 depois do deploy das 9h": "Login answers 401 after the 9 o'clock deploy",
  "Timeout no agendamento em horários de pico": "Booking times out at peak hours",
  "Revisar textos do onboarding": "Review the onboarding copy",
  "Confirmação do agendamento por WhatsApp": "Booking confirmation over WhatsApp",
  "Tabela de concorrentes atualizada": "Updated competitor table",
};

const ROUTINES: Record<string, string> = {
  "Resumo da semana": "Weekly summary",
  "Erros do Sentry do dia": "Today's Sentry errors",
  "Revisar PR aberto": "Review an opened PR",
  "Relatório mensal de reviews": "Monthly reviews report",
};

/** The fake server's seeded tasks and routines (Portuguese, outside `FakeState`) renamed in English. */
export async function planningInEnglish(api: ApiClient) {
  for (const issue of await api.issues.list(ORG_ID)) {
    const title = TASKS[issue.title];
    if (title) await api.issues.update(ORG_ID, issue.id, { title });
  }
  for (const routine of await api.routines.list(ORG_ID)) {
    const name = ROUTINES[routine.name];
    if (name) await api.routines.update(ORG_ID, routine.id, { name });
  }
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
