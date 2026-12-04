/**
 * The names a package gives things, checked by pattern so they are safe everywhere they go: in tool names the model
 * reads, in JSON paths, in SQL parameters, in URLs. None of them is ever free text.
 */

/** An extension's id: lowercase words joined by dots, at least two (`acme.crm`, `example.support-desk`). */
export const EXTENSION_ID = /^[a-z][a-z0-9-]{0,30}(\.[a-z][a-z0-9-]{0,30}){1,3}$/;

/** A view, a table, a page: `pipeline`, `new-deal`, `deals`. */
export const NAME = /^[a-z][a-z0-9-]{0,39}$/;

/** A field, a state key, a param, a data entry, an option id: `company`, `nextStep`, `due_at`, `won`. */
export const KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;

/** A key in a language file: `pipeline.title`, `deals.count_other`. */
export const MESSAGE_KEY = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/;

/** A language tag a package may ship: `en`, `pt-BR`, `zh-Hans`. */
export const LOCALE_TAG = /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2}|-[0-9]{3})?$/;

/** Semantic versioning, no build metadata: `1.2.0`, `2.0.0-beta.1`. */
export const SEMVER =
  /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(-[0-9A-Za-z-]{1,20}(\.[0-9A-Za-z-]{1,20}){0,4})?$/;

/** ISO 4217 currency code. */
export const CURRENCY = /^[A-Z]{3}$/;

/** Names a formula may never reach, on any object. */
export const FORBIDDEN_MEMBERS: ReadonlySet<string> = new Set(["__proto__", "prototype", "constructor"]);

export const isName = (v: unknown): v is string => typeof v === "string" && NAME.test(v);
export const isKey = (v: unknown): v is string => typeof v === "string" && KEY.test(v) && !FORBIDDEN_MEMBERS.has(v);

/** -1, 0 or 1, comparing two semantic versions (pre-releases sort before their release). */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core = "", pre] = v.split("-", 2) as [string, string | undefined];
    return { nums: core.split(".").map(Number), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === undefined) return 1;
  if (y.pre === undefined) return -1;
  return x.pre < y.pre ? -1 : 1;
}
