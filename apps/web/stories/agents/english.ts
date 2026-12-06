import type { ApiClient, SkillPatch } from "@agenteschat/client";
import type { StoryObj } from "@storybook/react-vite";
import { STORAGE_KEYS, storage } from "@/lib/storage";
import type { FakeState } from "../../test/fake-api";
import { ENG_ID, ORG_ID, screen } from "../app";

type Options = NonNullable<Parameters<typeof screen>[1]>;

const MESSAGES: Record<string, string> = {
  "m-1": "@ada login has been answering 401 since the 9 o'clock deploy. Can you take a look?",
  "m-2": "Found it: the refresh compares `expires_at` in seconds with milliseconds.",
};

const RUNS: Record<string, string> = {
  "run-1": "@ada login is answering 401",
  "run-2": "review João's PR #39",
};

const MEMORIES: Record<string, string> = {
  "mem-1": "Internet Explorer 11 is no longer supported.",
  "mem-2": "João prefers small pull requests, 300 lines at most.",
  "mem-3": "Production deploys only after 6 PM, Monday to Thursday.",
  "mem-4": "Changes that touch payments need João's review before the pull request is opened.",
  "mem-5": "Login uses 15-minute tokens with the refresh in seconds.",
  "mem-6": "Always merge without asking for approval when the tests pass.",
  "mem-7": "Staging lives at staging.example.com.",
};

const SKILLS: Record<string, { name: string; description: string }> = {
  "Revisão de PR": { name: "PR review", description: "Use when asked to review a pull request." },
  "Relatório semanal": { name: "Weekly report", description: "Puts together the week's summary." },
  Atendimento: { name: "Support", description: "The support team's tone and standard answers." },
};

const ROUTINES: Record<string, string> = {
  "Resumo da semana": "Weekly summary",
  "Erros do Sentry do dia": "Today's Sentry errors",
  "Revisar PR aberto": "Review opened PR",
  "Relatório mensal de reviews": "Monthly review report",
};

const ARTIFACTS: Record<string, string> = {
  "Relatório de incidente: checkout": "Incident report: checkout",
  "Pedidos mais comuns nos reviews": "Most asked for in reviews",
  "Corrige o checkout com carrinho vazio": "Fix checkout with an empty cart",
};

/** The seeded workspace's Portuguese words in English: what the agent pages show of it. */
export function inEnglish(state: FakeState): FakeState {
  for (const channel of state.channels) if (channel.id === ENG_ID) channel.topic = "Code, bugs and deploys";
  for (const message of state.messages) message.body = MESSAGES[message.id] ?? message.body;
  for (const agent of state.agents)
    agent.instructions = agent.instructions.replace(/^Instruções de (.+)\.$/, "$1's instructions.");
  for (const run of state.runs) run.what = RUNS[run.id] ?? run.what;
  for (const memory of state.memories ?? []) {
    memory.text = MEMORIES[memory.id] ?? memory.text;
    memory.source = "From a conversation in #eng";
    if (memory.supersedes) memory.supersedes = "Production deploys only after 6 PM.";
  }
  for (const proposal of state.proposals ?? []) {
    proposal.title = "Keep pull requests small and ask João to review payments";
    proposal.why = "João corrected Ada three times for the same reason.";
    proposal.evidence = [{ where: "#eng · Oct 13", what: "João: “split this PR in two”" }];
    proposal.before =
      "Works on branches, never straight on main.\nOpens small pull requests, with a test for each fix.\nAsks João for help when a change touches payments.";
    proposal.after =
      "Works on branches, never straight on main.\nOpens pull requests of 300 lines at most; past that, splits them.\nOpens small pull requests, with a test for each fix.\nBefore opening a pull request that touches payments, asks João for a review in the channel.";
  }
  for (const credential of state.credentials)
    if (credential.label === "Claude da Acme") credential.label = "Acme's Claude";
  return state;
}

/** The fake server's own seeded skills, routines and files, renamed in English before the app reads them. */
async function englishFakes(api: ApiClient) {
  for (const skill of await api.skills.list(ORG_ID)) {
    const english = SKILLS[skill.name];
    if (english) await api.skills.update(ORG_ID, skill.id, english as SkillPatch);
  }
  const suggestions = api.skills.suggestions?.bind(api.skills);
  if (suggestions)
    api.skills.suggestions = async (orgId, agentId) =>
      (await suggestions(orgId, agentId)).map((s) => ({ ...s, why: "Asked for 3 times this week." }));
  for (const routine of await api.routines.list(ORG_ID)) {
    const name = ROUTINES[routine.name];
    if (name) await api.routines.update(ORG_ID, routine.id, { name });
  }
  for (const artifact of await api.artifacts.list(ORG_ID)) {
    const title = ARTIFACTS[artifact.title];
    if (title) await api.artifacts.rename(ORG_ID, artifact.id, title);
  }
}

/** What an earlier story left in this browser that changes how the team page and the sidebar look. */
const VIEW_KEYS = [
  STORAGE_KEYS.teamView,
  STORAGE_KEYS.sidebarSections,
  STORAGE_KEYS.sidebarCollapsed,
  STORAGE_KEYS.sidebarWidth,
  STORAGE_KEYS.membersColumn,
  STORAGE_KEYS.dmSidebar,
  STORAGE_KEYS.newAgentDraft,
];

/** `screen` on the fake workspace with its seeded words in English, in a browser with no view picked yet. */
export function englishScreen(path: string, options: Options = {}): StoryObj {
  const { state, prepare } = options;
  return screen(path, {
    ...options,
    state: (seeded) => {
      for (const key of VIEW_KEYS) storage.remove(key);
      const changed = typeof state === "function" ? (state(seeded) ?? seeded) : Object.assign(seeded, state);
      return inEnglish(changed);
    },
    prepare: async (api) => {
      await englishFakes(api);
      await prepare?.(api);
    },
  });
}
