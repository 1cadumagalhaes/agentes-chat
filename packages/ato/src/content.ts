import { localeChain, type Messages, type Translations, translate } from "./i18n";
import { type IssueList, pathOf } from "./issues";
import { LIMITS } from "./limits";
import { checkRecord, isSystemField, searchTextOf, type TableSpec } from "./schema";
import { isMessage } from "./text";

/**
 * Content that comes with a package (ADR 0275 §12): a table that says `"content": true` brings its records in
 * `data/content/<table>.json`, a list of objects each with its own `id` (its key) and the table's fields, checked as a
 * write is (`checkRecord`). A text field's value may be a text of the package's languages (`{ "t": key }`), so a
 * catalog, an FAQ or a training library reads in each person's language. Nobody writes these records: the platform
 * serves them from the installed package, never copied into the workspace's records.
 */

/** A content record's key: lowercase letters, digits and dashes, up to 64 (`intro`, `lesson-2`). */
export const CONTENT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const isContentId = (v: unknown): v is string => typeof v === "string" && CONTENT_ID.test(v);

/** One record as its package brings it: its key, then its fields (a text maybe `{ "t": key }`). */
export interface ContentRecord {
  id: string;
  [field: string]: unknown;
}

/** Where a content table's records are in a package. */
export const contentFile = (table: string) => `data/content/${table}.json`;
export const CONTENT_FILE = /^data\/content\/([a-z][a-z0-9-]{0,39})\.json$/;

/** Who wrote a content record (`createdBy`, `updatedBy`): its package, never a person or an agent. */
export const packageAuthor = (extensionId: string) => `package:${extensionId}`;

interface ContentCheck {
  table: string;
  spec: TableSpec;
  raw: unknown;
  locales: Readonly<Record<string, Messages>>;
  defaultLocale: string;
  /** Keys of the default language (`null`: the package has no languages). */
  keys: ReadonlySet<string> | null;
  issues: IssueList;
}

/**
 * A content file's records, each checked as its table's write is in every language the package has (a text of its
 * languages read as that language reads it), with every problem at its place. What comes back is what the platform
 * keeps: literal values as a write normalizes them, defaults filled, texts of the languages as their keys.
 */
export function parseContent(input: ContentCheck): ContentRecord[] {
  const { table, spec, raw, issues } = input;
  const file = contentFile(table);
  if (!Array.isArray(raw)) {
    issues.add(file, "", "ato.bad_content", "a content file is a list of records");
    return [];
  }
  if (raw.length > LIMITS.contentRecords) {
    issues.add(file, "", "ato.too_many", `a content table brings at most ${LIMITS.contentRecords} records`);
  }
  const tr: Translations = { defaultLocale: input.defaultLocale, locales: input.locales };
  const tags = Object.keys(input.locales);
  const out: ContentRecord[] = [];
  const seen = new Set<string>();
  raw.slice(0, LIMITS.contentRecords).forEach((entry, i) => {
    const at = pathOf("", i);
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      issues.add(file, at, "ato.bad_record", "a record is an object with its id and the table's fields");
      return;
    }
    const e = entry as Record<string, unknown>;
    if (!isContentId(e.id)) {
      issues.add(
        file,
        pathOf(at, "id"),
        "ato.bad_id",
        "a record's id is lowercase letters, digits and dashes (64 at most)",
      );
      return;
    }
    if (seen.has(e.id)) {
      issues.add(file, pathOf(at, "id"), "ato.duplicate", `id "${e.id}" repeats`);
      return;
    }
    seen.add(e.id);
    const values: Record<string, unknown> = {};
    /** Field → the key of its text, for a text of the package's languages. */
    const texts: Record<string, string> = {};
    let ok = true;
    for (const [key, v] of Object.entries(e)) {
      if (key === "id") continue;
      const field = Object.hasOwn(spec.fields, key) ? spec.fields[key] : undefined;
      const where = pathOf(at, key);
      if (!field) {
        if (isSystemField(key)) issues.add(file, where, "ato.read_only", `"${key}" is set by the platform`);
        else issues.add(file, where, "ato.unknown_field", `no field "${key}"`);
        ok = false;
        continue;
      }
      if (isMessage(v)) {
        if (field.type !== "text") {
          issues.add(
            file,
            where,
            "ato.bad_value",
            "only a text field's value may be a text of the package's languages",
          );
        } else if (Object.keys(v).length !== 1) {
          issues.add(file, where, "ato.bad_value", 'a text of the package\'s languages is { "t": key } alone here');
        } else if (!input.keys) {
          issues.add(file, where, "ato.no_locales", "texts by key need the package's languages (locales/)");
        } else if (!input.keys.has(v.t)) {
          issues.add(file, pathOf(where, "t"), "ato.unknown_message", `no text "${v.t}" in the default language`);
        } else {
          texts[key] = v.t;
          values[key] = v;
          continue;
        }
        ok = false;
        continue;
      }
      values[key] = v;
    }
    if (!ok) return;
    // The record as each of the package's languages reads it is a record its table takes.
    const keyed = Object.keys(texts).length > 0;
    const chains = keyed ? tags.map((tag) => localeChain([tag], tags, input.defaultLocale)) : [null];
    const told = new Set<string>();
    let kept: Record<string, unknown> | null = null;
    for (const chain of chains) {
      const read: Record<string, unknown> = { ...values };
      if (chain) for (const [key, t] of Object.entries(texts)) read[key] = translate(tr, chain, t);
      const checked = checkRecord(spec, read, "insert");
      if (checked.ok) {
        kept ??= checked.values;
        continue;
      }
      ok = false;
      for (const problem of checked.problems) {
        const where = problem.field ? pathOf(at, problem.field) : at;
        const language = chain && Object.hasOwn(texts, problem.field) ? ` (in ${chain[0]})` : "";
        const line = `${where} ${problem.code} ${problem.message}${language}`;
        if (told.has(line)) continue;
        told.add(line);
        issues.add(file, where, problem.code, `${problem.message}${language}`);
      }
    }
    if (!ok || !kept) return;
    const record: ContentRecord = { id: e.id };
    for (const [key, v] of Object.entries(kept)) {
      if (v === null) continue;
      record[key] = Object.hasOwn(texts, key) ? { t: texts[key] } : v;
    }
    out.push(record);
  });
  return out;
}

/** A content record's fields as a reader reads them: each text of the package's languages in `chain`. */
export function readContent(
  record: ContentRecord,
  tr: Translations,
  chain: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(record)) {
    if (key === "id") continue;
    out[key] = isMessage(v) ? translate(tr, chain, v.t) : v;
  }
  return out;
}

/**
 * The text a content record is found by: `searchTextOf` in each of the package's languages, so a search in any of
 * them finds it (the same text once when it reads the same in all of them).
 */
export function contentSearchText(spec: TableSpec, record: ContentRecord, tr: Translations): string {
  const tags = Object.keys(tr.locales);
  const chains = tags.length ? tags.map((tag) => localeChain([tag], tags, tr.defaultLocale)) : [[tr.defaultLocale]];
  const texts = new Set(chains.map((chain) => searchTextOf(spec, readContent(record, tr, chain))));
  return [...texts].join(" • ");
}
