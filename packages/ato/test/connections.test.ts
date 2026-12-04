import { describe, expect, test } from "bun:test";
import {
  buildRequest,
  type CallSpec,
  type ConnectionSpec,
  connectionHost,
  headerAllowed,
  hostProblem,
  LOCAL_SUFFIXES,
  mapResult,
  parseConnections,
  pathTemplate,
  problemOf,
  type ResultSpec,
  SUPPORTED_CREDENTIALS,
  sendTagOf,
  worstProblem,
} from "../src/connections";
import { IssueList } from "../src/issues";
import { LIMITS } from "../src/limits";

/** A workspace token pasted once and sent as a bearer: the kind this version builds. */
const TOKEN = {
  get: "paste",
  parts: { token: { label: "Token" } },
  send: [{ header: "Authorization", scheme: "Bearer", value: "{token}" }],
};

const READ = { label: "Items", path: "/items", result: { list: "", key: "ref", fields: { ref: "id", name: "name" } } };

function read(connections: Record<string, unknown>) {
  const issues = new IssueList();
  const out = parseConnections({ ato: "2026-12", connections }, issues);
  return { out, issues: issues.items, codes: issues.items.map((i) => `${i.path} ${i.code}`) };
}

/** One connection named `api` on api.example.com, with `extra` over a workspace token and one read. */
const one = (extra: Record<string, unknown> = {}, calls: Record<string, unknown> = { items: READ }) =>
  read({ api: { label: "API", host: "api.example.com", credentials: { workspace: TOKEN }, calls, ...extra } });

const clean = (r: ReturnType<typeof read>) => {
  expect(r.codes).toEqual([]);
  return r.out.api as ConnectionSpec;
};

const call = (spec: Record<string, unknown>) => clean(one({}, { c: spec })).calls.c as CallSpec;

describe("hosts", () => {
  test("a public name passes; addresses, ports, uppercase, trailing dots, local names and single labels don't", () => {
    expect(connectionHost("api.github.com")).toBe("api.github.com");
    const refused: [string, string][] = [
      ["10.0.0.1", "not an address"],
      ["[::1]", "not an address"],
      ["localhost", "not a local name"],
      ["api.example.com:8443", "no port"],
      ["API.example.com", "lowercase"],
      ["api.example.com.", "no dot at the end"],
      ["x.local", "not a local name"],
      ["x.internal", "not a local name"],
      ["x.corp", "not a local name"],
      ["printer.lan", "not a local name"],
      ["single", "a name like"],
      ["a..b", "a name like"],
      ["-a.b", "a name like"],
      ["api_x.example.com", "letters, digits"],
    ];
    for (const [host, why] of refused) {
      expect(connectionHost(host)).toBeNull();
      expect(hostProblem(host)).toContain(why);
    }
  });

  test("the list of local suffixes holds the private ones a server must never call", () => {
    expect(LOCAL_SUFFIXES).toEqual(expect.arrayContaining([".local", ".internal", ".corp", ".intranet", ".lan"]));
  });

  test("a refused host is an issue with its reason; one connection per host", () => {
    expect(one({ host: "10.0.0.1" }).codes).toEqual(["connections.api.host ato.bad_host"]);
    const twice = read({
      a: { label: "A", host: "api.example.com", calls: { items: READ } },
      b: { label: "B", host: "api.example.com", calls: { items: READ } },
    });
    expect(twice.codes).toEqual(["connections.b.host ato.duplicate"]);
  });

  test("hosts the workspace sets or a sign-in names have their shape, and come later", () => {
    const fromSettings = one({
      host: { from: "settings", setting: "server" },
      settings: { server: { label: "Server", type: "host" } },
    });
    expect(fromSettings.codes).toEqual([
      "connections.api.settings ato.not_supported",
      "connections.api.host ato.not_supported",
    ]);
    const sub = one({
      host: { from: "settings", setting: "team", under: "desk.example.com" },
      settings: { team: { label: "Team", type: "subdomain" } },
    });
    expect(sub.codes).toContain("connections.api.host ato.not_supported");
    expect(sub.codes.filter((c) => !c.endsWith("not_supported"))).toEqual([]);
    expect(one({ host: { from: "settings", setting: "nope" } }).codes).toContain(
      "connections.api.host.setting ato.bad_value",
    );
    expect(one({ host: { from: "token", field: "instance_url", under: "x.local" } }).codes).toContain(
      "connections.api.host.under ato.bad_host",
    );
    expect(one({ host: { from: "elsewhere" } }).codes).toEqual(["connections.api.host ato.bad_host"]);
  });
});

describe("headers", () => {
  test("a package can't smuggle a cookie, a host, a length, a forward, a method override or our own names", () => {
    for (const name of [
      "Cookie",
      "Host",
      "Content-Length",
      "Transfer-Encoding",
      "X-Forwarded-For",
      "X-HTTP-Method-Override",
      "Sec-Fetch-Dest",
      "Agentes-Identity",
      "User-Agent",
      "Authorization",
      "Proxy-Authorization",
      "CF-Connecting-IP",
      "Bad Name",
    ]) {
      expect(headerAllowed(name)).toBe(false);
      expect(one({ headers: { [name]: "x" } }).codes).toEqual([`connections.api.headers.${name} ato.bad_header`]);
    }
    expect(headerAllowed("X-GitHub-Api-Version")).toBe(true);
    const ok = clean(one({ headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" } }));
    expect(ok.headers).toEqual({ Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" });
  });

  test("a value with a line break is refused, and a credential's header can't be a fixed one", () => {
    expect(one({ headers: { Accept: "a\r\nCookie: x" } }).codes).toEqual([
      "connections.api.headers.Accept ato.bad_header",
    ]);
    const keyed = one({
      credentials: { workspace: { ...TOKEN, send: [{ header: "X-Api-Key", value: "{token}" }] } },
      headers: { "x-api-key": "fixed" },
    });
    expect(keyed.codes).toEqual(["connections.api.headers.x-api-key ato.bad_header"]);
    expect(one({ headers: Object.fromEntries([...Array(9)].map((_, i) => [`X-H${i}`, "v"])) }).codes).toEqual([
      "connections.api.headers ato.bad_header",
    ]);
  });

  test("Authorization goes only through a credential's placement", () => {
    const spec = clean(one());
    expect(spec.credentials.workspace?.send).toEqual([
      { header: "Authorization", scheme: "Bearer", value: [{ part: "token" }] },
    ]);
  });
});

describe("credentials", () => {
  test("a workspace token pasted once is what this version builds", () => {
    expect(SUPPORTED_CREDENTIALS.workspace).toEqual(["paste"]);
    const spec = clean(
      one(
        {
          credentials: {
            workspace: {
              ...TOKEN,
              help: "A token with read access",
              url: "https://example.com/tokens/new",
              check: { call: "me", account: "login" },
              expiry: { header: "Token-Expiration" },
            },
          },
        },
        { me: { label: "Me", path: "/user", result: { fields: { login: "login" } } } },
      ),
    );
    expect(spec.credentials.workspace).toMatchObject({
      get: "paste",
      parts: { token: { label: "Token", secret: true, help: null } },
      url: "https://example.com/tokens/new",
      check: { call: "me", account: "login" },
      expiry: { header: "token-expiration" },
    });
  });

  test("every owner and kind parses; the kinds not built yet are refused with ato.not_supported", () => {
    const pairs: [string, unknown, string[]][] = [
      [
        "workspace",
        {
          get: "oauth",
          oauth: { authorize: "https://id.example.com/authorize", token: "https://api.example.com/token" },
          send: [{ header: "Authorization", scheme: "Bearer", value: "{access_token}" }],
        },
        ["get"],
      ],
      ["person", TOKEN, ["get"]],
      [
        "person",
        {
          get: "oauth",
          oauth: { authorize: "https://id.example.com/authorize", token: "https://api.example.com/token" },
          send: [{ header: "Authorization", scheme: "Bearer", value: "{access_token}" }],
        },
        ["get"],
      ],
    ];
    for (const [owner, cred, where] of pairs) {
      const r = one({ credentials: { [owner]: cred }, identity: true }, { items: { ...READ, credential: owner } });
      expect(r.codes).toEqual(where.map((w) => `connections.api.credentials.${owner}.${w} ato.not_supported`));
    }
    for (const get of ["link", "statement"]) {
      const r = one({
        identity: true,
        credentials: { workspace: TOKEN, person: { get } },
        ...(get === "link"
          ? {
              link: {
                path: "/agentes/link",
                personPage: "https://app.example.com/link",
                personConfirm: "/agentes/confirm",
              },
            }
          : {}),
      });
      expect(r.codes.every((c) => c.endsWith("ato.not_supported"))).toBe(true);
      expect(r.codes).toContain("connections.api.credentials.person.get ato.not_supported");
    }
    // link and statement are each person's, never the workspace's.
    expect(one({ credentials: { workspace: { get: "link" } } }).codes).toContain(
      "connections.api.credentials.workspace.get ato.bad_value",
    );
    // A statement names the person: only a host that is the author's own.
    expect(one({ credentials: { workspace: TOKEN, person: { get: "statement" } } }).codes).toContain(
      "connections.api.credentials.person.get ato.bad_value",
    );
  });

  test("placements name declared parts and place every secret part", () => {
    expect(
      one({ credentials: { workspace: { ...TOKEN, send: [{ header: "Authorization", value: "{nope}" }] } } }).codes,
    ).toEqual([
      "connections.api.credentials.workspace.send[0].value ato.bad_value",
      "connections.api.credentials.workspace.send ato.bad_value",
    ]);
    expect(
      one({ credentials: { workspace: { ...TOKEN, send: [{ header: "X-Version", value: "2" }] } } }).codes,
    ).toEqual(["connections.api.credentials.workspace.send ato.bad_value"]);
    expect(
      one({ credentials: { workspace: { ...TOKEN, parts: { token: { label: "T", secret: false } } } } }).codes,
    ).toContain("connections.api.credentials.workspace.parts ato.bad_value");
    expect(one({ credentials: { workspace: { ...TOKEN, send: [] } } }).codes).toEqual([
      "connections.api.credentials.workspace.send ato.bad_value",
    ]);
    expect(
      one({ credentials: { workspace: { ...TOKEN, send: [{ header: "Cookie", value: "{token}" }] } } }).codes,
    ).toEqual(["connections.api.credentials.workspace.send[0].header ato.bad_header"]);
  });

  test("Basic and keys in the address have their shape, and come later; a key in the address can't clash", () => {
    const basic = one({
      credentials: {
        workspace: {
          get: "paste",
          parts: { email: { label: "Email", secret: false }, token: { label: "Token" } },
          send: [{ basic: { user: "{email}/token", password: "{token}" } }],
        },
      },
    });
    expect(basic.codes).toEqual([
      "connections.api.credentials.workspace.parts ato.not_supported",
      "connections.api.credentials.workspace.send[0] ato.not_supported",
    ]);
    const query = one(
      { credentials: { workspace: { ...TOKEN, send: [{ query: "key", value: "{token}" }] } } },
      { items: { ...READ, query: { key: "x" } } },
    );
    expect(query.codes).toContain("connections.api.credentials.workspace.send[0] ato.duplicate");
    expect(query.codes).toContain("connections.api.credentials.workspace.send[0] ato.not_supported");
  });

  test("settings and {settings.x} have their shape, and come later", () => {
    const r = one(
      { settings: { account: { label: "Account", type: "number", min: 1, integer: true } } },
      { items: { ...READ, path: "/accounts/{settings.account}/items" } },
    );
    expect(r.codes).toEqual(["connections.api.settings ato.not_supported"]);
    expect(r.out.api?.calls.items?.path).toEqual(["accounts", { setting: "account" }, "items"]);
    expect(one({}, { items: { ...READ, path: "/accounts/{settings.nope}" } }).codes).toEqual([
      "connections.api.calls.items.path ato.bad_path",
    ]);
  });

  test("a link needs identity and a pasted workspace credential", () => {
    const link = {
      path: "/agentes/link",
      personPage: "https://app.example.com/link",
      personConfirm: "/agentes/confirm",
    };
    expect(one({ link }).codes).toEqual([
      "connections.api.link ato.bad_value",
      "connections.api.link ato.not_supported",
    ]);
    expect(one({ link: { path: "/agentes/{id}" }, identity: true }).codes).toContain(
      "connections.api.link.path ato.bad_path",
    );
    expect(one({ link: { ...link, personPage: "http://x.local/a" }, identity: true }).codes).toContain(
      "connections.api.link.personPage ato.bad_url",
    );
  });

  test("a check names a read of the connection with no required params, and its account a field of its record", () => {
    const calls = {
      me: { label: "Me", path: "/user", result: { fields: { login: "login" } } },
      item: {
        label: "Item",
        path: "/items/{id}",
        params: { id: { type: "text" } },
        result: { fields: { name: "name" } },
      },
    };
    expect(one({ credentials: { workspace: { ...TOKEN, check: { call: "nope" } } } }, calls).codes).toEqual([
      "connections.api.credentials.workspace.check.call ato.unknown_call",
    ]);
    expect(one({ credentials: { workspace: { ...TOKEN, check: { call: "item" } } } }, calls).codes).toEqual([
      "connections.api.credentials.workspace.check.call ato.bad_value",
    ]);
    expect(
      one({ credentials: { workspace: { ...TOKEN, check: { call: "me", account: "nope" } } } }, calls).codes,
    ).toEqual(["connections.api.credentials.workspace.check.account ato.bad_value"]);
  });

  test("a call uses the person's credential by default when the connection declares one, else the workspace's", () => {
    expect(call(READ).credential).toBe("workspace");
    const r = one({ identity: true, credentials: { workspace: TOKEN, person: { get: "statement" } } });
    expect(r.out.api?.calls.items?.credential).toBe("person");
    expect(one({}, { items: { ...READ, credential: "person" } }).codes).toEqual([
      "connections.api.calls.items.credential ato.bad_value",
    ]);
    expect(one({}, { items: { ...READ, credential: "either" } }).codes).toEqual([
      "connections.api.calls.items.credential ato.bad_value",
    ]);
    // A public service asks for nothing, and its calls can't name a credential.
    const open = read({ api: { label: "API", host: "api.example.com", calls: { items: READ } } });
    expect(open.codes).toEqual([]);
    expect(
      read({ api: { label: "API", host: "api.example.com", calls: { items: { ...READ, credential: "workspace" } } } })
        .codes,
    ).toEqual(["connections.api.calls.items.credential ato.bad_value"]);
  });

  test("the send tag changes when the kind or a placement does, not with the help text", () => {
    const base = clean(one());
    const helped = clean(one({ credentials: { workspace: { ...TOKEN, help: "Read only" } } }));
    const other = clean(
      one({ credentials: { workspace: { ...TOKEN, send: [{ header: "X-Api-Key", value: "{token}" }] } } }),
    );
    const scheme = clean(
      one({
        credentials: {
          workspace: { ...TOKEN, send: [{ header: "Authorization", scheme: "token", value: "{token}" }] },
        },
      }),
    );
    expect(sendTagOf(base, "workspace")).toBe(sendTagOf(helped, "workspace"));
    expect(sendTagOf(base, "workspace")).not.toBe(sendTagOf(other, "workspace"));
    expect(sendTagOf(base, "workspace")).not.toBe(sendTagOf(scheme, "workspace"));
    expect(sendTagOf(base, "person")).toBeNull();
  });
});

describe("calls", () => {
  test("path templates: each {param} a whole segment, nothing that escapes it", () => {
    expect(pathTemplate("/a/{b}/c")).toEqual(["a", { param: "b" }, "c"]);
    expect(pathTemplate("/")).toEqual([]);
    for (const bad of [
      "/a/v{b}",
      "/a/../b",
      "/a/./b",
      "/a//b",
      "/a/%2e",
      "/a?x",
      "/a#x",
      "/a/",
      "a/b",
      "/a b",
      "/a\\b",
      "/{settings.}",
    ]) {
      expect(pathTemplate(bad)).toBeNull();
    }
    expect(pathTemplate(`/${Array(13).fill("a").join("/")}`)).toBeNull();
    expect(one({}, { items: { ...READ, path: "/a/v{b}" } }).codes).toEqual([
      "connections.api.calls.items.path ato.bad_path",
    ]);
  });

  test("params: every {param} declared and in the path; nothing else in the path; no body on a read", () => {
    expect(one({}, { items: { ...READ, path: "/items/{id}" } }).codes).toEqual([
      "connections.api.calls.items.path ato.bad_param",
    ]);
    expect(one({}, { items: { ...READ, params: { id: { type: "text", in: "path" } } } }).codes).toEqual([
      "connections.api.calls.items.params.id.in ato.bad_param",
    ]);
    expect(one({}, { items: { ...READ, params: { q: { type: "text", in: "body" } } } }).codes).toEqual([
      "connections.api.calls.items.params.q.in ato.bad_param",
    ]);
    expect(one({}, { items: { ...READ, path: "/items/{id}", params: { id: { type: "boolean" } } } }).codes).toEqual([
      "connections.api.calls.items.params.id.type ato.bad_param",
    ]);
    expect(
      one({}, { items: { ...READ, path: "/items/{id}", params: { id: { type: "text", required: false } } } }).codes,
    ).toEqual(["connections.api.calls.items.params.id.required ato.bad_param"]);
    expect(
      one({}, { items: { ...READ, query: { state: "open" }, params: { state: { type: "text" } } } }).codes,
    ).toEqual(["connections.api.calls.items.params.state ato.bad_param"]);
    const c = call({ ...READ, path: "/items/{id}", params: { id: { type: "number" }, q: { type: "text", max: 40 } } });
    expect(c.params.id).toMatchObject({ in: "path", required: true });
    expect(c.params.q).toMatchObject({ in: "query", required: false, max: 40 });
    const w = call({ label: "Add", method: "POST", path: "/items", params: { name: { type: "text" } } });
    expect(w.params.name?.in).toBe("body");
  });

  test("a read keeps something and is never sensitive; a write asks first unless it says not", () => {
    expect(one({}, { items: { label: "Items", path: "/items" } }).codes).toEqual([
      "connections.api.calls.items.result ato.required",
    ]);
    expect(one({}, { items: { ...READ, sensitive: true } }).codes).toEqual([
      "connections.api.calls.items.sensitive ato.bad_value",
    ]);
    expect(call({ label: "Run", method: "POST", path: "/run" })).toMatchObject({
      sensitive: true,
      result: null,
      agents: true,
    });
    expect(call({ label: "Run", method: "POST", path: "/run", sensitive: false }).sensitive).toBe(false);
    expect(one({}, { items: { ...READ, method: "HEAD" } }).codes).toEqual([
      "connections.api.calls.items.method ato.bad_value",
    ]);
  });

  test("errors word only known problems, never busy", () => {
    expect(call({ ...READ, errors: { not_found: "No such item" } }).errors).toEqual({ not_found: "No such item" });
    expect(one({}, { items: { ...READ, errors: { busy: "x", teapot: "y" } } }).codes).toEqual([
      "connections.api.calls.items.errors.busy ato.bad_value",
      "connections.api.calls.items.errors.teapot ato.bad_value",
    ]);
  });

  test("too many connections, calls, params and fields", () => {
    const many = Object.fromEntries(
      [...Array(LIMITS.connections + 1)].map((_, i) => [
        `c${i}`,
        { label: "C", host: `api${i}.example.com`, calls: { items: READ } },
      ]),
    );
    expect(read(many).codes).toEqual(["connections ato.too_many"]);
    const calls = Object.fromEntries([...Array(LIMITS.callsPerConnection + 1)].map((_, i) => [`c${i}`, READ]));
    expect(one({}, calls).codes).toEqual(["connections.api.calls ato.too_many"]);
    const params = Object.fromEntries([...Array(LIMITS.paramsPerCall + 1)].map((_, i) => [`p${i}`, { type: "text" }]));
    expect(one({}, { items: { ...READ, params } }).codes).toEqual(["connections.api.calls.items.params ato.too_many"]);
    const fields = Object.fromEntries([...Array(LIMITS.resultFields + 1)].map((_, i) => [`f${i}`, "x"]));
    expect(one({}, { items: { ...READ, result: { fields } } }).codes).toEqual([
      "connections.api.calls.items.result.fields ato.too_many",
    ]);
  });

  test("results: a record or a list with a key among its fields; paths of up to 8 keys; field names, not id", () => {
    expect(one({}, { items: { ...READ, result: { list: "", key: "nope", fields: { name: "name" } } } }).codes).toEqual([
      "connections.api.calls.items.result.key ato.bad_result",
    ]);
    expect(one({}, { items: { ...READ, result: { fields: { id: "id" } } } }).codes).toContain(
      "connections.api.calls.items.result.fields.id ato.bad_result",
    );
    expect(one({}, { items: { ...READ, result: { fields: { a: "a.b.c.d.e.f.g.h.i" } } } }).codes).toEqual([
      "connections.api.calls.items.result.fields.a ato.bad_result",
    ]);
    expect(one({}, { items: { ...READ, result: { fields: { a: { path: "a", type: "money" } } } } }).codes).toEqual([
      "connections.api.calls.items.result.fields.a.type ato.bad_result",
    ]);
    expect(one({}, { items: { ...READ, result: { fields: { a: { path: "a", item: "x" } } } } }).codes).toEqual([
      "connections.api.calls.items.result.fields.a.item ato.bad_result",
    ]);
    expect(one({}, { items: { ...READ, result: { list: "", key: "a", max: 101, fields: { a: "a" } } } }).codes).toEqual(
      ["connections.api.calls.items.result.max ato.bad_result"],
    );
    expect(
      call({ ...READ, result: { at: "resources.core", fields: { left: { path: "remaining", type: "number" } } } })
        .result,
    ).toEqual({
      kind: "record",
      at: ["resources", "core"],
      fields: { left: { path: ["remaining"], type: "number", item: [], max: 500 } },
    });
  });

  test("unknown keys are named, and a bad name is refused", () => {
    expect(one({ colour: "red" }).codes).toEqual(["connections.api.colour ato.unknown_key"]);
    expect(read({ "Bad-Name": { label: "x", host: "api.example.com", calls: { items: READ } } }).codes).toEqual([
      "connections.Bad-Name ato.bad_name",
    ]);
    expect(one({}, { "do-it": READ }).codes).toEqual(["connections.api.calls.do-it ato.bad_name"]);
    const issues = new IssueList();
    parseConnections({ connections: {} }, issues);
    expect(issues.items.map((i) => i.code)).toEqual(["ato.version"]);
  });
});

describe("buildRequest", () => {
  const pulls = call({
    label: "Pulls",
    path: "/repos/{owner}/{repo}/pulls",
    query: { state: "open", per_page: "20" },
    params: {
      owner: { type: "text", max: 10 },
      repo: { type: "text" },
      sort: { type: "text", choices: ["updated", "created"] },
      page: { type: "number", min: 1, max: 5, integer: true },
      draft: { type: "boolean" },
    },
    result: { list: "", key: "n", fields: { n: { path: "number", type: "number" } } },
  });

  test("values fill whole segments, encoded: a / ? # or % never reaches another endpoint", () => {
    const r = buildRequest(pulls, { owner: "a/b", repo: "x?y#z%" });
    expect(r).toEqual({
      ok: true,
      path: "/repos/a%2Fb/x%3Fy%23z%25/pulls",
      query: [
        ["state", "open"],
        ["per_page", "20"],
      ],
      body: null,
    });
    expect(buildRequest(pulls, { owner: "..", repo: "r" })).toEqual({ ok: false, why: 'owner can\'t be ".."' });
    expect(buildRequest(pulls, { owner: ".", repo: "r" }).ok).toBe(false);
    expect(buildRequest(pulls, { owner: 12, repo: "r" })).toMatchObject({ ok: true, path: "/repos/12/r/pulls" });
  });

  test("required params, choices, bounds, integers and unknown names", () => {
    expect(buildRequest(pulls, { owner: "a" })).toEqual({ ok: false, why: "repo is required" });
    expect(buildRequest(pulls, { owner: "a", repo: "" })).toEqual({ ok: false, why: "repo is required" });
    expect(buildRequest(pulls, { owner: "a".repeat(11), repo: "r" }).ok).toBe(false);
    expect(buildRequest(pulls, { owner: "a", repo: "r", sort: "random" }).ok).toBe(false);
    expect(buildRequest(pulls, { owner: "a", repo: "r", page: 0 }).ok).toBe(false);
    expect(buildRequest(pulls, { owner: "a", repo: "r", page: 6 }).ok).toBe(false);
    expect(buildRequest(pulls, { owner: "a", repo: "r", page: 1.5 }).ok).toBe(false);
    expect(buildRequest(pulls, { owner: "a", repo: "r", page: "2" }).ok).toBe(false);
    expect(buildRequest(pulls, { owner: "a", repo: "r", other: 1 })).toEqual({ ok: false, why: "unknown param other" });
  });

  test("the query is the fixed entries first, then the params present in order; booleans as words", () => {
    expect(buildRequest(pulls, { owner: "a", repo: "r", draft: false, page: 2, sort: "updated" })).toMatchObject({
      query: [
        ["state", "open"],
        ["per_page", "20"],
        ["sort", "updated"],
        ["page", "2"],
        ["draft", "false"],
      ],
    });
    expect(buildRequest(pulls, { owner: "a", repo: "r", sort: null }).ok).toBe(true);
  });

  test("a body only for writes, of the body params present", () => {
    const add = call({
      label: "Add",
      method: "POST",
      path: "/items/{list}",
      params: {
        list: { type: "text" },
        name: { type: "text" },
        done: { type: "boolean" },
        q: { type: "text", in: "query" },
      },
    });
    expect(buildRequest(add, { list: "l", name: "n", q: "x" })).toEqual({
      ok: true,
      path: "/items/l",
      query: [["q", "x"]],
      body: { name: "n" },
    });
    expect(buildRequest(add, { list: "l" })).toMatchObject({ body: null });
    expect(buildRequest(add, { list: "x".repeat(70).replace(/x/g, "é") }).ok).toBe(false);
  });

  test("a setting fills its segment; unset, nothing is built", () => {
    const c: CallSpec = {
      ...pulls,
      path: ["accounts", { setting: "account" }, "items"],
      params: {},
      query: { team: "{settings.team}" },
    };
    expect(buildRequest(c, {}, { account: 7, team: "a" })).toMatchObject({
      ok: true,
      path: "/accounts/7/items",
      query: [["team", "a"]],
    });
    expect(buildRequest(c, {}, { team: "a" }).ok).toBe(false);
    expect(buildRequest(c, {}, { account: 7 }).ok).toBe(false);
  });
});

describe("mapResult", () => {
  const list = (fields: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    call({
      ...READ,
      result: {
        list: "items",
        key: "n",
        max: 4,
        fields: { n: { path: "number", type: "number" }, ...fields },
        ...extra,
      },
    }).result as ResultSpec;

  test("a record from the root or from at; a field the answer lacks is null", () => {
    const rec = call({
      ...READ,
      result: { at: "resources.core", fields: { left: { path: "remaining", type: "number" }, gone: "gone" } },
    }).result as ResultSpec;
    expect(mapResult(rec, { resources: { core: { remaining: 4999 } } })).toEqual({
      ok: true,
      value: { left: 4999, gone: null },
    });
    expect(mapResult(rec, { resources: { core: [1] } })).toEqual({ ok: false });
    expect(mapResult(rec, { resources: null })).toEqual({ ok: false });
  });

  test("a list keeps its first max items, skips what isn't an object, has no key or repeats one, and gives each an id", () => {
    const spec = list({ title: "title" });
    const answer = {
      items: [
        { number: 1, title: "a" },
        5,
        { title: "no key" },
        { number: 1, title: "again" },
        { number: 2, title: "past max" },
      ],
    };
    expect(mapResult(spec, answer)).toEqual({ ok: true, value: [{ id: "1", n: 1, title: "a" }] });
    expect(mapResult(spec, { items: { number: 1 } })).toEqual({ ok: false });
    const root = call({ ...READ, result: { list: "", key: "n", fields: { n: "name" } } }).result as ResultSpec;
    expect(mapResult(root, [{ name: "x" }, { name: "y" }])).toEqual({
      ok: true,
      value: [
        { id: "x", n: "x" },
        { id: "y", n: "y" },
      ],
    });
    expect(mapResult(root, { not: "a list" })).toEqual({ ok: false });
  });

  test("each type keeps only what it says", () => {
    const spec = call({
      ...READ,
      result: {
        fields: {
          t: { path: "t", max: 3 },
          n: { path: "n", type: "number" },
          s: { path: "s", type: "number" },
          b: { path: "b", type: "boolean" },
          d: { path: "d", type: "date" },
          bad: { path: "bad", type: "date" },
          u: { path: "u", type: "url" },
          js: { path: "js", type: "url" },
          p: { path: "p", type: "present" },
          z: { path: "z", type: "present" },
          l: { path: "l", type: "texts", item: "login" },
          w: { path: "w", type: "texts" },
          many: { path: "many", type: "texts" },
          idx: "labels.0.name",
          num: "num",
        },
      },
    }).result as ResultSpec;
    const r = mapResult(spec, {
      t: "abcdef",
      n: 3,
      s: "3",
      b: true,
      d: "2026-12-01T10:00:00Z",
      bad: "soon",
      u: "https://example.com/a",
      js: "javascript:alert(1)",
      p: {},
      z: null,
      l: [{ login: "ana" }, { login: 7 }, { other: 1 }, "x"],
      w: ["a", 1, null, true],
      many: [...Array(60)].map((_, i) => `x${i}`),
      labels: [{ name: "bug" }],
      num: 42,
    });
    expect(r.ok).toBe(true);
    const v = (r as { value: Record<string, unknown> }).value;
    expect(v).toMatchObject({
      t: "abc",
      n: 3,
      s: null,
      b: true,
      d: "2026-12-01T10:00:00Z",
      bad: null,
      u: "https://example.com/a",
      js: null,
      p: true,
      z: false,
      l: ["ana", "7"],
      w: ["a", "1", "true"],
      idx: "bug",
      num: "42",
    });
    expect((v.many as string[]).length).toBe(50);
  });

  test("a mapped value past the cap is a bad answer", () => {
    const spec = list({ big: { path: "big", max: 4000 } }, { max: 100 });
    const big = "x".repeat(4000);
    const items = [...Array(100)].map((_, i) => ({ number: i, big }));
    expect(mapResult(spec, { items })).toEqual({ ok: false });
  });
});

describe("problemOf", () => {
  const now = new Date("2026-12-04T12:00:00.000Z");
  const h = (headers: Record<string, string> = {}) => new Headers(headers);

  test("each status reads as its problem", () => {
    expect(problemOf(301, h(), now)).toEqual({ code: "moved", status: 301, retryAt: null });
    expect(problemOf(401, h(), now).code).toBe("key_refused");
    expect(problemOf(403, h(), now).code).toBe("forbidden");
    expect(problemOf(404, h(), now).code).toBe("not_found");
    expect(problemOf(410, h(), now).code).toBe("not_found");
    expect(problemOf(422, h(), now).code).toBe("rejected");
    expect(problemOf(500, h(), now).code).toBe("unavailable");
    expect(problemOf(200, h(), now).code).toBe("unavailable");
  });

  test("a limit says when to try again, never more than an hour ahead", () => {
    const reset = Math.floor(now.getTime() / 1000) + 600;
    expect(problemOf(403, h({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) }), now)).toEqual({
      code: "rate_limited",
      status: 403,
      retryAt: "2026-12-04T12:10:00.000Z",
    });
    expect(problemOf(403, h({ "retry-after": "30" }), now).retryAt).toBe("2026-12-04T12:00:30.000Z");
    expect(problemOf(429, h({ "retry-after": "Fri, 04 Dec 2026 12:05:00 GMT" }), now).retryAt).toBe(
      "2026-12-04T12:05:00.000Z",
    );
    expect(problemOf(429, h({ "ratelimit-reset": "90" }), now).retryAt).toBe("2026-12-04T12:01:30.000Z");
    expect(problemOf(429, h(), now).retryAt).toBe("2026-12-04T12:01:00.000Z");
    expect(problemOf(429, h({ "retry-after": "999999" }), now).retryAt).toBe("2026-12-04T13:00:00.000Z");
  });

  test("an identity host's own code wins over its status", () => {
    expect(problemOf(401, h(), now, "account_not_linked").code).toBe("key_refused");
    expect(problemOf(403, h(), now, "link_pending").code).toBe("link_pending");
    expect(problemOf(403, h(), now, "person_not_linked").code).toBe("account_missing");
    expect(problemOf(403, h(), now, "person_disabled").code).toBe("account_refused");
    expect(problemOf(401, h(), now, "invalid_identity").code).toBe("unavailable");
    expect(problemOf(404, h(), now, "something_else").code).toBe("not_found");
  });

  test("the worst of several problems is the most severe", () => {
    expect(worstProblem([null, { code: "not_found" }, { code: "key_refused" }])?.code).toBe("key_refused");
    expect(worstProblem([null, null])).toBeNull();
  });
});
