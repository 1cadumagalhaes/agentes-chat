/**
 * Numbers, money and dates in the person's language, the same on the server, the web and the phone. Every `Intl`
 * object is built once per language and options; a language or currency the runtime doesn't know falls back instead
 * of throwing.
 */

const cache = new Map<string, unknown>();
const CACHE_MAX = 200;

function cached<T>(key: string, make: () => T): T {
  const hit = cache.get(key);
  if (hit !== undefined) return hit as T;
  const made = make();
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, made);
  return made;
}

function numberFormat(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  return cached(`n|${locale}|${JSON.stringify(options)}`, () => {
    try {
      return new Intl.NumberFormat(locale, options);
    } catch {
      try {
        return new Intl.NumberFormat("en", options);
      } catch {
        return new Intl.NumberFormat("en");
      }
    }
  });
}

function dateFormat(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return cached(`d|${locale}|${JSON.stringify(options)}`, () => {
    try {
      return new Intl.DateTimeFormat(locale, options);
    } catch {
      const { timeZone: _ignored, ...rest } = options;
      try {
        return new Intl.DateTimeFormat("en", rest);
      } catch {
        return new Intl.DateTimeFormat("en");
      }
    }
  });
}

const clampDigits = (d: unknown, fallback: number) =>
  typeof d === "number" && Number.isInteger(d) ? Math.min(Math.max(d, 0), 10) : fallback;

export function formatNumber(n: number, locale: string, digits?: number): string {
  const d = clampDigits(digits, -1);
  const options: Intl.NumberFormatOptions =
    d >= 0 ? { minimumFractionDigits: d, maximumFractionDigits: d } : { maximumFractionDigits: 2 };
  return numberFormat(locale, options).format(n);
}

/** `R$ 48.000`, `$1,250.50`: no cents when the amount is whole. */
export function formatMoney(n: number, locale: string, currency: string): string {
  const whole = Number.isInteger(n);
  const code = /^[A-Z]{3}$/.test(currency) ? currency : "USD";
  const options: Intl.NumberFormatOptions = {
    style: "currency",
    currency: code,
    ...(whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
  };
  try {
    return numberFormat(locale, options).format(n);
  } catch {
    return `${code} ${formatNumber(n, locale, whole ? 0 : 2)}`;
  }
}

/** A currency's sign as the reader writes it ("R$" for BRL in pt-BR, "€"), its code where there is none. */
export function currencySymbol(locale: string, currency: string): string {
  const code = /^[A-Z]{3}$/.test(currency) ? currency : "USD";
  try {
    const parts = numberFormat(locale, { style: "currency", currency: code }).formatToParts(0);
    return parts.find((p) => p.type === "currency")?.value ?? code;
  } catch {
    return code;
  }
}

/** The fraction digits `currency` is written with (2 for BRL and USD, 0 for JPY): a chart's money shows them all. */
export function currencyDigits(locale: string, currency: string): number {
  const code = /^[A-Z]{3}$/.test(currency) ? currency : "USD";
  try {
    return numberFormat(locale, { style: "currency", currency: code }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/** A share (0.42) as "42%". */
export function formatPercent(ratio: number, locale: string, digits?: number): string {
  const d = clampDigits(digits, 0);
  return numberFormat(locale, { style: "percent", maximumFractionDigits: d, minimumFractionDigits: 0 }).format(ratio);
}

/** "1,2 mil", "3.4M". */
export function formatCompact(n: number, locale: string): string {
  try {
    return numberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(n);
  } catch {
    return formatNumber(n, locale, 0);
  }
}

// ── Dates ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/;

export interface ParsedDate {
  date: Date;
  /** A calendar date (`2026-12-04`): no time and no time zone; drawn in UTC so it never moves a day. */
  dateOnly: boolean;
}

/** A date field's value (`2026-12-04`) or a date with time in ISO form, or `null`. */
export function parseDateValue(v: unknown): ParsedDate | null {
  if (typeof v !== "string") return null;
  const m = DATE_ONLY.exec(v);
  if (m) {
    const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (date.getUTCDate() !== Number(m[3])) return null;
    return { date, dateOnly: true };
  }
  if (!DATE_TIME.test(v)) return null;
  const date = new Date(v);
  return Number.isNaN(date.getTime()) ? null : { date, dateOnly: false };
}

export const isDateOnly = (v: unknown): v is string => parseDateValue(v)?.dateOnly === true;
export const isDateTime = (v: unknown): v is string => parseDateValue(v)?.dateOnly === false;

const pad = (n: number) => String(n).padStart(2, "0");
const isoDate = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** The calendar date of a moment in a time zone: `2026-12-04`. */
export function localDate(at: Date, timeZone?: string): string {
  try {
    const parts = dateFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(at);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const out = `${get("year")}-${get("month")}-${get("day")}`;
    if (DATE_ONLY.test(out)) return out;
  } catch {
    // The runtime has no time zones: the device's own day.
  }
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** Whole days from `a` to `b` (calendar dates; a moment counts as its day in `timeZone`). */
export function daysBetween(a: unknown, b: unknown, timeZone?: string): number | null {
  const day = (v: unknown) => {
    const p = parseDateValue(v);
    if (!p) return null;
    const iso = p.dateOnly ? (v as string) : localDate(p.date, timeZone);
    return (parseDateValue(iso) as ParsedDate).date.getTime();
  };
  const x = day(a);
  const y = day(b);
  if (x === null || y === null) return null;
  return Math.round((y - x) / 86_400_000);
}

export function addDays(v: unknown, days: number, timeZone?: string): string | null {
  const p = parseDateValue(v);
  if (!p || !Number.isFinite(days)) return null;
  const base = p.dateOnly ? p.date : (parseDateValue(localDate(p.date, timeZone)) as ParsedDate).date;
  return isoDate(new Date(base.getTime() + Math.trunc(days) * 86_400_000));
}

export const DATE_STYLES = ["short", "medium", "long", "time", "datetime", "month", "weekday"] as const;
export type DateStyle = (typeof DATE_STYLES)[number];

const DATE_OPTIONS: Record<DateStyle, Intl.DateTimeFormatOptions> = {
  short: { day: "2-digit", month: "2-digit", year: "numeric" },
  medium: { day: "numeric", month: "short", year: "numeric" },
  long: { weekday: "long", day: "numeric", month: "long", year: "numeric" },
  time: { hour: "2-digit", minute: "2-digit" },
  datetime: { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" },
  month: { month: "long", year: "numeric" },
  weekday: { weekday: "long" },
};

export function formatDate(v: unknown, style: DateStyle, locale: string, timeZone?: string): string | null {
  const p = parseDateValue(v);
  if (!p) return null;
  const s: DateStyle = p.dateOnly && (style === "time" || style === "datetime") ? "medium" : style;
  const options = { ...DATE_OPTIONS[s], timeZone: p.dateOnly ? "UTC" : timeZone };
  return dateFormat(locale, options).format(p.date);
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 86_400],
  ["month", 30 * 86_400],
  ["week", 7 * 86_400],
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
];

/** "3 days ago", "in 2 hours", "now"; a calendar date counts from the start of today. */
export function formatAgo(v: unknown, locale: string, now: Date, timeZone?: string): string | null {
  const p = parseDateValue(v);
  if (!p) return null;
  if (p.dateOnly) {
    const days = daysBetween(localDate(now, timeZone), v, timeZone) ?? 0;
    return relative(days, "day", locale);
  }
  const seconds = (p.date.getTime() - now.getTime()) / 1000;
  const abs = Math.abs(seconds);
  for (const [unit, size] of UNITS) {
    if (abs >= size) return relative(Math.round(seconds / size), unit, locale);
  }
  return relative(0, "second", locale);
}

function relative(value: number, unit: Intl.RelativeTimeFormatUnit, locale: string): string {
  const Rtf = (Intl as { RelativeTimeFormat?: typeof Intl.RelativeTimeFormat }).RelativeTimeFormat;
  if (typeof Rtf === "function") {
    const rtf = cached(`r|${locale}`, () => {
      try {
        return new Rtf(locale, { numeric: "auto" });
      } catch {
        return new Rtf("en", { numeric: "auto" });
      }
    });
    return rtf.format(value, unit);
  }
  const n = Math.abs(value);
  const word = `${unit}${n === 1 ? "" : "s"}`;
  if (value === 0) return "now";
  return value < 0 ? `${n} ${word} ago` : `in ${n} ${word}`;
}

/** The plural category of `n` in `locale` (`one`, `few`, `other`…); `one`/`other` where the runtime has no rules. */
export function pluralCategory(locale: string, n: number): string {
  const Rules = (Intl as { PluralRules?: typeof Intl.PluralRules }).PluralRules;
  if (typeof Rules === "function") {
    const rules = cached(`p|${locale}`, () => {
      try {
        return new Rules(locale);
      } catch {
        return new Rules("en");
      }
    });
    return rules.select(n);
  }
  return n === 1 ? "one" : "other";
}
