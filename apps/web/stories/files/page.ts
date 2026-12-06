import type { ApiClient, ArtifactContent, SkillDetail, SkillPatch } from "@agenteschat/client";
import { redrawSkies } from "@agenteschat/ui";
import type { StoryObj } from "@storybook/react-vite";
import { setMermaidRenderer } from "@/components/artifacts/Mermaid";
import { STORAGE_KEYS } from "@/lib/storage";
import type { FakeState } from "../../test/fake-api";
import { ENG_ID, ORG_ID, screen } from "../app";

type Options = NonNullable<Parameters<typeof screen>[1]>;

/** The seeded workspace's Portuguese, in the order it is replaced (longer phrases before the words inside them). */
const WORDS: [string, string][] = [
  [
    "@ada o login está devolvendo 401 desde o deploy das 9h. Consegue olhar?",
    "@ada login has been answering 401 since the 9 o'clock deploy. Can you take a look?",
  ],
  [
    "Achei a causa: o refresh compara `expires_at` em segundos com milissegundos.",
    "Found it: the refresh compares `expires_at` in seconds with milliseconds.",
  ],
  ["@ada o login está devolvendo 401", "@ada login is answering 401"],
  ["revisa o PR #39 da Marina", "review João's PR #39"],
  ["revisa o PR do login", "review the login PR"],
  ["Revisão de PR", "PR review"],
  ["Use quando pedirem para revisar um pull request.", "Use when asked to review a pull request."],
  ["Leia o diff inteiro.", "Read the whole diff."],
  ["Rode os testes.", "Run the tests."],
  ["Relatório semanal", "Weekly report"],
  ["Monta o resumo da semana.", "Puts together the week's summary."],
  ["Decisões, entregas e pendências.", "Decisions, deliveries and what is pending."],
  ["Atendimento", "Support"],
  ["Tom e respostas padrão do suporte.", "The support team's tone and standard answers."],
  ["Seja breve e cordial.", "Be brief and kind."],
  ["Seja cordial.", "Be kind."],
  ["Código, erros e deploys", "Code, bugs and deploys"],
  ["Claude da Acme", "Acme's Claude"],
];

/** `text` with the seeded Portuguese phrases in English. */
const english = (text: string) => WORDS.reduce((s, [pt, en]) => s.replaceAll(pt, en), text);

function inEnglish(state: FakeState): FakeState {
  for (const channel of state.channels) channel.topic = english(channel.topic);
  for (const message of state.messages) message.body = english(message.body);
  for (const agent of state.agents) agent.instructions = `Instructions for ${agent.name}.`;
  for (const run of state.runs) run.what = english(run.what);
  for (const credential of state.credentials) credential.label = english(credential.label);
  return state;
}

const REPORT = `# Checkout incident

The \`TypeError\` on \`/api/checkout\` started at 18:04, right after the last deploy.

## What happened

- 142 events since yesterday
- Only empty carts are affected
- **38 customers** tried to pay in that time

## Next steps

1. Fix the cart check
2. Add a test

\`\`\`ts
if (!cart.items.length) return empty();
\`\`\`
`;

/** The Drive's seeded files, in English. The diagram is left out: see `filesScreen`. */
const FILES: Record<string, { title: string; content?: ArtifactContent }> = {
  "Relatório de incidente: checkout": {
    title: "Incident report: checkout",
    content: { kind: "document", markdown: REPORT },
  },
  "Pedidos mais comuns nos reviews": {
    title: "Most asked for in reviews",
    content: {
      kind: "table",
      columns: ["Request", "Mentions", "Average rating"],
      rows: [
        ["Offline mode", "31", "2.6"],
        ["Export to PDF", "18", "3.1"],
        ["Dark theme", "12", "4.0"],
        ["Sign in with Google", "9", "3.8"],
      ],
    },
  },
  "Corrige o checkout com carrinho vazio": { title: "Fix checkout with an empty cart" },
  "Painel de erros da semana": {
    title: "This week's errors",
    content: {
      kind: "html",
      html: '<!doctype html><html><body style="font-family:sans-serif;padding:16px"><h1>This week\'s errors</h1><p>142 events, 3 open issues</p></body></html>',
    },
  },
};

const WIKI: { title: string; folder: string; tags: string[]; body: string }[] = [
  {
    title: "Glossary",
    folder: "",
    tags: ["reference"],
    body: "# Glossary\n\n**PR**: pull request.\n\n**Routine**: a scheduled task.",
  },
  {
    title: "Deploy",
    folder: "Processes",
    tags: ["process", "eng"],
    body: "# Deploy\n\nMonday to Thursday only. Back to [[Onboarding]].",
  },
  {
    title: "Onboarding",
    folder: "Processes",
    tags: ["process", "people"],
    body: "# Onboarding\n\nThe first week's steps. Words in the [[Glossary]]; how to ship in [[Deploy]] and the [[Holiday plan]].\n\n## Access\n\nAsk an admin.\n\n## First task\n\nA small issue.",
  },
  {
    title: "Overview",
    folder: "",
    tags: ["start"],
    body: "# Overview\n\nHow Acme works. Start with [[Onboarding]] and see the [[Glossary]].\n\n> [!tip] Tip\n\n## Teams\n\n- [x] Product\n- [ ] Support",
  },
];

/** The fake server's seeded skills, files and wiki (Portuguese, outside `FakeState`) in English. */
async function englishFakes(api: ApiClient) {
  for (const skill of await api.skills.list(ORG_ID)) {
    const { body } = await api.skills.get(ORG_ID, skill.id);
    await api.skills.update(ORG_ID, skill.id, {
      name: english(skill.name),
      description: english(skill.description),
      body: english(body),
    } as SkillPatch);
  }
  const get = api.skills.get.bind(api.skills);
  api.skills.get = async (orgId, id): Promise<SkillDetail> => {
    const skill = await get(orgId, id);
    return {
      ...skill,
      uses: skill.uses?.map((u) => ({ ...u, excerpt: u.excerpt && english(u.excerpt) })),
      changes: skill.changes?.map((c) => ({ ...c, before: english(c.before), after: english(c.after) })),
    };
  };

  for (const file of await api.artifacts.list(ORG_ID)) {
    const fix = FILES[file.title];
    if (fix?.content)
      await api.artifacts.update(ORG_ID, file.id, { ...fix, content: fix.content, baseVersion: file.version });
    else if (fix) await api.artifacts.rename(ORG_ID, file.id, fix.title);
    else if (file.kind === "diagram") {
      await api.artifacts.remove(ORG_ID, file.id);
      await api.artifacts.purge(ORG_ID, file.id);
    }
  }

  for (const page of await api.wiki.tree(ORG_ID)) await api.wiki.remove(ORG_ID, page.slug);
  await api.wiki.purge(
    ORG_ID,
    (await api.wiki.trash(ORG_ID)).map((p) => p.id),
  );
  for (const page of WIKI) await api.wiki.create(ORG_ID, page);
}

/** What an earlier story left in this browser that changes how a page looks (some keys end in a user and org). */
const VIEW_KEYS = [
  STORAGE_KEYS.driveView,
  STORAGE_KEYS.sidebarCollapsed,
  STORAGE_KEYS.sidebarSections,
  STORAGE_KEYS.sidebarWidth,
  STORAGE_KEYS.liveTalkWidth,
  STORAGE_KEYS.membersColumn,
  STORAGE_KEYS.dmSidebar,
];

function forgetViews() {
  for (const key of Object.keys(localStorage))
    if (VIEW_KEYS.some((view) => key === view || key.startsWith(`${view}.`))) localStorage.removeItem(key);
}

const frame = () => new Promise((done) => requestAnimationFrame(done));
/** Ten minutes in: past any fresh page's clock, so stopping it there only moves it forward. */
const STILL_AT = 600_000;

/**
 * `screen` on the fake workspace in English, in a browser with no view picked yet, with the Code page's beta notice
 * already seen, and the page held still once the story's play ended: animations finished, `performance.now` stopped
 * and the skies drawn again at that instant.
 *
 * Mermaid is never drawn: it asks whether its frame runs apart from the page by busy-waiting on `Date.now`, which the
 * catalog's fixed clock never moves, so the page would hang. The diagram file is taken out of the Drive for that.
 */
export function filesScreen(path: string, options: Options = {}): StoryObj {
  const { state, prepare } = options;
  const story = screen(path, {
    ...options,
    state: (seeded) =>
      inEnglish(typeof state === "function" ? (state(seeded) ?? seeded) : Object.assign(seeded, state)),
    prepare: async (api) => {
      forgetViews();
      localStorage.setItem("code:betaSeen", "1");
      setMermaidRenderer(async () => {
        throw new Error("Mermaid is not drawn in the catalog");
      }, false);
      await englishFakes(api);
      await prepare?.(api);
    },
    play: async (context) => {
      await options.play?.(context);
      const ending = document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
      await Promise.all(ending.map((a) => a.finished.catch(() => undefined)));
      const still = Math.max(performance.now(), STILL_AT);
      performance.now = () => still;
      redrawSkies();
      await frame();
      await frame();
    },
  });
  return {
    ...story,
    beforeEach: () => () => {
      delete (performance as { now?: unknown }).now;
      setMermaidRenderer(null);
    },
  };
}

/** A message in #eng, sent at `at`. */
export const inEng = (id: string, author: FakeState["messages"][number]["author"], body: string, at: string) =>
  ({
    id,
    channelId: ENG_ID,
    threadId: null,
    author,
    body,
    mentionedAgentIds: [],
    agentRunId: null,
    createdAt: at,
  }) as FakeState["messages"][number];
