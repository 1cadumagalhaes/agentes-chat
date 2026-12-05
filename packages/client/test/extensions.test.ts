import { describe, expect, test } from "bun:test";
import type { CallInput, CallOutcome, Connections } from "@agenteschat/ato";
import { AtoWriteError, type QueryInput } from "@agenteschat/ato/runtime";
import { QueryClient } from "@tanstack/react-query";
import { KEEPALIVE_MAX_CHARS } from "../src/api/http";
import {
  ApiError,
  applyExtensionEvent,
  createExtensionCallBatcher,
  createExtensionQueryBatcher,
  createExtensionsApi,
  createExtensionWriter,
  createRequester,
  type ExtensionQueryResult,
  type ExtensionsApi,
  keys,
  onExtensionRecords,
} from "../src/index";

// Extensions in the apps (ADR 0275 §8): a screen's queries go as one request, a refused write says what was wrong per
// field, and the workspace's events refresh what they touch.

const query = (table: string, extra: Partial<QueryInput> = {}): QueryInput => ({ table, where: [], ...extra });

function fakeApi(answer: (queries: QueryInput[]) => ExtensionQueryResult[] | Promise<ExtensionQueryResult[]>) {
  const calls: QueryInput[][] = [];
  const api = {
    query: async (_orgId: string, _extensionId: string, queries: QueryInput[]) => {
      calls.push(queries);
      return answer(queries);
    },
  } as unknown as ExtensionsApi;
  return { api, calls };
}

/** One service with a read and a write, as a checked bundle has them: the batcher only reads each call's method. */
const SERVICES = {
  svc: { calls: { items: { method: "GET" }, rerun: { method: "POST" } } },
} as unknown as Connections;

const read = (n: number): CallInput => ({ connection: "svc", call: "items", params: { n } });

function fakeCalls(answer?: (calls: CallInput[]) => CallOutcome[] | Promise<CallOutcome[]>) {
  const sent: CallInput[][] = [];
  const api = {
    runCalls: async (_orgId: string, _extensionId: string, calls: CallInput[]) => {
      sent.push(calls);
      return answer ? answer(calls) : calls.map((c) => ({ ok: true, value: { n: c.params.n ?? null } }));
    },
  } as unknown as ExtensionsApi;
  return { api, sent };
}

describe("a screen's calls of outside services (ADR 0276 §7.1)", () => {
  test("asked in the same moment go as one request, each answered in order", async () => {
    const { api, sent } = fakeCalls();
    const call = createExtensionCallBatcher(api, "org-1", "ext-1", SERVICES);
    const [a, b] = await Promise.all([call([read(1), read(2)]), call([read(3)])]);
    expect(sent.map((s) => s.map((c) => c.params.n))).toEqual([[1, 2, 3]]);
    expect(a).toEqual([
      { ok: true, value: { n: 1 } },
      { ok: true, value: { n: 2 } },
    ]);
    expect(b).toEqual([{ ok: true, value: { n: 3 } }]);
  });

  test("in chunks the server takes, and a write always alone", async () => {
    const { api, sent } = fakeCalls();
    const call = createExtensionCallBatcher(api, "org-1", "ext-1", SERVICES);
    const write: CallInput = { connection: "svc", call: "rerun", params: { id: "7" }, confirmed: true };
    const undeclared: CallInput = { connection: "svc", call: "nope", params: {} };
    await Promise.all([call(Array.from({ length: 40 }, (_, i) => read(i))), call([write]), call([undeclared])]);
    expect(sent.map((s) => s.length).sort((x, y) => x - y)).toEqual([1, 1, 8, 32]);
    expect(sent.find((s) => s[0]?.call === "rerun")).toEqual([write]);
  });

  test("a request that fails fails every call that waited on it: the screen says the service is unavailable", async () => {
    const { api } = fakeCalls(() => {
      throw new ApiError(503, "busy", "Busy");
    });
    const call = createExtensionCallBatcher(api, "org-1", "ext-1", SERVICES);
    const results = await Promise.allSettled([call([read(1)]), call([read(2)])]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
  });

  test("go to the extension's calls address, with nothing but the calls", async () => {
    const seen: unknown[] = [];
    const fetch = async (url: string, init: RequestInit) => {
      seen.push([url, init.method, JSON.parse(String(init.body))]);
      return new Response(JSON.stringify({ results: [{ ok: true, value: null }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const api = createExtensionsApi(createRequester({ fetch }));
    expect(await api.runCalls("org-1", "ext-1", [read(1)])).toEqual([{ ok: true, value: null }]);
    expect(seen).toEqual([
      [
        "/api/app/organizations/org-1/extensions/ext-1/calls",
        "POST",
        { calls: [{ connection: "svc", call: "items", params: { n: 1 } }] },
      ],
    ]);
  });
});

describe("a screen's queries", () => {
  test("made in the same moment go as one request, each answered on its own", async () => {
    const { api, calls } = fakeApi((queries) =>
      queries.map((q) =>
        q.table === "missing"
          ? { ok: false, error: { code: "extension.no_table", message: 'The extension has no table "missing"' } }
          : { ok: true, result: { value: q.table.length } },
      ),
    );
    const run = createExtensionQueryBatcher(api, "org-1", "ext-1");
    const [deals, missing, people] = await Promise.allSettled([
      run(query("deals", { count: true })),
      run(query("missing")),
      run(query("people", { count: true })),
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.map((q) => q.table)).toEqual(["deals", "missing", "people"]);
    expect(deals).toEqual({ status: "fulfilled", value: { value: 5 } });
    expect(people).toEqual({ status: "fulfilled", value: { value: 6 } });
    expect(missing.status).toBe("rejected");
    const error = (missing as PromiseRejectedResult).reason;
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("extension.no_table");
  });

  test("more than the server takes at once go as several requests; later ones as a new batch", async () => {
    const { api, calls } = fakeApi((queries) => queries.map(() => ({ ok: true, result: { rows: [] } })));
    const run = createExtensionQueryBatcher(api, "org-1", "ext-1");
    await Promise.all(Array.from({ length: 15 }, (_, i) => run(query(`t${i}`))));
    expect(calls.map((c) => c.length)).toEqual([12, 3]);
    await run(query("later"));
    expect(calls.map((c) => c.length)).toEqual([12, 3, 1]);
  });

  test("a request that fails fails every query in it", async () => {
    const { api } = fakeApi(() => {
      throw new ApiError(503, "busy", "Busy");
    });
    const run = createExtensionQueryBatcher(api, "org-1", "ext-1");
    const results = await Promise.allSettled([run(query("a")), run(query("b"))]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
  });

  test("go with the person's language, for the texts of content that came with the package (ADR 0275 §12)", async () => {
    const calls: unknown[] = [];
    const fetch = async (url: string, init: RequestInit) => {
      calls.push([url, init.method]);
      return new Response(JSON.stringify({ results: [{ ok: true, result: { value: 3 } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const run = createExtensionQueryBatcher(createExtensionsApi(createRequester({ fetch })), "org-1", "ext-1", "pt-BR");
    expect(await run(query("courses", { count: true }))).toEqual({ value: 3 });
    expect(calls).toEqual([["/api/app/organizations/org-1/extensions/ext-1/query?locale=pt-BR", "POST"]]);
  });
});

describe("a screen's writes", () => {
  const problems = [{ field: "title", code: "required", message: "Required" }];
  const api = (error: unknown) =>
    ({
      write: async () => {
        throw error;
      },
    }) as unknown as ExtensionsApi;

  test("fields the server refused come back per field, for the form to show", async () => {
    const write = createExtensionWriter(
      api(new ApiError(422, "extension.invalid_record", "Some fields need a fix", { problems })),
      "org-1",
      "ext-1",
    );
    const error = await write({ op: "insert", table: "deals", values: {} }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AtoWriteError);
    expect((error as AtoWriteError).problems).toEqual(problems);
  });

  test("any other refusal stays the server's error", async () => {
    const refused = new ApiError(409, "extension.confirm_needed", "This needs a confirmation");
    const write = createExtensionWriter(api(refused), "org-1", "ext-1");
    expect(await write({ op: "delete", table: "deals", id: "d1" }).catch((e: unknown) => e)).toBe(refused);
  });

  test("the record the server saved is what the runtime gets", async () => {
    const calls: unknown[] = [];
    const record = {
      id: "r1",
      title: "Acme",
      createdAt: "2026-01-05T12:00:00.000Z",
      updatedAt: "2026-01-05T12:00:00.000Z",
      createdBy: "user:u1",
      updatedBy: "user:u1",
    };
    const fetch = async (url: string, init: RequestInit) => {
      calls.push([url, init.method, init.body]);
      return new Response(JSON.stringify({ record }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const write = createExtensionWriter(createExtensionsApi(createRequester({ fetch })), "org-1", "ext-1");
    expect(await write({ op: "insert", table: "deals", values: { title: "Acme" } })).toEqual({ record });
    expect(calls).toEqual([
      [
        "/api/app/organizations/org-1/extensions/ext-1/records",
        "POST",
        '{"op":"insert","table":"deals","values":{"title":"Acme"}}',
      ],
    ]);
  });

  test("a video's save outlives the page, with the same cookie and headers; a too big one goes as usual", async () => {
    const sent: RequestInit[] = [];
    const fetch = async (_url: string, init: RequestInit) => {
      sent.push(init);
      return new Response(JSON.stringify({ record: null }), { status: 200 });
    };
    const write = createExtensionWriter(createExtensionsApi(createRequester({ fetch })), "org-1", "ext-1");
    const save = { op: "update" as const, table: "progress", id: "p1", values: { position: 42 } };
    await write(save, { keepalive: true });
    await write(save);
    await write({ ...save, values: { note: "x".repeat(KEEPALIVE_MAX_CHARS) } }, { keepalive: true });
    expect(sent.map((init) => init.keepalive)).toEqual([true, undefined, undefined]);
    // The same request otherwise: the session's cookie and the JSON the API takes as a write (CSRF).
    expect(sent[0]).toMatchObject({
      method: "POST",
      credentials: "same-origin",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(save),
    });
    expect({ ...sent[0], keepalive: undefined }).toEqual({ ...sent[1], keepalive: undefined });
  });
});

describe("the workspace's events", () => {
  test("records changed reach only the open screens of that install", () => {
    const qc = new QueryClient();
    const heard: string[] = [];
    const stop = onExtensionRecords("org-1", "ext-1", (table) => heard.push(`ext-1:${table}`));
    const other = onExtensionRecords("org-1", "ext-2", (table) => heard.push(`ext-2:${table}`));
    expect(
      applyExtensionEvent(qc, "org-1", { type: "extension.records", extensionId: "ext-1", table: "deals" } as never),
    ).toBe(true);
    stop();
    applyExtensionEvent(qc, "org-1", { type: "extension.records", extensionId: "ext-1", table: "people" } as never);
    other();
    expect(heard).toEqual(["ext-1:deals"]);
  });

  test("an install that changed is read again; a removed one is dropped; other events aren't ours", async () => {
    const qc = new QueryClient();
    qc.setQueryData(keys.extensionList("org-1", "en"), []);
    qc.setQueryData(keys.extension("org-1", "ext-1", "en"), { id: "ext-1" });
    applyExtensionEvent(qc, "org-1", { type: "extension.changed", extensionId: "ext-1" } as never);
    expect(qc.getQueryState(keys.extensionList("org-1", "en"))?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.extension("org-1", "ext-1", "en"))?.isInvalidated).toBe(true);
    applyExtensionEvent(qc, "org-1", { type: "extension.changed", extensionId: "ext-1", deleted: true } as never);
    expect(qc.getQueryData(keys.extension("org-1", "ext-1", "en"))).toBeUndefined();
    expect(applyExtensionEvent(qc, "org-1", { type: "dashboard.changed" })).toBe(false);
  });
});
