import {
  type FieldProblem,
  isKey,
  isScalar,
  type ProblemCode,
  type ViewParams,
  videoAddressKind,
} from "@agenteschat/ato";
import {
  type ConfirmRequest,
  isAppNotice,
  type RChart,
  type REmbed,
  type RFrame,
  type RVideo,
} from "@agenteschat/ato/runtime";
import type { TFunction } from "i18next";
import type { AppNotification } from "../api/types";
import type { WidgetSpec } from "../dashboards/types";
import type { ExtensionConnection, ExtensionLevel, ExtensionSummary, ExtensionTableInfo } from "../extensions/types";
import { LEVELS, type Level } from "./access-levels";
import { clockHour, dateFormat, daysBetween, formatShortDate, formatTime, lowerFirst, timeAgo } from "./format";
import { webSettingsUrl } from "./server";

/**
 * What the web and the phone both say and draw for an extension's screens (ADR 0275 §8), each with its own parts: a
 * chart as a widget's (and when it has nothing to show), why a video can't play, a field's problem in the person's
 * language, the levels an agent may get, the addresses a page goes by.
 */

/** An extension's chart as the widgets' own spec, so it is drawn by the same parts as a dashboard's. */
export function chartSpecOf(node: RChart): WidgetSpec {
  const labels = node.points.map((p) => p.label);
  const values = node.points.map((p) => p.value);
  const unit = node.unit ?? undefined;
  const pairs = node.points.map((p) => ({ label: p.label, value: p.value }));
  // Money keeps its currency's fraction digits in every value the chart writes ("R$ 349,90").
  const money = node.moneyDigits === null ? {} : { moneyDigits: node.moneyDigits };
  switch (node.kind) {
    case "bars":
      return { kind: "bars", labels, values, ...(unit ? { unit } : {}), ...money };
    case "line":
      return { kind: "line", labels, values, ...(unit ? { unit } : {}), ...money };
    case "rank":
      return { kind: "rank", rows: pairs, ...(unit ? { unit } : {}), ...money };
    case "funnel":
      return { kind: "funnel", steps: pairs, ...money };
    case "share":
      return { kind: "share", parts: pairs, ...(unit ? { unit } : {}) };
  }
}

/**
 * A chart with nothing to show, which the apps say in their words instead of an empty box: no items, or every value
 * 0 (every kind's bars, line, rows, steps or parts would be blank).
 */
export const chartIsEmpty = (node: Pick<RChart, "points">): boolean => node.points.every((p) => p.value === 0);

/**
 * The `Empty` that is a whole page (ADR 0275 §8): a page's root, or its only part. It alone draws the large, centered
 * state; any other (in a section, a column, a tab, a list's `empty`, or a sheet's or a dialog's body) is one quiet line
 * on its container's text edge. Decided by where it sits, so no author has to say it. The app's notices of a failed
 * call stand above the view, not in it (ADR 0276 §4.3): a page whose only part is the state it shows while a service
 * isn't connected keeps it whole however many of its other services fail.
 */
export function pageEmptyKey(frame: Pick<RFrame, "presentation" | "root">): string | null {
  const root = frame.root;
  if (frame.presentation !== "page" || !root) return null;
  if (root.type === "Empty") return root.key;
  const parts = root.type === "Page" ? root.children.filter((child) => !isAppNotice(child)) : [];
  const only = parts.length === 1 ? parts[0] : undefined;
  return only?.type === "Empty" ? only.key : null;
}

/**
 * The address a video's cover picture is asked for with (ADR 0275 §11), through the server's cover route: a site's
 * video by its own address, a file by its `poster`. Null when there is none to ask for; the cover keeps its plain look.
 */
export const coverSourceOf = (node: RVideo | REmbed): string | null =>
  node.type === "Embed" ? (node.video ? node.source : null) : node.file ? node.poster : null;

/** The words for a video that can't play: keys under `extensions.screen.video`. */
export interface VideoNote {
  title: "failed" | "cantPlay";
  text: "failedFile" | "failedEmbed" | "cantPlayFile" | "cantPlayEmbed" | "cantPlayAddress";
}

/**
 * Why a video can't play (ADR 0275 §11): it didn't (`failed`), or its address isn't one this component plays. An
 * address that is neither a video file nor on YouTube, Vimeo or Loom names both kinds that play, as a package often
 * draws an `Embed` or a `Video` by the address; one that is the other component's, or on a site but no one video,
 * says what this one plays.
 */
export function videoNote(node: RVideo | REmbed, failed: boolean): VideoNote {
  if (failed) return { title: "failed", text: node.type === "Video" ? "failedFile" : "failedEmbed" };
  if (videoAddressKind(node.source) === "other") return { title: "cantPlay", text: "cantPlayAddress" };
  return { title: "cantPlay", text: node.type === "Video" ? "cantPlayFile" : "cantPlayEmbed" };
}

const FIELD_CODES = [
  "required",
  "expected_text",
  "too_long",
  "too_short",
  "expected_number",
  "too_small",
  "too_big",
  "expected_boolean",
  "expected_date",
  "expected_datetime",
  "expected_choice",
  "expected_id",
  "expected_email",
  "expected_url",
  "expected_phone",
] as const;
type FieldCode = (typeof FIELD_CODES)[number];

const isFieldCode = (code: string): code is FieldCode => (FIELD_CODES as readonly string[]).includes(code);

/**
 * A field's problem (`ato.<code>`, from the runtime or the server) in the person's language. A limit's number is the
 * one the problem's English names ("longer than 120 characters"); a code this build doesn't know keeps that English.
 */
export function fieldProblemText(t: TFunction, problem: FieldProblem): string {
  const code = problem.code.startsWith("ato.") ? problem.code.slice(4) : problem.code;
  if (!isFieldCode(code)) return problem.message;
  const n = /-?\d+(?:\.\d+)?/.exec(problem.message)?.[0] ?? "";
  return t(`extensions.field.${code}`, { n });
}

/**
 * The levels an agent may be given in an extension (ADR 0275 §7): none, those its tables allow, and the one it has
 * now, even when an update took that one away (so it shows, and can be lowered).
 */
export function levelsOffered(ext: Pick<ExtensionSummary, "agentLevels">, current: Level): Level[] {
  return LEVELS.filter((l) => l === "none" || l === current || ext.agentLevels.some((x) => x === l));
}

const LEVEL_TEXT = {
  read: "extensions.agent.levelText.read",
  write: "extensions.agent.levelText.write",
  writeDelete: "extensions.agent.levelText.writeDelete",
} as const;

/**
 * The key of what an agent may do in an extension, in words: its write level deletes too when a table lets agents
 * delete (`agentDeletes`), and then says so.
 */
export const levelTextKey = (level: "read" | "write", deletes: boolean) =>
  LEVEL_TEXT[level === "write" && deletes ? "writeDelete" : level];

/** An agent's level in an extension, with the name it is picked by when more than one could answer. */
export interface AskCandidate {
  agentId: string;
  level: ExtensionLevel;
  name: string;
}

/**
 * Who a screen's "ask" goes to (ADR 0275 §8): the agent the view names; else the first that can read the extension of
 * the conversation's own agent, the workspace's right hand and the others by name; else the right hand, which can't
 * read it yet (`hasAccess` false: the app offers to give it access before the words go). An agent missing from
 * `levels` can't read it.
 */
export function askTarget(input: {
  named: string | null;
  current: string | null;
  rightHand: string | null;
  levels: readonly AskCandidate[];
}): { agentId: string | null; hasAccess: boolean } {
  const reads = (id: string | null) => id !== null && input.levels.some((l) => l.agentId === id && l.level !== "none");
  if (input.named) return { agentId: input.named, hasAccess: reads(input.named) };
  for (const id of [input.current, input.rightHand]) if (reads(id)) return { agentId: id, hasAccess: true };
  const first = input.levels
    .filter((l) => l.level !== "none")
    .sort((a, b) => a.name.localeCompare(b.name) || a.agentId.localeCompare(b.agentId))[0];
  if (first) return { agentId: first.agentId, hasAccess: true };
  return { agentId: input.rightHand, hasAccess: false };
}

/**
 * When a message of an extension's conversation was written, as the chat says it: the clock today ("10:54"), the day
 * and the clock this year ("Dec 4, 10:54"), the year too before that. Nothing for a time that isn't one.
 */
export function threadTime(locale: string, iso: string, now = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  if (daysBetween(iso, now) === 0) return formatTime(locale, iso);
  return dateFormat(locale, {
    day: "numeric",
    month: "short",
    ...(at.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
    hour: clockHour(locale),
    minute: "2-digit",
  }).format(at);
}

/**
 * A screen's question as both apps ask it: the package's own words (`confirm`, `confirmText`, `confirmLabel`), or ours
 * for what the platform does ("Delete interview?", the record's name under it); `danger` puts the button in red.
 */
export function confirmWords(
  t: TFunction,
  locale: string,
  request: ConfirmRequest,
): { title: string; body: string | null; action: string; danger: boolean } {
  // A sensitive write to an outside service is always worded by the app (ADR 0276 §4.4): what goes, and where.
  if (request.call) {
    const { label, service } = request.call;
    return {
      title: t("extensions.callConfirm.title", { call: label, service }),
      body: t("extensions.callConfirm.text", { service }),
      action: label,
      danger: false,
    };
  }
  const op = request.op;
  const title =
    request.text ??
    (op
      ? t(`extensions.screen.confirm.${op.verb}`, { item: lowerFirst(op.item, locale) })
      : t("extensions.screen.confirm.generic"));
  const action =
    request.action ??
    (op?.verb === "delete" ? t("extensions.screen.confirm.deleteAction") : t("extensions.screen.confirm.action"));
  return { title, body: request.body ?? op?.title ?? null, action, danger: request.danger };
}

/**
 * A call's problem in the person's language, naming the service (ADR 0276 §4.3): the notice above a screen and the
 * toasts read it. `sent: false` is a screen that gave values its call can't take: nothing went out.
 */
export function problemText(
  t: TFunction,
  locale: string,
  problem: { code: ProblemCode; service: string; retryAt: string | null; sent?: false },
): string {
  const { code, service, retryAt } = problem;
  if (problem.sent === false) return t("extensions.errors.badCall");
  if (code === "rate_limited") {
    return retryAt
      ? t("extensions.problem.rate_limited", { service, time: formatTime(locale, retryAt) })
      : t("extensions.problem.rate_limitedSoon", { service });
  }
  return t(`extensions.problem.${code}`, { service });
}

/**
 * What a package comes with (ADR 0275 §12), in a sentence: each content table's records counted with the package's
 * own names, one record's (`item`) for one and the table's (`label`) for more, lowercased in the sentence as a
 * confirmation's item is: "Comes with 3 courses and 9 lessons". Null when it comes with none.
 */
export function contentText(
  t: TFunction,
  locale: string,
  tables: readonly Pick<ExtensionTableInfo, "label" | "item" | "content">[],
): string | null {
  const number = new Intl.NumberFormat(locale);
  const items = tables.flatMap((x) =>
    x.content
      ? [
          t("extensions.review.contentItem", {
            n: number.format(x.content),
            name: lowerFirst(x.content === 1 ? x.item : x.label, locale),
          }),
        ]
      : [],
  );
  if (items.length === 0) return null;
  const what = new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(items);
  return t("extensions.review.contentText", { what });
}

/** Only plain web addresses leave the app (the runtime refuses the rest): checked again where a link opens. */
export const isWebAddress = (href: string) => /^https?:\/\/[^\s]+$/i.test(href);

/**
 * An email or phone value's link (`mailto:` an address, `tel:` digits, as the runtime makes them): it opens the
 * person's own mail or phone app with nothing written or sent, so it opens without the web address's question. Only
 * those plain forms: no subject, body or other part a formula could have put in.
 */
export const isContactLink = (href: string) =>
  /^mailto:[^\s?#&<>"/\\]+@[^\s?#&<>"/\\]+$/i.test(href) || /^tel:\+?\d{3,20}$/.test(href);

/** The host of an address, for "Open acme.com?"; the address itself when it has none. */
export function hostOf(href: string): string {
  try {
    return new URL(href).host || href;
  } catch {
    return href;
  }
}

/** Settings › Extensions on the web: where a package is installed and updated, with its review (ADR 0275 §3). */
export const extensionsSettingsUrl = (serverUrl: string, orgId: string) =>
  webSettingsUrl(serverUrl, orgId, "extensions");

/** Past this, an address's params aren't a view's but something else: the view opens without them. */
const MAX_PARAMS_CHARS = 2000;
/** As many as a view may declare (ADR 0275 §4). */
const MAX_PARAMS = 10;

/**
 * The params a page's address holds (`?p=`, ADR 0275 §8), as text or already read: a small object of plain values
 * (never a list or a record, §4) under names the language allows. Anything else is dropped whole (null); the view then
 * keeps only the names it declares (`paramsForView`).
 */
export function viewParamsOf(raw: unknown): ViewParams | null {
  let p = raw;
  if (typeof p === "string") {
    try {
      p = JSON.parse(p);
    } catch {
      return null;
    }
  }
  if (!p || typeof p !== "object" || Array.isArray(p)) return null;
  if (JSON.stringify(p).length > MAX_PARAMS_CHARS) return null;
  const entries = Object.entries(p);
  if (entries.length === 0 || entries.length > MAX_PARAMS) return null;
  if (!entries.every(([k, v]) => isKey(k) && isScalar(v))) return null;
  return Object.fromEntries(entries) as ViewParams;
}

/** The params a view takes from an address: only the names it declares, the rest never reaches it. */
export function paramsForView(params: ViewParams | null | undefined, declared: readonly string[]): ViewParams {
  const out: ViewParams = {};
  for (const name of declared) if (params && Object.hasOwn(params, name)) out[name] = params[name] ?? null;
  return out;
}

/** The tone a service's state is drawn in: text in its color with its icon, never a pill (ADR 0276 §7.4). */
export type ConnectionTone = "neutral" | "success" | "warning" | "danger";

/** The icon before a service's state: the same name on the web and the phone. */
export type ConnectionIcon = "check" | "key" | "alert" | "globe";

/**
 * Where a service's state is said, for the words of a missing key: the extension's settings (`dialog`, "Not
 * connected"), its row in the list (`row`, "Needs a key"), or the phone (`phone`), where who manages credentials adds
 * a key on the web in this version.
 */
export type ConnectionPlace = "dialog" | "row" | "phone";

/**
 * An outside service's state as the extension's settings and the phone say it (ADR 0276 §3B.9): connected as whom and
 * when it was last used, held for a confirmation, refused, expired, not connected, or needing no key. Waiting for a
 * person (a key to add, an account to confirm) is the attention tone; refused or expired, danger.
 */
export function connectionStatus(
  t: TFunction,
  c: Pick<ExtensionConnection, "needs" | "workspace">,
  options: { place?: ConnectionPlace; now?: number } = {},
): { text: string; tone: ConnectionTone; icon: ConnectionIcon } {
  if (!c.needs.workspace && !c.needs.person)
    return { text: t("extensions.connections.noKeyNeeded"), tone: "neutral", icon: "globe" };
  const w = c.workspace;
  if (!w) {
    const missing =
      options.place === "phone"
        ? "extensions.connections.adminOnWeb"
        : options.place === "row"
          ? "extensions.connections.needsKey"
          : "extensions.connections.notConnected";
    return { text: t(missing), tone: "warning", icon: "key" };
  }
  if (w.status === "expired") return { text: t("extensions.connections.expired"), tone: "danger", icon: "alert" };
  if (w.pendingAccount)
    return {
      text: t("extensions.connections.accountChanged", { account: w.pendingAccount }),
      tone: "warning",
      icon: "alert",
    };
  if (w.status === "needs_reconnect")
    return { text: t("extensions.connections.needsReconnect"), tone: "danger", icon: "alert" };
  const who = w.account
    ? t("extensions.connections.connectedAs", { account: w.account })
    : w.hint
      ? t("extensions.connections.connectedHint", { hint: w.hint })
      : t("extensions.connections.connected");
  const used = w.lastUsedAt
    ? ` · ${t("extensions.connections.usedAgo", { time: timeAgo(t, w.lastUsedAt, options.now) })}`
    : "";
  return { text: `${who}${used}`, tone: "success", icon: "check" };
}

/**
 * A service that waits on someone, for an install's row (ADR 0276 §7.4): a key to add, refused, expired or an account
 * to confirm. A connected service, or one needing no key, says nothing there: a state with no words is no state.
 */
export function connectionNeedsSomeone(c: Pick<ExtensionConnection, "needs" | "workspace">): boolean {
  if (!c.needs.workspace) return false;
  const w = c.workspace;
  return w?.status !== "connected" || Boolean(w.pendingAccount);
}

/** Why a key of an extension's outside service needs its managers (ADR 0276 §3B.8), as the inbox says it. */
const CREDENTIAL_NOTICES = [
  "refused",
  "refresh_failed",
  "expires_soon",
  "expired",
  "changed",
  "account_changed",
] as const;

/** An `extension_credential` notice in the person's language; null for any other notice. */
export function extensionCredentialLine(
  t: TFunction,
  locale: string,
  n: Pick<AppNotification, "kind" | "latest" | "source">,
): string | null {
  if (n.kind !== "extension_credential") return null;
  const reason = CREDENTIAL_NOTICES.find((r) => r === n.latest.reason) ?? "refused";
  // `text` is the account a key now signs in as, or the day it expires (an ISO date): never anything else.
  const text = n.latest.text ?? "";
  const day = reason === "expires_soon" && text && !Number.isNaN(Date.parse(text)) ? formatShortDate(locale, text) : "";
  return t(`notifications.extension_credential.${reason}`, {
    service: n.latest.title ?? "",
    extension: n.source.label ?? "",
    account: reason === "account_changed" ? text : "",
    date: day,
  });
}
