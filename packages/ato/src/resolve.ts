import { type Bundle, staticText } from "./bundle";
import { type Compiled, compile, evaluate, type FunctionContext, type Scope, text, truthy, type Value } from "./expr";
import { currencyDigits, currencySymbol, formatDate, formatMoney, formatNumber } from "./format";
import { FUNCTIONS } from "./functions";
import { type Translations, translate } from "./i18n";
import type { RCard, RFormField, RLeading, RListRow, RMessage, RNode, ROption, RValue } from "./nodes";
import { type FieldSpec, isSystemField, type SystemField, safeUrl, type TableSpec, TONES, type Tone } from "./schema";
import { isFormula, isMessage, literalText } from "./text";
import { embedOf, type MediaReport, posterOf, startAt, videoFile } from "./video";
import { actionList, fieldOf, type NodeSpec } from "./view";

/**
 * Turns a view into what the apps draw (`nodes.ts`) for one moment: every formula run against the frame's state, data
 * and params, every text in the person's language. It never throws: a value of the wrong shape (a formula that came
 * out empty, data not loaded yet) draws as empty, so a screen degrades instead of breaking.
 */

/** A video's actions, as its node names them (ADR 0275 §11). */
export interface MediaEvents {
  progress: unknown;
  end: unknown;
}

/** What the resolver asks of the frame it draws (the runtime gives it). */
export interface FrameApi {
  /** Runs an event's actions; `busyKey` marks the control that started them until they end. */
  run(actions: unknown, scope: Scope, busyKey: string | null): Promise<boolean>;
  busy(key: string): boolean;
  /** A state key's value now (the scope a node was drawn with may be older). */
  state(key: string): Value;
  setState(key: string, value: Value): void;
  /** The frame's own memory for controls without a state key (the open tab). */
  ui(key: string): Value | undefined;
  setUi(key: string, value: Value): void;
  form(key: string, model: FormModel): FormHandle;
  openLink(href: string): void;
  /** A video's report (ADR 0275 §11): `key` and `source` name the video, `scope` and `events` are its node's. */
  media(key: string, source: string, report: MediaReport, scope: Scope, events: MediaEvents): void;
}

export interface FormModel {
  table: string | null;
  fields: RFormField[];
  initial: Record<string, unknown>;
  onSubmit: unknown;
  scope: Scope;
}

export interface FormHandle {
  values: Readonly<Record<string, unknown>>;
  errors: Readonly<Record<string, string>>;
  busy: boolean;
  set(key: string, value: unknown): void;
  submit(): void;
}

export interface Directory {
  /** A person's or an agent's display name, or null when the workspace has none by that id. */
  name(id: string, agent: boolean): string | null;
}

export interface ResolveContext {
  bundle: Bundle;
  fx: FunctionContext;
  tr: Translations;
  chain: readonly string[];
  frame: FrameApi;
  directory: Directory;
  /** The platform's own fields in the person's language (`AtoHost.systemLabel`). */
  systemLabel?: (field: SystemField) => string;
  onError?: (error: unknown, source: string) => void;
}

// ── Formulas ──────────────────────────────────────────────────────────────────────────────────────────────────────

const compiledCache = new Map<string, Compiled | null>();
const CACHE_MAX = 4000;

/** A formula compiled once per text (a view's formulas were all checked at install; a bad one here is empty). */
export function compiled(source: string): Compiled | null {
  const hit = compiledCache.get(source);
  if (hit !== undefined) return hit;
  let made: Compiled | null;
  try {
    made = compile(source.slice(1), { functions: FUNCTIONS });
  } catch {
    made = null;
  }
  if (compiledCache.size >= CACHE_MAX) compiledCache.delete(compiledCache.keys().next().value as string);
  compiledCache.set(source, made);
  return made;
}

export function evalValue(v: unknown, scope: Scope, ctx: ResolveContext): Value {
  if (v === undefined) return null;
  if (isFormula(v)) {
    const f = compiled(v);
    return f ? evaluate(f, scope, ctx.fx, (e) => ctx.onError?.(e, v)) : null;
  }
  if (typeof v === "string") return literalText(v);
  return v as Value;
}

export function evalText(t: unknown, scope: Scope, ctx: ResolveContext): string {
  if (t === undefined || t === null) return "";
  if (typeof t === "string") return isFormula(t) ? text(evalValue(t, scope, ctx)) : literalText(t);
  if (isMessage(t)) {
    const params: Record<string, unknown> = {};
    for (const [k, p] of Object.entries(t)) if (k !== "t") params[k] = evalValue(p, scope, ctx);
    return translate(ctx.tr, ctx.chain, t.t, params);
  }
  return "";
}

const evalTextOrNull = (t: unknown, scope: Scope, ctx: ResolveContext) => {
  if (t === undefined) return null;
  const s = evalText(t, scope, ctx);
  return s === "" ? null : s;
};

export function evalBool(v: unknown, scope: Scope, ctx: ResolveContext, fallback: boolean): boolean {
  if (v === undefined) return fallback;
  if (typeof v === "boolean") return v;
  return truthy(evalValue(v, scope, ctx));
}

function evalNumber(v: unknown, scope: Scope, ctx: ResolveContext): number | null {
  const n = evalValue(v, scope, ctx);
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

function evalEnum<T extends string>(
  v: unknown,
  values: readonly T[],
  fallback: T,
  scope: Scope,
  ctx: ResolveContext,
): T {
  const x = evalValue(v, scope, ctx);
  return typeof x === "string" && (values as readonly string[]).includes(x) ? (x as T) : fallback;
}

const asList = (v: Value): Value[] => (Array.isArray(v) ? v : []);
const asRecord = (v: Value): Record<string, Value> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, Value>) : null;
const toneOf = (v: unknown): Tone => ((TONES as readonly string[]).includes(v as string) ? (v as Tone) : "neutral");

// ── Field values ──────────────────────────────────────────────────────────────────────────────────────────────────

function tableNamed(ctx: ResolveContext, name: unknown): TableSpec | undefined {
  return typeof name === "string" && Object.hasOwn(ctx.bundle.schema.tables, name)
    ? ctx.bundle.schema.tables[name]
    : undefined;
}

export function optionOf(ctx: ResolveContext, field: FieldSpec | null, id: unknown) {
  const opt = field?.options?.find((o) => o.id === id);
  return opt ? { label: staticText(opt.label, ctx.tr, ctx.chain), tone: opt.tone ?? ("neutral" as Tone) } : null;
}

/**
 * A person field holds a member's id; `createdBy` holds `user:<id>` or `agent:<id>`, and `package:<id>` for content
 * that came with the package (ADR 0275 §12), which no one wrote: drawn as nobody, never as a person.
 */
export function personOf(v: unknown, agentField: boolean): { id: string; agent: boolean } | null {
  if (typeof v !== "string" || !v) return null;
  const m = /^(user|agent):(.+)$/.exec(v);
  if (m) return { id: m[2] as string, agent: m[1] === "agent" };
  if (v.includes(":")) return null;
  return { id: v, agent: agentField };
}

/** One value of a typed field, ready to show. */
export function displayValue(field: FieldSpec | null, v: unknown, ctx: ResolveContext): RValue {
  if (v === null || v === undefined || v === "") return { kind: "empty" };
  const locale = ctx.fx.locale;
  switch (field?.type) {
    case "text":
      return { kind: "text", text: text(v as Value), ...(field.multiline ? { multiline: true } : {}) };
    case "number":
      return typeof v === "number" ? { kind: "text", text: formatNumber(v, locale) } : { kind: "empty" };
    case "money":
      return typeof v === "number"
        ? { kind: "text", text: formatMoney(v, locale, field.currency ?? ctx.fx.currency ?? "USD") }
        : { kind: "empty" };
    case "boolean":
      return { kind: "boolean", value: v === true };
    case "date":
      return { kind: "text", text: formatDate(v, "medium", locale) ?? text(v as Value) };
    case "datetime":
      return { kind: "text", text: formatDate(v, "datetime", locale, ctx.fx.timeZone) ?? text(v as Value) };
    case "choice": {
      const opt = optionOf(ctx, field, v);
      return opt ? { kind: "status", text: opt.label, tone: opt.tone } : { kind: "text", text: text(v as Value) };
    }
    case "person":
    case "agent": {
      const p = personOf(v, field.type === "agent");
      return p
        ? { kind: "person", id: p.id, agent: p.agent, name: ctx.directory.name(p.id, p.agent) }
        : { kind: "empty" };
    }
    case "email": {
      const s = text(v as Value);
      return { kind: "link", text: s, href: `mailto:${s}`, open: () => ctx.frame.openLink(`mailto:${s}`) };
    }
    case "phone": {
      const s = text(v as Value);
      const href = `tel:${s.replace(/[^0-9+]/g, "")}`;
      return { kind: "link", text: s, href, open: () => ctx.frame.openLink(href) };
    }
    case "url": {
      const href = typeof v === "string" ? safeUrl(v) : null;
      if (!href) return { kind: "text", text: text(v as Value) };
      const shown = href.replace(/^https?:\/\//, "").replace(/\/$/, "");
      return { kind: "link", text: shown, href, open: () => ctx.frame.openLink(href) };
    }
    default:
      return { kind: "text", text: text(v as Value) };
  }
}

/** A field's label in the person's language: the package's, or for the platform's own fields the host's words. */
const fieldLabel = (ctx: ResolveContext, field: FieldSpec | null, name: string) => {
  if (isSystemField(name)) return ctx.systemLabel?.(name) || name;
  return field ? staticText(field.label, ctx.tr, ctx.chain) || name : name;
};

// ── Nodes ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const pathOf = (base: string, key: string | number) => (typeof key === "number" ? `${base}[${key}]` : `${base}.${key}`);

/**
 * A header's actions with its menus (the "…") after its buttons, in either app and whatever order the package wrote:
 * the app's own headers keep the "…" at the end, so a page and the sheet it opens put it in the same place.
 */
function menusLast(list: RNode[]): RNode[] {
  return [...list.filter((n) => n.type !== "Menu"), ...list.filter((n) => n.type === "Menu")];
}

function nodes(raw: unknown, scope: Scope, path: string, ctx: ResolveContext): RNode[] {
  if (!Array.isArray(raw)) return [];
  const out: RNode[] = [];
  raw.forEach((child, i) => {
    const n = resolveNode(child, scope, pathOf(path, i), ctx);
    if (n) out.push(n);
  });
  return out;
}

const one = (raw: unknown, scope: Scope, path: string, ctx: ResolveContext) =>
  raw === undefined ? null : resolveNode(raw, scope, path, ctx);

function on(n: Record<string, unknown>, event: string): unknown {
  const o = n.on;
  if (!o || typeof o !== "object" || Array.isArray(o)) return undefined;
  const actions = (o as Record<string, unknown>)[event];
  return actionList(actions).length ? actions : undefined;
}

/** A handler that runs an event's actions, or null when the node has none. */
function handler(n: Record<string, unknown>, event: string, scope: Scope, busyKey: string | null, ctx: ResolveContext) {
  const actions = on(n, event);
  return actions === undefined
    ? null
    : () => {
        void ctx.frame.run(actions, scope, busyKey);
      };
}

function options(n: NodeSpec, scope: Scope, ctx: ResolveContext): ROption[] {
  const out: ROption[] = [];
  if (n.all !== undefined) out.push({ key: "all", value: null, label: evalText(n.all, scope, ctx) });
  if (typeof n.field === "string") {
    const [t, f] = n.field.split(".") as [string, string];
    const field = fieldOf(tableNamed(ctx, t), f);
    for (const o of field?.options ?? []) {
      out.push({ key: o.id, value: o.id, label: staticText(o.label, ctx.tr, ctx.chain) });
    }
  } else if (Array.isArray(n.options)) {
    n.options.forEach((o, i) => {
      const opt = (o ?? {}) as Record<string, unknown>;
      const value = evalValue(opt.value, scope, ctx);
      out.push({ key: `${i}:${text(value)}`, value, label: evalText(opt.label, scope, ctx) });
    });
  }
  return out;
}

function stateValue(scope: Scope, key: unknown): Value {
  const state = asRecord((scope.state ?? null) as Value);
  return typeof key === "string" && state && Object.hasOwn(state, key) ? (state[key] ?? null) : null;
}

function itemKey(path: string, item: Value, index: number) {
  const rec = asRecord(item);
  const id = rec && typeof rec.id === "string" ? rec.id : String(index);
  return `${path}#${id}`;
}

function formFields(
  n: NodeSpec,
  scope: Scope,
  ctx: ResolveContext,
): { fields: RFormField[]; initial: Record<string, unknown> } {
  const table = tableNamed(ctx, n.table);
  const record = asRecord(evalValue(n.record, scope, ctx));
  const fields: RFormField[] = [];
  const initial: Record<string, unknown> = {};
  for (const entry of Array.isArray(n.fields) ? n.fields : []) {
    const e = (typeof entry === "string" ? { field: entry } : (entry ?? {})) as Record<string, unknown>;
    if (typeof e.field === "string") {
      const spec = table && Object.hasOwn(table.fields, e.field) ? (table.fields[e.field] as FieldSpec) : null;
      if (!spec) continue;
      fields.push({
        key: e.field,
        type: spec.type,
        label: e.label !== undefined ? evalText(e.label, scope, ctx) : fieldLabel(ctx, spec, e.field),
        placeholder: evalTextOrNull(e.placeholder, scope, ctx),
        multiline: evalBool(e.multiline, scope, ctx, spec.multiline === true),
        required: evalBool(e.required, scope, ctx, spec.required === true),
        options: spec.options
          ? spec.options.map((o) => ({ key: o.id, value: o.id, label: staticText(o.label, ctx.tr, ctx.chain) }))
          : null,
        currency: spec.type === "money" ? (spec.currency ?? ctx.fx.currency ?? "USD") : null,
        min: spec.min ?? null,
        max: spec.max ?? null,
      });
      const v = record && Object.hasOwn(record, e.field) ? record[e.field] : spec.default;
      initial[e.field] = v === undefined ? (spec.type === "boolean" ? false : null) : v;
    } else if (typeof e.key === "string") {
      const type = e.type as RFormField["type"];
      const opts = Array.isArray(e.options)
        ? e.options.map((o, i) => {
            const opt = (o ?? {}) as Record<string, unknown>;
            const value = evalValue(opt.value, scope, ctx);
            return { key: `${i}:${text(value)}`, value, label: evalText(opt.label, scope, ctx) };
          })
        : null;
      fields.push({
        key: e.key,
        type,
        label: evalText(e.label, scope, ctx),
        placeholder: evalTextOrNull(e.placeholder, scope, ctx),
        multiline: evalBool(e.multiline, scope, ctx, false),
        required: evalBool(e.required, scope, ctx, false),
        options: opts,
        currency: type === "money" ? (ctx.fx.currency ?? "USD") : null,
        min: null,
        max: null,
      });
      const v = e.value === undefined ? null : evalValue(e.value, scope, ctx);
      initial[e.key] = v === null && type === "boolean" ? false : v;
    }
  }
  return { fields, initial };
}

/** One node of a view, or null when it isn't drawn (`visible` false, an unknown shape). */
export function resolveNode(raw: unknown, scope: Scope, path: string, ctx: ResolveContext): RNode | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const n = raw as NodeSpec;
  if (n.visible !== undefined && !evalBool(n.visible, scope, ctx, true)) return null;
  const key = path;
  switch (n.type) {
    case "Page":
      return {
        type: "Page",
        key,
        title: evalText(n.title, scope, ctx),
        subtitle: evalTextOrNull(n.subtitle, scope, ctx),
        actions: menusLast(nodes(n.actions, scope, pathOf(path, "actions"), ctx)),
        children: nodes(n.children, scope, pathOf(path, "children"), ctx),
      };
    case "Section":
      return {
        type: "Section",
        key,
        title: evalTextOrNull(n.title, scope, ctx),
        description: evalTextOrNull(n.description, scope, ctx),
        actions: menusLast(nodes(n.actions, scope, pathOf(path, "actions"), ctx)),
        children: nodes(n.children, scope, pathOf(path, "children"), ctx),
      };
    case "Stack":
      return {
        type: "Stack",
        key,
        direction: evalEnum(n.direction, ["vertical", "horizontal"] as const, "vertical", scope, ctx),
        gap: evalEnum(n.gap, ["none", "small", "medium", "large"] as const, "medium", scope, ctx),
        align: evalEnum(n.align, ["start", "center", "end", "stretch"] as const, "stretch", scope, ctx),
        justify: evalEnum(n.justify, ["start", "center", "end", "between"] as const, "start", scope, ctx),
        wrap: evalBool(n.wrap, scope, ctx, false),
        children: nodes(n.children, scope, pathOf(path, "children"), ctx),
      };
    case "Columns":
      return { type: "Columns", key, children: nodes(n.children, scope, pathOf(path, "children"), ctx) };
    case "Split":
      return {
        type: "Split",
        key,
        main: one(n.main, scope, pathOf(path, "main"), ctx),
        side: one(n.side, scope, pathOf(path, "side"), ctx),
      };
    case "Divider":
      return { type: "Divider", key };
    case "Tabs": {
      const tabs = (Array.isArray(n.tabs) ? n.tabs : []) as Record<string, unknown>[];
      const ids = tabs.map((t) => String(t?.id ?? ""));
      const wanted = typeof n.bind === "string" ? stateValue(scope, n.bind) : ctx.frame.ui(`tab:${path}`);
      const active = typeof wanted === "string" && ids.includes(wanted) ? wanted : (ids[0] ?? "");
      const tab = tabs[ids.indexOf(active)];
      return {
        type: "Tabs",
        key,
        tabs: tabs.map((t, i) => ({ id: ids[i] as string, label: evalText(t?.label, scope, ctx) })),
        active,
        select: (id: string) => {
          if (typeof n.bind === "string") ctx.frame.setState(n.bind, id);
          else ctx.frame.setUi(`tab:${path}`, id);
        },
        children: tab ? nodes(tab.children, scope, pathOf(pathOf(path, "tabs"), active), ctx) : [],
      };
    }
    case "Text":
      return {
        type: "Text",
        key,
        value: evalText(n.value, scope, ctx),
        style: evalEnum(
          n.style,
          ["body", "strong", "muted", "caption", "title", "heading", "code"] as const,
          "body",
          scope,
          ctx,
        ),
        tone: n.tone === undefined ? null : toneOf(evalValue(n.tone, scope, ctx)),
        lines: evalNumber(n.lines, scope, ctx),
      };
    case "Field": {
      const table = tableNamed(ctx, n.table);
      const record = asRecord(evalValue(n.record, scope, ctx));
      const name = String(n.field ?? "");
      return { type: "Field", key, value: displayValue(fieldOf(table, name), record?.[name] ?? null, ctx) };
    }
    case "Status":
      return { type: "Status", key, ...status(n, scope, ctx) };
    case "Person": {
      const id = text(evalValue(n.id, scope, ctx)) || null;
      const agent = n.kind === "agent";
      const p = id ? personOf(id, agent) : null;
      return {
        type: "Person",
        key,
        id: p?.id ?? null,
        agent: p?.agent ?? agent,
        name: p ? ctx.directory.name(p.id, p.agent) : null,
        caption: evalTextOrNull(n.caption, scope, ctx),
      };
    }
    case "Notice":
      return {
        type: "Notice",
        key,
        tone: n.tone === undefined ? "info" : toneOf(evalValue(n.tone, scope, ctx)),
        title: evalTextOrNull(n.title, scope, ctx),
        text: evalText(n.text, scope, ctx),
      };
    case "Empty":
      return {
        type: "Empty",
        key,
        title: evalText(n.title, scope, ctx),
        text: evalTextOrNull(n.text, scope, ctx),
        icon: typeof n.icon === "string" ? n.icon : null,
        action: one(n.action, scope, pathOf(path, "action"), ctx),
      };
    case "Stats":
      return {
        type: "Stats",
        key,
        items: (Array.isArray(n.items) ? n.items : []).map((raw, i) => {
          const it = (raw ?? {}) as Record<string, unknown>;
          return {
            key: `${path}[${i}]`,
            label: evalText(it.label, scope, ctx),
            value: evalText(it.value, scope, ctx),
            note: evalTextOrNull(it.note, scope, ctx),
            tone: it.tone === undefined ? null : toneOf(evalValue(it.tone, scope, ctx)),
          };
        }),
      };
    case "Chart": {
      const items = asList(evalValue(n.items, scope, ctx)).slice(0, 50);
      // What the numbers are: money (the workspace's currency, as `money()` writes it), a share drawn as a percent, or
      // plain numbers under the package's own unit.
      const format = evalEnum(n.format, ["number", "money", "percent"] as const, "number", scope, ctx);
      const unit =
        format === "money"
          ? currencySymbol(ctx.fx.locale, ctx.fx.currency ?? "USD")
          : format === "percent"
            ? "%"
            : evalTextOrNull(n.unit, scope, ctx);
      return {
        type: "Chart",
        key,
        kind: evalEnum(n.kind, ["bars", "line", "rank", "funnel", "share"] as const, "bars", scope, ctx),
        title: evalTextOrNull(n.title, scope, ctx),
        unit,
        moneyDigits: format === "money" ? currencyDigits(ctx.fx.locale, ctx.fx.currency ?? "USD") : null,
        note: evalTextOrNull(n.note, scope, ctx),
        points: items.map((item, index) => {
          const s = { ...scope, item, index };
          const value = evalNumber(n.value, s, ctx) ?? 0;
          return { label: evalText(n.label, s, ctx), value: format === "percent" ? value * 100 : value };
        }),
      };
    }
    case "Detail": {
      const table = tableNamed(ctx, n.table);
      const record = asRecord(evalValue(n.record, scope, ctx));
      const names = (Array.isArray(n.fields) ? n.fields : []).filter((f): f is string => typeof f === "string");
      return {
        type: "Detail",
        key,
        missing: !record,
        // A field with nothing in it is no row: a record's page says what it has, not a dash per blank (ADR 0275 §4).
        rows: record
          ? names.flatMap((name) => {
              const field = fieldOf(table, name);
              const value = displayValue(field, record[name], ctx);
              return value.kind === "empty" ? [] : [{ key: name, label: fieldLabel(ctx, field, name), value }];
            })
          : [],
      };
    }
    case "Video":
    case "Embed": {
      // Resolving never reports and never changes state: the renderer calls `report` when its player says something.
      const source = evalText(n.source, scope, ctx).trim();
      const events: MediaEvents = { progress: on(n, "progress"), end: on(n, "end") };
      const own = evalNumber(n.start, scope, ctx);
      const media = {
        key,
        source,
        address: safeUrl(source),
        title: evalTextOrNull(n.title, scope, ctx),
        report: (r: MediaReport) => ctx.frame.media(key, source, r, scope, events),
        openLink: (href: string) => {
          const url = safeUrl(href);
          if (url) ctx.frame.openLink(url);
        },
      };
      if (n.type === "Video") {
        const file = videoFile(source);
        const poster = posterOf(evalTextOrNull(n.poster, scope, ctx));
        return { type: "Video", ...media, file, poster, start: startAt(own, file?.start ?? null) };
      }
      const video = embedOf(source);
      return { type: "Embed", ...media, video, start: startAt(own, video?.start ?? null) };
    }
    case "List": {
      const items = asList(evalValue(n.items, scope, ctx));
      const leading = asRecord((n.leading ?? null) as Value);
      const st = asRecord((n.status ?? null) as Value);
      const rows: RListRow[] = items.map((item, index) => {
        const s = { ...scope, item, index };
        const k = itemKey(path, item, index);
        let lead: RLeading | null = null;
        if (leading?.person !== undefined || leading?.agent !== undefined) {
          // Read as `personOf` reads a person: `createdBy`'s `user:`/`agent:` too, and a package's own content
          // (ADR 0275 §12) as nobody.
          const agent = leading.person === undefined;
          const p = personOf(text(evalValue(agent ? leading.agent : leading.person, s, ctx)), agent);
          if (p) lead = { kind: p.agent ? "agent" : "person", id: p.id, name: ctx.directory.name(p.id, p.agent) };
        } else if (typeof leading?.icon === "string") lead = { kind: "icon", icon: leading.icon };
        return {
          key: k,
          title: evalText(n.title, s, ctx),
          subtitle: evalTextOrNull(n.subtitle, s, ctx),
          meta: evalTextOrNull(n.meta, s, ctx),
          leading: lead,
          status: st ? status(st, s, ctx) : null,
          press: handler(n, "press", s, k, ctx),
        };
      });
      return { type: "List", key, rows, empty: rows.length ? null : one(n.empty, scope, pathOf(path, "empty"), ctx) };
    }
    case "Table": {
      const items = asList(evalValue(n.items, scope, ctx));
      const table = tableNamed(ctx, n.table);
      const cols = (Array.isArray(n.columns) ? n.columns : []) as Record<string, unknown>[];
      const columns = cols.map((c, i) => {
        const field = typeof c.field === "string" ? fieldOf(table, c.field) : null;
        const numeric = field?.type === "number" || field?.type === "money";
        return {
          key: `${i}`,
          label: c.label !== undefined ? evalText(c.label, scope, ctx) : fieldLabel(ctx, field, String(c.field ?? "")),
          align: (c.align === "end" || (c.align === undefined && numeric) ? "end" : "start") as "start" | "end",
          field,
          name: typeof c.field === "string" ? c.field : null,
          value: c.value,
        };
      });
      const rows = items.map((item, index) => {
        const s = { ...scope, item, index };
        const rec = asRecord(item);
        const k = itemKey(path, item, index);
        return {
          key: k,
          cells: columns.map((c): RValue => {
            if (c.value !== undefined) {
              const t = evalText(c.value, s, ctx);
              return t ? { kind: "text", text: t } : { kind: "empty" };
            }
            return displayValue(c.field, c.name && rec ? rec[c.name] : null, ctx);
          }),
          press: handler(n, "press", s, k, ctx),
        };
      });
      return {
        type: "Table",
        key,
        columns: columns.map(({ key: k, label, align }) => ({ key: k, label, align })),
        rows,
        empty: rows.length ? null : one(n.empty, scope, pathOf(path, "empty"), ctx),
      };
    }
    case "Kanban":
      return kanban(n, scope, path, ctx);
    case "Thread": {
      const items = asList(evalValue(n.items, scope, ctx));
      const messages: RMessage[] = items.map((item, index) => {
        const s = { ...scope, item, index };
        const kind = evalEnum(n.authorKind, ["person", "agent", "contact"] as const, "person", s, ctx);
        const author = text(evalValue(n.author, s, ctx)) || null;
        const p = author && kind !== "contact" ? personOf(author, kind === "agent") : null;
        const named = evalTextOrNull(n.name, s, ctx);
        // The face is the author's own, whatever the view writes as the label (`name`): the same person always looks
        // the same. A contact is no one in the directory: the view's name is all there is of them.
        const own = p ? ctx.directory.name(p.id, p.agent) : kind === "contact" ? named : null;
        const at = evalValue(n.time, s, ctx);
        return {
          key: itemKey(path, item, index),
          text: evalText(n.text, s, ctx),
          // A package's own content (ADR 0275 §12) has nobody to draw as its author.
          author: {
            id: p?.id ?? (kind === "contact" ? author : null),
            kind: p ? (p.agent ? "agent" : "person") : kind,
            name: own,
          },
          label: named ?? own,
          tag: evalTextOrNull(n.tag, s, ctx),
          at: typeof at === "string" ? at : null,
          mine: evalBool(n.mine, s, ctx, false),
        };
      });
      return {
        type: "Thread",
        key,
        messages,
        empty: messages.length ? null : one(n.empty, scope, pathOf(path, "empty"), ctx),
      };
    }
    case "Button": {
      const press = on(n, "press");
      return {
        type: "Button",
        key,
        label: evalText(n.label, scope, ctx),
        icon: typeof n.icon === "string" ? n.icon : null,
        variant: evalEnum(n.variant, ["primary", "secondary", "ghost", "danger"] as const, "secondary", scope, ctx),
        disabled: evalBool(n.disabled, scope, ctx, false) || press === undefined,
        busy: ctx.frame.busy(key),
        press: () => {
          if (press !== undefined && !ctx.frame.busy(key)) void ctx.frame.run(press, scope, key);
        },
      };
    }
    case "Menu": {
      const items = (Array.isArray(n.items) ? n.items : []) as Record<string, unknown>[];
      return {
        type: "Menu",
        key,
        label: evalTextOrNull(n.label, scope, ctx),
        icon: typeof n.icon === "string" ? n.icon : null,
        items: items
          .map((it, i) => ({ it, i }))
          .filter(({ it }) => it.visible === undefined || evalBool(it.visible, scope, ctx, true))
          .map(({ it, i }) => {
            const k = `${path}[${i}]`;
            return {
              key: k,
              label: evalText(it.label, scope, ctx),
              icon: typeof it.icon === "string" ? it.icon : null,
              tone: (it.tone === "danger" ? "danger" : "neutral") as "neutral" | "danger",
              press: handler(it, "press", scope, k, ctx) ?? (() => {}),
            };
          }),
      };
    }
    case "SearchField": {
      const bind = String(n.bind ?? "");
      return {
        type: "SearchField",
        key,
        value: text(stateValue(scope, bind)),
        placeholder: evalTextOrNull(n.placeholder, scope, ctx),
        change: (v: string) => ctx.frame.setState(bind, v),
      };
    }
    case "Segmented":
    case "Select": {
      const bind = String(n.bind ?? "");
      const change = (v: unknown) => {
        ctx.frame.setState(bind, (v ?? null) as Value);
        const actions = on(n, "change");
        if (actions !== undefined) void ctx.frame.run(actions, { ...scope, value: (v ?? null) as Value }, null);
      };
      const base = { key, value: stateValue(scope, bind), options: options(n, scope, ctx), change };
      if (n.type === "Segmented") return { type: "Segmented", ...base };
      return {
        type: "Select",
        ...base,
        label: evalTextOrNull(n.label, scope, ctx),
        placeholder: evalTextOrNull(n.placeholder, scope, ctx),
      };
    }
    case "Toggle": {
      const bind = String(n.bind ?? "");
      return {
        type: "Toggle",
        key,
        label: evalText(n.label, scope, ctx),
        value: truthy(stateValue(scope, bind)),
        change: (v: boolean) => {
          ctx.frame.setState(bind, v);
          const actions = on(n, "change");
          if (actions !== undefined) void ctx.frame.run(actions, { ...scope, value: v }, null);
        },
      };
    }
    case "Form": {
      const { fields, initial } = formFields(n, scope, ctx);
      const handle = ctx.frame.form(key, {
        table: typeof n.table === "string" ? n.table : null,
        fields,
        initial,
        onSubmit: on(n, "submit"),
        scope,
      });
      return {
        type: "Form",
        key,
        fields,
        values: handle.values,
        errors: handle.errors,
        submitLabel: evalTextOrNull(n.submit, scope, ctx),
        submitTone: n.submitTone === "danger" ? "danger" : "primary",
        busy: handle.busy,
        set: handle.set,
        submit: handle.submit,
      };
    }
    case "Composer": {
      const actions = on(n, "submit");
      // Bound, the box shows its state's text and types into it, so an action can put a draft there (ADR 0275).
      const bind = typeof n.bind === "string" ? n.bind : null;
      return {
        type: "Composer",
        key,
        placeholder: evalTextOrNull(n.placeholder, scope, ctx),
        submitLabel: evalTextOrNull(n.submit, scope, ctx),
        busy: ctx.frame.busy(key),
        value: bind === null ? null : text(stateValue(scope, bind)),
        change: bind === null ? null : (v: string) => ctx.frame.setState(bind, v),
        submit: async (value: string) => {
          if (actions === undefined || !value.trim() || ctx.frame.busy(key)) return false;
          const sent = await ctx.frame.run(actions, { ...scope, value }, key);
          // Sent, the words go; refused, they stay. Words that changed meanwhile (its actions put new ones there, the
          // person typed on) are no longer what was sent, and stay too.
          if (sent && bind !== null && text(ctx.frame.state(bind)).trim() === value.trim())
            ctx.frame.setState(bind, "");
          return sent;
        },
      };
    }
    default:
      return null;
  }
}

function status(n: Record<string, unknown>, scope: Scope, ctx: ResolveContext): { text: string; tone: Tone } {
  if (typeof n.field === "string") {
    const [t, f] = n.field.split(".") as [string, string];
    const field = fieldOf(tableNamed(ctx, t), f);
    const v = evalValue(n.value, scope, ctx);
    const opt = optionOf(ctx, field, v);
    return opt ? { text: opt.label, tone: opt.tone } : { text: text(v), tone: "neutral" };
  }
  return { text: evalText(n.text, scope, ctx), tone: toneOf(evalValue(n.tone, scope, ctx)) };
}

function kanban(n: NodeSpec, scope: Scope, path: string, ctx: ResolveContext): RNode {
  const table = tableNamed(ctx, n.table);
  const groupName = String(n.group ?? "");
  const group = table && Object.hasOwn(table.fields, groupName) ? (table.fields[groupName] as FieldSpec) : null;
  const wanted = Array.isArray(n.columns) ? (n.columns as string[]) : null;
  const opts = (group?.options ?? []).filter((o) => !wanted || wanted.includes(o.id));
  if (wanted) opts.sort((a, b) => wanted.indexOf(a.id) - wanted.indexOf(b.id));
  const items = asList(evalValue(n.items, scope, ctx));
  const card = asRecord((n.card ?? null) as Value) ?? {};
  const byKey = new Map<string, Value>();
  const columns = opts.map((o) => ({
    id: o.id,
    label: staticText(o.label, ctx.tr, ctx.chain),
    tone: o.tone ?? ("neutral" as Tone),
    items: [] as Value[],
    cards: [] as RCard[],
  }));
  items.forEach((item, index) => {
    const rec = asRecord(item);
    const col = columns.find((c) => c.id === rec?.[groupName]);
    if (!col) return;
    const s = { ...scope, item, index };
    const k = itemKey(path, item, index);
    byKey.set(k, item);
    // Read as a List row's `person` or `agent` (`personOf`: `createdBy`'s `user:`/`agent:` too), so an agent's card
    // shows its face and a package's own content (ADR 0275 §12) shows nobody.
    const agent = card.person === undefined;
    const whose = agent ? card.agent : card.person;
    const person = whose === undefined ? null : personOf(text(evalValue(whose, s, ctx)), agent);
    col.items.push(item);
    col.cards.push({
      key: k,
      id: rec && typeof rec.id === "string" ? rec.id : null,
      title: evalText(card.title, s, ctx),
      subtitle: evalTextOrNull(card.subtitle, s, ctx),
      meta: evalTextOrNull(card.meta, s, ctx),
      person: person ? { id: person.id, agent: person.agent, name: ctx.directory.name(person.id, person.agent) } : null,
      press: handler(n, "press", s, k, ctx),
    });
  });
  const move = on(n, "move");
  return {
    type: "Kanban",
    key: path,
    columns: columns.map((c) => ({
      id: c.id,
      label: c.label,
      tone: c.tone,
      count: c.cards.length,
      total:
        n.total === undefined
          ? null
          : evalTextOrNull(
              n.total,
              { ...scope, column: { id: c.id, label: c.label, items: c.items, count: c.items.length } },
              ctx,
            ),
      cards: c.cards,
    })),
    move:
      move === undefined
        ? null
        : (c: RCard, to: string) => {
            const item = byKey.get(c.key);
            const rec = asRecord(item ?? null);
            if (item === undefined || rec?.[groupName] === to) return;
            void ctx.frame.run(move, { ...scope, item, to }, null);
          },
    empty: items.length ? null : one(n.empty, scope, pathOf(path, "empty"), ctx),
  };
}
