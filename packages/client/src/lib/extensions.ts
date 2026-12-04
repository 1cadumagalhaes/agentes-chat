import { type FieldProblem, isKey, isScalar, type ViewParams } from "@agenteschat/ato";
import type { RChart } from "@agenteschat/ato/runtime";
import type { TFunction } from "i18next";
import type { WidgetSpec } from "../dashboards/types";
import type { ExtensionSummary } from "../extensions/types";
import { LEVELS, type Level } from "./access-levels";
import { webSettingsUrl } from "./server";

/**
 * What the web and the phone both say and draw for an extension's screens (ADR 0275 §8), each with its own parts: a
 * chart as a widget's, a field's problem in the person's language, the levels an agent may get, the addresses a page
 * goes by.
 */

/** An extension's chart as the widgets' own spec, so it is drawn by the same parts as a dashboard's. */
export function chartSpecOf(node: RChart): WidgetSpec {
  const labels = node.points.map((p) => p.label);
  const values = node.points.map((p) => p.value);
  const unit = node.unit ?? undefined;
  const pairs = node.points.map((p) => ({ label: p.label, value: p.value }));
  switch (node.kind) {
    case "bars":
      return { kind: "bars", labels, values, ...(unit ? { unit } : {}) };
    case "line":
      return { kind: "line", labels, values, ...(unit ? { unit } : {}) };
    case "rank":
      return { kind: "rank", rows: pairs, ...(unit ? { unit } : {}) };
    case "funnel":
      return { kind: "funnel", steps: pairs };
    case "share":
      return { kind: "share", parts: pairs, ...(unit ? { unit } : {}) };
  }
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

/** Only plain web addresses leave the app (the runtime refuses the rest): checked again where a link opens. */
export const isWebAddress = (href: string) => /^https?:\/\/[^\s]+$/i.test(href);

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
