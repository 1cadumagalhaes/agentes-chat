/**
 * Text in a package: a literal string shown as written, a formula (`"=…"`), or a message of the package's own
 * languages (`{ "t": "deals.count", "count": "=count(data.deals)" }`), whose other keys are its parameters.
 */
export type AtoText = string | AtoMessage;

export interface AtoMessage {
  t: string;
  [param: string]: unknown;
}

export const isMessage = (v: unknown): v is AtoMessage =>
  !!v && typeof v === "object" && !Array.isArray(v) && typeof (v as { t?: unknown }).t === "string";

/** A formula: a string that starts with `=`. `'=` starts a literal that begins with `=`. */
export const isFormula = (v: unknown): v is string => typeof v === "string" && v.startsWith("=");

/** A literal string as shown: `'=…` loses its quote. */
export const literalText = (v: string) => (v.startsWith("'=") ? v.slice(1) : v);

/** Bidi overrides and isolates: they reorder what a person sees on screen (ADR 0117). */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/gu;
/** Tag characters, an invisible side channel, except inside an emoji subdivision flag, which stays whole. */
const STRAY_TAGS = /(\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F})|[\u{E0000}-\u{E007F}]/gu;
/** Control characters, but tabs and line breaks. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu;

/**
 * Text as a person sees it, for what a screen hands on in their name (an agent's request, ADR 0275): without the
 * characters that hide or reorder text (ADR 0117), so what a model reads is what the person could read. Everything
 * else stays as written (emoji, accents, quotes, line breaks).
 */
export function visibleText(s: string): string {
  return s
    .replace(CONTROLS, "")
    .replace(BIDI_CONTROLS, "")
    .replace(STRAY_TAGS, (_m, flag?: string) => flag ?? "");
}

/**
 * At most `max` characters (UTF-16 units, as every text limit counts), ending in "…" when cut, never in half of a
 * character made of two units.
 */
export function cutText(s: string, max: number): string {
  if (s.length <= max) return s;
  if (max < 1) return "";
  let end = max - 1;
  const last = s.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end--;
  return `${s.slice(0, end).trimEnd()}…`;
}

/** Text as it is compared when looking for words: lowercase, without accents ("Ação" finds "acao"). */
export function foldText(s: string): string {
  const lower = s.toLowerCase();
  return typeof lower.normalize === "function" ? lower.normalize("NFD").replace(/\p{M}/gu, "") : lower;
}
