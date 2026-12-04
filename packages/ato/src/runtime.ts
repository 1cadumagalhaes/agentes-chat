import { type Bundle, staticText, translationsOf } from "./bundle";
import { type FunctionContext, isScalar, type Scope, text, truthy, type Value, type ViewParams } from "./expr";
import { localeChain, translate } from "./i18n";
import type { RFormField, RFrame } from "./nodes";
import {
  type Directory,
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
import { type AtoRecord, checkValue, type FieldProblem, type FieldSpec, type SystemField, safeUrl } from "./schema";
import { type MediaReport, videoSeconds } from "./video";
import { actionList, fieldOf, type Presentation, type QuerySpec, type ViewSpec, verbOf, type WhereOp } from "./view";

/**
 * The runtime of an extension's screens (ADR 0275 §8), the same on the web and the phone: the open frames (the page
 * and any sheet or dialog over it), each with its state, its live queries and its forms, and the actions they run.
 * It knows nothing of React or of the network: the app gives it a host (`AtoHost`) and draws `getSnapshot()`.
 *
 * Queries are live: they run again when the state they read changes (debounced), when the host says the table
 * changed (realtime) and after every write. A write is applied to what is shown before the server answers when it
 * can be (an update, a delete), and undone by the next read if the server refuses it.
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
}

interface QueryState {
  table: string;
  key: string | null;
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
}

export const QUERY_DEBOUNCE_MS = 200;
export const MAX_FRAMES = 6;
/** Playing this long since the last save saves where the person is (ADR 0275 §11). */
export const PROGRESS_EVERY_S = 10;
/** A step forward longer than this between two reports is a seek, not time watched. */
export const PLAYBACK_STEP_MAX_S = 15;

type Step = boolean | { result: Value };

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

  private queryInput(spec: QuerySpec, frame: Frame, state: Record<string, Value> = frame.state): QueryInput | null {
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

  /** Starts the queries whose input changed: at once on the frame's first load, debounced after that. */
  private syncQueries(frame: Frame, first: boolean) {
    for (const [name, spec] of Object.entries(frame.spec.data ?? {})) {
      let q = frame.queries.get(name);
      if (!q) {
        q = {
          table: spec.from,
          key: null,
          seq: 0,
          value: null,
          status: "idle",
          loadedOnce: false,
          reading: false,
          timer: null,
          dropped: null,
        };
        frame.queries.set(name, q);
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
        continue;
      }
      void this.schedule(frame, name, input, first || !q.loadedOnce ? 0 : QUERY_DEBOUNCE_MS);
    }
  }

  private refetch(frame: Frame, name: string, delay: number): Promise<void> {
    const spec = frame.spec.data?.[name];
    if (!spec) return Promise.resolve();
    const input = this.queryInput(spec, frame);
    return input ? this.schedule(frame, name, input, delay) : Promise.resolve();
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
              frame.error = null;
              this.changed();
            }
            settle();
          },
          (error: unknown) => {
            if (seq === q.seq && !this.disposed) {
              q.status = "error";
              q.reading = false;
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
    for (const name of frame.queries.keys()) void this.refetch(frame, name, 0);
    this.changed();
  }

  /** Reads what a frame shows again now (a pull to refresh); settles once every read has answered. */
  private refresh(frame: Frame): Promise<void> {
    if (!this.frames.includes(frame)) return Promise.resolve();
    return Promise.all([...frame.queries.keys()].map((name) => this.refetch(frame, name, 0))).then(() => undefined);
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
  ): Promise<boolean> {
    let s = scope;
    for (const a of actionList(actions)) {
      // A video's run outlives its screen (what was played is saved); nothing else runs once it's gone.
      if (this.disposed && !media) return false;
      const step = await this.action(frame, a, s, busyKey, media);
      if (step === false) return false;
      if (typeof step === "object") s = { ...s, result: step.result };
    }
    return true;
  }

  private itemName(table: string): string {
    const t = this.bundle.schema.tables[table];
    return t ? staticText(t.item, translationsOf(this.bundle), this.chain) : table;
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
   * Asks the person before an action. The control that started it takes no second press meanwhile, but shows no
   * work: nothing runs until they say yes.
   */
  private async ask(frame: Frame, busyKey: string | null, request: ConfirmRequest): Promise<boolean> {
    const held = busyKey !== null && frame.busy.has(busyKey) ? busyKey : null;
    if (held !== null) {
      frame.waiting.add(held);
      this.changed();
    }
    try {
      return await this.host.confirm(request);
    } finally {
      if (held !== null) {
        frame.waiting.delete(held);
        this.changed();
      }
    }
  }

  private async action(
    frame: Frame,
    a: Record<string, unknown>,
    scope: Scope,
    busyKey: string | null,
    media?: MediaRun,
  ): Promise<Step> {
    const verb = verbOf(a);
    if (!verb) return false;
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
        for (const n of names) void this.refetch(frame, n, 0);
        return true;
      }
      case "if": {
        const branch = truthy(evalValue(a.if, live(), ctx)) ? a.then : a.else;
        return branch === undefined ? true : this.sequence(frame, branch, scope, busyKey, media);
      }
    }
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
      fx: this.fx,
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
      root: loading ? null : resolveNode(frame.spec.root, scope, "root", ctx),
    };
  }
}
