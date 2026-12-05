import { describe, expect, test } from "bun:test";
import type { ViewParams } from "../src/expr";
import { type AgentRunRequest, AtoController } from "../src/runtime";
import { button, example, findAll, menuItem, top, withNames } from "./examples";
import { type MemoryHost, memoryHost, settle } from "./helpers";

/**
 * The examples' agent buttons (ADR 0275): each asks an agent to work in place on the record on screen, with an answer
 * typed by the package's own fields, and writes only what the person applies, as their own writes. A button whose
 * words promise a conversation still opens one (`ask`).
 */

interface Scene {
  c: AtoController;
  m: MemoryHost;
  /** What the app was handed for each dialog, in order. */
  requests: AgentRunRequest[];
  /** Closes the i-th dialog: true when the person applied. */
  dialogs: ((applied: boolean) => void)[];
  /** The conversations a button opened (`ask`). */
  asked: { agent: string | null; text: string }[];
  /** Formulas that went wrong while drawing or asking. */
  errors: string[];
  request(): AgentRunRequest;
}

async function open(
  name: string,
  entry: { view: string; params: ViewParams },
  seed: Record<string, Record<string, unknown>[]>,
  locale = "en",
): Promise<Scene> {
  const m = memoryHost(seed);
  const requests: AgentRunRequest[] = [];
  const dialogs: ((applied: boolean) => void)[] = [];
  const asked: { agent: string | null; text: string }[] = [];
  const errors: string[] = [];
  const host = {
    ...withNames(m, { u1: "Ana" }, locale),
    onFormulaError: (error: unknown, source: string) => errors.push(`${source}: ${String(error)}`),
    agentRun: (request: AgentRunRequest) => {
      requests.push(request);
      return new Promise<boolean>((resolve) => dialogs.push(resolve));
    },
    ask: async (request: { agent: string | null; text: string }) => {
      asked.push(request);
      return true;
    },
  };
  const c = new AtoController(example(name), host, entry);
  await settle();
  const request = () => {
    const r = requests.at(-1);
    if (!r) throw new Error("no dialog opened");
    return r;
  };
  return { c, m, requests, dialogs, asked, errors, request };
}

const press = async (run: () => void) => {
  run();
  await settle();
};

describe("support: a draft for the reply box and a priority, worked on the ticket", () => {
  const TICKET = {
    id: "t1",
    subject: "Checkout fails for every card",
    customer: "Rita Lima",
    status: "open",
    priority: "normal",
    channel: "email",
  };
  const MESSAGE = { id: "m1", ticket: "t1", body: "Nothing goes through since this morning.", direction: "in" };
  const ticket = (values: Record<string, unknown> = {}, locale = "en") =>
    open(
      "support",
      { view: "ticket", params: { id: "t1" } },
      { tickets: [{ ...TICKET, ...values }], messages: [MESSAGE] },
      locale,
    );

  test("the draft lands in the reply box and nothing is written until the person sends it", async () => {
    const s = await ticket();
    await press(() => menuItem(s.c, "Ask an agent for a draft").press());
    const r = s.request();
    expect(r.text).toBe(
      'Read the support ticket "Checkout fails for every card" and its messages, and draft the reply I should send.',
    );
    expect(r.record).toEqual({ table: "tickets", id: "t1" });
    // One value typed like a message: what the reply box sends.
    expect(r.returns).toBe("messages.body");
    expect(r.shape.kind).toBe("value");
    expect(r.applyLabel).toBe("Put in the reply");
    expect(r.mayApply).toBe(true);

    expect(await r.apply?.("Hi Rita, we're on it and will write again within the hour.")).toEqual({ ok: true });
    s.dialogs[0]?.(true);
    await settle();
    const box = () => findAll(top(s.c).root, "Composer")[0];
    expect(box()?.value).toBe("Hi Rita, we're on it and will write again within the hour.");
    // A draft goes nowhere by itself.
    expect(s.m.writes).toEqual([]);

    // The person sends it from the box, as any reply: one message out, the ticket waits on the customer.
    expect(await box()?.submit("Hi Rita, we're on it and will write again within the hour.")).toBe(true);
    await settle();
    expect(s.m.writes.map((w) => [w.op, w.table])).toEqual([
      ["insert", "messages"],
      ["update", "tickets"],
    ]);
    expect(s.m.writes[0]?.values).toEqual({
      ticket: "t1",
      body: "Hi Rita, we're on it and will write again within the hour.",
      direction: "out",
    });
    expect(box()?.value).toBe("");
    expect(s.errors).toEqual([]);
    s.c.dispose();
  });

  test("a priority is one value typed like the ticket's, applied as the person's edit, and not offered once solved", async () => {
    const s = await ticket();
    await press(() => menuItem(s.c, "Ask an agent for a priority").press());
    const r = s.request();
    expect(r.text).toStartWith(
      'Read the support ticket "Checkout fails for every card" and its messages, and suggest its priority:',
    );
    expect(r.returns).toEqual({ priority: "tickets.priority" });
    expect(r.fields.map((f) => [f.key, f.type, f.label])).toEqual([["priority", "choice", "Priority"]]);
    expect(r.fields[0]?.options?.map((o) => o.label)).toEqual(["Low", "Normal", "High"]);
    expect(r.applyLabel).toBe("Use this priority");
    // Asking writes nothing.
    expect(s.m.writes).toEqual([]);

    expect(await r.apply?.({ priority: "high" })).toEqual({ ok: true });
    expect(s.m.writes).toEqual([{ op: "update", table: "tickets", id: "t1", values: { priority: "high" } }]);
    expect(s.m.toasts).toEqual(["Priority set"]);
    expect(s.errors).toEqual([]);
    s.c.dispose();

    const solved = await ticket({ status: "solved" });
    expect(() => menuItem(solved.c, "Ask an agent for a priority")).toThrow();
    // A draft still helps on a solved ticket: the customer may write again.
    expect(menuItem(solved.c, "Ask an agent for a draft").label).toBe("Ask an agent for a draft");
    solved.c.dispose();
  });

  test("closing the dialog without applying leaves the reply box and the ticket as they were", async () => {
    const s = await ticket();
    await press(() => menuItem(s.c, "Ask an agent for a draft").press());
    s.dialogs[0]?.(false);
    await settle();
    expect(findAll(top(s.c).root, "Composer")[0]?.value).toBe("");
    await press(() => menuItem(s.c, "Ask an agent for a priority").press());
    s.dialogs[1]?.(false);
    await settle();
    expect(s.m.writes).toEqual([]);
    expect(s.m.toasts).toEqual([]);
    s.c.dispose();
  });

  test("in Portuguese, the request and the button's words are the package's", async () => {
    const s = await ticket({}, "pt-BR");
    await press(() => menuItem(s.c, "Pedir um rascunho a um agente").press());
    expect(s.request().text).toBe(
      'Leia o chamado "Checkout fails for every card" e as mensagens dele, e escreva um rascunho da resposta que devo enviar.',
    );
    expect(s.request().applyLabel).toBe("Colocar na resposta");
    s.dialogs[0]?.(false);
    await settle();
    await press(() => menuItem(s.c, "Pedir a prioridade a um agente").press());
    expect(s.request().applyLabel).toBe("Usar esta prioridade");
    expect(s.request().fields[0]?.options?.map((o) => o.label)).toEqual(["Baixa", "Normal", "Alta"]);
    s.c.dispose();
  });
});

describe("hiring: every agent button works in place, and the person saves what it answers", () => {
  const JOB = { id: "j1", title: "Backend engineer", status: "open", openings: 1 };
  const CANDIDATE = { id: "c1", name: "Lena Ortiz", job: "j1", stage: "applied", email: "lena@example.com" };
  const candidate = (seed: Record<string, Record<string, unknown>[]> = {}, locale = "en") =>
    open(
      "hiring",
      { view: "candidate", params: { id: "c1" } },
      { jobs: [JOB], candidates: [CANDIDATE], ...seed },
      locale,
    );
  const SCREEN =
    "Screen Lena Ortiz for the Backend engineer job: read their record, the job and the notes. Write a few lines on who they are, and a screening note with strengths, concerns, questions for the interview and the stage you suggest.";

  test("screening asks the same from the menu and the empty summary, and saves the summary and a screening note", async () => {
    const s = await candidate();
    await press(() => menuItem(s.c, "Ask an agent to screen").press());
    s.dialogs[0]?.(false);
    await settle();
    await press(() => button(s.c, "Ask an agent to screen").press());
    const [fromMenu, fromSummary] = s.requests;
    expect(fromMenu?.text).toBe(SCREEN);
    expect(fromSummary?.text).toBe(SCREEN);
    expect(fromSummary?.record).toEqual({ table: "candidates", id: "c1" });
    // Two named values typed by the package: the candidate's summary and a note's body, with their limits.
    expect(fromSummary?.fields.map((f) => [f.key, f.type, f.max])).toEqual([
      ["summary", "text", 1000],
      ["screeningNote", "text", 3000],
    ]);
    expect(fromSummary?.applyLabel).toBe("Save summary and note");

    const note = "Strengths: five years on payments. Ask about on-call. Suggested stage: screening.";
    expect(await s.request().apply?.({ summary: "Payments engineer, five years.", screeningNote: note })).toEqual({
      ok: true,
    });
    expect(s.m.writes).toEqual([
      { op: "update", table: "candidates", id: "c1", values: { summary: "Payments engineer, five years." } },
      { op: "insert", table: "notes", values: { candidate: "c1", body: note, kind: "screening" } },
    ]);
    expect(s.errors).toEqual([]);
    s.c.dispose();
  });

  test("a screening with no note saves the summary alone", async () => {
    const s = await candidate();
    await press(() => menuItem(s.c, "Ask an agent to screen").press());
    expect(await s.request().apply?.({ summary: "Payments engineer, five years.", screeningNote: null })).toEqual({
      ok: true,
    });
    expect(s.m.writes).toEqual([
      { op: "update", table: "candidates", id: "c1", values: { summary: "Payments engineer, five years." } },
    ]);
    s.c.dispose();
  });

  test("the feedback summed up is saved as a feedback note on the candidate", async () => {
    const s = await candidate({
      candidates: [{ ...CANDIDATE, stage: "interview" }],
      interviews: [
        {
          id: "i1",
          candidate: "c1",
          candidateName: "Lena Ortiz",
          when: "2026-11-20T15:00:00.000Z",
          kind: "technical",
          result: "advance",
          feedback: "Strong on systems design.",
        },
      ],
    });
    await press(() => menuItem(s.c, "Ask an agent to sum up the feedback").press());
    const r = s.request();
    expect(r.text).toBe(
      "Sum up the interview feedback for Lena Ortiz for the Backend engineer job: what each interviewer saw, where they agree and where they don't.",
    );
    expect(r.returns).toBe("notes.body");
    expect(r.applyLabel).toBe("Save as a note");
    expect(await r.apply?.("Both interviewers saw strong systems work.")).toEqual({ ok: true });
    expect(s.m.writes).toEqual([
      {
        op: "insert",
        table: "notes",
        values: { candidate: "c1", body: "Both interviewers saw strong systems work.", kind: "feedback" },
      },
    ]);
    expect(s.errors).toEqual([]);
    s.c.dispose();
  });

  test("questions for an interview are saved as a note on its candidate", async () => {
    const s = await open(
      "hiring",
      { view: "interview", params: { id: "i1", candidate: "c1" } },
      {
        jobs: [JOB],
        candidates: [{ ...CANDIDATE, stage: "screening" }],
        interviews: [
          {
            id: "i1",
            candidate: "c1",
            candidateName: "Lena Ortiz",
            when: "2030-01-10T14:00:00.000Z",
            kind: "technical",
            result: "pending",
          },
        ],
      },
    );
    await press(() => menuItem(s.c, "Ask an agent to prepare questions").press());
    const r = s.request();
    expect(r.text).toStartWith("Prepare questions for the technical interview with Lena Ortiz on ");
    expect(r.text).toEndWith(", based on the job and the notes so far.");
    expect(r.record).toEqual({ table: "interviews", id: "i1" });
    expect(r.applyLabel).toBe("Save as a note");
    expect(await r.apply?.("1. Walk me through a system you scaled.")).toEqual({ ok: true });
    expect(s.m.writes).toEqual([
      {
        op: "insert",
        table: "notes",
        values: { candidate: "c1", body: "1. Walk me through a system you scaled.", kind: "note" },
      },
    ]);
    expect(s.errors).toEqual([]);
    s.c.dispose();
  });

  test("who to talk to first is an answer to read: free text, nothing to apply, nothing written", async () => {
    const s = await open("hiring", { view: "job", params: { id: "j1" } }, { jobs: [JOB], candidates: [CANDIDATE] });
    await press(() => menuItem(s.c, "Ask an agent who to talk to first").press());
    const r = s.request();
    expect(r.text).toBe(
      "Look at the candidates for the Backend engineer job in Hiring and tell me who to talk to first, and why.",
    );
    expect(r.record).toEqual({ table: "jobs", id: "j1" });
    expect(r.returns).toBe("text");
    expect(r.shape.kind).toBe("text");
    expect(r.apply).toBeNull();
    s.dialogs[0]?.(false);
    await settle();
    expect(s.m.writes).toEqual([]);
    s.c.dispose();
  });

  test("in Portuguese, the request and the button's words are the package's", async () => {
    const s = await candidate({}, "pt-BR");
    await press(() => menuItem(s.c, "Pedir triagem a um agente").press());
    expect(s.request().text).toBe(
      "Faça a triagem de Lena Ortiz para a vaga Backend engineer: leia o cadastro, a vaga e as anotações. Escreva algumas linhas sobre quem é a pessoa e uma anotação de triagem com pontos fortes, pontos de atenção, perguntas para a entrevista e a etapa que você sugere.",
    );
    expect(s.request().applyLabel).toBe("Salvar resumo e anotação");
    s.c.dispose();
  });
});

describe("crm: the next step worked in place, a conversation where the words promise one", () => {
  const DEAL = { id: "d1", company: "Initech", title: "Platform licenses", value: 48000, stage: "proposal" };
  const deal = (values: Record<string, unknown> = {}, locale = "en") =>
    open("crm", { view: "deal", params: { id: "d1" } }, { deals: [{ ...DEAL, ...values }] }, locale);

  test("the next step and when it could close, applied as the person's edit of the deal", async () => {
    const s = await deal();
    await press(() => menuItem(s.c, "Suggest the next step").press());
    const r = s.request();
    expect(r.text).toBe(
      "Look at the Initech deal and its contacts and suggest the next step, and when it could close.",
    );
    expect(r.record).toEqual({ table: "deals", id: "d1" });
    expect(r.fields.map((f) => [f.key, f.type, f.max ?? null])).toEqual([
      ["nextStep", "text", 200],
      ["closeDate", "date", null],
    ]);
    expect(r.applyLabel).toBe("Use this step");
    expect(await r.apply?.({ nextStep: "Send the proposal by Friday", closeDate: "2026-12-19" })).toEqual({ ok: true });
    expect(s.m.writes).toEqual([
      {
        op: "update",
        table: "deals",
        id: "d1",
        values: { nextStep: "Send the proposal by Friday", closeDate: "2026-12-19" },
      },
    ]);
    expect(s.errors).toEqual([]);
    s.c.dispose();
  });

  test("a won or lost deal has no next step to suggest; talking about one still opens a conversation", async () => {
    for (const stage of ["won", "lost"]) {
      const s = await deal({ stage });
      expect(() => menuItem(s.c, "Suggest the next step")).toThrow();
      await press(() => menuItem(s.c, "Talk to an agent about it").press());
      expect(s.asked).toEqual([{ agent: null, text: "Let's talk about the Initech deal in the CRM." }]);
      expect(s.requests).toEqual([]);
      s.c.dispose();
    }
  });

  test("in Portuguese, both buttons speak the package's words", async () => {
    const s = await deal({}, "pt-BR");
    await press(() => menuItem(s.c, "Sugerir o próximo passo").press());
    expect(s.request().text).toBe(
      "Olhe o negócio da Initech e os contatos dele e sugira o próximo passo e quando ele pode fechar.",
    );
    expect(s.request().applyLabel).toBe("Usar este passo");
    s.dialogs[0]?.(false);
    await settle();
    await press(() => menuItem(s.c, "Conversar com um agente sobre ele").press());
    expect(s.asked).toEqual([{ agent: null, text: "Vamos conversar sobre o negócio da Initech no CRM." }]);
    s.c.dispose();
  });
});
