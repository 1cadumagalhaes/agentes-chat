import {
  capText,
  compare,
  type Env,
  equals,
  type FunctionSpec,
  isRecord,
  type Lambda,
  step,
  text,
  truthy,
  type Value,
} from "./expr";
import {
  addDays,
  DATE_STYLES,
  type DateStyle,
  daysBetween,
  formatAgo,
  formatCompact,
  formatDate,
  formatMoney,
  formatNumber,
  formatPercent,
  localDate,
  pluralCategory,
} from "./format";
import { foldText } from "./text";

/**
 * Every function a formula may call (ADR 0275 §5). Each one takes JSON values and gives one back, spends steps for
 * the elements it walks, and answers a wrong argument with an empty value rather than an error. List functions run
 * their per-element argument with `it` bound: `filter(data.deals, it.value > 1000)`, or a quoted field name for short:
 * `sum(data.deals, 'value')`.
 */

const asList = (v: Value | Lambda | undefined): Value[] => (Array.isArray(v) ? v : []);
const asNumber = (v: Value | Lambda | undefined): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const asText = (v: Value | Lambda | undefined): string => (typeof v === "function" ? "" : text(v ?? null));
const asLambda = (v: Value | Lambda | undefined): Lambda | null => (typeof v === "function" ? v : null);

/** Each element's value through `fn` (or the element itself), paying a step per element. */
function each(env: Env, items: Value[], fn: Lambda | null): Value[] {
  step(env, items.length);
  return fn ? items.map((it) => fn(it)) : items;
}

function numbers(env: Env, items: Value[], fn: Lambda | null): number[] {
  return each(env, items, fn).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
}

function pick(env: Env, items: Value[], fn: Lambda | null, best: (c: number) => boolean): Value {
  let out: Value = null;
  for (const v of each(env, items, fn)) {
    if (v === null || typeof v === "boolean" || typeof v === "object") continue;
    if (out === null || best(compare(v, out))) out = v;
  }
  return out;
}

/** A stable key for grouping and `unique`: primitives by type and text, the rest by their JSON. */
function keyOf(v: Value): string {
  if (v === null || typeof v !== "object") return `${typeof v}:${text(v)}`;
  return `json:${JSON.stringify(v)}`;
}

const fn = (min: number, max: number, call: FunctionSpec["call"], lambdas?: number[]): FunctionSpec => ({
  min,
  max,
  call,
  ...(lambdas ? { lambdas } : {}),
});

const lists: Record<string, FunctionSpec> = {
  count: fn(
    1,
    2,
    ([list, pred], env) => {
      const items = asList(list);
      const p = asLambda(pred);
      if (!p) return items.length;
      return each(env, items, p).filter((v) => truthy(v)).length;
    },
    [1],
  ),
  sum: fn(1, 2, ([list, value], env) => numbers(env, asList(list), asLambda(value)).reduce((a, b) => a + b, 0), [1]),
  avg: fn(
    1,
    2,
    ([list, value], env) => {
      const ns = numbers(env, asList(list), asLambda(value));
      return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : null;
    },
    [1],
  ),
  min: fn(1, 2, ([list, value], env) => pick(env, asList(list), asLambda(value), (c) => c < 0), [1]),
  max: fn(1, 2, ([list, value], env) => pick(env, asList(list), asLambda(value), (c) => c > 0), [1]),
  first: fn(
    1,
    2,
    ([list, pred], env) => {
      const items = asList(list);
      const p = asLambda(pred);
      for (const it of items) {
        step(env);
        if (!p || truthy(p(it))) return it;
      }
      return null;
    },
    [1],
  ),
  last: fn(
    1,
    2,
    ([list, pred], env) => {
      const items = asList(list);
      const p = asLambda(pred);
      for (let i = items.length - 1; i >= 0; i--) {
        step(env);
        const it = items[i] as Value;
        if (!p || truthy(p(it))) return it;
      }
      return null;
    },
    [1],
  ),
  filter: fn(
    2,
    2,
    ([list, pred], env) => {
      const items = asList(list);
      const p = asLambda(pred);
      if (!p) return items;
      step(env, items.length);
      return items.filter((it) => truthy(p(it)));
    },
    [1],
  ),
  map: fn(2, 2, ([list, value], env) => each(env, asList(list), asLambda(value)), [1]),
  sort: fn(
    1,
    3,
    ([list, key, dir], env) => {
      const items = asList(list);
      const k = asLambda(key);
      const keys = each(env, items, k);
      step(env, Math.ceil(items.length * Math.log2(items.length + 1)));
      const desc = asText(dir).toLowerCase() === "desc";
      const order = items.map((_, i) => i);
      order.sort((a, b) => {
        const c = compare(keys[a] as Value, keys[b] as Value);
        return (desc ? -c : c) || a - b;
      });
      return order.map((i) => items[i] as Value);
    },
    [1],
  ),
  slice: fn(2, 3, ([value, start, end]) => {
    const s = asNumber(start) ?? 0;
    const e = asNumber(end);
    if (typeof value === "string") return value.slice(s, e ?? undefined);
    return asList(value).slice(s, e ?? undefined);
  }),
  group: fn(
    2,
    3,
    ([list, key, value], env) => {
      const items = asList(list);
      const keys = each(env, items, asLambda(key));
      const sums = asLambda(value) ? each(env, items, asLambda(value)) : null;
      const groups = new Map<string, { key: Value; count: number; value: number; items: Value[] }>();
      items.forEach((it, i) => {
        const k = (keys[i] ?? null) as Value;
        const id = keyOf(k);
        let g = groups.get(id);
        if (!g) {
          g = { key: k, count: 0, value: 0, items: [] };
          groups.set(id, g);
        }
        g.count++;
        g.items.push(it);
        const n = sums ? sums[i] : 1;
        if (typeof n === "number" && Number.isFinite(n)) g.value += n;
      });
      return [...groups.values()];
    },
    [1, 2],
  ),
  unique: fn(
    1,
    2,
    ([list, key], env) => {
      const items = asList(list);
      const keys = each(env, items, asLambda(key));
      const seen = new Set<string>();
      const out: Value[] = [];
      items.forEach((it, i) => {
        const id = keyOf((keys[i] ?? null) as Value);
        if (!seen.has(id)) {
          seen.add(id);
          out.push(it);
        }
      });
      return out;
    },
    [1],
  ),
  includes: fn(2, 2, ([haystack, needle], env) => {
    if (typeof haystack === "string") return haystack.includes(asText(needle));
    const n = (typeof needle === "function" ? null : (needle ?? null)) as Value;
    return asList(haystack).some((v) => equals(v, n, env));
  }),
  join: fn(1, 2, ([list, sep], env) => {
    const items = asList(list);
    step(env, items.length);
    return capText(items.map((v) => text(v)).join(sep === undefined ? ", " : asText(sep)));
  }),
  isEmpty: fn(1, 1, ([v]) => {
    if (v === null || v === undefined || v === "") return true;
    if (Array.isArray(v)) return v.length === 0;
    if (isRecord(v)) return Object.keys(v).length === 0;
    return false;
  }),
  len: fn(1, 1, ([v]) => (typeof v === "string" || Array.isArray(v) ? v.length : 0)),
};

const fold = foldText;

const texts: Record<string, FunctionSpec> = {
  text: fn(1, 1, ([v]) => asText(v)),
  upper: fn(1, 1, ([v]) => asText(v).toUpperCase()),
  lower: fn(1, 1, ([v]) => asText(v).toLowerCase()),
  trim: fn(1, 1, ([v]) => asText(v).trim()),
  /** Case and accents ignored: `contains(item.company, state.q)`. */
  contains: fn(2, 2, ([v, part]) => fold(asText(v)).includes(fold(asText(part)))),
  startsWith: fn(2, 2, ([v, part]) => fold(asText(v)).startsWith(fold(asText(part)))),
  replace: fn(3, 3, ([v, find, by]) => {
    const f = asText(find);
    return f ? capText(asText(v).split(f).join(asText(by))) : asText(v);
  }),
  split: fn(2, 2, ([v, sep], env) => {
    const parts = asText(v).split(asText(sep), 1000);
    step(env, parts.length);
    return parts;
  }),
};

const numberFns: Record<string, FunctionSpec> = {
  round: fn(1, 2, ([v, digits]) => {
    const n = asNumber(v);
    if (n === null) return null;
    const d = Math.min(Math.max(Math.trunc(asNumber(digits) ?? 0), 0), 10);
    const f = 10 ** d;
    return Math.round((n + Math.sign(n) * Number.EPSILON) * f) / f;
  }),
  floor: fn(1, 1, ([v]) => (asNumber(v) === null ? null : Math.floor(v as number))),
  ceil: fn(1, 1, ([v]) => (asNumber(v) === null ? null : Math.ceil(v as number))),
  abs: fn(1, 1, ([v]) => (asNumber(v) === null ? null : Math.abs(v as number))),
  clamp: fn(3, 3, ([v, lo, hi]) => {
    const n = asNumber(v);
    const a = asNumber(lo);
    const b = asNumber(hi);
    if (n === null || a === null || b === null) return null;
    return Math.min(Math.max(n, a), b);
  }),
  /** `part / whole`, or empty when `whole` is 0: for `percent(ratio(won, total))`. */
  ratio: fn(2, 2, ([part, whole]) => {
    const p = asNumber(part);
    const w = asNumber(whole);
    return p === null || w === null || w === 0 ? null : p / w;
  }),
  toNumber: fn(1, 1, ([v]) => {
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    if (typeof v !== "string" || !v.trim()) return null;
    const n = Number(v.trim());
    return Number.isFinite(n) ? n : null;
  }),
};

const formats: Record<string, FunctionSpec> = {
  number: fn(1, 2, ([v, digits], env) => {
    const n = asNumber(v);
    return n === null ? "" : formatNumber(n, env.fx.locale, asNumber(digits) ?? undefined);
  }),
  money: fn(1, 2, ([v, currency], env) => {
    const n = asNumber(v);
    if (n === null) return "";
    const code = currency === undefined ? (env.fx.currency ?? "USD") : asText(currency).toUpperCase();
    return formatMoney(n, env.fx.locale, code);
  }),
  percent: fn(1, 2, ([v, digits], env) => {
    const n = asNumber(v);
    return n === null ? "" : formatPercent(n, env.fx.locale, asNumber(digits) ?? undefined);
  }),
  compact: fn(1, 1, ([v], env) => {
    const n = asNumber(v);
    return n === null ? "" : formatCompact(n, env.fx.locale);
  }),
  date: fn(1, 2, ([v, style], env) => {
    const s = asText(style ?? "medium") as DateStyle;
    return formatDate(v, DATE_STYLES.includes(s) ? s : "medium", env.fx.locale, env.fx.timeZone) ?? "";
  }),
  ago: fn(1, 1, ([v], env) => formatAgo(v, env.fx.locale, env.fx.now?.() ?? new Date(), env.fx.timeZone) ?? ""),
  /** `plural(count, 'deal', 'deals')`: the first form where the language reads `count` as one. */
  plural: fn(3, 3, ([n, one, other], env) => {
    const c = asNumber(n);
    return c !== null && pluralCategory(env.fx.locale, c) === "one" ? asText(one) : asText(other);
  }),
  /** The label of a choice option: `label('deals', 'stage', item.stage)`. */
  label: fn(3, 3, ([table, field, id], env) => {
    const v = asText(id);
    if (!v) return "";
    return env.fx.option?.(asText(table), asText(field), v)?.label ?? v;
  }),
  tone: fn(3, 3, ([table, field, id], env) => {
    const v = asText(id);
    return (v && env.fx.option?.(asText(table), asText(field), v)?.tone) || "neutral";
  }),
  /**
   * A choice option's place in its field, from 0 (empty for an id it doesn't have): to list in the field's own order,
   * `sort(group(data.deals, 'stage'), order('deals', 'stage', it.key))`.
   */
  order: fn(3, 3, ([table, field, id], env) => {
    const v = asText(id);
    const index = v ? env.fx.option?.(asText(table), asText(field), v)?.index : undefined;
    return typeof index === "number" && index >= 0 ? index : null;
  }),
  /** A person's or an agent's name, by id. */
  person: fn(1, 1, ([id], env) => {
    const v = asText(id);
    return (v && env.fx.person?.(v)) || "";
  }),
  /**
   * A call query's problem code, or null (ADR 0276 §4.3); with a code, whether it is that one:
   * `problem('runs', 'key_missing')`.
   */
  problem: fn(1, 2, ([name, code], env) => {
    const p = env.fx.problem?.(asText(name)) ?? null;
    return code === undefined ? p : p === asText(code);
  }),
  /** A query reads for an input it has no answer for yet: a tab just opened, a list whose source changed. */
  loading: fn(1, 1, ([name], env) => env.fx.loading?.(asText(name)) ?? false),
  /** A text of the package's languages: `t('deals.count', { count: count(data.deals) })`. */
  t: fn(1, 2, ([key, params], env) => {
    const k = asText(key);
    const p = isRecord(params) ? params : {};
    return env.fx.t ? env.fx.t(k, p) : k;
  }),
};

const dates: Record<string, FunctionSpec> = {
  today: fn(0, 0, (_, env) => localDate(env.fx.now?.() ?? new Date(), env.fx.timeZone)),
  now: fn(0, 0, (_, env) => (env.fx.now?.() ?? new Date()).toISOString()),
  daysBetween: fn(2, 2, ([a, b], env) => daysBetween(a, b, env.fx.timeZone)),
  addDays: fn(2, 2, ([d, n], env) => {
    const days = asNumber(n);
    return days === null ? null : addDays(d, days, env.fx.timeZone);
  }),
};

export const FUNCTIONS: Readonly<Record<string, FunctionSpec>> = Object.freeze({
  ...lists,
  ...texts,
  ...numberFns,
  ...formats,
  ...dates,
});

export const FUNCTION_NAMES: readonly string[] = Object.keys(FUNCTIONS).sort();
