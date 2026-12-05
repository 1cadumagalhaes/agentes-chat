import { describe, expect, test } from "bun:test";
import { type Bundle, readPackage } from "../src/bundle";
import type { CallInput, CallOutcome } from "../src/connections";
import { isAppNotice, type RButton, type RFrame, type RNode, type RPage } from "../src/nodes";
import { AtoController, type AtoHost, type ConfirmRequest } from "../src/runtime";
import { files, MANIFEST, SCHEMA, settle, view } from "./helpers";

/**
 * Screens that read outside services (ADR 0276 §4): what the checker refuses in a view, and what the runtime sends,
 * shows and asks. The host here is a fake of our server's calls route: nothing leaves the test.
 */

const TOKEN = {
  get: "paste",
  parts: { token: { label: "Token" } },
  send: [{ header: "Authorization", scheme: "Bearer", value: "{token}" }],
};

const CONNECTIONS = {
  ato: "2026-12",
  connections: {
    svc: {
      label: "Service",
      host: "api.example.com",
      credentials: { workspace: TOKEN },
      calls: {
        repos: {
          label: "Repositories",
          path: "/repos",
          result: { list: "", key: "ref", fields: { ref: "id", name: "name" } },
        },
        checks: {
          label: "Checks",
          path: "/repos/{repo}/checks",
          params: { repo: { type: "text", max: 40 } },
          result: { fields: { state: "state" } },
        },
        runs: {
          label: "Runs",
          path: "/repos/{repo}/runs",
          params: { repo: { type: "text", max: 40 } },
          result: { list: "", key: "ref", fields: { ref: "id", status: "status" } },
          errors: { not_found: "That repository is gone." },
        },
        rerun: {
          label: "Run again",
          method: "POST",
          path: "/runs/{id}/rerun",
          params: { id: { type: "text", max: 20 } },
        },
        note: {
          label: "Add a note",
          method: "POST",
          path: "/notes",
          sensitive: false,
          params: { text: { type: "text", in: "body", max: 20 } },
          result: { fields: { ref: "id" } },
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
};

const page = (children: unknown[], actions: unknown[] = []) => ({ type: "Page", title: "Home", actions, children });

function pkg(root: unknown, extra: Record<string, unknown> = {}, more: Record<string, unknown> = {}) {
  return readPackage(
    files({
      "extension.json": MANIFEST,
      "data/schema.json": SCHEMA,
      "connections.json": CONNECTIONS,
      "views/home.json": view(root, extra),
      ...more,
    }),
  );
}

const codes = (read: ReturnType<typeof readPackage>) =>
  read.ok ? [] : read.issues.map((i) => `${i.file} ${i.path} ${i.code}`);

function ok(read: ReturnType<typeof readPackage>): Bundle {
  if (!read.ok) throw new Error(read.issues.map((i) => `${i.file} ${i.path} ${i.code}: ${i.message}`).join("\n"));
  return read.bundle;
}

const button = (label: string, press: unknown) => ({ type: "Button", label, on: { press } });

describe("what the checker refuses in a view", () => {
  test("a call query takes from, params, when and each, names a declared read, and gives what the call needs", () => {
    const read = pkg(page([]), {
      data: {
        a: { from: "svc.runs", params: { repo: "x" }, where: { a: 1 } },
        b: { from: "svc.nope" },
        c: { from: "nope.runs" },
        d: { from: "svc.rerun", params: { id: "1" } },
        e: { from: "svc.runs", params: { repo: "x", branch: "main" } },
        f: { from: "svc.runs", params: { repo: "x".repeat(41) } },
        g: { from: "svc.runs" },
        h: { from: "svc.runs", params: { repo: "x" }, when: "state.tab" },
      },
    });
    expect(codes(read).sort()).toEqual(
      [
        "views/home.json data.a.where ato.unknown_key",
        "views/home.json data.b.from ato.unknown_call",
        "views/home.json data.c.from ato.unknown_connection",
        "views/home.json data.d.from ato.bad_query",
        "views/home.json data.e.params.branch ato.unknown_param",
        "views/home.json data.f.params.repo ato.bad_value",
        "views/home.json data.g.params.repo ato.required",
        "views/home.json data.h.when ato.bad_value",
      ].sort(),
    );
  });

  test("each reads another query of the view, one level deep, and its params see the item", () => {
    const read = pkg(page([]), {
      data: {
        repos: { from: "svc.repos" },
        checks: { from: "svc.checks", each: "repos", params: { repo: "=item.name" } },
        deeper: { from: "svc.checks", each: "checks", params: { repo: "=item.of" } },
        self: { from: "svc.checks", each: "self", params: { repo: "x" } },
        missing: { from: "svc.checks", each: "nowhere", params: { repo: "x" } },
        noItem: { from: "svc.checks", params: { repo: "=item.name" } },
      },
    });
    expect(codes(read).sort()).toEqual(
      [
        "views/home.json data.deeper.each ato.bad_each",
        "views/home.json data.missing.each ato.bad_each",
        "views/home.json data.noItem.params.repo ato.bad_formula",
        "views/home.json data.self.each ato.bad_each",
      ].sort(),
    );
  });

  test("problem() and loading() name a query as written; problem() only a call query, and only a known code", () => {
    const text = (value: string) => ({ type: "Text", value });
    const read = pkg(
      page([
        text("=problem('runs')"),
        text("=problem(state.q)"),
        text("=problem('notes')"),
        text("=problem('runs', 'gone')"),
        text("=loading('nowhere') ? 'x' : 'y'"),
        text("=loading('notes') ? 'x' : 'y'"),
      ]),
      {
        state: { q: "runs" },
        data: { runs: { from: "svc.runs", params: { repo: "x" } }, notes: { from: "notes" } },
      },
    );
    expect(codes(read).sort()).toEqual(
      [
        "views/home.json root.children[1].value ato.bad_value",
        "views/home.json root.children[2].value ato.bad_value",
        "views/home.json root.children[3].value ato.bad_value",
        "views/home.json root.children[4].value ato.bad_value",
      ].sort(),
    );
  });

  test("what the view handles is recorded on it, by service and problem", () => {
    const bundle = ok(
      pkg(
        page([
          { type: "Empty", title: "Connect", visible: "=problem('runs', 'key_missing')" },
          { type: "Text", value: "=problem('me', 'forbidden') ? 'no' : 'yes'" },
        ]),
        {
          data: { runs: { from: "svc.runs", params: { repo: "x" } }, me: { from: "other.me" } },
        },
      ),
    );
    expect(bundle.views.home?.handled).toEqual(["other:forbidden", "svc:key_missing"]);
  });

  test("a view that reads an outside service has a Page at its root, where the app names a failed call", () => {
    const read = pkg({ type: "Stack", children: [] }, { data: { repos: { from: "svc.repos" } } });
    expect(codes(read)).toEqual(["views/home.json root ato.bad_view"]);
  });

  test("the call action: a declared call, its params, failed with failure, result after, and no confirm of its own when sensitive", () => {
    const read = pkg(
      page([
        button("a", { call: "svc.nope" }),
        button("b", { call: "svc.rerun", params: { id: "1" }, confirm: "Sure?", confirmLabel: "Go" }),
        button("c", { call: "svc.rerun" }),
        button("d", [
          { call: "svc.note", params: { text: "hi" }, failed: { toast: "=failure.text + failure.code" } },
          { toast: "=result.ref" },
        ]),
        button("e", { call: "svc.note", params: { text: "hi" }, confirm: "Add it?" }),
        button("f", [{ toast: "=failure.code" }]),
      ]),
    );
    expect(codes(read).sort()).toEqual(
      [
        "views/home.json root.children[0].on.press.call ato.unknown_call",
        "views/home.json root.children[1].on.press.confirm ato.bad_value",
        "views/home.json root.children[1].on.press.confirmLabel ato.bad_value",
        "views/home.json root.children[2].on.press.params.id ato.required",
        "views/home.json root.children[5].on.press[0].toast ato.bad_formula",
      ].sort(),
    );
  });

  test("a screen never draws a field that asks for a password or a key, by key, label or placeholder", () => {
    const form = (fields: unknown[]) => ({
      type: "Form",
      fields,
      on: { submit: { toast: "ok" } },
    });
    const read = pkg(
      page([
        form([{ key: "password", type: "text", label: "Word" }]),
        form([{ key: "name", type: "text", label: "Your API key" }]),
        form([{ key: "name", type: "text", label: "Name", placeholder: "Paste the token" }]),
        form([{ key: "name", type: "text", label: "Senha do banco" }]),
        form([{ key: "name", type: "text", label: "Client secret" }]),
        form([{ key: "name", type: "text", label: "Name", placeholder: "Your full name" }]),
        { ...form([{ field: "title", label: "Credentials" }]), table: "notes" },
      ]),
    );
    expect(codes(read).sort()).toEqual(
      [
        "views/home.json root.children[0].fields[0].key ato.bad_value",
        "views/home.json root.children[1].fields[0].label ato.bad_value",
        "views/home.json root.children[2].fields[0].placeholder ato.bad_value",
        "views/home.json root.children[3].fields[0].label ato.bad_value",
        "views/home.json root.children[4].fields[0].label ato.bad_value",
        "views/home.json root.children[6].fields[0].label ato.bad_value",
      ].sort(),
    );
  });

  test("a field's words are read whole: a passport or a secretariat is a field, a password or an API key in any of the app's languages is not", () => {
    const form = (fields: unknown[]) => ({ type: "Form", fields, on: { submit: { toast: "ok" } } });
    // Words that hold a credential's letters but name something else (a trip, a step by step, a department, a
    // heading, a reason), and keys that are no secret (an address to pay to, an objective's result).
    const fine = [
      "Passport",
      "Passagem aérea",
      "Passo a passo",
      "Secretaria",
      "Compass",
      "Bypass reason",
      "Chave Pix",
      "Key result",
    ];
    const fineKeys = [
      "passport_number",
      "passagemAerea",
      "passoAPasso",
      "secretaria",
      "compassHeading",
      "bypassReason",
    ];
    const allowed = pkg(
      page([
        form(fine.map((label, i) => ({ key: `f${i}`, type: "text", label, placeholder: label }))),
        form(fineKeys.map((key) => ({ key, type: "text", label: "Name" }))),
        { ...form([{ field: "title", label: "Passo a passo" }]), table: "notes" },
      ]),
    );
    expect(codes(allowed)).toEqual([]);

    // A password, a secret, a token or a key however it is written: an identifier's words, any case, plurals, and each
    // language the app speaks.
    const refused = [
      "Your password",
      "Senha do banco",
      "Contraseña",
      "Mot de passe",
      "Passwort",
      "Kennwort",
      "Wachtwoord",
      "ŞİFRE",
      "Kata sandi",
      "Nowe hasło",
      "Пароль",
      "パスワード",
      "비밀번호",
      "密码",
      "Client secret",
      "Access tokens",
      "Credenciais",
      "API keys",
      "Chave de API",
      "Clé d'API",
      "API-Schlüssel",
      "APIキー",
      "API 키",
      "API密钥",
      "Private key",
      "Chave secreta",
    ];
    const refusedKeys = [
      "password2",
      "senhaAtual",
      "clientSecret",
      "accessToken",
      "apiKey",
      "APIKey",
      "api_key",
      "passphrase",
    ];
    const read = pkg(
      page([
        form(refused.map((label, i) => ({ key: `f${i}`, type: "text", label }))),
        form(refusedKeys.map((key) => ({ key, type: "text", label: "Name" }))),
      ]),
    );
    expect(codes(read).sort()).toEqual(
      [
        ...refused.map((_, i) => `views/home.json root.children[0].fields[${i}].label ato.bad_value`),
        ...refusedKeys.map((_, i) => `views/home.json root.children[1].fields[${i}].key ato.bad_value`),
      ].sort(),
    );
  });
});

// ── The runtime ─────────────────────────────────────────────────────────────────────────────────────────────────────

interface Pending {
  inputs: CallInput[];
  resolve: (outcomes: CallOutcome[]) => void;
  reject: (error: Error) => void;
}

/**
 * A host whose `call` waits until the test answers it (`answer`), recording every batch; `query` answers from a table
 * of notes in memory.
 */
function callHost() {
  const batches: Pending[] = [];
  const confirms: ConfirmRequest[] = [];
  const toasts: { text: string; tone: string }[] = [];
  const failures: unknown[] = [];
  const problems: { code: string; service: string; retryAt: string | null; sent?: false }[] = [];
  let yes = true;
  const host: AtoHost = {
    locales: ["en"],
    user: { id: "u1", name: "Ana" },
    directory: { name: () => null },
    query: async () => ({
      rows: [{ id: "n1", createdAt: "", updatedAt: "", createdBy: "", updatedBy: "", title: "A" }],
    }),
    write: async () => ({ record: null }),
    confirm: async (request) => {
      confirms.push(request);
      return yes;
    },
    toast: (text, tone) => toasts.push({ text, tone }),
    failed: (_kind, error) => failures.push(error),
    openLink: () => {},
    copy: async () => {},
    ask: async () => true,
    call: (inputs) =>
      new Promise((resolve, reject) => {
        batches.push({ inputs, resolve, reject });
      }),
    problemText: (p) => {
      problems.push(p);
      return p.sent === false ? `bad values for ${p.service}` : `${p.code} at ${p.service}`;
    },
  };
  return {
    host,
    batches,
    confirms,
    toasts,
    failures,
    problems,
    deny: () => {
      yes = false;
    },
    /** Answers the oldest unanswered batch with `outcome(input)` for each input. */
    async answer(outcome: (input: CallInput) => CallOutcome) {
      const b = batches.find((x) => !(x as Pending & { done?: true }).done) as (Pending & { done?: true }) | undefined;
      if (!b) throw new Error("no batch waiting");
      b.done = true;
      b.resolve(b.inputs.map(outcome));
      await settle();
    },
  };
}

const fine = (value: unknown): CallOutcome => ({ ok: true, value: value as Record<string, unknown> });
const failed = (code: string, status: number | null = null): CallOutcome =>
  ({ ok: false, problem: { code, status, retryAt: null } }) as CallOutcome;

const top = (c: AtoController): RFrame => c.getSnapshot().at(-1) as RFrame;
const children = (c: AtoController) => (top(c).root as RPage | null)?.children ?? [];
const notices = (c: AtoController) =>
  children(c).filter((n): n is Extract<RNode, { type: "Notice" }> => n.type === "Notice");
const texts = (c: AtoController) =>
  children(c)
    .filter((n): n is Extract<RNode, { type: "Text" }> => n.type === "Text")
    .map((n) => n.value);

const REPOS = Array.from({ length: 12 }, (_, i) => ({ id: `r${i + 1}`, name: `repo${i + 1}` }));

/** Repositories, each one's checks, a tab of runs only while it's open, and the notes table. */
const DASHBOARD = {
  state: { tab: "home", repo: "repo1" },
  data: {
    repos: { from: "svc.repos" },
    checks: { from: "svc.checks", each: "repos", params: { repo: "=item.name" } },
    runs: { from: "svc.runs", params: { repo: "=state.repo" }, when: "=state.tab == 'runs'" },
    notes: { from: "notes" },
  },
};

const dashboard = (more: unknown[] = []) =>
  ok(
    pkg(
      page(
        [
          { type: "Text", value: "=count(data.repos) + ' repos'" },
          { type: "Text", value: "=loading('runs') ? 'Loading runs' : count(data.runs) + ' runs'" },
          { type: "Text", value: "=count(data.notes) + ' notes'" },
          ...more,
        ],
        [button("Runs", { set: { tab: "runs" } }), button("Refresh", { refresh: true })],
      ),
      DASHBOARD,
    ),
  );

describe("call queries in the runtime", () => {
  test("a view reads calls like tables: one batch on the first load, and it loads until they answer", async () => {
    const h = callHost();
    const c = new AtoController(dashboard(), h.host, { view: "home" });
    await settle();
    // The tab's call isn't open: only the repositories go; their checks wait for the list.
    expect(h.batches.map((b) => b.inputs)).toEqual([[{ connection: "svc", call: "repos", params: {} }]]);
    expect(top(c).loading).toBe(true);
    await h.answer(() => fine(REPOS.slice(0, 2)));
    expect(h.batches[1]?.inputs).toEqual([
      { connection: "svc", call: "checks", params: { repo: "repo1" } },
      { connection: "svc", call: "checks", params: { repo: "repo2" } },
    ]);
    expect(top(c).loading).toBe(true);
    await h.answer((i) => fine({ state: `ok-${i.params.repo}` }));
    expect(top(c).loading).toBe(false);
    expect(texts(c)).toEqual(["2 repos", "0 runs", "1 notes"]);
    expect(notices(c)).toEqual([]);
  });

  test("a tab's call goes only once it is open, and loading() says so until it answers", async () => {
    const h = callHost();
    const c = new AtoController(dashboard(), h.host, { view: "home" });
    await settle();
    await h.answer(() => fine([]));
    expect(h.batches.length).toBe(1);
    ((top(c).root as RPage).actions[0] as RButton).press();
    await settle();
    await new Promise((r) => setTimeout(r, 250));
    expect(h.batches[1]?.inputs).toEqual([{ connection: "svc", call: "runs", params: { repo: "repo1" } }]);
    expect(texts(c)[1]).toBe("Loading runs");
    await h.answer(() => fine([{ id: "1", status: "done" }]));
    expect(texts(c)[1]).toBe("1 runs");
  });

  test("an each fans out at most 10 calls, and a source read again sends only what changed", async () => {
    const h = callHost();
    const c = new AtoController(dashboard(), h.host, { view: "home" });
    await settle();
    await h.answer(() => fine(REPOS));
    expect(h.batches[1]?.inputs.length).toBe(10);
    expect(h.batches[1]?.inputs.at(-1)?.params).toEqual({ repo: "repo10" });
    await h.answer((i) => (i.params.repo === "repo3" ? failed("not_found", 404) : fine({ state: "green" })));
    // One entry per item, the item's id with its own answer and problem.
    const checks = (c as unknown as { frames: { queries: Map<string, { value: unknown }> }[] }).frames[0]?.queries.get(
      "checks",
    )?.value as { of: string; value: unknown; problem: unknown }[];
    expect(checks.length).toBe(10);
    expect(checks[0]).toEqual({ of: "r1", value: { state: "green" }, problem: null });
    expect(checks[2]).toEqual({ of: "r3", value: null, problem: { code: "not_found", status: 404, retryAt: null } });
    // One repository's problem belongs to its row: no notice above the view.
    expect(notices(c)).toEqual([]);
    // A refresh sends everything again, in one batch, its each's kept answers dropped.
    ((top(c).root as RPage).actions[1] as RButton).press();
    await settle();
    expect(h.batches[2]?.inputs.map((i) => i.call)).toEqual(["repos", ...Array(10).fill("checks")]);
  });

  test("an each whose source changed sends only the new items' calls", async () => {
    const h = callHost();
    const bundle = ok(
      pkg(page([], [button("More", { set: { more: true } })]), {
        state: { more: false },
        data: {
          repos: { from: "notes", limit: 5 },
          checks: { from: "svc.checks", each: "repos", params: { repo: "=item.title" } },
        },
      }),
    );
    let rows = [{ id: "n1", title: "a" }];
    const host = {
      ...h.host,
      query: async () => ({
        rows: rows.map((r) => ({ ...r, createdAt: "", updatedAt: "", createdBy: "", updatedBy: "" })),
      }),
    };
    const c = new AtoController(bundle, host, { view: "home" });
    await settle();
    expect(h.batches[0]?.inputs.map((i) => i.params.repo)).toEqual(["a"]);
    await h.answer(() => fine({ state: "green" }));
    rows = [
      { id: "n1", title: "a" },
      { id: "n2", title: "b" },
    ];
    c.invalidate("notes");
    await new Promise((r) => setTimeout(r, 200));
    await settle();
    // The table changed: its list reads again, and only the new item's call goes.
    expect(h.batches[1]?.inputs.map((i) => i.params.repo)).toEqual(["b"]);
  });

  test("a failed call never blanks the view: the app names it above, in its own words or the package's", async () => {
    const h = callHost();
    const c = new AtoController(dashboard(), h.host, { view: "home" });
    await settle();
    await h.answer(() => failed("key_refused", 401));
    await settle();
    expect(top(c).error).toBeNull();
    expect(top(c).loading).toBe(false);
    expect(texts(c)).toEqual(["0 repos", "0 runs", "1 notes"]);
    expect(notices(c)).toEqual([
      { type: "Notice", key: "notice:svc:key_refused", tone: "danger", title: null, text: "key_refused at Service" },
    ]);
    expect(h.failures).toEqual([]);
    // The package's own words win for the call that has them.
    ((top(c).root as RPage).actions[0] as RButton).press();
    await new Promise((r) => setTimeout(r, 250));
    await h.answer(() => failed("not_found", 404));
    expect(notices(c).map((n) => n.text)).toEqual(["key_refused at Service", "That repository is gone."]);
  });

  test("at most two notices, most severe first; a problem the view handles gets none, every other still does", async () => {
    const h = callHost();
    const bundle = ok(
      pkg(page([{ type: "Empty", title: "Connect the service", visible: "=problem('a', 'key_missing')" }]), {
        data: {
          a: { from: "svc.repos" },
          b: { from: "svc.runs", params: { repo: "x" } },
          c: { from: "other.me" },
          d: { from: "svc.checks", params: { repo: "x" } },
        },
      }),
    );
    const c = new AtoController(bundle, h.host, { view: "home" });
    await settle();
    await h.answer((i) =>
      i.call === "repos"
        ? failed("key_missing")
        : i.call === "runs"
          ? failed("rate_limited", 429)
          : i.call === "me"
            ? failed("unavailable", 503)
            : failed("forbidden", 403),
    );
    expect(children(c).map((n) => n.type)).toEqual(["Notice", "Notice", "Empty"]);
    expect(notices(c).map((n) => [n.key, n.tone])).toEqual([
      ["notice:svc:forbidden", "danger"],
      ["notice:svc:rate_limited", "warning"],
    ]);
  });

  test("the app's notices are told apart from the view's own, so a page's parts can leave them out", async () => {
    const h = callHost();
    const bundle = ok(
      pkg(
        page([
          { type: "Notice", text: "Runs start again at midnight." },
          { type: "Empty", title: "Connect the service", visible: "=problem('a', 'key_missing')" },
        ]),
        { data: { a: { from: "svc.repos" }, b: { from: "other.me" } } },
      ),
    );
    const c = new AtoController(bundle, h.host, { view: "home" });
    await settle();
    await h.answer((i) => (i.call === "repos" ? failed("key_missing") : failed("unavailable", 503)));
    // The view handles the first service not being connected; the other one not answering is the app's to say.
    expect(children(c).map((n) => [n.type, isAppNotice(n)])).toEqual([
      ["Notice", true],
      ["Notice", false],
      ["Empty", false],
    ]);
  });

  test("an each counts for a notice only when every entry failed with that problem", async () => {
    const h = callHost();
    const c = new AtoController(dashboard(), h.host, { view: "home" });
    await settle();
    await h.answer(() => fine(REPOS.slice(0, 3)));
    await h.answer(() => failed("rate_limited", 429));
    expect(notices(c).map((n) => n.key)).toEqual(["notice:svc:rate_limited"]);
  });

  test("the request itself failing is unavailable for every call, said once above the view", async () => {
    const h = callHost();
    const c = new AtoController(dashboard(), h.host, { view: "home" });
    await settle();
    h.batches[0]?.reject(new Error("offline"));
    await settle();
    expect(top(c).error).toBeNull();
    expect(notices(c).map((n) => n.text)).toEqual(["unavailable at Service"]);
    expect(h.failures).toEqual([]);
  });

  test("without the host's calls, every call is unavailable and nothing breaks", async () => {
    const h = callHost();
    const { call: _none, ...host } = h.host;
    const c = new AtoController(dashboard(), host, { view: "home" });
    await settle(10);
    expect(top(c).loading).toBe(false);
    expect(notices(c).map((n) => n.key)).toEqual(["notice:svc:unavailable"]);
  });

  test("a table's change never reads an outside service again", async () => {
    const h = callHost();
    const c = new AtoController(dashboard(), h.host, { view: "home" });
    await settle();
    await h.answer(() => fine([]));
    c.invalidate("notes");
    c.invalidate();
    await new Promise((r) => setTimeout(r, 200));
    expect(h.batches.length).toBe(1);
  });
});

describe("the call action", () => {
  const actions = (press: unknown) =>
    ok(pkg(page([], [button("Go", press)]), { state: { done: "", why: "", long: "x".repeat(21) } }));

  const press = async (c: AtoController) => {
    ((top(c).root as RPage).actions[0] as RButton).press();
    await settle();
  };

  test("a sensitive write runs only after the app's own confirmation, which no package words", async () => {
    const h = callHost();
    const c = new AtoController(actions([{ call: "svc.rerun", params: { id: "7" } }, { toast: "sent" }]), h.host, {
      view: "home",
    });
    await settle();
    await press(c);
    expect(h.confirms).toEqual([
      {
        text: null,
        body: null,
        action: null,
        op: null,
        call: { label: "Run again", service: "Service" },
        danger: false,
      },
    ]);
    expect(h.batches[0]?.inputs).toEqual([{ connection: "svc", call: "rerun", params: { id: "7" }, confirmed: true }]);
    await h.answer(() => fine(null));
    expect(h.toasts).toEqual([{ text: "sent", tone: "neutral" }]);
  });

  test("a no stops it: nothing is sent", async () => {
    const h = callHost();
    h.deny();
    const c = new AtoController(actions({ call: "svc.rerun", params: { id: "7" } }), h.host, { view: "home" });
    await settle();
    await press(c);
    expect(h.confirms.length).toBe(1);
    expect(h.batches).toEqual([]);
  });

  test("a plain write asks nothing, sends no confirmation, and the next actions see result", async () => {
    const h = callHost();
    const c = new AtoController(
      actions([{ call: "svc.note", params: { text: "hi" } }, { toast: "=result.ref" }]),
      h.host,
      { view: "home" },
    );
    await settle();
    await press(c);
    expect(h.confirms).toEqual([]);
    expect(h.batches[0]?.inputs).toEqual([{ connection: "svc", call: "note", params: { text: "hi" } }]);
    await h.answer(() => fine({ ref: "n-9" }));
    expect(h.toasts).toEqual([{ text: "n-9", tone: "neutral" }]);
  });

  test("a problem runs failed with failure, or is said in a toast; values the call can't take send nothing", async () => {
    const h = callHost();
    const c = new AtoController(
      actions({
        call: "svc.note",
        params: { text: "hi" },
        failed: { set: { why: "=failure.code + ' ' + failure.status + ' ' + failure.text" } },
      }),
      h.host,
      { view: "home" },
    );
    await settle();
    await press(c);
    await h.answer(() => failed("forbidden", 403));
    const state = (c as unknown as { frames: { state: Record<string, unknown> }[] }).frames[0]?.state;
    expect(state?.why).toBe("forbidden 403 forbidden at Service");

    const t = callHost();
    const toastOnly = new AtoController(actions({ call: "svc.note", params: { text: "hi" } }), t.host, {
      view: "home",
    });
    await settle();
    await press(toastOnly);
    await t.answer(() => failed("rate_limited", 429));
    expect(t.toasts).toEqual([{ text: "rate_limited at Service", tone: "danger" }]);

    const long = callHost();
    const tooLong = new AtoController(actions({ call: "svc.note", params: { text: "=state.long" } }), long.host, {
      view: "home",
    });
    await settle();
    await press(tooLong);
    expect(long.batches).toEqual([]);
    expect(long.toasts).toEqual([{ text: "bad values for Service", tone: "danger" }]);
    expect(long.problems).toEqual([{ code: "rejected", service: "Service", retryAt: null, sent: false }]);
  });

  test("nothing reads again by itself after a write: a refresh after it does", async () => {
    const h = callHost();
    const bundle = ok(
      pkg(page([], [button("Go", [{ call: "svc.note", params: { text: "hi" } }, { refresh: ["repos"] }])]), {
        data: { repos: { from: "svc.repos" } },
      }),
    );
    const c = new AtoController(bundle, h.host, { view: "home" });
    await settle();
    await h.answer(() => fine([]));
    ((top(c).root as RPage).actions[0] as RButton).press();
    await settle();
    expect(h.batches[1]?.inputs.map((i) => i.call)).toEqual(["note"]);
    await h.answer(() => fine({ ref: "x" }));
    expect(h.batches[2]?.inputs.map((i) => i.call)).toEqual(["repos"]);
  });
});
