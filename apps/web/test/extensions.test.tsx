import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { type Bundle, type PackageFile, readPackage } from "@agenteschat/ato";
import { threadTime } from "@agenteschat/client/lib/extensions";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { withScheme } from "@/components/extensions/AtoView";
import {
  ADA_ID,
  createFakeApi,
  type FakeState,
  fakeExtensionsOf,
  LODI_ID,
  meWithRole,
  ORG_ID,
  seedState,
  withRightHand,
} from "./fake-api";
import { renderApp, screen, settle } from "./render";

/**
 * Extensions on the web (ADR 0275): a `.agentes` package installed after the person sees what it may do, an update
 * that asks only for what's new, turning one off and removing it, its pages at addresses of their own, and the agents
 * that use its tools. The packages are the example CRM, hiring and support desk, read as the server reads them.
 */

afterEach(() => cleanup());

const EXAMPLES = join(import.meta.dir, "../../../examples/extensions");
const click = (el: Element) => act(async () => fireEvent.click(el));
const type = (el: Element, value: string) => act(async () => fireEvent.change(el, { target: { value } }));
const dialog = () => screen().getAllByRole("dialog").at(-1) as HTMLElement;
const toasts = () => document.querySelector(".ac-toasts")?.textContent ?? "";
const calls = (state: FakeState, method: string) => state.calls.filter((c) => c.method === method).map((c) => c.args);

const decode = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

/**
 * An example package, read as the server reads it. `newer` makes the next version of it, whose agents may also delete
 * in one of its tables: an update that asks for one thing more.
 */
function example(
  name: "courses" | "crm" | "hiring" | "support",
  newer?: { version: string; agentsDelete?: string },
): Bundle {
  const dir = join(EXAMPLES, name);
  const files: PackageFile[] = [];
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder).sort()) {
      const full = join(folder, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      const path = relative(dir, full).split("\\").join("/");
      let bytes: Uint8Array = new Uint8Array(readFileSync(full));
      if (newer && path === "extension.json") bytes = encode({ ...decode(bytes), version: newer.version });
      if (newer?.agentsDelete && path === "data/schema.json") {
        const schema = decode(bytes) as { tables: Record<string, { agents?: Record<string, boolean> }> };
        const table = schema.tables[newer.agentsDelete];
        if (table) table.agents = { ...table.agents, delete: true };
        bytes = encode(schema);
      }
      files.push({ path, bytes });
    }
  };
  walk(dir);
  const read = readPackage(files);
  if (!read.ok) throw new Error(`the ${name} example should read`);
  return read.bundle;
}

function extensionsApi() {
  const state = seedState();
  const api = createFakeApi(state);
  const ext = fakeExtensionsOf.get(api);
  if (!ext) throw new Error("no extensions fake");
  return { state, api, ext };
}

const openSettings = async (api: ReturnType<typeof createFakeApi>) => {
  await renderApp(`/org/${ORG_ID}/settings/extensions`, { api });
  await settle(8);
};

/** Picks `file` with the dialog's file button (the hidden input behind it). */
const pickFile = (d: HTMLElement, file: File) =>
  act(async () => fireEvent.change(within(d).getByLabelText("Escolher arquivo"), { target: { files: [file] } }));

/** An installed extension's menu in Settings › Extensões: what it holds, or the item picked. */
function openMenu(name: string) {
  return openMenuOf(screen().getByRole("button", { name: `Ações de ${name}` }));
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
async function fromMenu(name: string, item: string) {
  await click(within(await openMenu(name)).getByRole("menuitem", { name: item }));
  await settle(6);
}

/** A dropdown's option, once its list is open (the dialog hands focus back first). */
async function pickOption(d: HTMLElement, select: string, option: string) {
  await act(() => new Promise((r) => setTimeout(r, 30)));
  const trigger = within(d).getByRole("combobox", { name: select });
  trigger.focus();
  await act(async () => fireEvent.keyDown(trigger, { key: "Enter" }));
  for (let i = 0; i < 50; i++) {
    const row = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) =>
      o.textContent?.startsWith(option),
    );
    if (row) return click(row);
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  throw new Error(`no option "${option}" in "${select}"`);
}

describe("Settings › Extensões", () => {
  test("a .agentes file: what it is and may do before anything is stored, then installed and in the sidebar", async () => {
    const { api, state, ext } = extensionsApi();
    await openSettings(api);
    expect(screen().getByText("Telas e ferramentas novas para o time")).toBeTruthy();
    await click(screen().getByRole("button", { name: "Instalar extensão" }));
    expect(screen().getByRole("dialog", { name: "Instalar extensão" })).toBeTruthy();
    const next = () => within(dialog()).getByRole("button", { name: "Continuar" }) as HTMLButtonElement;
    expect(next().disabled).toBe(true);

    const preview = ext.previewOf(example("crm"));
    ext.nextPreview = preview;
    await pickFile(dialog(), new File(["pk"], "crm.agentes"));
    expect(dialog().textContent).toContain("crm.agentes");
    await click(next());
    await settle(6);
    // The file goes as it is, for the server to read: nothing in it runs here.
    expect(calls(state, "extensions.preview")[0]?.[0]).toEqual({ file: btoa("pk") });

    // Before anything is stored: who publishes it, that nobody signed it, its pages, its records, what agents may do.
    const review = screen().getByRole("dialog", { name: "Instalar CRM?" });
    const text = review.textContent ?? "";
    expect(text).toContain("Acme · versão 1.0.0 · licença MIT");
    expect(text).toContain("Não dá para confirmar quem fez este pacote.");
    expect(text).toContain("Funil, Contatos e Visão geral");
    expect(text).toContain("Guarda negócios e contatos neste workspace.");
    expect(text).toContain("Só os agentes que você escolher, na página de cada um.");
    expect(text).toContain("Sempre pede aprovação");
    // Every list in it names the tables in the schema's order, as the records line does: Negócios, then Contatos.
    const tablesIn = (title: string) => {
      const parts = [...review.querySelectorAll(".ext-review__part")];
      const found = parts.find((x) => x.querySelector(".ext-review__title")?.textContent === title);
      return [...(found?.querySelectorAll(".ext-review__what") ?? [])].map((x) => x.textContent);
    };
    expect(tablesIn("Nas telas, as pessoas podem")).toEqual(["Negócios", "Contatos"]);
    expect(tablesIn("Sempre pede aprovação")).toEqual(["Negócios", "Contatos"]);
    expect(calls(state, "extensions.install")).toHaveLength(0);

    await click(within(review).getByRole("button", { name: "Instalar" }));
    await settle(8);
    // What the person saw is what gets installed: the same file, and a yes to exactly what was shown.
    expect(calls(state, "extensions.install")[0]?.[0]).toMatchObject({
      source: { file: btoa("pk") },
      sha256: preview.sha256,
      accept: preview.changes,
    });
    expect(preview.changes).toContain("table:deals");
    expect(toasts()).toContain("Extensão CRM instalada");
    expect(screen().getByRole("button", { name: "Escolher agentes" })).toBeTruthy();
    const row = document.querySelector(".ext-install") as HTMLElement;
    expect(row.textContent).toContain("Acme · versão 1.0.0 · Sem assinatura");
    const hrefs = screen()
      .getAllByRole("link", { name: "CRM" })
      .map((a) => a.getAttribute("href"));
    expect(hrefs).toContain(`/org/${ORG_ID}/extensions/ext-1`);
  });

  test("a package that comes with its own content says what it brings, read only, apart from what it keeps", async () => {
    const { api, ext } = extensionsApi();
    await openSettings(api);
    await click(screen().getByRole("button", { name: "Instalar extensão" }));
    ext.nextPreview = ext.previewOf(example("courses"));
    await pickFile(dialog(), new File(["pk"], "courses.agentes"));
    await click(within(dialog()).getByRole("button", { name: "Continuar" }));
    await settle(6);
    const text = screen().getByRole("dialog", { name: "Instalar Cursos?" }).textContent ?? "";
    // Its courses and lessons come with it, counted by their names; the workspace keeps only progress.
    expect(text).toContain("Vem com 3 cursos e 9 aulas. Só para leitura: ninguém no workspace pode mudar isso.");
    expect(text).toContain("Guarda progresso neste workspace.");
  });

  test("refused in plain words: a file too big, an address that isn't https, a file that isn't a package", async () => {
    const { api, state } = extensionsApi();
    await openSettings(api);
    await click(screen().getByRole("button", { name: "Instalar extensão" }));
    await pickFile(dialog(), new File([new Uint8Array(5 * 1024 * 1024 + 1)], "grande.agentes"));
    await click(within(dialog()).getByRole("button", { name: "Continuar" }));
    await settle(4);
    expect(within(dialog()).getByRole("alert").textContent).toBe("O pacote passa de 5 MB.");

    await act(async () => fireEvent.mouseDown(within(dialog()).getByRole("tab", { name: "Endereço" }), { button: 0 }));
    await type(within(dialog()).getByLabelText("Endereço do pacote"), "http://acme.example/crm.agentes");
    await click(within(dialog()).getByRole("button", { name: "Continuar" }));
    await settle(4);
    expect(within(dialog()).getByRole("alert").textContent).toBe("Use um endereço que comece com https://.");
    expect(calls(state, "extensions.preview")).toHaveLength(0);

    // The server reads it and says no (the fake's next preview is none).
    await type(within(dialog()).getByLabelText("Endereço do pacote"), "https://acme.example/crm.agentes");
    await click(within(dialog()).getByRole("button", { name: "Continuar" }));
    await settle(6);
    expect(calls(state, "extensions.preview")[0]?.[0]).toEqual({ url: "https://acme.example/crm.agentes" });
    expect(within(dialog()).getByRole("alert").textContent).toBe(
      "Este arquivo não é um pacote de extensão (.agentes).",
    );
  });

  test("an update asks only for what's new; another extension's package can't update this one", async () => {
    const { api, state, ext } = extensionsApi();
    ext.add(example("crm"));
    await openSettings(api);
    await fromMenu("CRM", "Atualizar");
    expect(screen().getByRole("dialog", { name: "Atualizar CRM" })).toBeTruthy();

    const preview = ext.previewOf(example("crm", { version: "1.1.0", agentsDelete: "contacts" }));
    expect(preview.changes).toEqual(["agents.delete:contacts"]);
    ext.nextPreview = preview;
    await pickFile(dialog(), new File(["v2"], "crm-1.1.0.agentes"));
    await click(within(dialog()).getByRole("button", { name: "Continuar" }));
    await settle(6);
    const review = screen().getByRole("dialog", { name: "Atualizar CRM?" });
    expect(review.textContent).toContain("Acme · versão 1.0.0 → 1.1.0 · licença MIT");
    expect(review.textContent).toContain("O que esta versão pede e a instalada não fazia");
    expect(review.textContent).toContain("Os agentes que você escolher poderão excluir Contatos");
    await click(within(review).getByRole("button", { name: "Atualizar para 1.1.0" }));
    await settle(8);
    expect(calls(state, "extensions.install")[0]?.[0]).toMatchObject({ accept: ["agents.delete:contacts"] });
    expect(toasts()).toContain("Extensão CRM atualizada para 1.1.0");
    // Updated in place: the same install, its records kept.
    expect(ext.installs.map((i) => [i.id, i.version])).toEqual([["ext-1", "1.1.0"]]);
    expect((document.querySelector(".ext-install") as HTMLElement).textContent).toContain("versão 1.1.0");

    // From the CRM's Update, the support desk's package is refused before anyone reads it as the CRM's.
    await fromMenu("CRM", "Atualizar");
    ext.nextPreview = ext.previewOf(example("support"));
    await pickFile(dialog(), new File(["other"], "support.agentes"));
    await click(within(dialog()).getByRole("button", { name: "Continuar" }));
    await settle(6);
    expect(within(dialog()).getByRole("alert").textContent).toBe("Este pacote não é uma versão de CRM.");
    // Nothing to agree to: the reason and Close.
    expect(within(dialog()).queryByRole("button", { name: "Instalar" })).toBeNull();
    expect(dialog().textContent).not.toContain("Tudo o que ela pode fazer");
    // The footer's Close (the corner's is named the same).
    await click(within(dialog()).getAllByRole("button", { name: "Fechar" }).at(-1) as HTMLElement);
    await settle(2);
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    // The same version again is a fact, not an error: no arrow from it to itself, and nothing to press but Close.
    await fromMenu("CRM", "Atualizar");
    ext.nextPreview = ext.previewOf(example("crm", { version: "1.1.0" }), {
      blocked: { code: "extension.already_installed", message: "This version is already installed" },
    });
    await pickFile(dialog(), new File(["v2"], "crm-1.1.0.agentes"));
    await click(within(dialog()).getByRole("button", { name: "Continuar" }));
    await settle(6);
    // Its title says so, with no warning under it.
    expect(screen().getByRole("dialog", { name: "CRM já está nesta versão" })).toBeTruthy();
    expect(within(dialog()).queryByRole("alert")).toBeNull();
    expect(dialog().textContent).toContain("Acme · versão 1.1.0 · licença MIT");
    expect(within(dialog()).queryByRole("button", { name: "Atualizar para 1.1.0" })).toBeNull();
    expect(within(dialog()).getAllByRole("button", { name: "Fechar" })).toHaveLength(2);
  });

  test("turned off, its screens rest and its records stay; removing it asks first", async () => {
    const { api, state, ext } = extensionsApi();
    ext.add(example("crm"));
    await openSettings(api);
    const menu = await openMenu("CRM");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((m) => m.textContent),
    ).toEqual(["Escolher agentes", "Atualizar", "Desligar", "Remover"]);
    await click(within(menu).getByRole("menuitem", { name: "Desligar" }));
    await settle(6);
    expect(calls(state, "extensions.setStatus")).toEqual([["ext-1", "disabled"]]);
    expect(toasts()).toContain("Extensão CRM desligada. Os registros dela continuam guardados.");
    const row = document.querySelector(".ext-install") as HTMLElement;
    expect(row.textContent).toContain("Desligada");
    // Off: no page to open, nothing to give agents.
    expect(within(row).queryByRole("link", { name: "CRM" })).toBeNull();
    expect(screen().queryAllByRole("link", { name: "CRM" })).toHaveLength(0);
    const off = await openMenu("CRM");
    expect(
      within(off)
        .getAllByRole("menuitem")
        .map((m) => m.textContent),
    ).toEqual(["Atualizar", "Ligar", "Remover"]);

    await click(within(off).getByRole("menuitem", { name: "Remover" }));
    await settle(6);
    const remove = screen().getByRole("dialog", { name: "Remover CRM?" });
    expect(remove.textContent).toContain("Para pausar e manter tudo, desligue em vez de remover.");
    await click(within(remove).getByRole("button", { name: "Remover" }));
    await settle(8);
    expect(calls(state, "extensions.remove")).toEqual([["ext-1"]]);
    expect(toasts()).toContain("Extensão CRM removida");
    expect(screen().getByText("Telas e ferramentas novas para o time")).toBeTruthy();
  });
});

describe("an extension's pages", () => {
  const withDeal = () => {
    const setup = extensionsApi();
    const crm = setup.ext.add(example("crm"));
    const at = "2026-12-01T10:00:00.000Z";
    setup.ext.records.get(crm.id)?.set("deals", [
      {
        id: "d1",
        company: "Initech",
        value: 30000,
        stage: "lead",
        createdAt: at,
        updatedAt: at,
        createdBy: "user:me",
        updatedBy: "user:me",
      },
    ]);
    return setup;
  };

  test("the first page by default, the others as tabs; a view a screen opens keeps its params in the address", async () => {
    const { api } = withDeal();
    const { router } = await renderApp(`/org/${ORG_ID}/extensions/ext-1`, { api });
    await settle(10);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/extensions/ext-1/pipeline`);
    const tabs = screen().getByRole("navigation", { name: "CRM" });
    expect(
      within(tabs)
        .getAllByRole("link")
        .map((a) => [a.textContent, a.getAttribute("aria-current")]),
    ).toEqual([
      ["Funil", "page"],
      ["Contatos", null],
      ["Visão geral", null],
    ]);
    // On its own pages the header names whose they are; the tab names the page.
    expect(document.querySelector(".ac-pagehead__title")?.textContent).toBe("CRM");
    expect(document.querySelector(".ext-kanban")?.textContent).toContain("Initech");

    cleanup();
    const p = encodeURIComponent(JSON.stringify({ id: "d1" }));
    await renderApp(`/org/${ORG_ID}/extensions/ext-1/deal?p=${p}`, { api });
    await settle(10);
    // Not one of its pages: no tabs, a way back, and the record its address names.
    expect(screen().queryByRole("navigation", { name: "CRM" })).toBeNull();
    expect(screen().getByRole("button", { name: "Voltar" })).toBeTruthy();
    expect(screen().getAllByText("Initech").length).toBeGreaterThan(0);
  });

  test("an address that holds a record instead of naming one opens the view without it", async () => {
    const { api } = withDeal();
    const p = encodeURIComponent(JSON.stringify({ id: { company: "Initech" } }));
    await renderApp(`/org/${ORG_ID}/extensions/ext-1/deal?p=${p}`, { api });
    await settle(10);
    expect(screen().getByRole("button", { name: "Voltar" })).toBeTruthy();
    // The CRM's own words for a deal it can't find.
    expect(screen().getByText("Este negócio não existe mais")).toBeTruthy();
    expect(screen().queryByText("Initech")).toBeNull();
  });

  test("a view it doesn't have, one that's off, one that's gone: each says so, with the way on", async () => {
    const { api, ext } = withDeal();
    await renderApp(`/org/${ORG_ID}/extensions/ext-1/nowhere`, { api });
    await settle(10);
    expect(screen().getByText("Esta tela não existe")).toBeTruthy();
    expect(screen().getByRole("link", { name: "Abrir CRM" }).getAttribute("href")).toBe(
      `/org/${ORG_ID}/extensions/ext-1/pipeline`,
    );

    cleanup();
    ext.installs = ext.installs.map((i) => ({ ...i, status: "disabled" }));
    await renderApp(`/org/${ORG_ID}/extensions/ext-1/pipeline`, { api });
    await settle(10);
    expect(screen().getByText("A extensão CRM está desligada")).toBeTruthy();
    expect(screen().getByRole("link", { name: "Gerenciar extensões" })).toBeTruthy();

    cleanup();
    await renderApp(`/org/${ORG_ID}/extensions/ext-9/pipeline`, { api });
    await settle(10);
    expect(screen().getByText("Esta extensão não está aqui")).toBeTruthy();
  });

  const dealAt = `/org/${ORG_ID}/extensions/ext-1/deal?p=${encodeURIComponent(JSON.stringify({ id: "d1" }))}`;
  /** The deal's "more" menu in the page header, open. */
  const dealMenu = () =>
    openMenuOf(within(document.querySelector(".ac-pagehead") as HTMLElement).getByRole("button", { name: "Mais" }));

  test("deleting a record asks in our words: the item in the sentence, the record's title under it", async () => {
    const { api, state } = withDeal();
    await renderApp(dealAt, { api });
    await settle(10);
    await click(within(await dealMenu()).getByRole("menuitem", { name: "Excluir" }));
    await settle(6);
    const ask = screen().getByRole("dialog", { name: "Excluir negócio?" });
    expect(ask.textContent).toContain("Initech");
    expect(within(ask).getByRole("button", { name: "Excluir" }).classList.contains("ac-btn--danger")).toBe(true);
    await click(within(ask).getByRole("button", { name: "Cancelar" }));
    await settle(6);
    expect(screen().queryByRole("dialog", { name: "Excluir negócio?" })).toBeNull();
    expect(calls(state, "extensions.write")).toHaveLength(0);
  });

  test("asking an agent from a screen: one that reads the extension gets the words in its field", async () => {
    const { api, ext } = withDeal();
    ext.levels.set("ext-1", new Map([[ADA_ID, "read"]]));
    const { router } = await renderApp(dealAt, { api });
    await settle(10);
    await click(within(await dealMenu()).getByRole("menuitem", { name: "Conversar com um agente sobre ele" }));
    await settle(10);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${ADA_ID}`);
    const box = screen().getByRole("combobox", { name: /Mensagem para/ }) as HTMLTextAreaElement;
    expect(box.value).toBe("Vamos conversar sobre o negócio da Initech no CRM.");
  });

  test("suggesting the next step works in place: the agent that reads it is asked over the deal, no conversation", async () => {
    const { api, ext, state } = withDeal();
    ext.levels.set("ext-1", new Map([[ADA_ID, "read"]]));
    const { router } = await renderApp(dealAt, { api });
    await settle(10);
    await click(within(await dealMenu()).getByRole("menuitem", { name: "Sugerir o próximo passo" }));
    await settle(10);
    expect(calls(state, "extensions.startAgentRun")).toEqual([
      [
        "ext-1",
        {
          agentId: ADA_ID,
          request: "Olhe o negócio da Initech e os contatos dele e sugira o próximo passo e quando ele pode fechar.",
          returns: { nextStep: "deals.nextStep", closeDate: "deals.closeDate" },
          record: { table: "deals", id: "d1" },
        },
      ],
    ]);
    expect(document.querySelector(".ext-run-dialog")).not.toBeNull();
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/extensions/ext-1/deal`);
    // Nothing is written until the person applies the answer.
    expect(calls(state, "extensions.write")).toHaveLength(0);
  });

  test("an agent that can't read it yet is said first: give it access, ask anyway or cancel", async () => {
    const { api, state } = withDeal();
    // Nobody reads the CRM yet: the words would go to the workspace's right hand.
    withRightHand(state);
    const { router } = await renderApp(dealAt, { api });
    await settle(10);
    const askLodi = async () => {
      await click(within(await dealMenu()).getByRole("menuitem", { name: "Conversar com um agente sobre ele" }));
      await settle(6);
      return screen().getByRole("dialog", { name: "Lodi ainda não tem acesso a CRM" });
    };
    let d = await askLodi();
    expect(d.textContent).toContain("Sem acesso, o agente não consegue ler os registros.");
    for (const name of ["Cancelar", "Pedir mesmo assim", "Dar acesso"]) {
      expect(within(d).getByRole("button", { name })).toBeTruthy();
    }
    // Who manages the agent gives it access right there; closed without saving, the words go nowhere.
    await click(within(d).getByRole("button", { name: "Dar acesso" }));
    await settle(8);
    expect(screen().getByRole("dialog", { name: "Agentes que usam CRM" })).toBeTruthy();
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/extensions/ext-1/deal`);
    await click(within(dialog()).getByRole("button", { name: "Cancelar" }));
    await settle(6);

    d = await askLodi();
    await click(within(d).getByRole("button", { name: "Pedir mesmo assim" }));
    await settle(10);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${LODI_ID}`);
  });

  test("access given right there: the agent is on the list at Read, and once saved it gets the words", async () => {
    const { api, state } = withDeal();
    withRightHand(state);
    const { router } = await renderApp(dealAt, { api });
    await settle(10);
    await click(within(await dealMenu()).getByRole("menuitem", { name: "Conversar com um agente sobre ele" }));
    await settle(6);
    const ask = screen().getByRole("dialog", { name: "Lodi ainda não tem acesso a CRM" });
    await click(within(ask).getByRole("button", { name: "Dar acesso" }));
    await settle(8);
    const d = screen().getByRole("dialog", { name: "Agentes que usam CRM" });
    expect(within(d).getByRole("combobox", { name: "O que Lodi pode fazer" }).textContent).toContain("Ler");
    await click(within(d).getByRole("button", { name: "Salvar" }));
    await settle(10);
    expect(calls(state, "extensions.setAgentLevel")).toEqual([[LODI_ID, "ext-1", "read"]]);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${LODI_ID}`);
    const box = screen().getByRole("combobox", { name: /Mensagem para/ }) as HTMLTextAreaElement;
    expect(box.value).toBe("Vamos conversar sobre o negócio da Initech no CRM.");
  });

  test("someone who can't give access is offered to ask anyway or cancel, nothing more", async () => {
    const { api, state } = withDeal();
    withRightHand(state);
    meWithRole(state, []);
    await renderApp(dealAt, { api });
    await settle(10);
    await click(within(await dealMenu()).getByRole("menuitem", { name: "Conversar com um agente sobre ele" }));
    await settle(6);
    const d = screen().getByRole("dialog", { name: "Lodi ainda não tem acesso a CRM" });
    expect(within(d).queryByRole("button", { name: "Dar acesso" })).toBeNull();
    const anyway = within(d).getByRole("button", { name: "Pedir mesmo assim" });
    expect(anyway.classList.contains("ac-btn--primary")).toBe(true);
    expect(within(d).getByRole("button", { name: "Cancelar" })).toBeTruthy();
  });
});

describe("a screen that reads an outside service (ADR 0276)", () => {
  const enc = (v: unknown) => new TextEncoder().encode(typeof v === "string" ? v : JSON.stringify(v));
  const TOKEN = {
    get: "paste",
    parts: { token: { label: "Token" } },
    send: [{ header: "Authorization", scheme: "Bearer", value: "{token}" }],
  };
  /** A package with two services: the screen handles one not being connected, and not the other. */
  function servicePackage(): Bundle {
    const read = readPackage(
      Object.entries({
        "extension.json": {
          ato: "2026-12",
          id: "acme.builds",
          version: "1.0.0",
          name: "Builds",
          publisher: { name: "Acme" },
          pages: [{ view: "home", label: "Builds" }],
        },
        "data/schema.json": { ato: "2026-12", tables: {} },
        "connections.json": {
          ato: "2026-12",
          connections: {
            svc: {
              label: "Service",
              host: "api.example.com",
              credentials: { workspace: TOKEN },
              calls: {
                runs: {
                  label: "Runs",
                  path: "/runs",
                  result: { list: "", key: "ref", fields: { ref: "id", name: "name" } },
                },
                rerun: {
                  label: "Run again",
                  method: "POST",
                  path: "/runs/{id}/rerun",
                  params: { id: { type: "text" } },
                },
              },
            },
            other: {
              label: "Other",
              host: "api.example.org",
              credentials: { workspace: TOKEN },
              calls: { me: { label: "Me", path: "/me", result: { fields: { login: "login" } } } },
            },
          },
        },
        "views/home.json": {
          ato: "2026-12",
          data: { runs: { from: "svc.runs" }, me: { from: "other.me" } },
          root: {
            type: "Page",
            title: "Builds",
            actions: [{ type: "Button", label: "Again", on: { press: { call: "svc.rerun", params: { id: "7" } } } }],
            children: [{ type: "Empty", title: "Connect Other first", visible: "=problem('me', 'key_missing')" }],
          },
        },
      }).map(([path, v]) => ({ path, bytes: enc(v) })),
    );
    if (!read.ok) throw new Error(read.issues.map((i) => `${i.path} ${i.message}`).join("\n"));
    return read.bundle;
  }

  test("a failed call is named above the view in our words; the problem it handles shows its own state", async () => {
    const { api, ext, state } = extensionsApi();
    ext.add(servicePackage());
    await renderApp(`/org/${ORG_ID}/extensions/ext-1/home`, { api });
    await settle(12);
    const main = document.querySelector(".ac-pagehead")?.parentElement ?? document.body;
    expect(main.textContent).toContain(
      "Service ainda não está conectado. Quem gerencia credenciais adiciona a chave nas configurações da extensão.",
    );
    expect(main.textContent).toContain("Connect Other first");
    // The state it shows is still the whole page's, under the app's notice: the notice isn't one of the page's parts.
    const drawn = [...document.querySelectorAll<HTMLElement>(".ext-notice, .ac-empty--page, .ext-empty")];
    expect(drawn.map((el) => [el.className.includes("ext-notice") ? "notice" : el.className, el.textContent])).toEqual([
      ["notice", expect.stringContaining("Service ainda não está conectado")],
      [expect.stringContaining("ac-empty--page"), expect.stringContaining("Connect Other first")],
    ]);
    // Nothing of the other service's problem is said twice: the view handles it.
    expect(main.textContent).not.toContain("Other ainda não está conectado");
    // Both reads went in one request.
    expect(calls(state, "extensions.runCalls")).toEqual([
      [
        "ext-1",
        [
          { connection: "svc", call: "runs", params: {} },
          { connection: "other", call: "me", params: {} },
        ],
      ],
    ]);
  });

  test("a sensitive call asks in our words, names the service, and goes only with the yes", async () => {
    const { api, ext, state } = extensionsApi();
    ext.add(servicePackage());
    ext.answerCall = (input) => (input.call === "rerun" ? { ok: true, value: null } : { ok: true, value: [] });
    await renderApp(`/org/${ORG_ID}/extensions/ext-1/home`, { api });
    await settle(12);
    await click(screen().getByRole("button", { name: "Again" }));
    await settle(6);
    const ask = screen().getByRole("dialog", { name: "Run again em Service?" });
    expect(ask.textContent).toContain("Service vai ser chamado para fazer isso agora.");
    expect(calls(state, "extensions.runCalls").some(([, c]) => (c as { call: string }[])[0]?.call === "rerun")).toBe(
      false,
    );
    await click(within(ask).getByRole("button", { name: "Run again" }));
    await settle(6);
    expect(calls(state, "extensions.runCalls").at(-1)).toEqual([
      "ext-1",
      [{ connection: "svc", call: "rerun", params: { id: "7" }, confirmed: true }],
    ]);
  });
});

describe("decisions a screen asks about first", () => {
  test("hiring asks in the package's words; taking a hire back and leaving the process are the red ones", async () => {
    const { api, state, ext } = extensionsApi();
    const hiring = ext.add(example("hiring"));
    const at = "2026-12-01T10:00:00.000Z";
    const meta = { createdAt: at, updatedAt: at, createdBy: "user:me", updatedBy: "user:me" };
    const records = ext.records.get(hiring.id);
    records?.set("jobs", [{ id: "j1", title: "Designer", status: "open", ...meta }]);
    records?.set("candidates", [
      { id: "c1", name: "Bruno Lima", job: "j1", stage: "offer", stageSince: "2026-12-01", ...meta },
    ]);
    const p = encodeURIComponent(JSON.stringify({ id: "c1" }));
    await renderApp(`/org/${ORG_ID}/extensions/${hiring.id}/candidate?p=${p}`, { api });
    await settle(10);
    const head = () => document.querySelector(".ac-pagehead") as HTMLElement;

    await click(within(head()).getByRole("button", { name: "Registrar contratação" }));
    await settle(6);
    const hire = screen().getByRole("dialog", { name: "Registrar a contratação de Bruno Lima?" });
    expect(hire.textContent).toContain("A pessoa vai para Contratado, com a data de hoje.");
    // A step forward: the package's own label, in the plain primary look.
    const yes = within(hire).getByRole("button", { name: "Registrar contratação" });
    expect(yes.classList.contains("ac-btn--danger")).toBe(false);
    await click(yes);
    await settle(10);
    const stages = calls(state, "extensions.write").map((c) => (c[1] as { values?: { stage?: string } }).values?.stage);
    expect(stages).toEqual(["hired"]);

    await click(
      within(await openMenuOf(within(head()).getByRole("button", { name: "Mover" }))).getByRole("menuitem", {
        name: "Mover para Proposta",
      }),
    );
    await settle(6);
    const unhire = screen().getByRole("dialog", { name: "Tirar Bruno Lima de Contratado?" });
    expect(unhire.textContent).toContain("A data da contratação se perde.");
    const back = within(unhire).getByRole("button", { name: "Tirar de Contratado" });
    expect(back.classList.contains("ac-btn--danger")).toBe(true);
    await click(back);
    await settle(10);

    await click(
      within(await openMenuOf(within(head()).getByRole("button", { name: "Mais" }))).getByRole("menuitem", {
        name: "Reprovar",
      }),
    );
    await settle(8);
    const reject = screen().getByRole("dialog", { name: "Reprovar candidato" });
    expect(within(reject).getByRole("button", { name: "Reprovar" }).classList.contains("ac-btn--danger")).toBe(true);
  });
});

describe("the agents that use its tools", () => {
  test("chosen in Settings, one at a time, at the levels its tables allow", async () => {
    const { api, state, ext } = extensionsApi();
    ext.add(example("crm"));
    await openSettings(api);
    await fromMenu("CRM", "Escolher agentes");
    const d = screen().getByRole("dialog", { name: "Agentes que usam CRM" });
    await pickOption(d, "Adicionar agente", "Ada");
    await pickOption(d, "O que Ada pode fazer", "Ler");
    expect(calls(state, "extensions.setAgentLevel")).toHaveLength(0);
    await click(within(d).getByRole("button", { name: "Salvar" }));
    await settle(8);
    expect(calls(state, "extensions.setAgentLevel")).toEqual([[ADA_ID, "ext-1", "read"]]);
    expect(toasts()).toContain("Agentes de CRM salvos");
  });

  test("on the agent's page: a row per extension that gives agents tools, saved as it changes", async () => {
    const { api, state, ext } = extensionsApi();
    ext.add(example("crm"));
    ext.levels.set("ext-1", new Map([[ADA_ID, "read"]]));
    await renderApp(`/org/${ORG_ID}/agents/${ADA_ID}?tab=access`, { api });
    await settle(10);
    const levels = screen().getByRole("radiogroup", { name: "Nível em CRM" });
    const radios = within(levels).getAllByRole("radio");
    expect(radios.map((r) => r.textContent)).toEqual(["Sem acesso", "Ler", "Ler e escrever"]);
    expect(radios.find((r) => r.getAttribute("aria-checked") === "true")?.textContent).toBe("Ler");
    expect(document.body.textContent).toContain("Consulta os registros de CRM.");
    await click(within(levels).getByRole("radio", { name: "Ler e escrever" }));
    await settle(8);
    expect(calls(state, "extensions.setAgentLevel")).toEqual([[ADA_ID, "ext-1", "write"]]);
    expect(toasts()).toContain("Ada: Ler e escrever em CRM");
    expect(document.body.textContent).toContain("Consulta, cria e edita os registros de CRM.");
  });

  test("where a table lets agents delete, the write level says it deletes too", async () => {
    const { api, ext } = extensionsApi();
    ext.add(example("crm", { version: "1.0.0", agentsDelete: "deals" }));
    ext.levels.set("ext-1", new Map([[ADA_ID, "write"]]));
    await renderApp(`/org/${ORG_ID}/agents/${ADA_ID}?tab=access`, { api });
    await settle(10);
    expect(document.body.textContent).toContain("Consulta, cria, edita e exclui os registros de CRM.");
  });
});

describe("a ticket's conversation", () => {
  test("each message: the author's face and name, a word after it in the muted style, the chat's time", async () => {
    const { api, ext } = extensionsApi();
    const support = ext.add(example("support"));
    const at = "2026-12-01T10:00:00.000Z";
    const meta = { createdAt: at, updatedAt: at, createdBy: "user:u-joao", updatedBy: "user:u-joao" };
    const records = ext.records.get(support.id);
    records?.set("tickets", [
      { id: "t1", subject: "Cobrança em dobro", customer: "Carla Mendes", status: "open", ...meta },
    ]);
    records?.set("messages", [
      { id: "m1", ticket: "t1", body: "Fui cobrada duas vezes.", direction: "in", ...meta },
      { id: "m2", ticket: "t1", body: "Conferir o pagamento.", direction: "note", ...meta },
    ]);
    const p = encodeURIComponent(JSON.stringify({ id: "t1" }));
    await renderApp(`/org/${ORG_ID}/extensions/${support.id}/ticket?p=${p}`, { api });
    await settle(10);
    const messages = [...document.querySelectorAll(".ext-msg")];
    // The customer by the name the view gives; the note by who wrote it, from the directory.
    expect(messages.map((m) => m.querySelector(".ext-msg__name")?.textContent)).toEqual(["Carla Mendes", "João"]);
    expect(messages[0]?.querySelector(".ext-msg__tag")).toBeNull();
    expect(messages[1]?.querySelector(".ext-msg__tag")?.textContent).toBe(" · Nota interna");
    const time = messages[0]?.querySelector("time");
    expect(time?.textContent).toBe(threadTime("pt-BR", at));
    expect(time?.getAttribute("datetime")).toBe(at);
  });
});

describe("a screen's text box", () => {
  test("the chat's own box as a field: Enter sends, Shift+Enter is a line, the words stay until the save succeeds", async () => {
    const { api, ext, state } = extensionsApi();
    const support = ext.add(example("support"));
    const at = "2026-12-01T10:00:00.000Z";
    const meta = { createdAt: at, updatedAt: at, createdBy: "user:u-joao", updatedBy: "user:u-joao" };
    const records = ext.records.get(support.id);
    records?.set("tickets", [{ id: "t1", subject: "Cobrança em dobro", customer: "Carla", status: "open", ...meta }]);
    records?.set("messages", []);
    // The save waits until the test lets it go.
    const extensions = api.extensions as { write: typeof api.extensions.write };
    const write = extensions.write;
    let release = () => {};
    const held = new Promise<void>((go) => {
      release = go;
    });
    extensions.write = async (...args) => {
      await held;
      return write(...args);
    };
    const p = encodeURIComponent(JSON.stringify({ id: "t1" }));
    await renderApp(`/org/${ORG_ID}/extensions/${support.id}/ticket?p=${p}`, { api });
    await settle(10);
    const box = screen().getByRole("textbox", { name: "Escreva uma resposta" }) as HTMLTextAreaElement;
    const field = box.closest(".ac-composer") as HTMLElement;
    expect(field.classList.contains("ac-composer--field")).toBe(true);
    // One line to start; send is the box's own key at its end, icon only, named and told by the package's words.
    expect(Number(box.rows)).toBe(1);
    const send = within(field).getByRole("button", { name: "Enviar" }) as HTMLButtonElement;
    expect(send.classList.contains("ac-btn--icon")).toBe(true);
    expect(send.getAttribute("title")).toBe("Enviar ↵");
    expect(send.disabled).toBe(true);
    await type(box, "Já estornamos a segunda cobrança.");
    expect(send.disabled).toBe(false);
    await act(async () => fireEvent.keyDown(box, { key: "Enter", shiftKey: true }));
    expect(calls(state, "extensions.write")).toHaveLength(0);
    await act(async () => fireEvent.keyDown(box, { key: "Enter" }));
    await settle(2);
    // Saving: the key shows it working and the words stay where they were.
    expect(box.value).toBe("Já estornamos a segunda cobrança.");
    expect(send.getAttribute("aria-busy")).toBe("true");
    await act(async () => release());
    await settle(10);
    expect(box.value).toBe("");
    expect(calls(state, "extensions.write")[0]?.[1]).toMatchObject({
      op: "insert",
      table: "messages",
      values: { ticket: "t1", body: "Já estornamos a segunda cobrança.", direction: "out" },
    });
  });
});

describe("a screen's fields", () => {
  test("an address typed without its scheme gets https://; anything else stays as typed", () => {
    expect(withScheme("acme.example/jobs")).toBe("https://acme.example/jobs");
    expect(withScheme("  acme.example ")).toBe("https://acme.example");
    expect(withScheme("http://acme.example")).toBe("http://acme.example");
    expect(withScheme("mailto:ana@acme.example")).toBe("mailto:ana@acme.example");
    expect(withScheme("localhost")).toBe("localhost");
    expect(withScheme("Ana Souza")).toBe("Ana Souza");
    expect(withScheme("")).toBe("");
  });
});

describe("a chart with nothing to show (ADR 0275)", () => {
  const KINDS = ["bars", "line", "rank", "funnel", "share"];
  const ZEROS = [
    { step: "Lead", n: 0 },
    { step: "Won", n: 0 },
  ];

  /** A page with each kind of chart over a table with no records, each again over zeros, and one with a number. */
  function numbers(): Bundle {
    const read = readPackage([
      {
        path: "extension.json",
        bytes: encode({
          ato: "2026-12",
          id: "acme.numbers",
          version: "1.0.0",
          name: "Numbers",
          publisher: { name: "Acme" },
          pages: [{ view: "home", label: "Numbers" }],
        }),
      },
      {
        path: "data/schema.json",
        bytes: encode({
          ato: "2026-12",
          tables: {
            deals: {
              label: "Deals",
              item: "Deal",
              title: "company",
              fields: {
                company: { type: "text", label: "Company", required: true },
                value: { type: "number", label: "Value" },
              },
            },
          },
        }),
      },
      {
        path: "views/home.json",
        bytes: encode({
          ato: "2026-12",
          data: { deals: { from: "deals" } },
          root: {
            type: "Page",
            title: "Numbers",
            children: [
              ...KINDS.map((kind) => ({
                type: "Chart",
                kind,
                title: `None ${kind}`,
                items: "=data.deals",
                label: "=item.company",
                value: "=item.value",
              })),
              ...KINDS.map((kind) => ({
                type: "Chart",
                kind,
                title: `Zero ${kind}`,
                items: ZEROS,
                label: "=item.step",
                value: "=item.n",
              })),
              {
                type: "Chart",
                kind: "bars",
                title: "Some",
                items: [ZEROS[0], { step: "Won", n: 3 }],
                label: "=item.step",
                value: "=item.n",
              },
            ],
          },
        }),
      },
    ]);
    if (!read.ok) throw new Error(`the Numbers package should read: ${JSON.stringify(read.issues)}`);
    return read.bundle;
  }

  test("says so in our words where the chart would be, in every kind; one number is enough to draw it", async () => {
    const { api, ext } = extensionsApi();
    ext.add(numbers());
    await renderApp(`/org/${ORG_ID}/extensions/ext-1/home`, { api });
    await settle(10);
    const cards = [...document.querySelectorAll<HTMLElement>(".ext-chart")];
    expect(cards.map((c) => c.getAttribute("aria-label"))).toEqual([
      ...KINDS.map((kind) => `None ${kind}`),
      ...KINDS.map((kind) => `Zero ${kind}`),
      "Some",
    ]);
    const drawn = (card: HTMLElement) => card.querySelector("[class^='wk-'], [class*=' wk-']");
    for (const card of cards.slice(0, -1)) {
      expect(card.querySelector(".ext-chart__note")?.textContent).toBe("Ainda não há dados para mostrar.");
      expect(drawn(card)).toBeNull();
    }
    const some = cards.at(-1) as HTMLElement;
    expect(some.querySelector(".ext-chart__note")).toBeNull();
    expect(some.querySelector(".wk-bars")).not.toBeNull();
  });
});

describe("nothing here (ADR 0275)", () => {
  const EMPTY = {
    type: "Empty",
    icon: "inbox",
    title: "No deals yet",
    text: "Deals you add show here.",
    action: { type: "Button", label: "New deal", variant: "primary", on: { press: { toast: "Pressed" } } },
  };

  /** One page with an Empty as its only part, one with an Empty in a section beside other parts. */
  function empties(): Bundle {
    const view = (root: unknown) => encode({ ato: "2026-12", root });
    const read = readPackage([
      {
        path: "extension.json",
        bytes: encode({
          ato: "2026-12",
          id: "acme.empties",
          version: "1.0.0",
          name: "Empties",
          publisher: { name: "Acme" },
          pages: [
            { view: "alone", label: "Alone" },
            { view: "inside", label: "Inside" },
          ],
        }),
      },
      { path: "views/alone.json", bytes: view({ type: "Page", title: "Alone", children: [EMPTY] }) },
      {
        path: "views/inside.json",
        bytes: view({
          type: "Page",
          title: "Inside",
          children: [
            { type: "Text", value: "Above" },
            { type: "Section", title: "Deals", children: [EMPTY] },
          ],
        }),
      },
    ]);
    if (!read.ok) throw new Error(`the Empties package should read: ${JSON.stringify(read.issues)}`);
    return read.bundle;
  }

  test("a page's only part is the page's empty state, its button as the package drew it, with no icon", async () => {
    const { api, ext } = extensionsApi();
    ext.add(empties());
    await renderApp(`/org/${ORG_ID}/extensions/ext-1/alone`, { api });
    await settle(10);
    const state = document.querySelector<HTMLElement>(".ac-empty--page");
    expect(state?.textContent).toContain("No deals yet");
    expect(state?.textContent).toContain("Deals you add show here.");
    expect(state?.querySelector(".ac-empty__icon")).toBeNull();
    expect(within(state as HTMLElement).getByRole("button", { name: "New deal" }).className).toContain(
      "ac-btn--primary",
    );
    expect(document.querySelector(".ext-empty")).toBeNull();
  });

  test("inside a section it is the app's empty line: muted words on the section's edge, a ghost button", async () => {
    const { api, ext } = extensionsApi();
    ext.add(empties());
    await renderApp(`/org/${ORG_ID}/extensions/ext-1/inside`, { api });
    await settle(10);
    expect(document.querySelector(".ac-empty")).toBeNull();
    const line = document.querySelector<HTMLElement>(".ext-empty");
    expect(line?.querySelector(".ext-empty__title")?.textContent).toBe("No deals yet");
    expect(line?.querySelector(".ext-empty__text")?.textContent).toBe("Deals you add show here.");
    expect(line?.querySelector("svg")).toBeNull();
    expect(within(line as HTMLElement).getByRole("button", { name: "New deal" }).className).toContain("ac-btn--ghost");
  });
});
