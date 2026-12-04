import { formatNumber, pluralCategory } from "./format";

/**
 * A package's own languages: flat files `locales/<tag>.json` (`{ "pipeline.title": "Pipeline" }`), with `{name}`
 * parameters and plural forms as `key_one`, `key_other` (and `_two`, `_few`, `_many` where the language has them;
 * `_zero`, when written, for a count of 0 in every language: "No open deals" instead of "0 open deals"). A text is
 * looked up in the person's language, then its base language, then the package's default, then English; a key found
 * nowhere shows as itself, so a gap is visible instead of blank.
 */
export type Messages = Readonly<Record<string, string>>;

export interface Translations {
  defaultLocale: string;
  locales: Readonly<Record<string, Messages>>;
}

const language = (tag: string) => tag.split("-")[0] ?? tag;

/** Which of the package's languages to try, in order, for a person who reads `wanted` (most preferred first). */
export function localeChain(wanted: readonly string[], available: readonly string[], defaultLocale: string): string[] {
  const out: string[] = [];
  const push = (tag: string | undefined) => {
    if (tag && available.includes(tag) && !out.includes(tag)) out.push(tag);
  };
  for (const tag of wanted) {
    push(tag);
    push(language(tag));
    for (const a of available) if (language(a) === language(tag)) push(a);
  }
  push(defaultLocale);
  push("en");
  return out;
}

/** `{name}` → its value; numbers in the person's language; an unknown name stays as written. */
export function interpolate(template: string, params: Readonly<Record<string, unknown>>, locale: string): string {
  return template.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (whole, name: string) => {
    if (!Object.hasOwn(params, name)) return whole;
    const v = params[name];
    if (v === null || v === undefined) return "";
    if (typeof v === "number") return Number.isFinite(v) ? formatNumber(v, locale) : "";
    if (typeof v === "string") return v;
    if (typeof v === "boolean") return v ? "true" : "false";
    return "";
  });
}

/**
 * The text of `key` for `chain` (from `localeChain`), plural form picked by `params.count`. The language each
 * candidate is found in decides the plural rules and number formats.
 */
export function translate(
  tr: Translations,
  chain: readonly string[],
  key: string,
  params: Readonly<Record<string, unknown>> = {},
): string {
  const count = params.count;
  for (const tag of chain) {
    const messages = tr.locales[tag];
    if (!messages) continue;
    const candidates =
      typeof count === "number"
        ? [...(count === 0 ? [`${key}_zero`] : []), `${key}_${pluralCategory(tag, count)}`, `${key}_other`, key]
        : [key];
    for (const k of candidates) {
      if (Object.hasOwn(messages, k)) return interpolate(messages[k] as string, params, tag);
    }
  }
  return key;
}

/** Every key of a language without its plural ending: what views may name with `{ "t": … }`. */
export function messageKeys(messages: Messages): Set<string> {
  const out = new Set<string>();
  for (const k of Object.keys(messages)) {
    out.add(k);
    const m = /^(.+)_(zero|one|two|few|many|other)$/.exec(k);
    if (m) out.add(m[1] as string);
  }
  return out;
}
