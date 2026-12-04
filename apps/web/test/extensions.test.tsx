import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { type Bundle, type PackageFile, readPackage } from "@agenteschat/ato";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ADA_ID, createFakeApi, type FakeState, fakeExtensionsOf, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/**
 * Extensions on the web (ADR 0275): a `.agentes` package installed after the person sees what it may do, an update
 * that asks only for what's new, turning one off and removing it, its pages at addresses of their own, and the agents
 * that use its tools. The packages are the example CRM and support desk, read as the server reads them.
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
function example(name: "crm" | "support", newer?: { version: string; agentsDelete?: string }): Bundle {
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
async function openMenu(name: string) {
  const trigger = screen().getByRole("button", { name: `Ações de ${name}` });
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
    expect(text).toContain("Acme · versão 1.0.0 · MIT");
    expect(text).toContain("Não dá para confirmar quem fez este pacote.");
    expect(text).toContain("Funil, Contatos e Visão geral");
    expect(text).toContain("Guarda Negócios e Contatos neste workspace.");
    expect(text).toContain("Só os agentes que você escolher, na página de cada um.");
    expect(text).toContain("Sempre pede aprovação");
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
    expect(toasts()).toContain("CRM instalada");
    expect(screen().getByRole("button", { name: "Escolher agentes" })).toBeTruthy();
    const row = document.querySelector(".ext-install") as HTMLElement;
    expect(row.textContent).toContain("Acme · versão 1.0.0 · Sem assinatura");
    const hrefs = screen()
      .getAllByRole("link", { name: "CRM" })
      .map((a) => a.getAttribute("href"));
    expect(hrefs).toContain(`/org/${ORG_ID}/extensions/ext-1`);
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
    expect(review.textContent).toContain("Acme · versão 1.0.0 → 1.1.0 · MIT");
    expect(review.textContent).toContain("O que esta versão pede e a instalada não fazia");
    expect(review.textContent).toContain("Os agentes que você escolher poderão excluir Contatos");
    await click(within(review).getByRole("button", { name: "Atualizar para 1.1.0" }));
    await settle(8);
    expect(calls(state, "extensions.install")[0]?.[0]).toMatchObject({ accept: ["agents.delete:contacts"] });
    expect(toasts()).toContain("CRM atualizada para 1.1.0");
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
    expect(within(dialog()).getByRole("status").textContent).toBe("Esta versão já está instalada.");
    expect(within(dialog()).queryByRole("alert")).toBeNull();
    expect(dialog().textContent).toContain("Acme · versão 1.1.0 · MIT");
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
    expect(toasts()).toContain("CRM desligada. Os registros dela continuam guardados.");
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
    expect(toasts()).toContain("CRM removida");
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
    expect(screen().getByText("CRM está desligada")).toBeTruthy();
    expect(screen().getByRole("link", { name: "Gerenciar extensões" })).toBeTruthy();

    cleanup();
    await renderApp(`/org/${ORG_ID}/extensions/ext-9/pipeline`, { api });
    await settle(10);
    expect(screen().getByText("Esta extensão não está aqui")).toBeTruthy();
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
    await click(within(levels).getByRole("radio", { name: "Ler e escrever" }));
    await settle(8);
    expect(calls(state, "extensions.setAgentLevel")).toEqual([[ADA_ID, "ext-1", "write"]]);
    expect(toasts()).toContain("Ada: Ler e escrever em CRM");
  });
});
