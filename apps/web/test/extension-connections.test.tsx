import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { type Bundle, readPackage } from "@agenteschat/ato";
import type { ApiClient, VaultItem, VaultOverview } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ADA_ID, createFakeApi, type FakeState, fakeExtensionsOf, meWithRole, ORG_ID, seedState } from "./fake-api";
import { notification } from "./fakes/notifications";
import { renderApp, screen, settle } from "./render";

/*
 * An extension's outside services on the web (ADR 0276 §7.3 to §7.5): what the install review says about each one,
 * the Connections dialog where who manages credentials adds, picks, replaces, confirms, unlinks and removes the
 * workspace's key (through the Vault's own form) and hands a service its key info, the install's row that says a key
 * is missing, the agent page's hosts, and a key's notice in the inbox. The package is made here, read as the server
 * reads it; the fake keeps keys as the server answers them, never a value.
 */

afterEach(() => cleanup());

const click = (el: Element) => act(async () => fireEvent.click(el));
const type = (el: Element, value: string) => act(async () => fireEvent.change(el, { target: { value } }));
const dialog = () => screen().getAllByRole("dialog").at(-1) as HTMLElement;
const named = (name: string) => screen().getByRole("dialog", { name });
const toasts = () => document.querySelector(".ac-toasts")?.textContent ?? "";
const calls = (state: FakeState, method: string) => state.calls.filter((c) => c.method === method).map((c) => c.args);
const enc = (v: unknown) => new TextEncoder().encode(typeof v === "string" ? v : JSON.stringify(v));

const TOKEN = {
  get: "paste",
  parts: { token: { label: "Token" } },
  send: [{ header: "Authorization", scheme: "Bearer", value: "{token}" }],
  help: "Make a token in the service's settings.",
  url: "https://example.com/tokens",
  check: { call: "me", account: "login" },
};

/**
 * A package with one outside service told who asks (sharing the person's name), a check, two reads (one kept from
 * agents), a sensitive write and a plain one; `more` adds a second service, as the next version.
 */
function servicePackage(more = false): Bundle {
  const connections: Record<string, unknown> = {
    svc: {
      label: "Service",
      host: "api.example.com",
      identity: { share: ["name"] },
      credentials: { workspace: TOKEN },
      calls: {
        runs: { label: "Runs", path: "/runs", result: { list: "", key: "ref", fields: { ref: "id", name: "name" } } },
        me: { label: "Who am I", path: "/me", agents: false, result: { fields: { login: "login" } } },
        rerun: {
          label: "Run again",
          method: "POST",
          path: "/runs/{id}/rerun",
          params: { id: { type: "text", label: "Run id" } },
        },
        note: {
          label: "Add a note",
          method: "POST",
          path: "/notes",
          sensitive: false,
          params: { text: { type: "text", in: "body", label: "Text", max: 200 } },
        },
      },
    },
  };
  if (more)
    connections.other = {
      label: "Other",
      host: "api.example.org",
      credentials: { workspace: TOKEN },
      calls: {
        me: { label: "Who am I", path: "/me", agents: false, result: { fields: { login: "login" } } },
        post: { label: "Post", method: "POST", path: "/posts" },
      },
    };
  const read = readPackage(
    Object.entries({
      "extension.json": {
        ato: "2026-12",
        id: "acme.builds",
        version: more ? "1.1.0" : "1.0.0",
        name: "Builds",
        publisher: { name: "Acme" },
        pages: [{ view: "home", label: "Builds" }],
      },
      "data/schema.json": { ato: "2026-12", tables: {} },
      "connections.json": { ato: "2026-12", connections },
      "views/home.json": {
        ato: "2026-12",
        data: { runs: { from: "svc.runs" } },
        root: { type: "Page", title: "Builds", children: [] },
      },
    }).map(([path, v]) => ({ path, bytes: enc(v) })),
  );
  if (!read.ok) throw new Error(read.issues.map((i) => `${i.path} ${i.message}`).join("\n"));
  return read.bundle;
}

function extensionsApi() {
  const state = seedState();
  const api = createFakeApi(state);
  const ext = fakeExtensionsOf.get(api);
  if (!ext) throw new Error("no extensions fake");
  return { state, api, ext };
}

const openSettings = async (api: ApiClient) => {
  await renderApp(`/org/${ORG_ID}/settings/extensions`, { api });
  await settle(10);
};

/** An installed extension's menu, from the keyboard, and the item picked. */
async function fromMenu(name: string, item: string) {
  const trigger = screen().getByRole("button", { name: `Ações de ${name}` });
  trigger.focus();
  await act(async () => {
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.keyUp(trigger, { key: "Enter" });
  });
  await act(() => new Promise((r) => setTimeout(r, 0)));
  await click(within(screen().getByRole("menu")).getByRole("menuitem", { name: item }));
  await settle(8);
}

/** Installs `bundle` (or updates to it) from Settings › Extensões, through the review. */
async function installFromSettings(ext: NonNullable<ReturnType<typeof fakeExtensionsOf.get>>, bundle: Bundle) {
  ext.nextPreview = ext.previewOf(bundle);
  const d = dialog();
  await act(async () =>
    fireEvent.change(within(d).getByLabelText("Escolher arquivo"), {
      target: { files: [new File(["pk"], "b.agentes")] },
    }),
  );
  await click(within(d).getByRole("button", { name: "Continuar" }));
  await settle(6);
}

/** A team key saved in the Vault, free to use: the picker lists it. */
const SAVED: VaultItem = {
  id: "vi-key",
  kind: "key",
  scope: "team",
  ownerUserId: null,
  title: "Builds token",
  description: "",
  website: null,
  match: "exact",
  username: null,
  keyName: "BUILDS_TOKEN",
  keyHint: "9f2c",
  hasSecret: true,
  contact: null,
  connectionId: null,
  sourceName: null,
  accessFromConnection: false,
  access: { everyone: true, roleIds: [], userIds: [], allAgents: true, agentIds: [] },
  missing: false,
  createdByUserId: "u-walter",
  createdByAgentId: null,
  lastUsedAt: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  can: { edit: true, delete: true },
  boundOnly: false,
  boundTo: null,
};

/** The Vault's list as the picker and the key's "who may use it" read it. */
function withVault(api: ApiClient, items: VaultItem[]) {
  const overview: VaultOverview = { items, connections: [], sources: [], canManageTeam: true };
  (api as { vault?: unknown }).vault = { overview: async () => structuredClone(overview) };
}

describe("the install review (ADR 0276 §7.3)", () => {
  test("each service: where it reaches, what it asks for, who learns who asks, what it reads, changes and sends", async () => {
    const { api, ext, state } = extensionsApi();
    await openSettings(api);
    await click(screen().getByRole("button", { name: "Instalar extensão" }));
    await installFromSettings(ext, servicePackage());
    const review = named("Instalar Builds?");
    const part = (title: string) =>
      [...review.querySelectorAll(".ext-review__part")].find(
        (x) => x.querySelector(".ext-review__title")?.textContent === title,
      ) as HTMLElement;
    const lines = (title: string) => [...part(title).querySelectorAll("li")].map((li) => li.textContent);
    expect(lines("Serviços de fora")).toEqual([
      "Service acessa api.example.com",
      "Pede: uma chave do workspace para Service, adicionada por quem gerencia credenciais",
      "Informa a api.example.com quem está pedindo: seu workspace, a pessoa ou o agente, e o nome da pessoa",
      "Lê: Runs e Who am I",
      "Altera: Run again (pede confirmação antes) e Add a note",
      "Envia: Run id e Text",
    ]);
    // The service's name in the ink, as a table's is: the package's words, shown as text.
    expect(part("Serviços de fora").querySelector(".ext-review__what")?.textContent).toBe("Service");
    // What agents may use is said once, in a table's line ("Deals: ler"), each write that asks first said so; a call
    // kept from agents ("Who am I") isn't there.
    expect(lines("Agentes")).toEqual(["Service: Runs, Run again (pede confirmação antes) e Add a note"]);
    expect(part("Agentes").querySelector(".ext-review__what")?.textContent).toBe("Service");
    expect(part("Agentes").textContent).toContain("Só os agentes que você escolher, na página de cada um.");
    expect(calls(state, "extensions.install")).toHaveLength(0);
  });

  test("a service's own words can't add the sentence's tags", async () => {
    const { api, ext } = extensionsApi();
    const bundle = servicePackage();
    await openSettings(api);
    await click(screen().getByRole("button", { name: "Instalar extensão" }));
    ext.nextPreview = ext.previewOf(bundle, {
      connections: ext.previewOf(bundle).connections.map((c) => ({ ...c, label: "<b>Fake</b> bold" })),
      // A table's too: the agents' part names it as it names the service.
      tables: [
        {
          name: "deals",
          label: "Deals</b>: <i>nada</i><br/><b>Notes",
          item: "Deal",
          fields: 1,
          agents: { read: true, write: false, delete: false },
          content: null,
        },
      ],
    });
    const d = dialog();
    await act(async () =>
      fireEvent.change(within(d).getByLabelText("Escolher arquivo"), {
        target: { files: [new File(["pk"], "b.agentes")] },
      }),
    );
    await click(within(d).getByRole("button", { name: "Continuar" }));
    await settle(6);
    const head = named("Instalar Builds?").querySelector(".ext-review__part li") as HTMLElement;
    expect(head.textContent).toBe("<b>Fake</b> bold acessa api.example.com");
    expect(head.querySelectorAll("b")).toHaveLength(0);
    // The agents' lines, a table's and a service's alike: each name whole in the ink, as text, and no line made up.
    const agents = [...named("Instalar Builds?").querySelectorAll(".ext-review__part")].find(
      (x) => x.querySelector(".ext-review__title")?.textContent === "Agentes",
    ) as HTMLElement;
    expect([...agents.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "Deals</b>: <i>nada</i><br/><b>Notes: ler",
      "<b>Fake</b> bold: Runs, Run again (pede confirmação antes) e Add a note",
    ]);
    expect([...agents.querySelectorAll(".ext-review__what")].map((x) => x.textContent)).toEqual([
      "Deals</b>: <i>nada</i><br/><b>Notes",
      "<b>Fake</b> bold",
    ]);
    expect(agents.querySelectorAll("b, i, br")).toHaveLength(0);
  });

  test("an update says the new service, its writes and what agents may now use; then its key is asked for", async () => {
    const { api, ext } = extensionsApi();
    ext.add(servicePackage());
    await openSettings(api);
    await fromMenu("Builds", "Atualizar");
    await installFromSettings(ext, servicePackage(true));
    const review = named("Atualizar Builds?");
    const asked = [...review.querySelectorAll(".ext-review__part")].find(
      (x) => x.querySelector(".ext-review__title")?.textContent === "O que esta versão pede e a instalada não fazia",
    );
    const changes = [...(asked?.querySelectorAll("li") ?? [])].map((li) => li.textContent);
    expect(changes).toEqual([
      "Passa a acessar um serviço de fora: api.example.org",
      "Agora pode alterar coisas em api.example.org: Post",
      "Agentes agora podem usar Post em api.example.org",
    ]);
    await click(within(review).getByRole("button", { name: "Atualizar para 1.1.0" }));
    await settle(10);
    // The new service waits for its key: its place opens, on both services.
    const services = named("Serviços de fora de Builds");
    expect(services.textContent).toContain("Adicione a chave de Other para começar a usar.");
  });
});

describe("the Connections dialog (ADR 0276 §7.4)", () => {
  test("after installing, it opens; a key added through the Vault's form is checked, kept and said in words", async () => {
    const { api, ext, state } = extensionsApi();
    await openSettings(api);
    await click(screen().getByRole("button", { name: "Instalar extensão" }));
    await installFromSettings(ext, servicePackage());
    await click(within(named("Instalar Builds?")).getByRole("button", { name: "Instalar" }));
    await settle(10);
    const services = named("Serviços de fora de Builds");
    const row = services.querySelector(".ext-conn") as HTMLElement;
    expect(row.querySelector(".ext-conn__name")?.textContent).toBe("Service");
    expect(row.querySelector(".ext-conn__host")?.textContent).toBe("api.example.com");
    // A state is an icon and words in its tone, never a pill: waiting on someone, the attention tone.
    const status = row.querySelector(".ext-conn__status") as HTMLElement;
    expect([status.dataset.tone, status.textContent]).toEqual(["warning", "Não conectado"]);
    expect(status.querySelector("svg")).toBeTruthy();
    expect(row.textContent).toContain("Adicione a chave de Service para começar a usar.");

    await click(within(row).getByRole("button", { name: "Adicionar chave" }));
    await settle(4);
    const form = named("Adicionar a chave de Service");
    // Where it goes can't change; the package's help; a field per part, kept from the browser's memory and spelling.
    expect(form.textContent).toContain("Enviada só para api.example.com");
    expect(form.textContent).toContain("Make a token in the service's settings.");
    expect(form.textContent).toContain("Guardada só para Service: os comandos dos agentes nunca recebem esta chave.");
    expect(form.textContent).toContain("Todo mundo que pode usar esta chave, e os agentes que você permitir");
    const field = within(form).getByLabelText("Token") as HTMLInputElement;
    expect(["type", "autocomplete", "spellcheck"].map((a) => field.getAttribute(a))).toEqual([
      "password",
      "off",
      "false",
    ]);
    // Who may use it, beside the fields: the whole workspace by default.
    expect(form.textContent).toContain("Quem pode usar");

    // Nothing typed: the field says so, and nothing is sent.
    await click(within(form).getByRole("button", { name: "Salvar" }));
    await settle(2);
    expect(form.textContent).toContain("Preencha Token.");
    expect(calls(state, "extensions.bindCredential")).toHaveLength(0);

    await type(field, "tok-1234567890");
    await click(within(form).getByRole("button", { name: "Salvar" }));
    await settle(8);
    expect(calls(state, "extensions.bindCredential")).toEqual([
      [
        "ext-1",
        "svc",
        {
          create: {
            parts: { token: 14 },
            access: { everyone: true, roleIds: [], userIds: [], allAgents: false, agentIds: [] },
          },
        },
      ],
    ]);
    expect(toasts()).toContain("Chave salva. Conectado como octo.");
    expect(screen().queryByRole("dialog", { name: "Adicionar a chave de Service" })).toBeNull();
    const connected = named("Serviços de fora de Builds").querySelector(".ext-conn__status") as HTMLElement;
    expect([connected.dataset.tone, connected.textContent]).toEqual(["success", "Conectado como octo"]);
    expect(named("Serviços de fora de Builds").textContent).toContain("Adicionada por Walter");
  });

  test("a refused key keeps nothing and says so under its field, emptied; one the service didn't answer is kept", async () => {
    const { api, ext, state } = extensionsApi();
    ext.add(servicePackage());
    ext.checkKey = () => "refused";
    await openSettings(api);
    await fromMenu("Builds", "Serviços de fora");
    await click(within(named("Serviços de fora de Builds")).getByRole("button", { name: "Adicionar chave" }));
    await settle(4);
    const form = named("Adicionar a chave de Service");
    await type(within(form).getByLabelText("Token"), "wrong-token-123");
    await click(within(form).getByRole("button", { name: "Salvar" }));
    await settle(8);
    expect(form.querySelector(".ac-field__error")?.textContent).toBe(
      "O serviço não aceitou esta chave. Confira e cole de novo.",
    );
    // Sent once: nothing typed stays in the form after the request.
    expect((within(form).getByLabelText("Token") as HTMLInputElement).value).toBe("");
    expect(ext.keys.get("ext-1")?.size ?? 0).toBe(0);

    ext.checkKey = () => "silent";
    await type(within(form).getByLabelText("Token"), "right-token-4567");
    await click(within(form).getByRole("button", { name: "Salvar" }));
    await settle(8);
    expect(toasts()).toContain("Chave salva. Service não respondeu, então ela não foi conferida.");
    expect(calls(state, "extensions.bindCredential")).toHaveLength(2);
    // No account named: its last 4, for who manages it.
    expect(named("Serviços de fora de Builds").querySelector(".ext-conn__status")?.textContent).toBe(
      "Conectado · chave terminando em 4567",
    );
  });

  test("a saved key: picked from the Vault for this service only, said who may use it, then unlinked, not deleted", async () => {
    const { api, ext, state } = extensionsApi();
    ext.add(servicePackage());
    withVault(api, [SAVED, { ...SAVED, id: "vi-bound", title: "Used elsewhere", boundTo: {} as never }]);
    await openSettings(api);
    await fromMenu("Builds", "Serviços de fora");
    await click(within(named("Serviços de fora de Builds")).getByRole("button", { name: "Usar uma chave salva" }));
    await settle(6);
    const pick = named("Usar uma chave salva para Service");
    // Only team keys no other service uses.
    expect([...pick.querySelectorAll(".ext-conn__pick .ext-conn__name")].map((x) => x.textContent)).toEqual([
      "Builds token",
    ]);
    await click(within(pick).getByRole("button", { name: /Builds token/ }));
    const only = within(pick).getByRole("checkbox", { name: /Usar só para Service/ });
    expect(only.getAttribute("aria-checked") ?? String((only as HTMLInputElement).checked)).toBe("true");
    await click(within(pick).getByRole("button", { name: "Usar esta chave" }));
    await settle(8);
    expect(calls(state, "extensions.bindCredential")).toEqual([
      ["ext-1", "svc", { itemId: "vi-key", boundOnly: true }],
    ]);
    const row = named("Serviços de fora de Builds").querySelector(".ext-conn") as HTMLElement;
    expect(row.querySelector(".ext-conn__status")?.textContent).toBe("Conectado como octo");
    // Who may use it, in the Vault's own sentence.
    expect(row.textContent).toContain("Qualquer agente pode usar quando qualquer pessoa do workspace pedir.");

    await click(within(row).getByRole("button", { name: "Desvincular" }));
    await settle(4);
    const ask = named("Desvincular esta chave de Service?");
    expect(ask.textContent).toContain("Ela continua no Cofre, e a extensão deixa de usá-la.");
    await click(within(ask).getByRole("button", { name: "Desvincular" }));
    await settle(8);
    expect(calls(state, "extensions.removeCredential")).toEqual([["ext-1", "svc"]]);
    // Unlinked, not removed: the toast says the key is still in the Vault.
    expect(toasts()).toContain("Chave desvinculada. Ela continua no Cofre.");
    expect(toasts()).not.toContain("Chave removida");
    expect(named("Serviços de fora de Builds").querySelector(".ext-conn__status")?.textContent).toBe("Não conectado");
  });

  test("a key made here: replaced through the same form (its access stays), removed after asking", async () => {
    const { api, ext, state } = extensionsApi();
    ext.add(servicePackage());
    await openSettings(api);
    await fromMenu("Builds", "Serviços de fora");
    await click(within(named("Serviços de fora de Builds")).getByRole("button", { name: "Adicionar chave" }));
    await settle(4);
    await type(within(named("Adicionar a chave de Service")).getByLabelText("Token"), "first-token-1");
    await click(within(named("Adicionar a chave de Service")).getByRole("button", { name: "Salvar" }));
    await settle(8);

    const row = () => named("Serviços de fora de Builds").querySelector(".ext-conn") as HTMLElement;
    await click(within(row()).getByRole("button", { name: "Trocar chave" }));
    await settle(4);
    const form = named("Trocar a chave de Service");
    expect(form.textContent).not.toContain("Quem pode usar");
    await type(within(form).getByLabelText("Token"), "second-token-22");
    await click(within(form).getByRole("button", { name: "Salvar" }));
    await settle(8);
    expect(calls(state, "extensions.replaceCredential")).toEqual([["ext-1", "svc", { token: 15 }]]);

    await click(within(row()).getByRole("button", { name: "Remover" }));
    await settle(4);
    const ask = named("Remover a chave de Service?");
    expect(ask.textContent).toContain("As telas e os agentes deixam de acessá-lo até alguém adicionar outra.");
    expect(calls(state, "extensions.removeCredential")).toHaveLength(0);
    await click(within(ask).getByRole("button", { name: "Remover" }));
    await settle(8);
    expect(calls(state, "extensions.removeCredential")).toEqual([["ext-1", "svc"]]);
    expect(ext.keys.get("ext-1")?.has("svc")).toBe(false);
    expect(toasts()).toContain("Chave removida");
  });

  test("a key that now signs in as another account waits for a person to keep it", async () => {
    const { api, ext, state } = extensionsApi();
    const builds = ext.add(servicePackage());
    ext.keys.set(
      builds.id,
      new Map([
        [
          "svc",
          {
            status: "needs_reconnect",
            reason: "account_changed",
            account: "octo",
            pendingAccount: "octo-2",
            hint: "7890",
            setBy: { id: "u-walter", name: "Walter" },
            setAt: "2026-12-01T10:00:00.000Z",
            lastUsedAt: null,
            itemId: "vi-made",
            source: null,
            boundOnly: true,
            picked: false,
          },
        ],
      ]),
    );
    await openSettings(api);
    // Said in the install's row, first, in the attention tone.
    const state1 = document.querySelector(".ext-install__state") as HTMLElement;
    expect([state1.dataset.tone, state1.textContent]).toEqual([
      "warning",
      "Service · Agora entra como octo-2. Confirme para continuar usando.",
    ]);
    await fromMenu("Builds", "Serviços de fora");
    const row = named("Serviços de fora de Builds").querySelector(".ext-conn") as HTMLElement;
    await click(within(row).getByRole("button", { name: "Manter como octo-2" }));
    await settle(8);
    expect(calls(state, "extensions.confirmCredential")).toEqual([["ext-1", "svc", "octo-2"]]);
    expect(toasts()).toContain("A chave agora funciona como octo-2");
    expect(document.querySelector(".ext-install__state")).toBeNull();
  });

  test("who is asking: the key info to paste at the service, and a new key after asking", async () => {
    const { api, ext, state } = extensionsApi();
    ext.add(servicePackage());
    const written: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => void written.push(text) },
    });
    await openSettings(api);
    await fromMenu("Builds", "Serviços de fora");
    const services = named("Serviços de fora de Builds");
    expect(services.textContent).toContain("O que api.example.com fica sabendo sobre quem está pedindo");
    await click(within(services).getByRole("button", { name: "Copiar dados da chave" }));
    await settle(4);
    expect(JSON.parse(written[0] ?? "{}").jwksUrl).toBe(
      "https://agentes.test/api/extension-identity/w-pseudo/jwks.json",
    );
    expect(toasts()).toContain("Copiado. Cole onde api.example.com pedir.");

    await click(within(services).getByRole("button", { name: "Gerar uma chave nova" }));
    await settle(4);
    const ask = named("Gerar uma chave nova para api.example.com?");
    expect(ask.textContent).toContain("A chave anterior continua funcionando por 7 dias.");
    await click(within(ask).getByRole("button", { name: "Gerar uma chave nova" }));
    await settle(8);
    expect(calls(state, "extensions.rotateIdentityKey")).toEqual([["ext-1"]]);
    expect(toasts()).toContain("Chave nova gerada.");
  });

  test("without managing credentials: each service's state, who adds the key, and no key's details", async () => {
    const { api, ext } = extensionsApi();
    const builds = ext.add(servicePackage());
    ext.canManage = false;
    await openSettings(api);
    // The row says it waits, without a button this person can't use.
    expect(document.querySelector(".ext-install__state")?.textContent).toBe("Service · Precisa de uma chave");
    expect(screen().queryByRole("button", { name: "Adicionar a chave de Service" })).toBeNull();
    await fromMenu("Builds", "Serviços de fora");
    const services = named("Serviços de fora de Builds");
    expect(services.textContent).toContain("Quem gerencia credenciais adiciona a chave de Service.");
    expect(within(services).queryByRole("button", { name: "Adicionar chave" })).toBeNull();
    expect(within(services).queryByRole("button", { name: "Copiar dados da chave" })).toBeNull();
    cleanup();

    // A key someone added: connected, and no hint, item or who added it.
    ext.keys.set(
      builds.id,
      new Map([
        [
          "svc",
          {
            status: "connected",
            reason: null,
            account: "octo",
            pendingAccount: null,
            hint: "7890",
            setBy: { id: "u-walter", name: "Walter" },
            setAt: "2026-12-01T10:00:00.000Z",
            lastUsedAt: null,
            itemId: "vi-made",
            source: null,
            boundOnly: true,
            picked: false,
          },
        ],
      ]),
    );
    await openSettings(api);
    expect(document.querySelector(".ext-install__state")).toBeNull();
    await fromMenu("Builds", "Serviços de fora");
    const after = named("Serviços de fora de Builds");
    expect(after.querySelector(".ext-conn__status")?.textContent).toBe("Conectado como octo");
    expect(after.textContent).not.toContain("Walter");
    expect(within(after).queryByRole("button", { name: "Remover" })).toBeNull();
  });
});

describe("an install's row (ADR 0276 §7.4)", () => {
  test("a missing key is said first in the row; who manages credentials adds it from there", async () => {
    const { api, ext, state } = extensionsApi();
    ext.add(servicePackage());
    await openSettings(api);
    const row = document.querySelector(".ext-install") as HTMLElement;
    const line = row.querySelector(".ext-install__state") as HTMLElement;
    expect([line.dataset.tone, line.textContent]).toEqual(["warning", "Service · Precisa de uma chave"]);
    expect(line.querySelector("svg")).toBeTruthy();
    // Before who publishes it.
    expect(row.querySelector(".ac-mediarow__body")?.firstElementChild).toBe(line);

    await click(within(row).getByRole("button", { name: "Adicionar a chave de Service" }));
    await settle(8);
    // Its form opens over the services' list, and screen readers reach it: the list, opened by the same click, doesn't
    // hide it (a role query skips what is hidden).
    const form = named("Adicionar a chave de Service");
    expect(form.closest("[aria-hidden='true']")).toBeNull();
    await type(within(form).getByLabelText("Token"), "tok-1234567890");
    await click(within(form).getByRole("button", { name: "Salvar" }));
    await settle(8);
    expect(calls(state, "extensions.bindCredential")).toHaveLength(1);
    expect(named("Serviços de fora de Builds")).toBeTruthy();
    await click(
      within(named("Serviços de fora de Builds")).getAllByRole("button", { name: "Fechar" }).at(-1) as HTMLElement,
    );
    await settle(6);
    // Connected says nothing in the row: a state with no words is no state.
    expect(document.querySelector(".ext-install__state")).toBeNull();
    expect(screen().queryByRole("button", { name: "Adicionar a chave de Service" })).toBeNull();
  });

  test("an extension turned off says nothing of its keys", async () => {
    const { api, ext } = extensionsApi();
    ext.add(servicePackage(), { status: "disabled" });
    await openSettings(api);
    expect(document.querySelector(".ext-install__state")).toBeNull();
  });

  test("who manages credentials and not connectors opens the page a key's notice names: the keys, and nothing else", async () => {
    const { api, ext, state } = extensionsApi();
    meWithRole(state, ["manage_credentials"]);
    ext.add(servicePackage());
    await openSettings(api);
    // The page is Extensions (not another one, saying this one can't open), without installing: that is managing
    // connectors.
    const row = document.querySelector(".ext-install") as HTMLElement;
    expect(row.querySelector(".ext-install__name")?.textContent).toBe("Builds");
    expect(screen().queryByRole("button", { name: "Instalar extensão" })).toBeNull();

    // The missing key is added from the row, through the Vault's form, as by anyone who manages credentials.
    await click(within(row).getByRole("button", { name: "Adicionar a chave de Service" }));
    await settle(8);
    const form = named("Adicionar a chave de Service");
    await type(within(form).getByLabelText("Token"), "tok-1234567890");
    await click(within(form).getByRole("button", { name: "Salvar" }));
    await settle(8);
    expect(calls(state, "extensions.bindCredential")).toHaveLength(1);
    await click(
      within(named("Serviços de fora de Builds")).getAllByRole("button", { name: "Fechar" }).at(-1) as HTMLElement,
    );
    await settle(6);

    // Its menu holds its services alone: no updating, turning off or removing.
    const trigger = screen().getByRole("button", { name: "Ações de Builds" });
    trigger.focus();
    await act(async () => {
      fireEvent.keyDown(trigger, { key: "Enter" });
      fireEvent.keyUp(trigger, { key: "Enter" });
    });
    await act(() => new Promise((r) => setTimeout(r, 0)));
    const items = within(screen().getByRole("menu")).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["Serviços de fora"]);
  });

  test("with nothing installed, who manages credentials alone gets no way to install", async () => {
    const { api, state } = extensionsApi();
    meWithRole(state, ["manage_credentials"]);
    await openSettings(api);
    expect(screen().getByText("Telas e ferramentas novas para o time")).toBeTruthy();
    expect(screen().queryByRole("button", { name: "Instalar extensão" })).toBeNull();
  });
});

describe("the agent page (ADR 0276 §7.5)", () => {
  test("the hosts an extension's tools reach at the level shown, and that its changes ask first", async () => {
    const { api, ext } = extensionsApi();
    ext.add(servicePackage());
    await renderApp(`/org/${ORG_ID}/agents/${ADA_ID}?tab=access`, { api });
    await settle(10);
    const reaches = () => document.querySelector(".level-row__reaches")?.textContent;
    expect(reaches()).toBe("As ferramentas dela acessam api.example.com.");
    expect(document.querySelector(".level-row__reaches svg")).toBeTruthy();
    const levels = screen().getByRole("radiogroup", { name: "Nível em Builds" });
    await click(within(levels).getByRole("radio", { name: "Ler" }));
    await settle(8);
    expect(reaches()).toBe("Também acessa api.example.com.");
    await click(within(levels).getByRole("radio", { name: "Ler e escrever" }));
    await settle(8);
    expect(reaches()).toBe(
      "Também acessa api.example.com. Pode alterar coisas lá. As alterações que pedem confirmação precisam da aprovação de uma pessoa.",
    );
  });
});

describe("a key's notice in the inbox (ADR 0276 §3B.8)", () => {
  test("it says why, the service and the extension, with a key's face, and opens where extensions are set up", async () => {
    const key = (id: string, reason: string, text: string) =>
      notification({
        id,
        kind: "extension_credential",
        source: { extensionId: "ext-1", label: "Builds", vaultItemId: "vi-1" },
        latest: { reason, title: "Service", text },
      });
    const state = seedState({
      notifications: [
        key("n-key", "account_changed", "octo-2"),
        key("n-soon", "expires_soon", "2026-12-10T12:00:00.000Z"),
      ],
      proposals: [],
    });
    const { router } = await renderApp(`/org/${ORG_ID}/notifications`, { api: createFakeApi(state) });
    await settle(10);
    const item = document.querySelector('.ib-list [data-n="n-key"]') as HTMLElement;
    expect(item.querySelector(".ib-row__line")?.textContent).toBe(
      "A chave de Service em Builds agora entra como octo-2. Confirme para continuar usando",
    );
    // The account is in the headline: the line under it says only where, never the account again.
    expect(item.querySelector(".ib-row__sub")?.textContent).toBe("Extensões");
    expect(item.querySelector(".nt-sys svg")).toBeTruthy();
    // An expiry's day is said in the person's calendar, never as the server's timestamp.
    const soon = document.querySelector('.ib-list [data-n="n-soon"]') as HTMLElement;
    expect(soon.querySelector(".ib-row__line")?.textContent).toStartWith("A chave de Service em Builds expira em ");
    expect(soon.querySelector(".ib-row__sub")?.textContent).toBe("Extensões");
    expect(soon.textContent).not.toContain("2026-12-10T");
    await click(item);
    await settle(4);
    const opened = document.querySelector("section.ib-read") as HTMLElement;
    await click(within(opened).getByRole("button", { name: "Abrir" }));
    await settle(4);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/settings/extensions`);
  });
});
