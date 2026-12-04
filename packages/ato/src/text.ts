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

/** Text as it is compared when looking for words: lowercase, without accents ("Ação" finds "acao"). */
export function foldText(s: string): string {
  const lower = s.toLowerCase();
  return typeof lower.normalize === "function" ? lower.normalize("NFD").replace(/\p{M}/gu, "") : lower;
}
