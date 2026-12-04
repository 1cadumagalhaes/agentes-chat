import { type Bundle, staticText, translationsOf } from "./bundle";
import { localeChain } from "./i18n";
import { LIMITS } from "./limits";
import { agentAccess, type FieldSpec, type TableSpec } from "./schema";

/**
 * The tools an extension gives the agents that are granted it (ADR 0275 §7), derived from its tables, never written
 * by the package: `<prefix>_<table>_find`, `_create`, `_update` and `_delete`. Their descriptions are ours, with the
 * package's labels cleaned and quoted, so a label can't pass for an instruction. What a call may do is the same check
 * as a person's write (`checkRecord`), plus the agent's grant and, for a sensitive operation, a person's approval.
 */

export type ToolOp = "find" | "create" | "update" | "delete";

export interface AtoToolSpec {
  name: string;
  table: string;
  op: ToolOp;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Changes data: needs the write grant. */
  write: boolean;
  /** The extension marked this operation sensitive: each call waits for a person's approval. */
  sensitive: boolean;
}

/** A package's label as safe text for a model and a person: one line, no quotes, brackets or invisible marks, short. */
export function cleanLabel(s: string, max = 60): string {
  const visible = Array.from(s, (ch) => {
    const c = ch.codePointAt(0) ?? 0;
    return c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029 ? " " : ch;
  }).join("");
  return visible
    .replace(/[\p{Cf}ᅟᅠ⠀ㅤﾠ]/gu, "")
    .replace(/["'`<>{}[\]\\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

const TYPE_WORDS: Record<FieldSpec["type"], string> = {
  text: "text",
  number: "number",
  money: "money",
  boolean: "true or false",
  date: "date YYYY-MM-DD",
  datetime: "ISO date and time",
  choice: "one of the options",
  person: "id of a person of the workspace",
  agent: "id of an agent of the workspace",
  email: "email address",
  url: "web address",
  phone: "phone number",
};

function fieldSchema(field: FieldSpec, label: string, nullable: boolean, currency?: string): Record<string, unknown> {
  const base: Record<string, unknown> = {};
  let type: string;
  switch (field.type) {
    case "number":
    case "money":
      type = "number";
      if (typeof field.min === "number") base.minimum = field.min;
      if (typeof field.max === "number") base.maximum = field.max;
      break;
    case "boolean":
      type = "boolean";
      break;
    case "choice":
      type = "string";
      base.enum = (field.options ?? []).map((o) => o.id);
      break;
    case "text":
      type = "string";
      base.maxLength = Math.min(field.max ?? LIMITS.textFieldChars, LIMITS.textFieldMaxChars);
      break;
    default:
      type = "string";
  }
  const money = field.type === "money" ? (field.currency ?? currency) : undefined;
  const words = money ? `money in ${money}` : TYPE_WORDS[field.type];
  return { type: nullable ? [type, "null"] : type, description: `${label} (${words})`, ...base };
}

export interface ToolNaming {
  /** Start of every tool name: unique among the workspace's extensions (`toolPrefixes`). */
  prefix: string;
  /** The person-facing language the descriptions read labels in (the package's default). */
  locale?: string;
  /** The workspace's money (ISO 4217), for a money field that names none. */
  currency?: string;
}

/** The tools an extension offers, given what each table lets agents do. */
export function toolSpecs(bundle: Bundle, naming: ToolNaming): AtoToolSpec[] {
  const tr = translationsOf(bundle);
  const chain = localeChain(
    [naming.locale ?? bundle.manifest.defaultLocale],
    Object.keys(bundle.locales),
    tr.defaultLocale,
  );
  const label = (t: Parameters<typeof staticText>[0]) => cleanLabel(staticText(t, tr, chain));
  const extension = label(bundle.manifest.name) || bundle.manifest.id;
  const sensitive = new Set(bundle.manifest.sensitive);
  const out: AtoToolSpec[] = [];
  for (const [name, table] of Object.entries(bundle.schema.tables)) {
    const access = agentAccess(table);
    if (!access.read) continue;
    const tableName = name.replace(/-/g, "_");
    const items = label(table.label) || name;
    const item = label(table.item) || name;
    const fields = describeFields(table, label, naming.currency);
    const head = `In the "${extension}" extension of this workspace, the table "${items}" (each record is a "${item}").`;
    // Content came with the package and nobody changes it (ADR 0275 §12): its ids are its own keys, in its order.
    const order = table.content ? "it came with the extension and can't be changed; in its own order" : "newest first";
    out.push({
      name: `${naming.prefix}_${tableName}_find`.slice(0, 64),
      table: name,
      op: "find",
      write: false,
      sensitive: false,
      description: `${head} Finds records: one by id, by words in its text, or by exact field values; ${order}, up to ${LIMITS.toolRows}. Fields: ${fields}.`,
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: `One ${item} by its id.` },
          search: { type: "string", maxLength: 200, description: "Words to look for in the title and text fields." },
          filters: {
            type: "object",
            description: "Fields that must equal these values.",
            properties: Object.fromEntries(
              Object.entries(table.fields).map(([k, f]) => [
                k,
                fieldSchema(f, label(f.label) || k, false, naming.currency),
              ]),
            ),
            additionalProperties: false,
          },
          limit: { type: "integer", minimum: 1, maximum: LIMITS.toolRows },
        },
        additionalProperties: false,
      },
    });
    if (!access.write) continue;
    const writable = Object.entries(table.fields);
    out.push({
      name: `${naming.prefix}_${tableName}_create`.slice(0, 64),
      table: name,
      op: "create",
      write: true,
      sensitive: sensitive.has(`${name}.insert`),
      description: `${head} Creates one ${item}. Fields: ${fields}.`,
      inputSchema: {
        type: "object",
        properties: Object.fromEntries(
          writable.map(([k, f]) => [k, fieldSchema(f, label(f.label) || k, !f.required, naming.currency)]),
        ),
        required: writable.filter(([, f]) => f.required && f.default === undefined).map(([k]) => k),
        additionalProperties: false,
      },
    });
    out.push({
      name: `${naming.prefix}_${tableName}_update`.slice(0, 64),
      table: name,
      op: "update",
      write: true,
      sensitive: sensitive.has(`${name}.update`),
      description: `${head} Changes the fields given of one ${item}, by id; the others stay. null empties a field that isn't required.`,
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: `The ${item}'s id.` },
          ...Object.fromEntries(
            writable.map(([k, f]) => [k, fieldSchema(f, label(f.label) || k, !f.required, naming.currency)]),
          ),
        },
        required: ["id"],
        additionalProperties: false,
      },
    });
    if (!access.delete) continue;
    out.push({
      name: `${naming.prefix}_${tableName}_delete`.slice(0, 64),
      table: name,
      op: "delete",
      write: true,
      sensitive: sensitive.has(`${name}.delete`),
      description: `${head} Deletes one ${item}, by id. It can't be undone.`,
      inputSchema: {
        type: "object",
        properties: { id: { type: "string", description: `The ${item}'s id.` } },
        required: ["id"],
        additionalProperties: false,
      },
    });
  }
  return out;
}

function describeFields(
  table: TableSpec,
  label: (t: Parameters<typeof staticText>[0]) => string,
  currency: string | undefined,
): string {
  return Object.entries(table.fields)
    .map(([k, f]) => {
      const name = label(f.label);
      const money = f.type === "money" ? (f.currency ?? currency) : undefined;
      const what =
        f.type === "choice"
          ? `one of ${(f.options ?? []).map((o) => `${o.id} = ${label(o.label) || o.id}`).join(", ")}`
          : money
            ? `money in ${money}`
            : TYPE_WORDS[f.type];
      return `${k}${name && name !== k ? ` "${name}"` : ""} (${what}${f.required ? ", required" : ""})`;
    })
    .join("; ");
}

/**
 * A distinct start for each extension's tool names in one workspace, stable as others come and go: the last word of
 * its id (`crm`), else its last two words (`acmecrm`), else that with a number. Extensions in install order.
 */
export function toolPrefixes(ids: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  const clean = (s: string) => s.replace(/[^a-z0-9]/g, "").slice(0, 16) || "ext";
  for (const id of ids) {
    const words = id.split(".");
    const one = clean(words[words.length - 1] ?? id).replace(/^[0-9]/, "x");
    const two = clean(words.slice(-2).join("")).replace(/^[0-9]/, "x");
    let prefix = !used.has(one) ? one : !used.has(two) ? two : "";
    for (let n = 2; !prefix; n++) if (!used.has(`${two}${n}`)) prefix = `${two}${n}`;
    used.add(prefix);
    out.set(id, prefix);
  }
  return out;
}
