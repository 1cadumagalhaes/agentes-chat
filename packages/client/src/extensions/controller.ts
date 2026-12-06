import {
  type CallInput,
  type CallOutcome,
  type Connections,
  type FieldProblem,
  LIMITS,
  type ProblemCode,
  type Scalar,
  type SystemField,
  type ViewParams,
} from "@agenteschat/ato";
import {
  type AgentRunRequest,
  AtoController,
  type AtoHost,
  AtoWriteError,
  type QueryInput,
  type QueryResult,
  type RFrame,
  type WriteInput,
  type WriteOptions,
} from "@agenteschat/ato/runtime";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useApi } from "../api/context";
import { ApiError } from "../api/http";
import type { ExtensionsApi } from "./api";
import { onExtensionRecords } from "./realtime";
import type { ExtensionDetail } from "./types";

/**
 * An extension's screen in an app (ADR 0275 §8): the Ato runtime (`AtoController`) over this workspace's API. The app
 * gives what only it has (the person, their languages, names, its own dialogs, toasts and navigation: `AtoPlatform`)
 * and draws the frames the runtime resolves with its own components. Queries made in the same moment go as one
 * request, and so do calls of its outside services (ADR 0276 §7.1); records changed by anyone (`extension.records`)
 * refresh what shows their table.
 */

/** What an app gives a screen besides the data: everything in `AtoHost` but its queries, writes and calls. */
export type AtoPlatform = Omit<AtoHost, "query" | "write" | "call">;

/** At most this many queries per request (the server's `MAX_BATCH`). */
const BATCH = 12;

/**
 * A screen's queries made in the same moment, sent as one request each answered on its own. `locale` is the person's
 * language, for the texts of the content that came with the package (ADR 0275 §12).
 */
export function createExtensionQueryBatcher(api: ExtensionsApi, orgId: string, extensionId: string, locale?: string) {
  type Pending = { input: QueryInput; resolve: (r: QueryResult) => void; reject: (e: unknown) => void };
  let pending: Pending[] = [];
  let scheduled = false;
  const send = async (batch: Pending[]) => {
    try {
      const results = await api.query(
        orgId,
        extensionId,
        batch.map((p) => p.input),
        locale,
      );
      batch.forEach((p, i) => {
        const r = results[i];
        if (r?.ok) p.resolve(r.result);
        else p.reject(new ApiError(400, r?.error.code ?? "extension.bad_query", r?.error.message ?? "Query failed"));
      });
    } catch (error) {
      for (const p of batch) p.reject(error);
    }
  };
  const flush = () => {
    scheduled = false;
    const all = pending;
    pending = [];
    for (let i = 0; i < all.length; i += BATCH) void send(all.slice(i, i + BATCH));
  };
  return (input: QueryInput) =>
    new Promise<QueryResult>((resolve, reject) => {
      pending.push({ input, resolve, reject });
      if (!scheduled) {
        scheduled = true;
        queueMicrotask(flush);
      }
    });
}

/**
 * A screen's calls made in the same moment, sent as one request (in chunks of `LIMITS.callBatch`), each answered on
 * its own (ADR 0276 §7.1). A write always goes alone: the server takes one write per request, so it is never held up
 * by reads nor counted with them. A call the package doesn't declare goes alone too, and the server refuses it.
 */
export function createExtensionCallBatcher(
  api: ExtensionsApi,
  orgId: string,
  extensionId: string,
  connections: Connections,
) {
  type Pending = { inputs: CallInput[]; resolve: (o: CallOutcome[]) => void; reject: (e: unknown) => void };
  const isRead = (input: CallInput) => {
    const c = Object.hasOwn(connections, input.connection) ? connections[input.connection] : undefined;
    const call = c && Object.hasOwn(c.calls, input.call) ? c.calls[input.call] : undefined;
    return call?.method === "GET";
  };
  let pending: Pending[] = [];
  let scheduled = false;
  /** Sends inputs (each with where its outcome goes) and hands every outcome back, or the request's failure. */
  const send = async (batch: { input: CallInput; owner: Pending; at: number }[], answers: Map<Pending, unknown[]>) => {
    try {
      const outcomes = await api.runCalls(
        orgId,
        extensionId,
        batch.map((b) => b.input),
      );
      batch.forEach((b, i) => {
        (answers.get(b.owner) as unknown[])[b.at] = outcomes[i] ?? null;
      });
    } catch (error) {
      for (const b of batch) (answers.get(b.owner) as unknown[])[b.at] = { failed: error };
    }
  };
  const flush = async () => {
    scheduled = false;
    const all = pending;
    pending = [];
    const answers = new Map<Pending, unknown[]>(all.map((p) => [p, new Array(p.inputs.length).fill(null)]));
    const reads: { input: CallInput; owner: Pending; at: number }[] = [];
    const alone: { input: CallInput; owner: Pending; at: number }[] = [];
    for (const p of all) {
      p.inputs.forEach((input, at) => {
        (isRead(input) ? reads : alone).push({ input, owner: p, at });
      });
    }
    const sends: Promise<void>[] = alone.map((one) => send([one], answers));
    for (let i = 0; i < reads.length; i += LIMITS.callBatch)
      sends.push(send(reads.slice(i, i + LIMITS.callBatch), answers));
    await Promise.all(sends);
    for (const p of all) {
      const got = answers.get(p) as unknown[];
      const failed = got.find((g): g is { failed: unknown } => !!g && typeof g === "object" && "failed" in g);
      // The request itself failed for one of its inputs: the runtime takes it as the service unavailable for all.
      if (failed) p.reject(failed.failed);
      else p.resolve(got as CallOutcome[]);
    }
  };
  return (inputs: CallInput[]) =>
    new Promise<CallOutcome[]>((resolve, reject) => {
      if (inputs.length === 0) return resolve([]);
      pending.push({ inputs, resolve, reject });
      if (!scheduled) {
        scheduled = true;
        queueMicrotask(() => void flush());
      }
    });
}

/** A write whose fields the server refused comes back as `AtoWriteError`, which forms show by field. */
export function createExtensionWriter(api: ExtensionsApi, orgId: string, extensionId: string) {
  return async (input: WriteInput, options?: WriteOptions) => {
    try {
      return { record: await api.write(orgId, extensionId, input, options) };
    } catch (error) {
      if (error instanceof ApiError && error.code === "extension.invalid_record") {
        const problems = Array.isArray(error.params?.problems) ? (error.params.problems as FieldProblem[]) : [];
        throw new AtoWriteError(error.message, problems);
      }
      throw error;
    }
  };
}

/** The host the runtime reads, always calling the platform the app rendered last. */
function hostOf(platform: { current: AtoPlatform }, data: Pick<AtoHost, "query" | "write" | "call">): AtoHost {
  const p = () => platform.current;
  return {
    get locales() {
      return p().locales;
    },
    get timeZone() {
      return p().timeZone;
    },
    get currency() {
      return p().currency;
    },
    get user() {
      return p().user;
    },
    directory: { name: (id, agent) => p().directory.name(id, agent) },
    query: data.query,
    write: data.write,
    ...(data.call ? { call: data.call } : {}),
    confirm: (request) => p().confirm(request),
    toast: (text, tone) => p().toast(text, tone),
    failed: (kind, error) => p().failed(kind, error),
    openLink: (href) => p().openLink(href),
    copy: (text) => p().copy(text),
    ask: (request) => p().ask(request),
    get agentRun() {
      const agentRun = p().agentRun;
      return agentRun ? (request: AgentRunRequest) => agentRun(request) : undefined;
    },
    get navigate() {
      const navigate = p().navigate;
      return navigate ? (view: string, params: ViewParams) => navigate(view, params) : undefined;
    },
    get back() {
      const back = p().back;
      return back ? () => back() : undefined;
    },
    get fieldError() {
      const fieldError = p().fieldError;
      return fieldError ? (problem: FieldProblem) => fieldError(problem) : undefined;
    },
    get systemLabel() {
      const systemLabel = p().systemLabel;
      return systemLabel ? (field: SystemField) => systemLabel(field) : undefined;
    },
    get problemText() {
      const words = p().problemText;
      return words
        ? (problem: { code: ProblemCode; service: string; retryAt: string | null; sent?: false }) => words(problem)
        : undefined;
    },
    get onFormulaError() {
      const report = p().onFormulaError;
      return report ? (error: unknown, source: string) => report(error, source) : undefined;
    },
  };
}

/** Params in a stable order, so the same view with the same params keeps its screen. */
function paramsKey(params: ViewParams | undefined): string {
  if (!params) return "";
  return JSON.stringify(
    Object.keys(params)
      .sort()
      .map((k) => [k, params[k] ?? null]),
  );
}

const NO_FRAMES: readonly RFrame[] = [];
const noSubscribe = () => () => {};
const noFrames = () => NO_FRAMES;

/**
 * How an app hears that it goes out of sight or away: the web its page hidden or unloading (a reload, the tab
 * closing), the phone the app leaving the foreground. Calls `then` each time; returns the stop.
 */
export type OnAppAway = (then: () => void) => () => void;

/**
 * Runs one view of an installed extension. The screen starts again when the install changes (an update), the view
 * or its params change, or the person's languages do. `frames` is the page and the sheets and dialogs over it; none
 * until the first render after mounting. With `away`, the app going out of sight or away saves where each video is
 * (ADR 0275 §11).
 */
export function useAtoController(input: {
  orgId: string;
  extension: ExtensionDetail;
  view: string;
  params?: ViewParams;
  platform: AtoPlatform;
  away?: OnAppAway;
}): { controller: AtoController | null; frames: readonly RFrame[] } {
  const api = useApi();
  const platform = useRef(input.platform);
  platform.current = input.platform;
  const away = useRef(input.away);
  away.current = input.away;
  const { orgId, extension, view } = input;
  const params = paramsKey(input.params);
  const locales = input.platform.locales.join(",");
  const [controller, setController] = useState<AtoController | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the screen restarts only for what changes what it shows (the params by value, the languages by their tags).
  useEffect(() => {
    const data = {
      query: createExtensionQueryBatcher(api.extensions, orgId, extension.id, platform.current.locales[0]),
      write: createExtensionWriter(api.extensions, orgId, extension.id),
      call: createExtensionCallBatcher(api.extensions, orgId, extension.id, extension.bundle.connections ?? {}),
    };
    const next = new AtoController(extension.bundle, hostOf(platform, data), {
      view,
      params: params ? Object.fromEntries(JSON.parse(params) as [string, Scalar][]) : {},
    });
    setController(next);
    const stop = onExtensionRecords(orgId, extension.id, (table) => next.invalidate(table));
    const stopAway = away.current?.(() => next.saveVideos());
    return () => {
      stop();
      stopAway?.();
      next.dispose();
      setController((current) => (current === next ? null : current));
    };
  }, [api, orgId, extension.id, extension.updatedAt, view, params, locales]);

  const frames = useSyncExternalStore(
    controller ? controller.subscribe : noSubscribe,
    controller ? controller.getSnapshot : noFrames,
    controller ? controller.getSnapshot : noFrames,
  );
  return { controller, frames };
}
