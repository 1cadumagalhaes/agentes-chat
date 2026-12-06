import type { ApiClient } from "@agenteschat/client";
import type { StoryObj } from "@storybook/react-vite";
import { screen as appScreen } from "../app";

/** The fake workspace's seeded Portuguese, as English: whole strings, or whole lines of a multi-line one. */
const ENGLISH: Record<string, string> = {
  // Tasks
  "Organizar o roadmap do trimestre": "Plan the quarter's roadmap",
  "Resumo semanal de erros do Sentry no #eng": "Weekly Sentry error summary in #eng",
  "Login devolve 401 depois do deploy das 9h": "Login returns 401 after the 9 AM deploy",
  "Timeout no agendamento em horários de pico": "Booking times out at peak hours",
  "Revisar textos do onboarding": "Review the onboarding copy",
  "Confirmação do agendamento por WhatsApp": "Booking confirmation over WhatsApp",
  "Tabela de concorrentes atualizada": "Update the competitor table",
  "31 reviews da semana pedem confirmação por WhatsApp; 12 citam faltas de pacientes. Enviar uma mensagem 24 h antes da consulta com botões para confirmar ou remarcar.":
    "31 reviews this week ask for a WhatsApp confirmation; 12 mention missed appointments. Send a message 24 h before the appointment with buttons to confirm or reschedule.",
  "Mensagem enviada 24 h antes da consulta, no fuso da clínica":
    "Message sent 24 h before the appointment, in the clinic's time zone",
  "Botões “Confirmar” e “Remarcar”; a resposta atualiza a agenda":
    "“Confirm” and “Reschedule” buttons; the answer updates the calendar",
  "Paciente sem WhatsApp recebe SMS": "Patients without WhatsApp get a text message",
  "Relatório semanal de faltas no Drive": "Weekly missed-appointments report in Drive",
  "Responde em 2 s no pico": "Answers within 2 s at peak",
  "Teste de carga": "Load test",
  produto: "product",
  agendamento: "booking",
  pesquisa: "research",
  "Os números estão na tabela de reviews. Prioridade alta para o trimestre.":
    "The numbers are in the reviews table. High priority for the quarter.",
  // Routines
  "Resumo da semana": "Weekly summary",
  "Resuma o que aconteceu na semana: decisões, issues fechadas e o que ficou pendente.":
    "Sum up the week: decisions, closed issues and what is still open.",
  "Erros do Sentry do dia": "Today's Sentry errors",
  "Revisar PR aberto": "Review new pull requests",
  "Relatório mensal de reviews": "Monthly reviews report",
  "Resumo postado no canal": "Summary posted in the channel",
  "Abriu 1 issue": "Opened 1 issue",
  "Revisou o PR #42": "Reviewed PR #42",
  "Relatório no Drive": "Report in Drive",
  // Calendar
  "Daily de produto": "Product standup",
  "Pauta preparada no canal.": "Agenda posted in the channel.",
  "Revisão de design": "Design review",
  "Retro da sprint": "Sprint retro",
  "Revisão do roadmap": "Roadmap review",
  "livre para todos": "everyone is free",
  // Agent improvements
  "O João corrigiu a Ada três vezes pelo mesmo motivo.": "João corrected Ada three times for the same reason.",
  "#eng · 13 out": "#eng · Oct 13",
  "João: “quebra esse PR em dois”": "João: “split this PR in two”",
  "Manter PRs pequenos e pedir revisão do João em pagamentos": "Keep PRs small and ask João to review payments",
  "Registrar que deploy só acontece de segunda a quinta": "Note that deploys happen Monday to Thursday only",
  "Programa em branches, nunca direto na main.": "Works on branches, never straight on main.",
  "Abre PRs pequenos, com teste para cada correção.": "Opens small PRs, with a test for each fix.",
  "Pede ajuda ao João quando a mudança tocar em pagamentos.": "Asks João for help when a change touches payments.",
  "Abre PRs de até 300 linhas; se passar disso, divide em PRs menores.":
    "Opens PRs of up to 300 lines; anything bigger is split into smaller PRs.",
  "Antes de abrir PR que toque em pagamentos, pede revisão do João no canal.":
    "Before opening a PR that touches payments, asks João for a review in the channel.",
  "Tom: direto e gentil.": "Tone: direct and kind.",
  "Deploy em produção só de segunda a quinta, depois das 18h.":
    "Production deploys only Monday to Thursday, after 6 PM.",
  // Messages and what search finds
  "@ada o login está devolvendo 401 desde o deploy das 9h. Consegue olhar?":
    "@ada login has returned 401 since the 9 AM deploy. Can you take a look?",
  "Achei a causa: o refresh compara `expires_at` em segundos com milissegundos.":
    "Found it: the refresh compares `expires_at` in seconds against milliseconds.",
  "Deploy em produção só depois das 18h, de segunda a quinta.":
    "Production deploys only after 6 PM, Monday to Thursday.",
  Decisão: "Decision",
};

const translated = (value: unknown): unknown => {
  if (typeof value === "string")
    return value.includes("\n")
      ? value
          .split("\n")
          .map((line) => ENGLISH[line] ?? line)
          .join("\n")
      : (ENGLISH[value] ?? value);
  if (Array.isArray(value)) return value.map(translated);
  if (value && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, translated(v)]));
  return value;
};

const plain = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;

/** Every answer of the fake server, read in English: its seed is written in Portuguese. */
function inEnglish(part: Record<string, unknown>, seen = new Set<object>()) {
  if (seen.has(part)) return;
  seen.add(part);
  for (const [key, value] of Object.entries(part)) {
    if (plain(value)) inEnglish(value, seen);
    else if (typeof value === "function")
      part[key] = (...args: unknown[]) => {
        const out = value.apply(part, args);
        return out instanceof Promise ? out.then(translated) : out;
      };
  }
}

type Options = NonNullable<Parameters<typeof appScreen>[1]>;

/** `screen` from the harness, with the fake workspace's words in English. */
export const screen = (path: string, options: Options = {}): StoryObj =>
  appScreen(path, {
    ...options,
    prepare: async (api: ApiClient) => {
      inEnglish(api as unknown as Record<string, unknown>);
      await options.prepare?.(api);
    },
  });
