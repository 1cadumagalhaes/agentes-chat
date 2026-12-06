import type { AtoIcon, Tone, ViewParams } from "@agenteschat/ato";
import type { RButton, RFrame, RMenu, RNode, ROption, RStack, RTable, RValue } from "@agenteschat/ato/runtime";
import {
  type AgentRunActions,
  type AgentRunState,
  agentRunOpen,
  agentRunPrimary,
  type ExtensionLevel,
} from "@agenteschat/client";
import type { AskCandidate } from "@agenteschat/client/lib/extensions";
import type { IconName } from "@/ui/icons.data";

/**
 * An extension's screens on the phone (ADR 0275 §8), the parts that decide without drawing: which of our icons a
 * package's names are, a tone's color, a table as rows a phone can hold, the page's buttons in the bar, how each frame
 * over the page shows, the days a date field offers, and an agent's sheet's buttons when it works in place.
 */

// ── Addresses ───────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A video cover's picture as the image view loads it (ADR 0275 §11): from this server's cover route (`coverUrl`), with
 * the session's headers as every picture of ours, under its own entry in the image cache. Never the video site's own
 * address: the server fetches the site's thumbnail or the poster in the person's place.
 */
export function coverImageSource(
  coverUrl: (source: string, width: 480 | 960) => string,
  source: string,
  width: 480 | 960,
  headers: Record<string, string>,
): { uri: string; headers: Record<string, string>; cacheKey: string } {
  return { uri: coverUrl(source, width), headers, cacheKey: `extension-cover:${width}:${source}` };
}

/**
 * A view's address on the phone: a page pushed at `/extension/<id>/<view>`, its params in `?p=` (JSON, read back with
 * `viewParamsOf`), and `?t=` its title while it loads (a page's name in Me).
 */
export function extensionHref(extensionId: string, view: string, params: ViewParams = {}, title?: string) {
  return {
    pathname: "/extension/[id]/[view]",
    params: {
      id: extensionId,
      view,
      ...(Object.keys(params).length > 0 ? { p: JSON.stringify(params) } : {}),
      ...(title ? { t: title } : {}),
    },
  } as const;
}

// ── Icons and tones ─────────────────────────────────────────────────────────────────────────────────────────────────

/** The icons a package may name (`ATO_ICONS`, ADR 0275 §4) drawn with ours, as the web's (`ato-icons.ts`). */
const ATO_ICONS: Record<AtoIcon, IconName> = {
  plus: "plus",
  check: "check",
  close: "x",
  edit: "pen",
  trash: "trash",
  search: "search",
  filter: "filter",
  calendar: "calendar",
  clock: "clock",
  person: "person",
  people: "members",
  mail: "mail",
  phone: "phone",
  message: "message",
  send: "send",
  reply: "replyTo",
  link: "link",
  external: "external",
  copy: "copy",
  refresh: "replay",
  more: "more",
  star: "star",
  flag: "flag",
  chart: "chart",
  table: "spreadsheet",
  list: "list",
  board: "board",
  inbox: "inbox",
  bell: "bell",
  file: "file",
  note: "note",
  archive: "archive",
  lock: "lock",
  key: "key",
  bolt: "bolt",
  sparkle: "sparkle",
  info: "info",
  help: "help",
  alert: "alert",
  money: "wallet",
  wallet: "wallet",
  globe: "globe",
  home: "home",
  settings: "settings",
  puzzle: "puzzle",
  play: "play",
};

/** An extension's own mark, where it names no icon. */
export const EXTENSION_ICON: IconName = "puzzle";

/** Our icon for a package's name; one this build doesn't know (a newer package) is `fallback`. */
export function atoIcon(name: string | null | undefined, fallback: IconName = EXTENSION_ICON): IconName {
  return name && Object.hasOwn(ATO_ICONS, name) ? ATO_ICONS[name as AtoIcon] : fallback;
}

/** A row value's color for a tone (`GroupedRow`'s `valueTone`): a neutral one stays the value's quiet color. */
export type RowTone = "ok" | "danger" | "warn" | "info";

export const rowTone = (tone: Tone | null | undefined): RowTone | undefined =>
  tone === "success"
    ? "ok"
    : tone === "danger"
      ? "danger"
      : tone === "warning"
        ? "warn"
        : tone === "info"
          ? "info"
          : undefined;

// ── Values ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The app's words a value needs that no package gives. */
export interface ValueWords {
  yes: string;
  no: string;
  unknownPerson: string;
  unknownAgent: string;
}

/** A value as one line of text (a list's line, a table's cell on a phone); null when there is nothing to show. */
export function valueText(value: RValue, words: ValueWords): string | null {
  switch (value.kind) {
    case "empty":
      return null;
    case "text":
      return value.text.trim() === "" ? null : value.text;
    case "status":
      return value.text;
    case "person":
      return value.name ?? (value.agent ? words.unknownAgent : words.unknownPerson);
    case "link":
      return value.text;
    case "boolean":
      return value.value ? words.yes : words.no;
  }
}

/** Options keyed by their place in the screen (`key`): a picker takes text keys, a value may be anything plain. */
export function optionKey(options: readonly ROption[], value: unknown): string | null {
  const json = JSON.stringify(value ?? null);
  return options.find((o) => JSON.stringify(o.value ?? null) === json)?.key ?? null;
}

// ── Collections on a phone ──────────────────────────────────────────────────────────────────────────────────────────

/** A row a phone draws for a table's row: its first column as the title, a status or an amount at its end. */
export interface PhoneRow {
  key: string;
  title: string;
  /** The other columns, in order, on one line. */
  sub: string | null;
  end: { text: string; tone: RowTone | undefined } | null;
  press: (() => void) | null;
}

/**
 * A table is too wide for a phone: each row becomes a list row, as the system's own apps show a record. The first
 * column is its title; its end is the first status (a stage reads at a glance) or else the first column aligned to the
 * end (an amount); every other column with something in it follows the title on one line, in the table's order.
 */
export function tableRows(node: RTable, words: ValueWords): PhoneRow[] {
  const cols = node.columns;
  const statusAt = cols.findIndex((_, i) => i > 0 && node.rows.some((r) => r.cells[i]?.kind === "status"));
  const endAt = statusAt > 0 ? statusAt : cols.findIndex((c, i) => i > 0 && c.align === "end");
  return node.rows.map((row) => {
    const first = row.cells[0];
    const title = (first && valueText(first, words)) ?? "—";
    const endCell = endAt > 0 ? row.cells[endAt] : undefined;
    const endText = endCell ? valueText(endCell, words) : null;
    const sub = row.cells
      .map((cell, i) => (i === 0 || i === endAt ? null : valueText(cell, words)))
      .filter((text): text is string => Boolean(text));
    return {
      key: row.key,
      title,
      sub: sub.length > 0 ? sub.join(" · ") : null,
      end: endText ? { text: endText, tone: endCell?.kind === "status" ? rowTone(endCell.tone) : undefined } : null,
      press: row.press,
    };
  });
}

/** Controls a list's toolbar holds: on a phone they stand one under the other, each as wide as the screen. */
const TOOLBAR_CONTROLS = new Set<RNode["type"]>(["SearchField", "Segmented", "Select"]);

export const isToolbar = (node: RStack) =>
  node.direction === "horizontal" && node.children.some((c) => TOOLBAR_CONTROLS.has(c.type));

/** What a horizontal stack holds that a phone's row can't: wider parts go one under the other. */
const WIDE = new Set<RNode["type"]>([
  "Section",
  "Columns",
  "Split",
  "Tabs",
  "Stats",
  "Chart",
  "Detail",
  "Video",
  "Embed",
  "List",
  "Table",
  "Kanban",
  "Thread",
  "Form",
  "Composer",
  "SearchField",
  "Segmented",
  "Select",
  "Notice",
  "Empty",
  "Toggle",
  "Divider",
]);

/** A horizontal stack stays a row on a phone only while it holds small things (words, a status, buttons). */
export const staysRow = (node: RStack) =>
  node.direction === "horizontal" && !node.children.some((c) => WIDE.has(c.type));

/** Whether a screen holds fields to type in (a form, a reply): the keyboard then gets the system's bar over it. */
export function holdsFields(node: RNode | null): boolean {
  if (!node) return false;
  switch (node.type) {
    case "Form":
    case "Composer":
      return true;
    case "Page":
    case "Section":
      return node.children.some(holdsFields) || node.actions.some(holdsFields);
    case "Stack":
    case "Columns":
    case "Tabs":
      return node.children.some(holdsFields);
    case "Split":
      return holdsFields(node.main) || holdsFields(node.side);
    default:
      return false;
  }
}

// ── The page's buttons ──────────────────────────────────────────────────────────────────────────────────────────────

export interface BarItem {
  key: string;
  label: string;
  icon: IconName | null;
  danger: boolean;
  disabled: boolean;
  press: () => void;
}

/**
 * A page's buttons in the bar, as every pushed screen has them: the main one first (an icon button when it names an
 * icon, its words otherwise), every other button and each menu's choices in one "…" menu, in their order. Anything else
 * a page puts there (a switch, a choice) stays in the page, first.
 */
export function barOf(nodes: readonly RNode[]): { main: BarItem | null; more: BarItem[]; inline: RNode[] } {
  const buttons = nodes.filter((n): n is RButton => n.type === "Button");
  const lead = buttons.find((b) => b.variant === "primary") ?? buttons[0] ?? null;
  const item = (b: RButton): BarItem => ({
    key: b.key,
    label: b.label,
    icon: b.icon ? atoIcon(b.icon) : null,
    danger: b.variant === "danger",
    disabled: b.disabled || b.busy,
    press: b.press,
  });
  const more: BarItem[] = [];
  for (const n of nodes) {
    if (n.type === "Button" && n !== lead) more.push(item(n));
    if (n.type === "Menu") more.push(...menuItems(n));
  }
  return {
    main: lead ? item(lead) : null,
    more,
    inline: nodes.filter((n) => n.type !== "Button" && n.type !== "Menu"),
  };
}

export const menuItems = (menu: RMenu): BarItem[] =>
  menu.items.map((i) => ({
    key: i.key,
    label: i.label,
    icon: i.icon ? atoIcon(i.icon) : null,
    danger: i.tone === "danger",
    disabled: false,
    press: i.press,
  }));

// ── Asking an agent ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The agents a screen's words may go to, each at its level in the extension, for `askTarget` to pick from: only those
 * the person may write to, by the names the app shows.
 */
export function askCandidates<A extends { id: string; name: string }>(
  granted: readonly { agentId: string; level: ExtensionLevel }[],
  agentById: ReadonlyMap<string, A>,
  writes: (agent: A) => boolean,
): AskCandidate[] {
  return granted.flatMap((g) => {
    const agent = agentById.get(g.agentId);
    return agent && writes(agent) ? [{ agentId: agent.id, level: g.level, name: agent.name }] : [];
  });
}

/** What a row of Settings › Extensions can do: open its first page, choose its agents, update, turn off or on, remove. */
export type InstallAction = "open" | "agents" | "update" | "turn" | "remove";

/**
 * The actions one install's row offers this person, in the order the sheet lists them, as the web's menu: its first
 * page and its agents while it is on (the agents for who manages agents), the rest for who manages connectors. Who
 * opens the screen for its services' keys alone (`manage_credentials`, ADR 0276 §7.4) gets the first page at most, and
 * a row with nothing to offer isn't pressed.
 */
export function installActions(
  ext: { status: "active" | "disabled"; pages: readonly unknown[]; agentLevels: readonly unknown[] },
  may: { grant: boolean; manage: boolean },
): InstallAction[] {
  const on = ext.status === "active";
  const actions: InstallAction[] = [];
  if (on && ext.pages.length > 0) actions.push("open");
  if (on && may.grant && ext.agentLevels.length > 0) actions.push("agents");
  if (may.manage) actions.push("update", "turn", "remove");
  return actions;
}

/**
 * The extension's agents screen opened for one agent: "Give access", when a screen's words were for an agent that
 * can't read the extension yet, as the web opens its agents dialog with that agent on the list. `agentId` null: no
 * agent to suggest (nobody reads it), the list as it is. `run`: an agent's work in place waiting on it (its key in
 * memory, `agent-run-store.ts`, never its words), which goes on once the screen goes.
 */
export function grantHref(extensionId: string, agentId: string | null, run?: string) {
  return {
    pathname: "/settings/extensions/[id]",
    params: { id: extensionId, ...(agentId ? { agent: agentId } : {}), ...(run ? { run } : {}) },
  } as const;
}

/**
 * What the agents screen holds for the agent "Give access" opened it for, as the web's dialog: the level its row shows,
 * unsaved until Save (the one the person picked; else, while it has none, the one that reads: "read" where the tables
 * allow it, else the first they allow), and whether Save does anything (a change to send, or words to go on with at a
 * level that reads). Nothing when the person may not change that agent (`manage_agents` and managing it, the same
 * check as the "Give access" button) or the package gives agents nothing.
 */
export function grantDraft(input: {
  agentLevels: readonly Exclude<ExtensionLevel, "none">[];
  saved: ExtensionLevel;
  picked: ExtensionLevel | null;
  mayGrant: boolean;
  hasWords: boolean;
}): { level: ExtensionLevel; saves: boolean } | null {
  const reads = input.agentLevels.includes("read") ? "read" : input.agentLevels[0];
  if (!input.mayGrant || !reads) return null;
  const level = input.picked ?? (input.saved === "none" ? reads : input.saved);
  return { level, saves: level !== input.saved || (input.hasWords && level !== "none") };
}

// ── Typing ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A typed field's text, and the last text it and the screen agreed on (`useTyped`). */
export interface Typed {
  text: string;
  sent: string;
}

/**
 * A typed field as the person types and the screen's value comes back: what is typed shows at once and is what was
 * sent; the screen's value replaces it only when it differs from what was sent (a form reset, a cleared search, an
 * agent's draft put in a bound box, ADR 0275), never when it is the echo of the typing.
 */
export function typedStep(state: Typed, event: { typed: string } | { value: string }): Typed {
  if ("typed" in event) return { text: event.typed, sent: event.typed };
  return event.value === state.sent ? state : { text: event.value, sent: event.value };
}

// ── An agent working in place ───────────────────────────────────────────────────────────────────────────────────────

/** An agent's work in place on a screen, in its sheet (ADR 0275): its key in memory, never its words. */
export const agentRunHref = (key: string) => ({ pathname: "/extension-agent/[run]", params: { run: key } }) as const;

/** A button of an agent's sheet on a screen. */
export type AgentRunButton = "apply" | "grant" | "copy" | "retry" | "continue" | "stop" | "close";

const SHEET_BUTTONS: readonly AgentRunButton[] = ["apply", "grant", "copy", "retry", "continue", "stop", "close"];

/**
 * The sheet's buttons one under the other, as wide as it (ADR 0275), from the same `agentRunActions` as the web's
 * dialog: the main one first (`agentRunPrimary`: the screen's Apply, else Copy, else Give access, else Try again), then
 * Copy, Try again, Continue in conversation, Stop, and Close once it ended. `copyable`: there is a text to copy. While
 * it works nothing is main: Stop alone.
 */
export function agentRunSheetButtons(
  actions: AgentRunActions,
  options: { ended: boolean; copyable: boolean },
): { key: AgentRunButton; primary: boolean }[] {
  const shown: Record<AgentRunButton, boolean> = {
    apply: actions.apply,
    grant: actions.grant,
    copy: actions.copy && options.copyable,
    retry: actions.retry,
    continue: actions.continue,
    stop: actions.stop,
    close: options.ended,
  };
  const main = agentRunPrimary(actions);
  const first = shown[main] ? [main] : [];
  return [...first, ...SHEET_BUTTONS.filter((key) => key !== main && shown[key])].map((key) => ({
    key,
    primary: key === main,
  }));
}

/**
 * What a pull down on an agent's sheet does (a tap outside it, Android's back): null closes it; `busy` keeps it (the
 * answer is being applied, done in a moment); `working` asks first, as closing stops the work; `edited` asks first, as
 * an edited answer or a typed note would be lost. Its × and its buttons do what they say.
 */
export function agentRunGuard(
  state: Pick<AgentRunState, "phase" | "edited">,
  noted: boolean,
): "busy" | "working" | "edited" | null {
  if (state.phase === "applying") return "busy";
  if (agentRunOpen(state)) return "working";
  return state.edited || noted ? "edited" : null;
}

// ── Frames over the page ────────────────────────────────────────────────────────────────────────────────────────────

/**
 * How a frame over the page shows on a phone: a sheet is a screen pushed over the page (the system's back closes it), a
 * dialog the system's sheet. Anything opened over a dialog is a sheet over that sheet too: a screen pushed under a
 * sheet would open hidden behind it.
 */
export function routeOfFrame(frames: readonly RFrame[], index: number): "push" | "sheet" {
  for (let i = 1; i <= index; i++) if (frames[i]?.presentation === "dialog") return "sheet";
  return "push";
}

/** The frame the screen of the frame at `own` presents next: the one right over it, while it has no screen yet. */
export function nextToPresent(frames: readonly RFrame[], own: number, presented: ReadonlySet<string>): RFrame | null {
  const next = frames[own + 1];
  return next && !presented.has(next.id) ? next : null;
}

// ── Dates ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");

export const ymdOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** A day (`YYYY-MM-DD`) at noon on the person's clock: no zone moves it to the day before. */
export function dayOf(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  // A day the month doesn't have ("2026-02-31") is no day: the clock would roll it into the next month.
  return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d : null;
}

/** Months a date field offers from this one on: the person picks a month, then its day. */
export const DATE_MONTHS = 13;

const monthKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;

/** A month's or a day's name as a list's option: "Dezembro de 2026", whatever case the language writes it in. */
const optionWords = (words: string, locale: string) => words.charAt(0).toLocaleUpperCase(locale) + words.slice(1);

/**
 * The months a date field offers, the first of its two steps (the app draws no calendar of its own, and every day of a
 * year in one list is too long to scroll): this month and the twelve after it, and first the month of the day it holds
 * when that one is earlier.
 */
export function monthChoices(today: Date, current: string | null, locale: string): { key: string; label: string }[] {
  const first = new Date(today.getFullYear(), today.getMonth(), 1, 12);
  const held = current ? dayOf(current) : null;
  const name = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" });
  const out: { key: string; label: string }[] = [];
  if (held && held < first) out.push({ key: monthKey(held), label: optionWords(name.format(held), locale) });
  for (let i = 0; i < DATE_MONTHS; i++) {
    const d = new Date(first.getFullYear(), first.getMonth() + i, 1, 12);
    out.push({ key: monthKey(d), label: optionWords(name.format(d), locale) });
  }
  return out;
}

/** A month's days (`YYYY-MM`), the second step, each with its weekday ("Qua., 3 de dez."). */
export function dayChoicesOf(month: string, locale: string): { key: string; label: string }[] {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return [];
  const year = Number(m[1]);
  const index = Number(m[2]) - 1;
  const name = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short" });
  const out: { key: string; label: string }[] = [];
  for (let d = new Date(year, index, 1, 12); d.getMonth() === index; d = new Date(year, index, d.getDate() + 1, 12))
    out.push({ key: ymdOf(d), label: optionWords(name.format(d), locale) });
  return out;
}

/** The times a datetime field offers: every half hour, and the one it holds when it falls between them. */
export function timeChoices(current: string | null): string[] {
  const halves = Array.from({ length: 48 }, (_, i) => `${pad(Math.floor(i / 2))}:${i % 2 ? "30" : "00"}`);
  return current && !halves.includes(current) ? [...halves, current].sort() : halves;
}

/** A moment (ISO) as the day and the time it is on the person's clock. */
export function partsOf(value: unknown): { day: string; time: string } | null {
  if (typeof value !== "string") return null;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  return { day: ymdOf(at), time: `${pad(at.getHours())}:${pad(at.getMinutes())}` };
}

/** A day and a time on the person's clock as the moment they name (ISO). */
export function momentOf(day: string, time: string): string | null {
  const d = dayOf(day);
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !m) return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(m[1]), Number(m[2])).toISOString();
}
