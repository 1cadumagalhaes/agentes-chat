import { type Bundle, staticText, translationsOf } from "./bundle";
import {
  buildRequest,
  type CallInput,
  type CallOutcome,
  type CallProblem,
  type CallSpec,
  type ConnectionSpec,
  PROBLEM_CODES,
  type ProblemCode,
  worstProblem,
} from "./connections";
import { type FunctionContext, isScalar, type Scope, text, truthy, type Value, type ViewParams } from "./expr";
import { localeChain, translate } from "./i18n";
import { LIMITS } from "./limits";
import { APP_NOTICE_KEY, type RFormField, type RFrame, type RNode, type RNotice, type RValue } from "./nodes";
import {
  type Directory,
  displayValue,
  evalBool,
  evalText,
  evalValue,
  type FormHandle,
  type FormModel,
  type FrameApi,
  type MediaEvents,
  personOf,
  type ResolveContext,
  resolveNode,
} from "./resolve";
import { type AgentAnswer, type AnswerField, type AnswerShape, answerShape, type ReturnsSpec } from "./returns";
import { type AtoRecord, checkValue, type FieldProblem, type FieldSpec, type SystemField, safeUrl } from "./schema";
import { cutText, visibleText } from "./text";
import { type MediaReport, videoSeconds } from "./video";
import {
  APPLY_VERBS,
  actionList,
  type CallQuerySpec,
  CONFIRM_KEYS,
  fieldOf,
  isCallQuery,
  type Presentation,
  type TableQuerySpec,
  type ViewSpec,
  verbOf,
  type WhereOp,
} from "./view";

/**
 * The runtime of an extension's screens (ADR 0275 §8), the same on the web and the phone: the open frames (the page
 * and any sheet or dialog over it), each with its state, its live queries and its forms, and the actions they run.
 * It knows nothing of React or of the network: the app gives it a host (`AtoHost`) and draws `getSnapshot()`.
 *
 * Queries are live: they run again when the state they read changes (debounced), when the host says the table
 * changed (realtime) and after every write. A write is applied to what is shown before the server answers when it
 * can be (an update, a delete), and undone by the next read if the server refuses it.
 *
 * A call query reads one of the package's outside services through our server (ADR 0276 §4): only when its input
 * changes, on a refresh and on a retry, never on a table's change or a timer, since nothing tells an outside service
 * our tables changed. Its failure never blanks the screen: the app names it above the view, unless the view handles it.
 */

export interface QueryInput {
  table: string;
  id?: string;
  where: { field: string; op: WhereOp; value: unknown }[];
  search?: string;
  order?: string;
  desc?: boolean;
  limit?: number;
  count?: boolean;
  sum?: string;
}

export type QueryResult = { rows: AtoRecord[] } | { record: AtoRecord | null } | { value: number };

export interface WriteInput {
  op: "insert" | "update" | "delete";
  table: string;
  id?: string;
  values?: Record<string, unknown>;
  /** The person confirmed a sensitive operation (the server asks for it). */
  confirmed?: boolean;
}

/** How a write goes out. */
export interface WriteOptions {
  /**
   * A video's save (ADR 0275 §11): it must land even when the page goes away while it is on its way (a reload, the
   * tab closing), so the host sends it as a request that outlives the page (`fetch`'s `keepalive` on the web).
   */
  keepalive?: boolean;
}

/** A write the server refused with what was wrong per field. */
export class AtoWriteError extends Error {
  constructor(
    message: string,
    readonly problems: FieldProblem[] = [],
  ) {
    super(message);
    this.name = "AtoWriteError";
  }
}

export interface ConfirmRequest {
  /** The package's own question (an action's `confirm`), in the person's language. */
  text: string | null;
  /** The package's sentence under the question (`confirmText`): what will happen. */
  body: string | null;
  /** The package's words for the confirm button (`confirmLabel`); without them the host's own. */
  action: string | null;
  /**
   * When the package wrote none: what the action does, for the host's own words ("Delete this deal?", the item
   * lowercased in the sentence), and the record's title (its table's `title` field) when a query of the screen has
   * the record, so the dialog names what goes.
   */
  op: { verb: "insert" | "update" | "delete"; item: string; title: string | null } | null;
  /** `confirmTone: "danger"`, or with no tone a delete; the platform's own confirmation always is. */
  danger: boolean;
  /**
   * A sensitive write to an outside service (ADR 0276 §4.4): the call's label and the service's, for the host's own
   * words ("{call} on {service}?"). No package words it: the person must know what leaves, in the app's voice.
   */
  call?: { label: string; service: string } | null;
}

/** What applying an agent's answer came to: done, refused with why (the dialog keeps the answer), or no screen left. */
export type AgentRunApplied = { ok: true } | { ok: false; error?: unknown; gone?: true };

/**
 * What a screen asks an agent to do in place (`agent.run`, ADR 0275): the app shows the agent's dialog, runs the
 * request on the server, and lets the person edit the answer and apply it.
 */
export interface AgentRunRequest {
  /** The request in the person's language, as the screen built it: hidden characters out, at most `LIMITS.textChars`. */
  text: string;
  /** The agent the screen names (`agent`), or null: the app picks one as it does for `ask`. */
  agent: string | null;
  /** The record the agent works on (`table` + `id`), or null. */
  record: { table: string; id: string } | null;
  /** The record's table's word for one of its records, in the person's language ("Ticket"); null without one. */
  item: string | null;
  /**
   * The extension's tables by name, each with its own name in the person's language ("Mensagens"; "" without one): the
   * agent's steps look through them (`findToolTable`), and the dialog says each in those words, never the tool's.
   */
  tables: Readonly<Record<string, string>>;
  returns: ReturnsSpec;
  shape: AnswerShape;
  /** The answer's fields as a form draws them, in the person's language: labels, options, currency. */
  fields: RFormField[];
  /** A value of one of the answer's fields as the screen shows it: the record's "now" beside what the agent suggests. */
  display(key: string, value: unknown): RValue;
  /** The Apply button's words (`applyLabel`); null: the app's own. */
  applyLabel: string | null;
  /**
   * Runs `apply` with the answer as the person left it, as the person's own writes. Null when the action has none.
   * A refused write comes back with its error, never as a failure the screen shows; no screen left (closed, or the
   * dialog already settled) is `gone`.
   */
  apply: ((answer: AgentAnswer) => Promise<AgentRunApplied>) | null;
  /** Whether the person may make every write `apply` makes: false disables Apply. */
  mayApply: boolean;
}

export interface AtoHost {
  /** The person's languages, most preferred first (`["pt-BR"]`). */
  locales: readonly string[];
  timeZone?: string;
  currency?: string;
  user: { id: string; name: string };
  directory: Directory;
  query(input: QueryInput): Promise<QueryResult>;
  write(input: WriteInput, options?: WriteOptions): Promise<{ record: AtoRecord | null }>;
  confirm(request: ConfirmRequest): Promise<boolean>;
  toast(text: string, tone: "neutral" | "success" | "danger"): void;
  /** Something failed; the host tells the person in its own words. */
  failed(kind: "write" | "query" | "link", error: unknown): void;
  /** Opens an address (the host shows where an outside one goes before it opens). */
  openLink(href: string): void;
  copy(text: string): Promise<void>;
  /** Sends `text` to an agent for the person, after the person sees it; false if they didn't. */
  ask(request: { agent: string | null; text: string }): Promise<boolean>;
  /**
   * Shows the agent's dialog for `request` (ADR 0275): true once the person applied the answer, false when they
   * closed it. Without it, `agent.run` does nothing.
   */
  agentRun?(request: AgentRunRequest): Promise<boolean>;
  /** Opens a view as a page of the app; without it a page opens as a sheet. */
  navigate?(view: string, params: ViewParams): void;
  /** The page asked to close. */
  back?(): void;
  /** A field problem in the person's language. */
  fieldError?(problem: FieldProblem): string;
  /** The platform's own fields (`createdAt`, `updatedBy`…) in the person's language: no package can name them. */
  systemLabel?(field: SystemField): string;
  /** A formula failed while drawing (for the developer tools; never shown to people). */
  onFormulaError?(error: unknown, source: string): void;
  /**
   * Calls of the package's outside services, made by our server (ADR 0276 §4.5); one outcome per input, in order.
   * Without it, every call is `unavailable`.
   */
  call?(inputs: CallInput[]): Promise<CallOutcome[]>;
  /**
   * A call's problem in the person's language, naming the service: the notice and the toasts read it. `sent: false`
   * is a call the screen gave values the call can't take (nothing was sent).
   */
  problemText?(problem: { code: ProblemCode; service: string; retryAt: string | null; sent?: false }): string;
}

interface QueryState {
  /** The table a table query reads; null for a call query. */
  table: string | null;
  /** The call a call query reads; null for a table query. */
  call: { connection: string; call: string } | null;
  key: string | null;
  /** The input key of the last answer (or of nothing to read): `loading()` is a key with no answer yet. */
  answeredKey: string | null;
  /** A call query's problem; for `each`, the most severe of its entries'. */
  problem: CallProblem | null;
  /** `each`: the answers kept by input, so a source read again sends only what changed (ADR 0276 §4.2). */
  entries: Map<string, { value: Value; problem: CallProblem | null }> | null;
  seq: number;
  value: Value;
  status: "idle" | "loading" | "ready" | "error";
  loadedOnce: boolean;
  /** A read of it is waiting or on its way: what it holds may be older than the last write (ADR 0275 §11). */
  reading: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  /** Settles the read the timer holds back, when it won't run (a newer one took its place, the frame closed). */
  dropped: (() => void) | null;
}

interface FormState {
  model: FormModel;
  initialKey: string;
  values: Record<string, unknown>;
  errors: Record<string, string>;
  busy: boolean;
  dirty: boolean;
}

interface Frame {
  id: string;
  view: string;
  spec: ViewSpec;
  presentation: Presentation;
  params: ViewParams;
  state: Record<string, Value>;
  ui: Map<string, Value>;
  queries: Map<string, QueryState>;
  busy: Set<string>;
  /** Controls whose actions wait on the person's yes: they take no second press but show no work yet. */
  waiting: Set<string>;
  forms: Map<string, FormState>;
  error: string | null;
  problems: FieldProblem[] | null;
  /** Its videos (ADR 0275 §11), by `${key}\n${source}`. */
  media: Map<string, MediaSession>;
  /** Call queries waiting to go out together (ADR 0276 §4.5: one `host.call` per pass). */
  calls: { jobs: Map<string, CallJob>; waiters: (() => void)[]; timer: ReturnType<typeof setTimeout> | null };
}

/** What a call query sends: one input, or with `each` one per source item (`input` null where nothing goes). */
interface CallPlan {
  each: boolean;
  key: string;
  items: { of: string; key: string | null; input: CallInput | null }[];
}

interface CallJob {
  name: string;
  q: QueryState;
  seq: number;
  key: string;
  plan: CallPlan;
  /** The inputs this job sends, without repeats and without the ones its `each` already has answers for. */
  send: { key: string; input: CallInput }[];
}

const UNAVAILABLE: CallOutcome = { ok: false, problem: { code: "unavailable", status: null, retryAt: null } };

/** Problems that say the service refused who we are: the notice is in the danger tone. */
const REFUSALS: readonly ProblemCode[] = ["key_refused", "account_refused", "forbidden"];

const splitCall = (from: string) => {
  const [connection = "", call = ""] = from.split(".", 2);
  return { connection, call };
};

const callParamsOf = (raw: Record<string, Value>) => {
  const params: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") params[k] = v;
  }
  return params;
};

export const QUERY_DEBOUNCE_MS = 200;
export const MAX_FRAMES = 6;
/** Playing this long since the last save saves where the person is (ADR 0275 §11). */
export const PROGRESS_EVERY_S = 10;
/** A step forward longer than this between two reports is a seek, not time watched. */
export const PLAYBACK_STEP_MAX_S = 15;

type Step = boolean | { result: Value };

/** Where a run that applies an agent's answer keeps a refused write's error, for the dialog instead of the screen. */
interface Sink {
  error?: unknown;
}

/** The person's answer as formulas read it: one plain value, or names → plain values (anything else reads as null). */
function answerValue(answer: AgentAnswer): Value {
  if (answer === null || typeof answer !== "object") return isScalar(answer) ? answer : null;
  return Object.fromEntries(Object.entries(answer).map(([k, v]) => [k, isScalar(v) ? v : null]));
}

/** What a video's `progress` and `end` read: whole seconds, and 0 to 100. */
interface MediaValues {
  position: number;
  duration: number;
  percent: number;
}

interface MediaJob {
  event: "progress" | "end";
  actions: unknown;
  values: MediaValues;
  /** The frame's state when the video last reported. */
  state: Record<string, Value>;
  /** Saved as the app goes out of sight or away (`saveVideos`): with what the screen shows, without a new read. */
  now: boolean;
}

/** One video on one frame (ADR 0275 §11). */
interface MediaSession {
  frame: Frame;
  events: MediaEvents;
  state: Record<string, Value>;
  position: number;
  duration: number | null;
  playing: boolean;
  /** Seconds watched since the last save. */
  played: number;
  /** Moved since the last save. */
  dirty: boolean;
  /** The last values saved, `position/duration/percent`. */
  last: string;
  ended: boolean;
  running: boolean;
  waiting: MediaJob[];
  failed: boolean;
}

/** A run a video started: what it may do depends on its event and on whether its screen is still open. */
interface MediaRun {
  event: "progress" | "end";
  session: MediaSession;
}

const asRecord = (v: Value): Record<string, Value> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, Value>) : null;

const isBlank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

/** A form's submit as a control that started work (`run`'s busy key), so a confirmation it waits on shows none. */
const formBusyKey = (key: string) => `form:${key}`;

const resultValue = (res: QueryResult): Value =>
  "rows" in res
    ? (res.rows as unknown as Value)
    : "record" in res
      ? ((res.record ?? null) as unknown as Value)
      : res.value;

/** Where a video is, as its actions read it; `atEnd` is its end (position = duration, percent 100). */
function mediaValues(s: MediaSession, atEnd: boolean): MediaValues {
  const duration = s.duration === null ? 0 : Math.floor(s.duration);
  const at = Math.floor(s.position);
  const position = duration > 0 ? (atEnd ? duration : Math.min(at, duration)) : at;
  const percent = atEnd ? 100 : duration > 0 ? Math.min(100, Math.floor((position * 100) / duration)) : 0;
  return { position, duration, percent };
}

/** Stops a read held back by its timer and settles whoever waits on it. */
function dropTimer(q: QueryState) {
  if (q.timer) clearTimeout(q.timer);
  q.timer = null;
  q.dropped?.();
  q.dropped = null;
}

export class AtoController {
  private frames: Frame[] = [];
  private listeners = new Set<() => void>();
  private snapshot: readonly RFrame[] | null = null;
  private notifyQueued = false;
  private disposed = false;
  private nextId = 1;
  private readonly fx: FunctionContext;
  private readonly chain: string[];
  /** Video runs reading the view's data again (`dataFor`), each told when the app goes out of sight or away. */
  private readonly videoReads = new Set<() => void>();

  constructor(
    readonly bundle: Bundle,
    private readonly host: AtoHost,
    entry: { view: string; params?: ViewParams },
  ) {
    const tr = translationsOf(bundle);
    this.chain = localeChain(host.locales, Object.keys(bundle.locales), bundle.manifest.defaultLocale);
    this.fx = {
      locale: host.locales[0] ?? "en",
      ...(host.timeZone ? { timeZone: host.timeZone } : {}),
      ...(host.currency ? { currency: host.currency } : {}),
      now: () => new Date(),
      t: (key, params) => translate(tr, this.chain, key, params),
      option: (table, field, id) => {
        const t = Object.hasOwn(bundle.schema.tables, table) ? bundle.schema.tables[table] : undefined;
        const options = fieldOf(t, field)?.options ?? [];
        const index = options.findIndex((x) => x.id === id);
        const o = options[index];
        return o ? { label: staticText(o.label, tr, this.chain), tone: o.tone ?? "neutral", index } : null;
      },
      person: (id) => {
        const p = personOf(id, false);
        if (!p) return null;
        if (id.includes(":")) return host.directory.name(p.id, p.agent);
        return host.directory.name(id, false) ?? host.directory.name(id, true);
      },
    };
    this.push(entry.view, entry.params ?? {}, "page");
  }

  // ── Store ───────────────────────────────────────────────────────────────────────────────────────────────────────

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): readonly RFrame[] => {
    if (!this.snapshot) this.snapshot = this.frames.map((f) => this.resolveFrame(f));
    return this.snapshot;
  };

  private changed() {
    this.snapshot = null;
    if (this.notifyQueued || this.disposed) return;
    this.notifyQueued = true;
    queueMicrotask(() => {
      this.notifyQueued = false;
      if (this.disposed) return;
      for (const l of [...this.listeners]) l();
    });
  }

  /** The table changed elsewhere (realtime, another tab): its queries read again. */
  invalidate(table?: string) {
    for (const frame of this.frames) {
      for (const [name, q] of frame.queries) {
        // An outside service isn't told our tables changed: a call query never reads again for it.
        if (q.call) continue;
        if (table === undefined || q.table === table) void this.refetch(frame, name, 150);
      }
    }
  }

  /**
   * The app goes out of sight or away (ADR 0275 §11): the web page hidden or unloading (a reload, the tab closing), the
   * phone app leaving the foreground. Every video that moved since its last save saves where it is now, once. A new
   * read might not answer before the page is gone, so the save takes the view's data as its screen shows it and its
   * write goes out before this returns; a save of the same video already reading again stops waiting the same way and
   * carries this newer place instead. Only when the screen's data can't stand for a new read (another video picked
   * since, a query still to answer after a write) does it read first. The videos stay: back in sight they go on
   * saving, and a place already saved isn't saved twice.
   */
  saveVideos() {
    if (this.disposed) return;
    for (const away of [...this.videoReads]) away();
    for (const f of this.frames) for (const s of f.media.values()) this.saveMedia(s, false, true);
  }

  dispose() {
    // What a video played since its last save is saved: those runs go on after the screen is gone (ADR 0275 §11).
    for (const f of this.frames) this.leaveAll(f);
    this.disposed = true;
    for (const f of this.frames) this.stopFrame(f);
    this.frames = [];
    this.listeners.clear();
  }

  // ── Frames ──────────────────────────────────────────────────────────────────────────────────────────────────────

  private push(view: string, params: ViewParams, presentation: Presentation) {
    const spec = Object.hasOwn(this.bundle.views, view) ? this.bundle.views[view] : undefined;
    if (!spec) return;
    if (this.frames.length >= MAX_FRAMES) return;
    const frame: Frame = {
      id: `f${this.nextId++}`,
      view,
      spec,
      presentation,
      params: Object.fromEntries((spec.params ?? []).map((p) => [p, params[p] ?? null])),
      state: {},
      ui: new Map(),
      queries: new Map(),
      busy: new Set(),
      waiting: new Set(),
      forms: new Map(),
      error: null,
      problems: null,
      media: new Map(),
      calls: { jobs: new Map(), waiters: [], timer: null },
    };
    const ctx = this.context(frame);
    const scope: Scope = { params: frame.params, user: this.host.user };
    for (const [k, v] of Object.entries(spec.state ?? {})) frame.state[k] = evalValue(v, scope, ctx);
    this.frames.push(frame);
    this.syncQueries(frame, true);
    this.changed();
  }

  private stopFrame(frame: Frame) {
    for (const q of frame.queries.values()) {
      dropTimer(q);
      q.seq++;
    }
    if (frame.calls.timer) clearTimeout(frame.calls.timer);
    frame.calls.timer = null;
    frame.calls.jobs.clear();
    for (const settle of frame.calls.waiters.splice(0)) settle();
  }

  private close(frame: Frame) {
    const i = this.frames.indexOf(frame);
    // Closed already (its own close ran twice, or a frame under it closed first, as a system back does on a phone):
    // nothing to close, and never the page under it.
    if (i < 0) return;
    if (i === 0) {
      this.host.back?.();
      return;
    }
    for (const f of this.frames.splice(i)) {
      this.leaveAll(f);
      this.stopFrame(f);
    }
    this.changed();
  }

  // ── Queries ─────────────────────────────────────────────────────────────────────────────────────────────────────

  private scopeOf(frame: Frame): Scope {
    const data: Record<string, Value> = {};
    for (const [name, q] of frame.queries) data[name] = q.value;
    return { state: frame.state, data, params: frame.params, user: this.host.user };
  }

  private queryInput(
    spec: TableQuerySpec,
    frame: Frame,
    state: Record<string, Value> = frame.state,
  ): QueryInput | null {
    const ctx = this.context(frame);
    const scope: Scope = { state, params: frame.params, user: this.host.user };
    const input: QueryInput = { table: spec.from, where: [] };
    if (spec.id !== undefined) {
      const id = text(evalValue(spec.id, scope, ctx));
      if (!id) return null;
      input.id = id;
      return input;
    }
    for (const [field, cond] of Object.entries(spec.where ?? {})) {
      if (cond && typeof cond === "object" && !Array.isArray(cond)) {
        for (const [op, raw] of Object.entries(cond as Record<string, unknown>)) {
          const value = evalValue(raw, scope, ctx);
          if (op === "empty") {
            if (typeof value === "boolean") input.where.push({ field, op, value });
          } else if (value !== null && value !== "" && !(Array.isArray(value) && op !== "in")) {
            input.where.push({ field, op: op as WhereOp, value });
          }
        }
      } else {
        const value = evalValue(cond, scope, ctx);
        if (value !== null && value !== "") input.where.push({ field, op: "eq", value });
      }
    }
    const search = spec.search === undefined ? "" : text(evalValue(spec.search, scope, ctx)).trim();
    if (search) input.search = search.slice(0, 200);
    if (spec.order) input.order = spec.order;
    if (spec.desc !== undefined && evalBool(spec.desc, scope, ctx, false)) input.desc = true;
    if (spec.limit) input.limit = spec.limit;
    if (spec.count) input.count = true;
    if (spec.sum) input.sum = spec.sum;
    return input;
  }

  /**
   * Starts the queries whose input changed: at once on the frame's first load, debounced after that. `eager`: a
   * query answered, so an `each` over it goes at once. Call queries go out together, `each` ones after the rest, so
   * they see their source's latest answer.
   */
  private syncQueries(frame: Frame, first: boolean, eager = false) {
    const data = Object.entries(frame.spec.data ?? {});
    for (const [name, spec] of data) {
      if (frame.queries.has(name)) continue;
      const call = isCallQuery(spec) ? splitCall(spec.from) : null;
      frame.queries.set(name, {
        table: call ? null : spec.from,
        call,
        key: null,
        answeredKey: null,
        problem: null,
        entries: null,
        seq: 0,
        value: null,
        status: "idle",
        loadedOnce: false,
        reading: false,
        timer: null,
        dropped: null,
      });
    }
    const jobs: CallJob[] = [];
    let delay = QUERY_DEBOUNCE_MS;
    const ordered = [
      ...data.filter(([, spec]) => !isCallQuery(spec) || spec.each === undefined),
      ...data.filter(([, spec]) => isCallQuery(spec) && spec.each !== undefined),
    ];
    for (const [name, spec] of ordered) {
      const q = frame.queries.get(name) as QueryState;
      if (isCallQuery(spec)) {
        const plan = this.callPlan(spec, frame);
        // An `each` waits for its source's answer, keeping what it shows (still part of the first load).
        const key = plan === "wait" ? "wait" : plan === null ? "none" : plan.key;
        if (key === q.key) continue;
        q.key = key;
        if (plan === "wait") continue;
        if (plan === null) {
          q.seq++;
          q.value = null;
          q.problem = null;
          q.status = "ready";
          q.loadedOnce = true;
          q.reading = false;
          q.answeredKey = key;
          continue;
        }
        jobs.push(this.callJob(name, q, plan, false));
        if (first || eager || !q.loadedOnce) delay = 0;
        continue;
      }
      const input = this.queryInput(spec, frame);
      const key = input ? JSON.stringify(input) : "none";
      if (key === q.key) continue;
      q.key = key;
      if (!input) {
        dropTimer(q);
        q.seq++;
        q.value = null;
        q.status = "ready";
        q.loadedOnce = true;
        q.reading = false;
        q.answeredKey = key;
        continue;
      }
      void this.schedule(frame, name, input, first || !q.loadedOnce ? 0 : QUERY_DEBOUNCE_MS);
    }
    if (jobs.length) void this.sendCalls(frame, jobs, delay);
  }

  /** A query answered: an `each` over it reads its items now. */
  private answered(frame: Frame) {
    const data = Object.values(frame.spec.data ?? {});
    if (data.some((spec) => isCallQuery(spec) && spec.each !== undefined)) this.syncQueries(frame, false, true);
  }

  private refetch(frame: Frame, name: string, delay: number): Promise<void> {
    const spec = frame.spec.data?.[name];
    if (!spec) return Promise.resolve();
    if (isCallQuery(spec)) return this.reread(frame, [name]);
    const input = this.queryInput(spec, frame);
    return input ? this.schedule(frame, name, input, delay) : Promise.resolve();
  }

  /**
   * Reads queries again now (a refresh, a retry): a call query sends its inputs even when they didn't change, its
   * `each` answers dropped, all of them in one `host.call`. Settles once every read has answered.
   */
  private reread(frame: Frame, names: Iterable<string>): Promise<void> {
    const waits: Promise<void>[] = [];
    const jobs: CallJob[] = [];
    for (const name of names) {
      const spec = frame.spec.data?.[name];
      const q = frame.queries.get(name);
      if (!spec || !q) continue;
      if (!isCallQuery(spec)) {
        waits.push(this.refetch(frame, name, 0));
        continue;
      }
      const plan = this.callPlan(spec, frame);
      if (plan === null || plan === "wait") continue;
      q.key = plan.key;
      jobs.push(this.callJob(name, q, plan, true));
    }
    if (jobs.length) waits.push(this.sendCalls(frame, jobs, 0));
    return Promise.all(waits).then(() => undefined);
  }

  // ── Outside services (ADR 0276 §4) ──────────────────────────────────────────────────────────────────────────────

  private callOf(connection: string, call: string): { service: ConnectionSpec; spec: CallSpec } | null {
    const all = this.bundle.connections ?? {};
    const service = Object.hasOwn(all, connection) ? all[connection] : undefined;
    const spec = service && Object.hasOwn(service.calls, call) ? service.calls[call] : undefined;
    return service && spec ? { service, spec } : null;
  }

  /**
   * What a call query sends now: null when it doesn't run (`when` false, or a value the call can't take, such as a
   * required one still empty); `wait` for an `each` whose source hasn't answered its current input.
   */
  private callPlan(spec: CallQuerySpec, frame: Frame): CallPlan | "wait" | null {
    const { connection, call } = splitCall(spec.from);
    const found = this.callOf(connection, call);
    if (!found) return null;
    const ctx = this.context(frame);
    const base: Scope = { state: frame.state, params: frame.params, user: this.host.user };
    if (spec.when !== undefined && !evalBool(spec.when, base, ctx, false)) return null;
    const inputOf = (scope: Scope): CallInput | null => {
      const raw: Record<string, Value> = {};
      for (const [k, v] of Object.entries(spec.params ?? {})) raw[k] = evalValue(v, scope, ctx);
      const params = callParamsOf(raw);
      return buildRequest(found.spec, params).ok ? { connection, call, params } : null;
    };
    if (spec.each === undefined) {
      const input = inputOf(base);
      if (!input) return null;
      const key = JSON.stringify(input);
      return { each: false, key, items: [{ of: "", key, input }] };
    }
    const source = frame.queries.get(spec.each);
    if (!source || source.answeredKey === null || source.key !== source.answeredKey) return "wait";
    // At most `eachItems` calls for one list (ADR 0276 §4.1): the rest of the list has no entry.
    const list = Array.isArray(source.value) ? source.value.slice(0, LIMITS.eachItems) : [];
    const items = list.map((item) => {
      const input = inputOf({ ...base, item });
      return { of: text(asRecord(item)?.id ?? null), key: input ? JSON.stringify(input) : null, input };
    });
    return { each: true, key: JSON.stringify(items.map((i) => [i.of, i.key])), items };
  }

  private callJob(name: string, q: QueryState, plan: CallPlan, force: boolean): CallJob {
    const seq = ++q.seq;
    q.reading = true;
    if (force) q.entries = null;
    const send: CallJob["send"] = [];
    const seen = new Set<string>();
    for (const item of plan.items) {
      if (!item.input || item.key === null || seen.has(item.key)) continue;
      seen.add(item.key);
      if (plan.each && q.entries?.has(item.key)) continue;
      send.push({ key: item.key, input: item.input });
    }
    return { name, q, seq, key: plan.key, plan, send };
  }

  /** Queues call jobs and sends every waiting one together, now or after `delay` (typing settles first). */
  private sendCalls(frame: Frame, jobs: CallJob[], delay: number): Promise<void> {
    const c = frame.calls;
    for (const job of jobs) c.jobs.set(job.name, job);
    const done = new Promise<void>((settle) => c.waiters.push(settle));
    if (c.timer) clearTimeout(c.timer);
    c.timer = delay > 0 ? setTimeout(() => this.flushCalls(frame), delay) : null;
    if (delay <= 0) this.flushCalls(frame);
    return done;
  }

  private flushCalls(frame: Frame) {
    const c = frame.calls;
    c.timer = null;
    const jobs = [...c.jobs.values()].filter((job) => job.seq === job.q.seq);
    c.jobs.clear();
    const waiters = c.waiters.splice(0);
    const settle = () => {
      for (const w of waiters) w();
    };
    if (this.disposed || !this.frames.includes(frame)) return settle();
    const inputs = jobs.flatMap((job) => job.send.map((s) => s.input));
    const apply = (outcomes: readonly CallOutcome[] | null) => {
      let at = 0;
      for (const job of jobs) {
        this.applyCall(
          job,
          job.send.map((_, i) => outcomes?.[at + i] ?? UNAVAILABLE),
        );
        at += job.send.length;
      }
      this.changed();
      this.answered(frame);
      settle();
    };
    if (inputs.length === 0) return apply([]);
    for (const job of jobs) if (!job.q.loadedOnce) job.q.status = "loading";
    let answer: Promise<CallOutcome[]>;
    try {
      answer = this.host.call ? this.host.call(inputs) : Promise.resolve(inputs.map(() => UNAVAILABLE));
    } catch (error) {
      answer = Promise.reject(error);
    }
    // The request itself failing (offline, our server down) is `unavailable` for every input: the notice says it.
    answer.then(apply, () => apply(null));
  }

  private applyCall(job: CallJob, outcomes: readonly CallOutcome[]) {
    const q = job.q;
    if (job.seq !== q.seq || this.disposed) return;
    const read = (o: CallOutcome) =>
      o.ok ? { value: (o.value ?? null) as unknown as Value, problem: null } : { value: null, problem: o.problem };
    if (job.plan.each) {
      const answers = q.entries ?? new Map<string, { value: Value; problem: CallProblem | null }>();
      job.send.forEach((s, i) => {
        answers.set(s.key, read(outcomes[i] ?? UNAVAILABLE));
      });
      const kept = new Map<string, { value: Value; problem: CallProblem | null }>();
      const problems: (CallProblem | null)[] = [];
      q.value = job.plan.items.map((item) => {
        const answer = item.key === null ? undefined : answers.get(item.key);
        if (answer && item.key !== null) kept.set(item.key, answer);
        problems.push(answer?.problem ?? null);
        return {
          of: item.of,
          value: answer?.value ?? null,
          problem: answer?.problem ? ({ ...answer.problem } as unknown as Value) : null,
        } as unknown as Value;
      });
      q.entries = kept;
      q.problem = worstProblem(problems);
    } else {
      const answer = read(outcomes[0] ?? UNAVAILABLE);
      q.value = answer.value;
      q.problem = answer.problem;
    }
    q.status = "ready";
    q.loadedOnce = true;
    q.reading = false;
    q.answeredKey = job.key;
  }

  /** A call's problem in the person's language: the package's own words for it, else the app's naming the service. */
  private problemWords(connection: string, call: string, p: CallProblem): string {
    const found = this.callOf(connection, call);
    const tr = translationsOf(this.bundle);
    const own = found && Object.hasOwn(found.spec.errors, p.code) ? found.spec.errors[p.code] : undefined;
    if (own !== undefined) return staticText(own, tr, this.chain);
    const service = (found ? staticText(found.service.label, tr, this.chain) : "") || connection;
    return this.host.problemText?.({ code: p.code, service, retryAt: p.retryAt }) ?? p.code;
  }

  /**
   * The app's notices (ADR 0276 §4.3): one per service and problem among the frame's failed call queries, most
   * severe first, at most two, leaving out what the view shows its own state for. An `each` counts only when every
   * entry failed with that problem: some entries' problems belong to their items.
   */
  private notices(frame: Frame): RNotice[] {
    const handled = new Set(frame.spec.handled ?? []);
    const found = new Map<string, { code: ProblemCode; connection: string; call: string; problem: CallProblem }>();
    const failing = new Map<string, string>();
    for (const q of frame.queries.values()) {
      if (!q.call || !q.loadedOnce) continue;
      let problem = q.problem;
      if (problem && q.entries !== null) {
        const entries = Array.isArray(q.value) ? q.value.map((e) => asRecord(e)?.problem) : [];
        const all = entries.length > 0 && entries.every((e) => asRecord(e ?? null)?.code === problem?.code);
        if (!all) problem = null;
      }
      if (!problem) continue;
      const pair = `${q.call.connection}:${problem.code}`;
      if (handled.has(pair)) continue;
      // The package's own words come from the first failing call that has them.
      const call = this.callOf(q.call.connection, q.call.call);
      if (call && Object.hasOwn(call.spec.errors, problem.code) && !failing.has(pair)) failing.set(pair, q.call.call);
      if (!found.has(pair)) found.set(pair, { code: problem.code, ...q.call, problem });
    }
    return [...found.entries()]
      .sort(([, a], [, b]) => PROBLEM_CODES.indexOf(a.code) - PROBLEM_CODES.indexOf(b.code))
      .slice(0, 2)
      .map(([pair, f]) => ({
        type: "Notice",
        key: `${APP_NOTICE_KEY}${pair}`,
        tone: REFUSALS.includes(f.code) ? "danger" : "warning",
        title: null,
        text: this.problemWords(f.connection, failing.get(pair) ?? f.call, f.problem),
      }));
  }

  /**
   * Reads a query, at once or after `delay` (a newer read in that time takes its place). Settles once the read has
   * answered, or once it won't run: only a pull to refresh waits on it (`refresh`).
   */
  private schedule(frame: Frame, name: string, input: QueryInput, delay: number): Promise<void> {
    const q = frame.queries.get(name);
    if (!q) return Promise.resolve();
    dropTimer(q);
    const seq = ++q.seq;
    q.reading = true;
    return new Promise<void>((settle) => {
      const go = () => {
        q.timer = null;
        q.dropped = null;
        if (seq !== q.seq || this.disposed) return settle();
        if (!q.loadedOnce) q.status = "loading";
        this.host.query(input).then(
          (res) => {
            if (seq === q.seq && !this.disposed) {
              q.value = resultValue(res);
              q.status = "ready";
              q.loadedOnce = true;
              q.reading = false;
              q.answeredKey = q.key;
              frame.error = null;
              this.changed();
              this.answered(frame);
            }
            settle();
          },
          (error: unknown) => {
            if (seq === q.seq && !this.disposed) {
              q.status = "error";
              q.reading = false;
              q.answeredKey = q.key;
              if (!q.loadedOnce) frame.error = error instanceof Error ? error.message : "query failed";
              else this.host.failed("query", error);
              this.changed();
            }
            settle();
          },
        );
      };
      if (delay > 0) {
        q.timer = setTimeout(go, delay);
        q.dropped = settle;
      } else go();
    });
  }

  private retry(frame: Frame) {
    frame.error = null;
    void this.reread(frame, frame.queries.keys());
    this.changed();
  }

  /** Reads what a frame shows again now (a pull to refresh); settles once every read has answered. */
  private refresh(frame: Frame): Promise<void> {
    if (!this.frames.includes(frame)) return Promise.resolve();
    return this.reread(frame, [...frame.queries.keys()]);
  }

  /** Shows a write before the server answers: an update merged into the rows shown, a delete taken out. */
  private optimistic(table: string, id: string, op: "update" | "delete", values: Record<string, unknown>) {
    for (const frame of this.frames) {
      for (const q of frame.queries.values()) {
        if (q.table !== table) continue;
        if (Array.isArray(q.value)) {
          q.value =
            op === "delete"
              ? q.value.filter((r) => asRecord(r)?.id !== id)
              : q.value.map((r) => (asRecord(r)?.id === id ? ({ ...(r as object), ...values } as Value) : r));
        } else if (asRecord(q.value)?.id === id) {
          q.value = op === "delete" ? null : ({ ...(q.value as object), ...values } as Value);
        }
      }
    }
    this.changed();
  }

  // ── Actions ─────────────────────────────────────────────────────────────────────────────────────────────────────

  private async run(frame: Frame, actions: unknown, scope: Scope, busyKey: string | null): Promise<boolean> {
    if (busyKey) {
      if (frame.busy.has(busyKey)) return false;
      frame.busy.add(busyKey);
      this.changed();
    }
    try {
      return await this.sequence(frame, actions, scope, busyKey);
    } catch (error) {
      this.host.failed("write", error);
      return false;
    } finally {
      if (busyKey) {
        frame.busy.delete(busyKey);
        this.changed();
      }
    }
  }

  private async sequence(
    frame: Frame,
    actions: unknown,
    scope: Scope,
    busyKey: string | null,
    media?: MediaRun,
    sink?: Sink,
  ): Promise<boolean> {
    let s = scope;
    for (const a of actionList(actions)) {
      // A video's run outlives its screen (what was played is saved); nothing else runs once it's gone.
      if (this.disposed && !media) return false;
      const step = await this.action(frame, a, s, busyKey, media, sink);
      if (step === false) return false;
      if (typeof step === "object") s = { ...s, result: step.result };
    }
    return true;
  }

  private itemName(table: string): string {
    const t = this.bundle.schema.tables[table];
    return t ? staticText(t.item, translationsOf(this.bundle), this.chain) : table;
  }

  /** Each table's own name in the person's language, as a line of text: hidden characters out, short ("" without one). */
  private tableNames(): Record<string, string> {
    const tr = translationsOf(this.bundle);
    const out: Record<string, string> = {};
    for (const [name, t] of Object.entries(this.bundle.schema.tables))
      out[name] = cutText(
        visibleText(staticText(t.label, tr, this.chain))
          .replace(/\s+/g, " ")
          .trim(),
        60,
      );
    return out;
  }

  /** A record's title (its table's `title` field) when a query of an open frame has it; null otherwise. */
  private titleOf(table: string, id: string): string | null {
    const field = this.bundle.schema.tables[table]?.title;
    if (!field) return null;
    for (const frame of this.frames) {
      for (const q of frame.queries.values()) {
        if (q.table !== table) continue;
        const rec = Array.isArray(q.value)
          ? q.value.map(asRecord).find((r) => r?.id === id)
          : asRecord(q.value)?.id === id
            ? asRecord(q.value)
            : null;
        const title = rec ? text(rec[field] ?? null).trim() : "";
        if (title) return title;
      }
    }
    return null;
  }

  /**
   * Waits on the person (a confirmation, an agent's dialog). The control that started the action takes no second press
   * meanwhile, but shows no work: nothing of the screen's runs until they decide.
   */
  private async held<T>(frame: Frame, busyKey: string | null, wait: () => Promise<T>): Promise<T> {
    const held = busyKey !== null && frame.busy.has(busyKey) ? busyKey : null;
    if (held !== null) {
      frame.waiting.add(held);
      this.changed();
    }
    try {
      return await wait();
    } finally {
      if (held !== null) {
        frame.waiting.delete(held);
        this.changed();
      }
    }
  }

  /** Asks the person before an action: nothing runs until they say yes. */
  private ask(frame: Frame, busyKey: string | null, request: ConfirmRequest): Promise<boolean> {
    return this.held(frame, busyKey, () => this.host.confirm(request));
  }

  /**
   * Whether the person may make every write `steps` would (an `agent.run`'s `apply`, ADR 0275), so the dialog
   * disables Apply up front instead of failing on it: the one place a screen asks. Today every member who can open a
   * screen may make its writes, and the server checks each one again as it lands.
   */
  private mayWrite(_steps: unknown): boolean {
    return true;
  }

  /** One of an answer's fields as a form draws it, in the person's language (as `resolve.ts` draws a Form's). */
  private answerField(f: AnswerField): RFormField {
    const tr = translationsOf(this.bundle);
    const spec = f.field;
    return {
      key: f.key,
      type: spec.type,
      // A free text answer has no label of the package's: the dialog says what it is.
      label: spec.label === "" ? "" : staticText(spec.label, tr, this.chain) || (f.source?.field ?? f.key),
      placeholder: null,
      multiline: spec.multiline === true,
      required: false,
      options: spec.options
        ? spec.options.map((o) => ({ key: o.id, value: o.id, label: staticText(o.label, tr, this.chain) }))
        : null,
      currency: spec.type === "money" ? (spec.currency ?? this.fx.currency ?? "USD") : null,
      min: spec.min ?? null,
      max: spec.max ?? null,
    };
  }

  /**
   * `agent.run` (ADR 0275): the app shows the agent's dialog. It comes back true only once the person applied the
   * answer, so what follows it in the list runs only then; closing the dialog stops there. The control that started it
   * stays held without showing work: the dialog shows the agent's.
   */
  private async agentRun(frame: Frame, a: Record<string, unknown>, scope: Scope, busyKey: string | null) {
    if (!this.host.agentRun) return false;
    const ctx = this.context(frame);
    const live: Scope = { ...scope, state: frame.state };
    // Built from record text it can run long, and hide characters: what the agent gets is what the person could read,
    // cut to what the server takes.
    const request = cutText(visibleText(evalText(a["agent.run"], live, ctx)).trim(), LIMITS.textChars);
    if (!request) return false;
    const agent = a.agent === undefined ? "" : text(evalValue(a.agent, live, ctx)).trim();
    const table = typeof a.table === "string" && Object.hasOwn(this.bundle.schema.tables, a.table) ? a.table : null;
    const id = table ? text(evalValue(a.id, live, ctx)).trim() : "";
    if (table && !id) return false;
    const returns = (a.returns ?? "text") as ReturnsSpec;
    const shape = answerShape(returns, this.bundle.schema.tables);
    if (!shape) return false;
    const steps = a.apply;
    const label = a.applyLabel === undefined ? "" : evalText(a.applyLabel, live, ctx).trim();
    let applying = false;
    let applied = false;
    let settled = false;
    const apply = async (answer: AgentAnswer): Promise<AgentRunApplied> => {
      if (settled || applied || this.disposed || !this.frames.includes(frame)) return { ok: false, gone: true };
      if (applying) return { ok: false };
      applying = true;
      const sink: Sink = {};
      try {
        const ok = await this.sequence(frame, steps, { ...scope, answer: answerValue(answer) }, null, undefined, sink);
        applied = ok;
        return ok ? { ok: true } : { ok: false, ...(sink.error !== undefined ? { error: sink.error } : {}) };
      } catch (error) {
        return { ok: false, error };
      } finally {
        applying = false;
      }
    };
    const dialog: AgentRunRequest = {
      text: request,
      agent: agent || null,
      record: table ? { table, id } : null,
      item: table ? this.itemName(table) : null,
      tables: this.tableNames(),
      returns,
      shape,
      fields: shape.fields.map((f) => this.answerField(f)),
      display: (key, value) =>
        displayValue(shape.fields.find((f) => f.key === key)?.field ?? null, value, this.context(frame)),
      applyLabel: label || null,
      apply: steps === undefined ? null : apply,
      mayApply: steps !== undefined && this.mayWrite(steps),
    };
    try {
      const closed = await this.held(frame, busyKey, async () => (await this.host.agentRun?.(dialog)) === true);
      return closed && applied;
    } finally {
      settled = true;
    }
  }

  private async action(
    frame: Frame,
    a: Record<string, unknown>,
    scope: Scope,
    busyKey: string | null,
    media?: MediaRun,
    sink?: Sink,
  ): Promise<Step> {
    const verb = verbOf(a);
    if (!verb) return false;
    // Applying an agent's answer is the person's yes (ADR 0275): a step that would ask again, delete, or start
    // something else is refused here too, whatever the package holds, so no question ever opens over the dialog.
    if (sink && (!APPLY_VERBS.includes(verb) || CONFIRM_KEYS.some((k) => a[k] !== undefined))) {
      sink.error = new Error(`an answer applied runs no ${verb} and asks nothing`);
      return false;
    }
    const open = !this.disposed && this.frames.includes(frame);
    // Once its screen is gone, a video's run only saves records (ADR 0275 §11).
    if (media && !open && verb !== "data.insert" && verb !== "data.update" && verb !== "if") return true;
    const ctx = this.context(frame);
    // A video's run reads the state its screen had when the video last reported.
    const live = () => (media ? scope : { ...scope, state: frame.state });
    const words = (t: unknown) => {
      if (t === undefined) return null;
      const s = evalText(t, live(), ctx).trim();
      return s === "" ? null : s;
    };
    // Only a person's press, or a video's end on a screen still open, may stop to ask.
    const mayAsk = !media || (media.event === "end" && open);
    let confirmed = false;
    if (a.confirm !== undefined) {
      if (!mayAsk) return false;
      const ok = await this.ask(frame, busyKey, {
        text: evalText(a.confirm, live(), ctx),
        body: words(a.confirmText),
        action: words(a.confirmLabel),
        op: null,
        danger: a.confirmTone === "danger" || (a.confirmTone === undefined && verb === "data.delete"),
      });
      if (!ok) return false;
      confirmed = true;
    }
    switch (verb) {
      case "set": {
        const values = (a.set ?? {}) as Record<string, unknown>;
        const next = { ...frame.state };
        for (const [k, v] of Object.entries(values)) next[k] = evalValue(v, live(), ctx);
        frame.state = next;
        this.syncQueries(frame, false);
        this.changed();
        return true;
      }
      case "open": {
        const view = String(a.open);
        const target = this.bundle.views[view];
        if (!target) return false;
        const params: ViewParams = {};
        for (const [k, v] of Object.entries((a.params ?? {}) as Record<string, unknown>)) {
          const x = evalValue(v, live(), ctx);
          if (isScalar(x)) params[k] = x;
          else {
            // A list or a record would ride in a page's address (ADR 0275 §4): the view opens with nothing there.
            params[k] = null;
            this.host.onFormulaError?.(new Error(`params.${k} is a list or a record, not a plain value`), String(v));
          }
        }
        const as = (a.as as Presentation | undefined) ?? target.presentation ?? "sheet";
        if (as === "page" && this.host.navigate) this.host.navigate(view, params);
        else this.push(view, params, as === "page" ? "sheet" : as);
        return true;
      }
      case "close":
        this.close(frame);
        return true;
      case "toast": {
        const tone = a.tone === "success" || a.tone === "danger" ? a.tone : "neutral";
        this.host.toast(evalText(a.toast, live(), ctx), tone);
        return true;
      }
      case "data.insert":
      case "data.update":
      case "data.delete": {
        const table = String(a[verb]);
        const op = verb.slice(5) as "insert" | "update" | "delete";
        const id = op === "insert" ? undefined : text(evalValue(a.id, live(), ctx));
        if (op !== "insert" && !id) return false;
        let values: Record<string, unknown> | undefined;
        if (op !== "delete") {
          if (a.values === "=form") values = { ...((asRecord((scope.form ?? null) as Value) ?? {}) as object) };
          else {
            values = {};
            for (const [k, v] of Object.entries((a.values ?? {}) as Record<string, unknown>)) {
              values[k] = evalValue(v, live(), ctx);
            }
          }
        }
        const sensitive = this.bundle.manifest.sensitive.includes(`${table}.${op}`);
        if (sink && sensitive) {
          sink.error = new Error(`"${table}.${op}" asks the person first, which an answer applied never does`);
          return false;
        }
        if (!confirmed && (sensitive || op === "delete")) {
          if (!mayAsk) return false;
          const ok = await this.ask(frame, busyKey, {
            text: null,
            body: null,
            action: null,
            op: { verb: op, item: this.itemName(table), title: id ? this.titleOf(table, id) : null },
            danger: true,
          });
          if (!ok) return false;
          confirmed = true;
        }
        if (op !== "insert" && id) this.optimistic(table, id, op, values ?? {});
        try {
          const res = await this.host.write(
            {
              op,
              table,
              ...(id ? { id } : {}),
              ...(values ? { values } : {}),
              ...(confirmed ? { confirmed: true } : {}),
            },
            // A video's save lands even if the page goes away while it is on its way (ADR 0275 §11).
            media ? { keepalive: true } : undefined,
          );
          this.invalidate(table);
          return op === "delete" ? true : { result: (res.record ?? null) as unknown as Value };
        } catch (error) {
          this.invalidate(table);
          if (media) {
            this.mediaFailed(media.session, error);
            return false;
          }
          // An answer being applied: the dialog says what was refused and keeps the answer.
          if (sink) {
            sink.error = error;
            return false;
          }
          frame.problems = error instanceof AtoWriteError ? error.problems : null;
          if (!(error instanceof AtoWriteError && error.problems.length && scope.form))
            this.host.failed("write", error);
          return false;
        }
      }
      case "ask": {
        const agent = a.agent === undefined ? "" : text(evalValue(a.agent, live(), ctx));
        return this.host.ask({ agent: agent || null, text: evalText(a.ask, live(), ctx) });
      }
      case "agent.run":
        // A person's press only: the checker refuses it anywhere else, and a video's run never starts one.
        if (media) return false;
        return this.agentRun(frame, a, scope, busyKey);
      case "link": {
        const href = safeUrl(text(evalValue(a.link, live(), ctx)));
        if (!href) {
          this.host.failed("link", new Error("not an http or https address"));
          return false;
        }
        this.host.openLink(href);
        return true;
      }
      case "copy":
        await this.host.copy(evalText(a.copy, live(), ctx));
        return true;
      case "refresh": {
        const names = Array.isArray(a.refresh) ? (a.refresh as string[]) : [...frame.queries.keys()];
        void this.reread(frame, names);
        return true;
      }
      case "call":
        return this.runCall(frame, a, live(), busyKey, media, mayAsk, open);
      case "if": {
        const branch = truthy(evalValue(a.if, live(), ctx)) ? a.then : a.else;
        return branch === undefined ? true : this.sequence(frame, branch, scope, busyKey, media, sink);
      }
    }
  }

  /**
   * The `call` action (ADR 0276 §4.4): values the call can't take send nothing; a sensitive write runs only after the
   * app's own confirmation, which no package words; a problem runs `failed` with `failure`, or is said in a toast.
   * Nothing reads again by itself: the view adds a `refresh` after a write.
   */
  private async runCall(
    frame: Frame,
    a: Record<string, unknown>,
    scope: Scope,
    busyKey: string | null,
    media: MediaRun | undefined,
    mayAsk: boolean,
    open: boolean,
  ): Promise<Step> {
    const { connection, call } = splitCall(String(a.call));
    const found = this.callOf(connection, call);
    if (!found || !open) return false;
    const ctx = this.context(frame);
    const raw: Record<string, Value> = {};
    for (const [k, v] of Object.entries((a.params ?? {}) as Record<string, unknown>)) raw[k] = evalValue(v, scope, ctx);
    const params = callParamsOf(raw);
    const tr = translationsOf(this.bundle);
    const service = staticText(found.service.label, tr, this.chain) || connection;
    const fail = async (problem: CallProblem, words: string): Promise<Step> => {
      if (a.failed === undefined) this.host.toast(words, "danger");
      else {
        const failure = { code: problem.code, status: problem.status, retryAt: problem.retryAt, text: words };
        await this.sequence(frame, a.failed, { ...scope, failure: failure as unknown as Value }, busyKey, media);
      }
      return false;
    };
    if (!buildRequest(found.spec, params).ok) {
      const words = this.host.problemText?.({ code: "rejected", service, retryAt: null, sent: false }) ?? "rejected";
      return fail({ code: "rejected", status: null, retryAt: null }, words);
    }
    let confirmed = false;
    if (found.spec.sensitive) {
      if (!mayAsk) return false;
      const label = staticText(found.spec.label, tr, this.chain) || call;
      const ok = await this.ask(frame, busyKey, {
        text: null,
        body: null,
        action: null,
        op: null,
        call: { label, service },
        danger: false,
      });
      if (!ok) return false;
      confirmed = true;
    }
    let outcome: CallOutcome = UNAVAILABLE;
    try {
      const input: CallInput = { connection, call, params, ...(confirmed ? { confirmed: true as const } : {}) };
      outcome = (this.host.call ? await this.host.call([input]) : [])[0] ?? UNAVAILABLE;
    } catch {
      outcome = UNAVAILABLE;
    }
    if (outcome.ok) return { result: (outcome.value ?? null) as unknown as Value };
    return fail(outcome.problem, this.problemWords(connection, call, outcome.problem));
  }

  // ── Videos (ADR 0275 §11) ───────────────────────────────────────────────────────────────────────────────────────

  private onMedia(frame: Frame, key: string, source: string, r: MediaReport, scope: Scope, events: MediaEvents) {
    if (this.disposed || !this.frames.includes(frame)) return;
    const id = `${key}\n${source}`;
    if (r.type === "leave") {
      this.leaveMedia(frame, id);
      return;
    }
    const position = r.type === "end" ? null : videoSeconds(r.position);
    if (r.type !== "end" && position === null) return;
    let s = frame.media.get(id);
    if (!s) {
      s = {
        frame,
        events,
        state: frame.state,
        position: position ?? 0,
        duration: null,
        playing: false,
        played: 0,
        dirty: false,
        last: "",
        ended: false,
        running: false,
        waiting: [],
        failed: false,
      };
      frame.media.set(id, s);
    }
    s.events = events;
    s.state = asRecord(scope.state ?? null) ?? frame.state;
    const duration = videoSeconds(r.duration);
    if (duration) s.duration = duration;
    switch (r.type) {
      case "play": {
        const at = position ?? 0;
        // A replay from before its last second: its `end` runs again.
        if (s.ended && (s.duration === null || at < s.duration - 1)) s.ended = false;
        s.position = at;
        s.playing = true;
        return;
      }
      case "time": {
        const at = position ?? 0;
        // A replay whose `play` still said the old end position: its own `end` must run again.
        if (s.ended && (s.duration === null || at < s.duration - 1)) s.ended = false;
        const step = at - s.position;
        // Saves are in whole seconds: a move within one second changes nothing a save would write.
        if (Math.floor(at) !== Math.floor(s.position)) s.dirty = true;
        if (s.playing && step > 0 && step <= PLAYBACK_STEP_MAX_S) s.played += step;
        s.position = at;
        s.playing = true;
        if (s.played >= PROGRESS_EVERY_S) this.saveMedia(s, false);
        return;
      }
      case "pause": {
        const at = position ?? 0;
        // A pause a moment after play (30.0, then 30.27) is where the video was: nothing new to save.
        if (Math.floor(at) !== Math.floor(s.position)) s.dirty = true;
        s.position = at;
        s.playing = false;
        if (s.dirty) this.saveMedia(s, false);
        return;
      }
      case "end":
        if (s.ended) return;
        s.ended = true;
        s.playing = false;
        if (s.duration !== null) s.position = s.duration;
        s.dirty = true;
        this.saveMedia(s, true);
        this.queueMedia(s, "end", mediaValues(s, true));
        return;
    }
  }

  /**
   * Saves where the video is when it moved (or at its end), unless those are the values saved last. `now`: the app
   * is going out of sight or away (`saveVideos`).
   */
  private saveMedia(s: MediaSession, atEnd: boolean, now = false) {
    if (!s.dirty && !atEnd) return;
    const values = mediaValues(s, atEnd);
    s.dirty = false;
    s.played = 0;
    const said = `${values.position}/${values.duration}/${values.percent}`;
    if (said === s.last) return;
    s.last = said;
    this.queueMedia(s, "progress", values, now);
  }

  private queueMedia(s: MediaSession, event: "progress" | "end", values: MediaValues, now = false) {
    const actions = s.events[event];
    if (actions === undefined) return;
    const job: MediaJob = { event, actions, values, state: s.state, now };
    // A newer place replaces one not saved yet: only the latest one matters.
    if (event === "progress" && s.waiting.at(-1)?.event === "progress") s.waiting[s.waiting.length - 1] = job;
    else s.waiting.push(job);
    void this.drainMedia(s);
  }

  /** One run at a time per video, each after reading the view's queries again (going away, what the screen shows). */
  private async drainMedia(s: MediaSession) {
    if (s.running) return;
    s.running = true;
    try {
      for (let job = s.waiting.shift(); job; job = s.waiting.shift()) {
        // Going away: what the screen shows, with nothing awaited first, so the write leaves before the page can go.
        const data = (job.now ? this.shownData(s.frame, job.state) : null) ?? (await this.dataFor(s.frame, job.state));
        // The app went away while this save read: the place saved then goes in its stead, now, with the data just read
        // for the same state. Waiting behind this run's write, it could go only after the page is gone.
        const next = s.waiting[0];
        if (job.event === "progress" && next?.now && next.event === "progress" && next.state === job.state) {
          s.waiting.shift();
          job = next;
        }
        const scope: Scope = { state: job.state, data, params: s.frame.params, user: this.host.user, ...job.values };
        try {
          await this.sequence(s.frame, job.actions, scope, null, { event: job.event, session: s });
        } catch (error) {
          this.mediaFailed(s, error);
        }
      }
    } finally {
      s.running = false;
    }
  }

  /**
   * The view's data for a video's run: read again, unless the app goes out of sight or away first (`saveVideos`),
   * when the read may not answer before the page is gone: then what the screen shows, when it can stand for it.
   */
  private dataFor(frame: Frame, state: Record<string, Value>): Promise<Record<string, Value>> {
    return new Promise((resolve, reject) => {
      const away = () => {
        const shown = this.shownData(frame, state);
        if (!shown) return;
        this.videoReads.delete(away);
        resolve(shown);
      };
      this.videoReads.add(away);
      this.readAgain(frame, state).then(
        (data) => {
          this.videoReads.delete(away);
          resolve(data);
        },
        (error: unknown) => {
          this.videoReads.delete(away);
          reject(error);
        },
      );
    });
  }

  /**
   * The view's data as its screen shows it now, or null when that isn't what a new read would give: the screen's
   * state changed since the video reported (another video picked), or a query is still to answer, maybe since a write
   * (the first save's insert, which the next save must find).
   */
  private shownData(frame: Frame, state: Record<string, Value>): Record<string, Value> | null {
    if (state !== frame.state) return null;
    const data: Record<string, Value> = {};
    for (const name of Object.keys(frame.spec.data ?? {})) {
      const q = frame.queries.get(name);
      if (!q?.loadedOnce || q.reading) return null;
      data[name] = q.value;
    }
    return data;
  }

  /** Every query of the frame's view, read now with `state` (a failed one keeps what the frame shows). */
  private async readAgain(frame: Frame, state: Record<string, Value>): Promise<Record<string, Value>> {
    const read = Object.entries(frame.spec.data ?? {}).map(async ([name, spec]): Promise<[string, Value]> => {
      // An outside service isn't asked again for a video's save: what the screen holds stands for it.
      if (isCallQuery(spec)) return [name, frame.queries.get(name)?.value ?? null];
      const input = this.queryInput(spec, frame, state);
      if (!input) return [name, null];
      try {
        return [name, resultValue(await this.host.query(input))];
      } catch {
        return [name, frame.queries.get(name)?.value ?? null];
      }
    });
    return Object.fromEntries(await Promise.all(read));
  }

  /**
   * The next save tries again, unless a newer place is already waiting: it carries where the video is, and trying
   * again after it would write the same values twice. The person hears of it once per video, while its screen is open.
   */
  private mediaFailed(s: MediaSession, error: unknown) {
    if (!s.waiting.some((job) => job.event === "progress")) {
      s.dirty = true;
      s.last = "";
    }
    if (s.failed) return;
    s.failed = true;
    if (!this.disposed && this.frames.includes(s.frame)) this.host.failed("write", error);
  }

  /** The renderer let the video go (or its screen closed): what moved since the last save is saved. */
  private leaveMedia(frame: Frame, id: string) {
    const s = frame.media.get(id);
    if (!s) return;
    frame.media.delete(id);
    s.playing = false;
    this.saveMedia(s, false);
  }

  private leaveAll(frame: Frame) {
    for (const id of [...frame.media.keys()]) this.leaveMedia(frame, id);
  }

  // ── Forms ───────────────────────────────────────────────────────────────────────────────────────────────────────

  private form(frame: Frame, key: string, model: FormModel): FormHandle {
    const initialKey = JSON.stringify(model.initial);
    let st = frame.forms.get(key);
    if (!st) {
      st = { model, initialKey, values: { ...model.initial }, errors: {}, busy: false, dirty: false };
      frame.forms.set(key, st);
    } else {
      st.model = model;
      if (!st.dirty && st.initialKey !== initialKey) {
        st.values = { ...model.initial };
        st.initialKey = initialKey;
      }
    }
    const state = st;
    return {
      values: state.values,
      errors: state.errors,
      // Waiting on the person's yes is no work yet: the form keeps its words until its write starts.
      busy: state.busy && !frame.waiting.has(formBusyKey(key)),
      set: (k, v) => {
        state.values = { ...state.values, [k]: v };
        state.dirty = true;
        if (state.errors[k]) {
          const { [k]: _gone, ...rest } = state.errors;
          state.errors = rest;
        }
        this.changed();
      },
      submit: () => {
        void this.submitForm(frame, state, key);
      },
    };
  }

  private fieldSpecOf(model: FormModel, f: RFormField): FieldSpec {
    const table = model.table ? this.bundle.schema.tables[model.table] : undefined;
    const own = table && Object.hasOwn(table.fields, f.key) ? table.fields[f.key] : undefined;
    return own ?? { type: f.type, label: f.label };
  }

  private async submitForm(frame: Frame, st: FormState, key: string) {
    if (st.busy) return;
    const errors: Record<string, string> = {};
    const out: Record<string, unknown> = {};
    const word = (p: FieldProblem) => this.host.fieldError?.(p) ?? p.message;
    for (const f of st.model.fields) {
      const v = st.values[f.key];
      if (f.required && isBlank(v) && f.type !== "boolean") {
        errors[f.key] = word({ field: f.key, code: "ato.required", message: "required" });
        continue;
      }
      if (f.type === "choice" && f.options && !this.fieldSpecOf(st.model, f).options) {
        const ok = isBlank(v) || f.options.some((o) => JSON.stringify(o.value) === JSON.stringify(v));
        if (!ok) errors[f.key] = word({ field: f.key, code: "ato.expected_choice", message: "pick an option" });
        else out[f.key] = isBlank(v) ? null : v;
        continue;
      }
      const checked = checkValue(this.fieldSpecOf(st.model, f), isBlank(v) && f.type !== "text" ? null : v);
      if (!checked.ok) errors[f.key] = word({ field: f.key, code: checked.code, message: checked.message });
      else out[f.key] = checked.value;
    }
    if (Object.keys(errors).length) {
      st.errors = errors;
      this.changed();
      return;
    }
    st.busy = true;
    st.errors = {};
    frame.problems = null;
    this.changed();
    const ok =
      st.model.onSubmit === undefined
        ? false
        : await this.run(frame, st.model.onSubmit, { ...st.model.scope, form: out as Value }, formBusyKey(key));
    st.busy = false;
    if (ok) {
      st.values = { ...st.model.initial };
      st.dirty = false;
    } else {
      // `run` sets the frame's problems when the server refused the write field by field.
      const problems = frame.problems as FieldProblem[] | null;
      if (problems?.length)
        st.errors = Object.fromEntries(problems.filter((p) => p.field).map((p) => [p.field, word(p)]));
      frame.problems = null;
    }
    this.changed();
  }

  // ── Drawing ─────────────────────────────────────────────────────────────────────────────────────────────────────

  private context(frame: Frame): ResolveContext {
    const api: FrameApi = {
      run: (actions, scope, busyKey) => this.run(frame, actions, scope, busyKey),
      // Waiting on the person's yes is no work yet: the control keeps its words (`run` still refuses a second press).
      busy: (key) => frame.busy.has(key) && !frame.waiting.has(key),
      state: (key) => (Object.hasOwn(frame.state, key) ? (frame.state[key] ?? null) : null),
      setState: (key, value) => {
        frame.state = { ...frame.state, [key]: value };
        this.syncQueries(frame, false);
        this.changed();
      },
      ui: (key) => frame.ui.get(key),
      setUi: (key, value) => {
        frame.ui.set(key, value);
        this.changed();
      },
      form: (key, model) => this.form(frame, key, model),
      openLink: (href) => this.host.openLink(href),
      media: (key, source, report, scope, events) => this.onMedia(frame, key, source, report, scope, events),
    };
    return {
      bundle: this.bundle,
      fx: {
        ...this.fx,
        problem: (name) => {
          const q = frame.queries.get(name);
          return q?.call ? (q.problem?.code ?? null) : null;
        },
        loading: (name) => {
          const q = frame.queries.get(name);
          return q ? q.key !== q.answeredKey : false;
        },
      },
      tr: translationsOf(this.bundle),
      chain: this.chain,
      frame: api,
      directory: this.host.directory,
      ...(this.host.systemLabel ? { systemLabel: this.host.systemLabel } : {}),
      ...(this.host.onFormulaError ? { onError: this.host.onFormulaError } : {}),
    };
  }

  private resolveFrame(frame: Frame): RFrame {
    const ctx = this.context(frame);
    const scope = this.scopeOf(frame);
    const loading = [...frame.queries.values()].some((q) => !q.loadedOnce);
    const title = frame.spec.title !== undefined ? evalText(frame.spec.title, scope, ctx) : "";
    return {
      id: frame.id,
      view: frame.view,
      presentation: frame.presentation,
      title,
      loading: loading && !frame.error,
      error: frame.error,
      retry: () => this.retry(frame),
      refresh: () => this.refresh(frame),
      close: () => this.close(frame),
      root: loading ? null : this.withNotices(frame, resolveNode(frame.spec.root, scope, "root", ctx)),
    };
  }

  /** The app's notices go first in a root Page's children, before the view's own (ADR 0276 §4.3). */
  private withNotices(frame: Frame, root: RNode | null): RNode | null {
    if (root?.type !== "Page") return root;
    const notices = this.notices(frame);
    return notices.length ? { ...root, children: [...notices, ...root.children] } : root;
  }
}
