import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { type AgentRunRequest, answerShape, type Bundle, type PackageFile, readPackage } from "@agenteschat/ato";
import { ApiError, createAgentRun, type ExtensionAgentRun } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { AgentRunDialog } from "@/components/extensions/AgentRunDialog";
import {
  ADA_ID,
  createFakeApi,
  type FakeState,
  fakeExtensionsOf,
  LODI_ID,
  meWithRole,
  ORG_ID,
  seedDm,
  seedState,
  withRightHand,
} from "./fake-api";
import type { FakeSocket } from "./fake-socket";
import { renderApp, renderPage, screen, settle } from "./render";

/**
 * An agent working in place on an extension's screen, on the web (ADR 0275): the dialog the screen's button opens,
 * with the agent's face and its steps while it works, its answer to edit (the record's value now beside each value it
 * proposes), and Apply as the person's own write. Nothing is written until then, and closing it stops the work. The
 * package is the example support desk with the agent's two buttons on a ticket, read as the server reads it.
 */

afterEach(() => cleanup());

const SUPPORT = join(import.meta.dir, "../../../examples/extensions/support");
const click = (el: Element) => act(async () => fireEvent.click(el));
const type = (el: Element, value: string) => act(async () => fireEvent.change(el, { target: { value } }));
const calls = (state: FakeState, method: string) => state.calls.filter((c) => c.method === method).map((c) => c.args);

const decode = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

/** The package's words for the two buttons, in its two languages. */
const WORDS: Record<string, Record<string, string>> = {
  en: {
    "ticket.useDraft": "Put in the reply",
    "ticket.triage": "Ask an agent for a priority",
    "ticket.triageText": 'Read the support ticket "{subject}" and suggest its priority.',
    "ticket.useTriage": "Use this priority",
    "ticket.triaged": "Priority set",
  },
  "pt-BR": {
    "ticket.useDraft": "Colocar na resposta",
    "ticket.triage": "Pedir a prioridade a um agente",
    "ticket.triageText": 'Leia o chamado "{subject}" e sugira a prioridade.',
    "ticket.useTriage": "Usar esta prioridade",
    "ticket.triaged": "Prioridade definida",
  },
};

type Node = Record<string, unknown>;

/**
 * The ticket's view with an agent's draft put in the reply box (bound to the view's state) and its suggested priority
 * written to the ticket: the same request the menu's "ask" made, now worked in place.
 */
function withAgentRuns(view: Node): Node {
  const root = view.root as Node;
  const menu = (root.actions as Node[]).find((a) => a.type === "Menu") as Node;
  const items = menu.items as Node[];
  const at = items.findIndex((i) => (i.label as Node).t === "ticket.draft");
  const draft = {
    label: { t: "ticket.draft" },
    icon: "sparkle",
    on: {
      press: {
        "agent.run": { t: "ticket.draftText", subject: "=data.ticket.subject" },
        table: "tickets",
        id: "=params.id",
        returns: "messages.body",
        apply: { set: { reply: "=answer" } },
        applyLabel: { t: "ticket.useDraft" },
      },
    },
  };
  const triage = {
    label: { t: "ticket.triage" },
    icon: "sparkle",
    on: {
      press: {
        "agent.run": { t: "ticket.triageText", subject: "=data.ticket.subject" },
        table: "tickets",
        id: "=params.id",
        returns: { priority: "tickets.priority" },
        apply: [
          { "data.update": "tickets", id: "=params.id", values: { priority: "=answer.priority" } },
          { toast: { t: "ticket.triaged" }, tone: "success" },
        ],
        applyLabel: { t: "ticket.useTriage" },
      },
    },
  };
  items.splice(at, 1, draft, triage);
  // The reply box holds the view's state, so an applied draft lands in it.
  const bind = (n: unknown) => {
    if (!n || typeof n !== "object") return;
    const o = n as Node;
    if (o.type === "Composer") o.bind = "reply";
    for (const v of Object.values(o)) bind(v);
  };
  bind(root);
  return { ...view, state: { reply: "" } };
}

/** The example support package, with the agent's buttons on a ticket. */
function support(): Bundle {
  const files: PackageFile[] = [];
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder).sort()) {
      const full = join(folder, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      const path = relative(SUPPORT, full).split("\\").join("/");
      let bytes: Uint8Array = new Uint8Array(readFileSync(full));
      if (path === "views/ticket.json") bytes = encode(withAgentRuns(decode(bytes)));
      const locale = /^locales\/(en|pt-BR)\.json$/.exec(path)?.[1];
      if (locale) bytes = encode({ ...decode(bytes), ...WORDS[locale] });
      files.push({ path, bytes });
    }
  };
  walk(SUPPORT);
  const read = readPackage(files);
  if (!read.ok) throw new Error(`the support package should read: ${JSON.stringify(read.issues)}`);
  return read.bundle;
}

const AT = "2026-12-01T10:00:00.000Z";
const TICKET = {
  id: "t1",
  subject: "Não consigo entrar desde segunda",
  customer: "Marta",
  status: "open",
  priority: "normal",
  createdAt: AT,
  updatedAt: AT,
  createdBy: "user:u-joao",
  updatedBy: "user:u-joao",
};
const TICKET_AT = `/org/${ORG_ID}/extensions/ext-1/ticket?p=${encodeURIComponent(JSON.stringify({ id: "t1" }))}`;
const DRAFT = "Pedir um rascunho a um agente";
/** The suggested value's control, named by its field and as the suggestion (a hidden word after the label). */
const SUGGESTED_PRIORITY = /^Prioridade\s*,\s*Sugerido$/;
const TRIAGE = "Pedir a prioridade a um agente";

/** The support desk installed with one open ticket; `readers`: the agents that read it, at Read. */
function supportApi(readers: string[] = [ADA_ID]) {
  const state = seedState();
  const api = createFakeApi(state);
  const ext = fakeExtensionsOf.get(api);
  if (!ext) throw new Error("no extensions fake");
  const installed = ext.add(support());
  ext.records.get(installed.id)?.set("tickets", [{ ...TICKET }]);
  ext.records.get(installed.id)?.set("messages", []);
  if (readers.length > 0) ext.levels.set(installed.id, new Map(readers.map((id) => [id, "read" as const])));
  return { state, api, ext };
}

/** The menu `trigger` opens, from the keyboard. */
async function openMenuOf(trigger: HTMLElement) {
  trigger.focus();
  await act(async () => {
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.keyUp(trigger, { key: "Enter" });
  });
  await act(() => new Promise((r) => setTimeout(r, 0)));
  return screen().getByRole("menu");
}

/** Presses one of the ticket's menu items: an agent asked to work in place. */
async function press(item: string) {
  const header = document.querySelector(".ac-pagehead") as HTMLElement;
  const menu = await openMenuOf(within(header).getByRole("button", { name: "Mais" }));
  await click(within(menu).getByRole("menuitem", { name: item }));
  await settle(10);
}

const runDialog = () => document.querySelector(".ext-run-dialog") as HTMLElement | null;
/** The agent's face before the title: how it looks now (at work, waiting, at rest). */
const face = () => runDialog()?.querySelector(".ac-dialog__lead .ac-avatar")?.getAttribute("data-state") ?? null;
const dialogTitle = () => runDialog()?.querySelector(".ac-dialog__title")?.textContent ?? null;
/** The agent's steps as shown: each one's words and whether it is under way, done or didn't work. */
const steps = () =>
  [...(runDialog()?.querySelectorAll(".ext-run__step") ?? [])].map((s) => [
    s.textContent,
    s.getAttribute("data-state"),
  ]);
const buttons = () =>
  [...(runDialog()?.querySelectorAll(".ac-dialog__foot button") ?? [])].map((b) => b.textContent?.trim() ?? "");

/** The app's realtime socket, where the server's events arrive. */
const realtime = (sockets: { sockets: FakeSocket[] }) => {
  const ws = sockets.sockets.find((s) => s.url.includes("/api/ws"));
  if (!ws) throw new Error("no realtime socket");
  return ws;
};

/** An event of a screen run's room, as the engine publishes it (its run's, in the background). */
const roomEvent = (run: Pick<ExtensionAgentRun, "roomId" | "runId" | "agentId">, event: Node) => ({
  type: "event",
  channelId: run.roomId,
  event: { channelId: run.roomId, threadId: null, agentId: run.agentId, runId: run.runId, ...event },
});

/** The server says the request changed, on the person's own topic. */
const changed = (run: Pick<ExtensionAgentRun, "id" | "extensionId" | "status">) => ({
  type: "event",
  scope: "user",
  event: { type: "extension.agent_run", id: run.id, extensionId: run.extensionId, status: run.status },
});

describe("an agent working in place on a screen", () => {
  test("a draft: the face at work and its steps, then its answer to edit, put in the reply box only when used", async () => {
    const { api, state, ext } = supportApi();
    const app = await renderApp(TICKET_AT, { api });
    await settle(10);
    // The page under the dialog is hidden from the accessibility tree while it is open: its box is taken first.
    const reply = screen().getByRole("textbox", { name: "Escreva uma resposta" }) as HTMLTextAreaElement;
    await press(DRAFT);
    expect(dialogTitle()).toBe("Ada está trabalhando nisso");
    expect(calls(state, "extensions.startAgentRun")).toEqual([
      [
        "ext-1",
        {
          agentId: ADA_ID,
          request:
            'Leia o chamado "Não consigo entrar desde segunda" e as mensagens dele, e escreva um rascunho da resposta que devo enviar.',
          returns: "messages.body",
          record: { table: "tickets", id: "t1" },
        },
      ],
    ]);
    // The request on one line under the title, whole on "Ver pedido".
    const sub = runDialog()?.querySelector(".ac-dialog__sub") as HTMLElement;
    expect(sub.textContent).toContain("Leia o chamado");
    await click(within(sub).getByRole("button", { name: "Ver pedido" }));
    expect(runDialog()?.querySelector(".ext-run__request")?.textContent).toContain("escreva um rascunho");
    expect(within(sub).getByRole("button", { name: "Ocultar pedido" }).getAttribute("aria-expanded")).toBe("true");
    // At work: the face wears its working sign, and Stop is the only button.
    expect(face()).toBe("thinking");
    expect(buttons()).toEqual(["Parar"]);

    // Its steps come live from its room, in plain words: what it looks through, by the table's own name in the
    // person's language. No tool, table or operation names, not its words before the call, no marks.
    const [run] = ext.agentRuns;
    if (!run) throw new Error("no run");
    const ws = realtime(app.sockets);
    const tool = (name: string | null, id: string, end: Node = {}) =>
      roomEvent(run, {
        type: "agent.tool",
        tool: name,
        ...(name ? { connector: "Suporte" } : {}),
        toolUseId: id,
        ...end,
      });
    await act(async () => {
      ws.push(roomEvent(run, { type: "agent.run", status: "running", background: true }));
      ws.push(tool("sup_tickets_find", "tu1", { said: "Olhando os chamados com sup_tickets_find" }));
    });
    await settle(4);
    expect(steps()).toEqual([["Buscando em Chamados…", "running"]]);
    const shown = runDialog()?.textContent ?? "";
    for (const inside of ["sup_", "tickets", "find", "Olhando", "Suporte"]) expect(shown).not.toContain(inside);
    expect(runDialog()?.querySelector(".ext-run .ac-tools, .ext-run__steps svg")).toBeNull();
    // Done, the next table, then something a screen's work can't do (the gateway refused it). Its answer is no step.
    await act(async () => {
      ws.push(tool(null, "tu1"));
      ws.push(tool("sup_messages_find", "tu2"));
      ws.push(tool(null, "tu2"));
      ws.push(tool("sup_tickets_update", "tu3"));
      ws.push(tool(null, "tu3", { failed: true, refusal: "policy", why: "This run only reads." }));
      ws.push(tool("answer_screen", "tu4"));
    });
    await settle(4);
    expect(steps()).toEqual([
      ["Buscou em Chamados", "done"],
      ["Buscou em Mensagens", "done"],
      ["Tentou algo que não pode fazer aqui", "failed"],
    ]);
    expect(runDialog()?.textContent ?? "").not.toContain("This run only reads.");

    // Answered: the draft to edit, named by the title, with the screen's own words on Apply.
    const answer = "Oi Marta, obrigado pelo print. Já liberamos seu acesso.";
    await act(async () => ws.push(changed(ext.endRun(run.id, { status: "answered", answer }))));
    await settle(10);
    expect(dialogTitle()).toBe("Resposta de Ada");
    expect(face()).toBe("idle");
    // The answer has the room: the steps fold into one line that opens them, and closes them again.
    expect(steps()).toEqual([]);
    const fold = within(runDialog() as HTMLElement).getByRole("button", { name: "3 passos" });
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    await click(fold);
    expect(steps().map(([text]) => text)).toEqual([
      "Buscou em Chamados",
      "Buscou em Mensagens",
      "Tentou algo que não pode fazer aqui",
    ]);
    const hide = within(runDialog() as HTMLElement).getByRole("button", { name: "Ocultar passos" });
    expect(hide.getAttribute("aria-expanded")).toBe("true");
    await click(hide);
    expect(steps()).toEqual([]);
    const box = within(runDialog() as HTMLElement).getByRole("textbox", { name: "Resposta de Ada" });
    expect((box as HTMLTextAreaElement).value).toBe(answer);
    expect(buttons()).toEqual(["Continuar na conversa", "Tentar de novo", "Colocar na resposta"]);
    // Nothing is written, and nothing in the reply box, until the person uses it.
    expect(reply.value).toBe("");
    await type(box, "Oi Marta, já liberamos seu acesso.");
    await click(within(runDialog() as HTMLElement).getByRole("button", { name: "Colocar na resposta" }));
    await settle(8);
    expect(runDialog()).toBeNull();
    expect(reply.value).toBe("Oi Marta, já liberamos seu acesso.");
    expect(calls(state, "extensions.write")).toEqual([]);
    expect(calls(state, "extensions.stopAgentRun")).toEqual([]);
  });

  test("values: the record's now beside the suggestion; applied as the person's write, a refusal keeps the answer", async () => {
    const { api, state, ext } = supportApi();
    const app = await renderApp(TICKET_AT, { api });
    await settle(10);
    await press(TRIAGE);
    const [run] = ext.agentRuns;
    if (!run) throw new Error("no run");
    const ended = ext.endRun(run.id, {
      status: "answered",
      answer: { priority: "high" },
      why: "Ela escreveu duas vezes e não consegue trabalhar",
      current: { priority: "normal" },
    });
    await act(async () => realtime(app.sockets).push(changed(ended)));
    await settle(10);
    const d = runDialog() as HTMLElement;
    expect(dialogTitle()).toBe("Resposta de Ada");
    // Now → suggested: the ticket's priority as the screen shows it, then the agent's in the field's own control.
    const pair = d.querySelector(".ext-run__pair") as HTMLElement;
    expect(pair.querySelector(".ext-run__now")?.textContent).toBe("Agora: Normal");
    const pick = within(d).getByRole("combobox", { name: SUGGESTED_PRIORITY });
    expect(pick.textContent).toContain("Alta");
    expect(d.textContent).toContain("Por quê: Ela escreveu duas vezes e não consegue trabalhar");

    // The first save is refused: the answer stays, with why, and nothing closes.
    const extensions = api.extensions as { write: typeof api.extensions.write };
    const write = extensions.write;
    let refuse = true;
    extensions.write = async (...args) => {
      if (refuse) {
        refuse = false;
        throw new ApiError(403, "extension.op_not_allowed", "Not allowed");
      }
      return write(...args);
    };
    await click(within(d).getByRole("button", { name: "Usar esta prioridade" }));
    await settle(8);
    expect(dialogTitle()).toBe("Resposta de Ada");
    expect(within(d).getByRole("alert").textContent).toBe("Não deu para salvar. Sua resposta continua aqui.");
    expect(within(d).getByRole("combobox", { name: SUGGESTED_PRIORITY }).textContent).toContain("Alta");

    // Again: the person's own write, with the screen's toast after it.
    await click(within(d).getByRole("button", { name: "Usar esta prioridade" }));
    await settle(10);
    expect(runDialog()).toBeNull();
    expect(calls(state, "extensions.write").at(-1)?.[1]).toMatchObject({
      table: "tickets",
      op: "update",
      id: "t1",
      values: { priority: "high" },
    });
    expect(ext.records.get("ext-1")?.get("tickets")?.[0]?.priority).toBe("high");
    expect(document.querySelector(".ac-toasts")?.textContent).toContain("Prioridade definida");
  });

  test("closing it while the agent works stops the work; so do another view and leaving the screen", async () => {
    const { api, state, ext } = supportApi();
    const app = await renderApp(TICKET_AT, { api });
    await settle(10);
    const stopped = () => calls(state, "extensions.stopAgentRun").map(([id]) => id);
    const ids = () => ext.agentRuns.map((r) => r.id);
    await press(DRAFT);
    expect(dialogTitle()).toBe("Ada está trabalhando nisso");
    // The ×: nobody would see the answer, so the work stops.
    await click(within(runDialog() as HTMLElement).getByRole("button", { name: "Fechar" }));
    await settle(6);
    expect(runDialog()).toBeNull();
    expect(stopped()).toEqual(ids());

    // Another view of the same extension (Back, a link): the screen that asked is gone, and so is its dialog.
    await press(DRAFT);
    expect(ext.agentRuns).toHaveLength(2);
    await act(async () => app.router.history.push(`/org/${ORG_ID}/extensions/ext-1/inbox`));
    await settle(10);
    expect(runDialog()).toBeNull();
    expect(stopped()).toEqual(ids());

    // Leaving the extension for another page of the app.
    await act(async () => app.router.history.push(TICKET_AT));
    await settle(10);
    await press(DRAFT);
    expect(ext.agentRuns).toHaveLength(3);
    await act(async () => app.router.history.push(`/org/${ORG_ID}/settings/extensions`));
    await settle(10);
    expect(stopped()).toEqual(ids());
  });

  test("nobody reads it yet: why, Give access, and once saved the same request starts", async () => {
    const { api, state } = supportApi([]);
    withRightHand(state);
    await renderApp(TICKET_AT, { api });
    await settle(10);
    await press(DRAFT);
    expect(dialogTitle()).toBe("Nenhum agente tem acesso a Suporte ainda");
    expect(runDialog()?.querySelector(".ac-dialog__desc")?.textContent).toBe(
      "Dê acesso a um agente para ele trabalhar aqui.",
    );
    expect(buttons()).toEqual(["Fechar", "Dar acesso"]);
    expect(calls(state, "extensions.startAgentRun")).toEqual([]);

    await click(within(runDialog() as HTMLElement).getByRole("button", { name: "Dar acesso" }));
    await settle(8);
    const access = screen().getByRole("dialog", { name: "Agentes que usam Suporte" });
    expect(within(access).getByRole("combobox", { name: "O que Lodi pode fazer" }).textContent).toContain("Ler");
    await click(within(access).getByRole("button", { name: "Salvar" }));
    await settle(10);
    expect(calls(state, "extensions.setAgentLevel")).toEqual([[LODI_ID, "ext-1", "read"]]);
    expect(calls(state, "extensions.startAgentRun")[0]?.[1]).toMatchObject({ agentId: LODI_ID });
    expect(dialogTitle()).toBe("Lodi está trabalhando nisso");
  });

  test("someone who can't give access reads why, with Close only", async () => {
    const { api, state } = supportApi([]);
    withRightHand(state);
    meWithRole(state, ["talk_to_agents"]);
    await renderApp(TICKET_AT, { api });
    await settle(10);
    await press(DRAFT);
    expect(dialogTitle()).toBe("Nenhum agente tem acesso a Suporte ainda");
    expect(buttons()).toEqual(["Fechar"]);
  });

  test("Continue goes on in the agent's DM, with the words the person changed in its field", async () => {
    const { api, state, ext } = supportApi();
    const app = await renderApp(TICKET_AT, { api });
    await settle(10);
    await press(DRAFT);
    const [run] = ext.agentRuns;
    if (!run) throw new Error("no run");
    const ended = ext.endRun(run.id, { status: "answered", answer: "Oi Marta, pode tentar de novo?" });
    await act(async () => realtime(app.sockets).push(changed(ended)));
    await settle(10);
    const box = within(runDialog() as HTMLElement).getByRole("textbox", { name: "Resposta de Ada" });
    await type(box, "Oi Marta, pode tentar de novo agora?");
    await click(within(runDialog() as HTMLElement).getByRole("button", { name: "Continuar na conversa" }));
    await settle(10);
    expect(calls(state, "extensions.continueAgentRun")).toEqual([[run.id]]);
    expect(app.router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${ADA_ID}`);
    const field = screen().getByRole("combobox", { name: /Mensagem para/ }) as HTMLTextAreaElement;
    expect(field.value).toBe("Oi Marta, pode tentar de novo agora?");
  });

  test("in the DM, the line it went on from names the extension as the app does, not as the package was sent", async () => {
    const { api, state } = supportApi();
    const channelId = seedDm(state, { type: "agent", id: ADA_ID });
    state.messages.push({
      id: "m-screen-run",
      channelId,
      threadId: null,
      author: { type: "agent", id: ADA_ID },
      body: "Oi Marta, pode tentar de novo?",
      mentionedAgentIds: [],
      agentRunId: null,
      meta: {
        notice: {
          kind: "screen_run",
          text: "In Support, João asked you to work on it in place. They're continuing here.",
          from: "Support",
          refs: { extensionId: "ext-1", ledgerId: "ar-1", request: "Escreva um rascunho da resposta" },
        },
      },
      createdAt: new Date().toISOString(),
    });
    await renderApp(`/org/${ORG_ID}/dm/agent/${ADA_ID}`, { api });
    await settle(10);
    expect(screen().getByText("De Suporte: Escreva um rascunho da resposta")).toBeTruthy();
    expect(screen().queryByText(/De Support:/)).toBeNull();
  });

  test("each way it ends says so: refused, waiting for its computer, the agent's own words, stopped", async () => {
    const { api, state, ext } = supportApi();
    const start = ext.startRun;
    // Refused before anything starts: one line, and Close.
    ext.startRun = () => {
      throw new ApiError(409, "extension.agent_run.busy", "Too many open", { max: 2 });
    };
    let app = await renderApp(TICKET_AT, { api });
    await settle(10);
    await press(DRAFT);
    expect(dialogTitle()).toBe("Você já tem dois agentes trabalhando aqui. Espere um terminar.");
    expect(buttons()).toEqual(["Fechar"]);
    cleanup();

    ext.startRun = start;
    app = await renderApp(TICKET_AT, { api });
    await settle(10);
    await press(DRAFT);
    // The refused one left nothing behind.
    const [run] = ext.agentRuns;
    if (!run) throw new Error("no run");
    const ws = realtime(app.sockets);
    // In line for its computer.
    await act(async () => ws.push(roomEvent(run, { type: "agent.run", status: "running", computer: "queued" })));
    await settle(4);
    expect(dialogTitle()).toBe("Esperando o computador de Ada…");
    expect(face()).toBe("waiting");
    expect(buttons()).toEqual(["Parar"]);
    // It couldn't, and said why: its words, Try again, and Continue to talk it over.
    const failed = ext.endRun(run.id, { status: "failed", code: "agent", failedText: "O chamado não tem mensagens." });
    await act(async () => ws.push(changed(failed)));
    await settle(10);
    expect(dialogTitle()).toBe("Ada não conseguiu:");
    expect(runDialog()?.querySelector(".ext-run__said")?.textContent).toBe("O chamado não tem mensagens.");
    expect(buttons()).toEqual(["Fechar", "Continuar na conversa", "Tentar de novo"]);

    // Try again says what should change, and goes with the earlier request.
    await click(within(runDialog() as HTMLElement).getByRole("button", { name: "Tentar de novo" }));
    const note = within(runDialog() as HTMLElement).getByRole("textbox", { name: "O que deve mudar? (opcional)" });
    await type(note, "Use o histórico da cliente");
    await act(async () => fireEvent.submit(note.closest("form") as HTMLFormElement));
    await settle(10);
    expect(calls(state, "extensions.startAgentRun").at(-1)?.[1]).toMatchObject({
      previous: { id: run.id, note: "Use o histórico da cliente" },
    });
    expect(dialogTitle()).toBe("Ada está trabalhando nisso");

    // Stopped by the person: nothing was changed.
    await click(within(runDialog() as HTMLElement).getByRole("button", { name: "Parar" }));
    await settle(10);
    expect(dialogTitle()).toBe("Parado. Nada foi alterado.");
    expect(buttons()).toEqual(["Fechar", "Tentar de novo"]);
  });

  test("the reply box bound to the screen: typing isn't replaced by its echo, a draft replaces it, a send clears it", async () => {
    const { api, state, ext } = supportApi();
    const app = await renderApp(TICKET_AT, { api });
    await settle(10);
    const reply = screen().getByRole("textbox", { name: "Escreva uma resposta" }) as HTMLTextAreaElement;
    await type(reply, "Oi");
    await type(reply, "Oi Mar");
    await settle(4);
    expect(reply.value).toBe("Oi Mar");

    await press(DRAFT);
    const [run] = ext.agentRuns;
    if (!run) throw new Error("no run");
    await act(async () =>
      realtime(app.sockets).push(changed(ext.endRun(run.id, { status: "answered", answer: "Oi Marta, tudo certo?" }))),
    );
    await settle(10);
    await click(within(runDialog() as HTMLElement).getByRole("button", { name: "Colocar na resposta" }));
    await settle(8);
    expect(reply.value).toBe("Oi Marta, tudo certo?");

    await act(async () => fireEvent.keyDown(reply, { key: "Enter" }));
    await settle(10);
    expect(reply.value).toBe("");
    // Sent as the box's own send: the message, then the ticket's status as the screen moves it on.
    expect(calls(state, "extensions.write").map(([, w]) => w)).toMatchObject([
      { op: "insert", table: "messages", values: { ticket: "t1", body: "Oi Marta, tudo certo?", direction: "out" } },
      { op: "update", table: "tickets", values: { status: "pending" } },
    ]);
  });
});

describe("the dialog's answer", () => {
  /** A request the dialog draws as a screen would hand it: a text answer, applied or not, allowed or not. */
  function textRequest(over: Partial<AgentRunRequest> = {}): AgentRunRequest {
    const shape = answerShape("text", {});
    if (!shape) throw new Error("no shape");
    return {
      text: "Resuma este chamado",
      agent: null,
      record: null,
      item: null,
      tables: { tickets: "Chamados", messages: "Mensagens" },
      returns: "text",
      shape,
      fields: [
        {
          key: "value",
          type: "text",
          label: "",
          placeholder: null,
          multiline: true,
          required: false,
          options: null,
          currency: null,
          min: null,
          max: null,
        },
      ],
      display: (_key, value) => ({ kind: "text", text: String(value ?? ""), multiline: true }),
      applyLabel: null,
      apply: null,
      mayApply: false,
      ...over,
    };
  }

  /** The dialog over an already answered request, for a person who may or may not make the screen's change. */
  async function answeredDialog(request: AgentRunRequest) {
    const { api, ext } = supportApi();
    const start = ext.startRun;
    ext.startRun = (extensionId, input) => ({
      ...start(extensionId, input),
      status: "answered",
      answer: "A cliente não consegue entrar desde segunda.",
    });
    const handle = createAgentRun(
      { api: api.extensions, connection: null, orgId: ORG_ID, extensionId: "ext-1" },
      request,
      { agentId: ADA_ID },
    );
    const copied: string[] = [];
    await renderPage(
      <AgentRunDialog
        handle={handle}
        request={request}
        extension={{ name: "Suporte", agentLevels: ["read", "write"] }}
        onClose={() => handle.dispose()}
        onApplied={() => undefined}
        onContinued={() => undefined}
        onGrant={() => undefined}
        onCopy={(text) => copied.push(text)}
      />,
      { api, org: true },
    );
    await settle(6);
    return { handle, copied };
  }

  test("a text the screen doesn't take: Copy hands it over as the person left it", async () => {
    const { copied } = await answeredDialog(textRequest());
    expect(dialogTitle()).toBe("Resposta de Ada");
    expect(buttons()).toEqual(["Continuar na conversa", "Tentar de novo", "Copiar"]);
    const copy = within(runDialog() as HTMLElement).getByRole("button", { name: "Copiar" });
    expect(copy.classList.contains("ac-btn--primary")).toBe(true);
    await type(within(runDialog() as HTMLElement).getByRole("textbox", { name: "Resposta de Ada" }), "Resumo curto.");
    await click(copy);
    expect(copied).toEqual(["Resumo curto."]);
  });

  test("a change the person can't make here: Apply is there but off, the reason under it, Copy offered", async () => {
    await answeredDialog(textRequest({ apply: async () => ({ ok: true }), mayApply: false }));
    const apply = within(runDialog() as HTMLElement).getByRole("button", { name: "Usar" }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    expect(runDialog()?.textContent).toContain("Você não pode fazer essa alteração aqui.");
    expect(buttons()).toContain("Copiar");
  });
});
