import {
  CONNECTIONS_FILE,
  type ConnectionCapability,
  type Connections,
  checkConnections,
  connectionCapabilities,
  connectionChanges,
  connectionMessages,
  parseConnections,
} from "./connections";
import { CONTENT_FILE, type ContentRecord, contentFile, parseContent } from "./content";
import { localeChain, type Messages, messageKeys, type Translations, translate } from "./i18n";
import { compareVersions, LOCALE_TAG, MESSAGE_KEY } from "./ids";
import { type Issue, IssueList, pathOf } from "./issues";
import { LIMITS } from "./limits";
import { type Manifest, manifestMessages, parseManifest } from "./manifest";
import { agentAccess, type DataSchema, parseSchema } from "./schema";
import { type AtoText, isMessage, literalText } from "./text";
import { sourceProblem } from "./video";
import { checkView, paramsOf, type ViewSpec } from "./view";

/**
 * A `.agentes` package (ADR 0275 §2): a zip of JSON and text files, nothing executable. `readPackage` takes its files
 * (the zip already opened by the caller, within its own limits) and gives back the checked extension, or every issue
 * found. A file outside the known layout is refused, not ignored, so a package can't carry anything we don't read.
 *
 *   extension.json         manifest (required)
 *   data/schema.json       its tables
 *   data/content/<t>.json  the records a content table comes with (ADR 0275 §12)
 *   connections.json       the outside services our server calls for it (ADR 0276)
 *   views/<name>.json      its screens
 *   locales/<tag>.json     its texts per language
 *   agents.md              what agents with access should know
 *   README.md, LICENSE     shown to people, never run
 *   README.<tag>.md        the README in one of its languages (`README.pt-BR.md`), picked by `readmeFor`
 *   signature.json         the publisher's signature over every other file
 */

export interface PackageFile {
  path: string;
  bytes: Uint8Array;
}

export interface Bundle {
  manifest: Manifest;
  schema: DataSchema;
  views: Record<string, ViewSpec>;
  locales: Record<string, Messages>;
  /** `agents.md`: read by agents inside the untrusted envelope, never as instructions of ours. */
  guide: string | null;
  /** `README.md`: what a person reads before installing it, when it has none in their language. */
  readme: string | null;
  /** `README.<tag>.md` by language tag, for the languages it has (`locales/`); a person gets theirs (`readmeFor`). */
  readmes: Record<string, string>;
  /** What people may write from its screens: `deals.update` → the fields its actions set (ADR 0275 §6). */
  ops: Record<string, string[]>;
  /**
   * The records its content tables come with, by table, in their file's order (ADR 0275 §12): read only, served from
   * here. A package stored before content existed has none.
   */
  content?: Record<string, ContentRecord[]>;
  /**
   * The outside services our server calls for it (ADR 0276), `{}` when it has none. No secret is in it: credentials
   * are the workspace's Vault items.
   */
  connections: Connections;
}

export interface SignatureFile {
  alg: "ed25519";
  /** The publisher's public key, raw 32 bytes in base64. */
  key: string;
  /** The signature of `signingPayload(...)`, base64. */
  sig: string;
}

export type PackageRead =
  | { ok: true; bundle: Bundle; files: PackageFile[]; signature: SignatureFile | null }
  | { ok: false; issues: Issue[] };

export const SIGNATURE_FILE = "signature.json";
export const PACKAGE_EXTENSION = ".agentes";
export const PACKAGE_MEDIA_TYPE = "application/vnd.agentes.extension+zip";

/** `README.<tag>.md`: the tag is checked as a language tag of the package once read. */
const README_BY_LANGUAGE = /^README\.([A-Za-z0-9-]{2,16})\.md$/;

const ALLOWED: readonly RegExp[] = [
  /^extension\.json$/,
  /^data\/schema\.json$/,
  CONTENT_FILE,
  /^connections\.json$/,
  /^views\/[a-z][a-z0-9-]{0,39}\.json$/,
  /^locales\/[A-Za-z0-9-]{2,16}\.json$/,
  /^agents\.md$/,
  /^README\.md$/,
  README_BY_LANGUAGE,
  /^LICENSE(\.md|\.txt)?$/,
  /^signature\.json$/,
];

const isJson = (path: string) => path.endsWith(".json");

/** Files an operating system adds to an archive by itself (folder settings, resource forks), never content. */
const OS_METADATA = /(^|\/)(__MACOSX\/|\.DS_Store$|\._[^/]*$|Thumbs\.db$|desktop\.ini$)/;

/** Drops what an operating system added, and strips one folder every file is in ("compress folder" makes one). */
function unwrap(input: PackageFile[]): PackageFile[] {
  const files = input.filter((f) => !OS_METADATA.test(f.path));
  if (files.some((f) => f.path === "extension.json")) return files;
  const first = files[0]?.path.split("/")[0];
  if (!first || !files.every((f) => f.path.startsWith(`${first}/`))) return files;
  return files.map((f) => ({ path: f.path.slice(first.length + 1), bytes: f.bytes }));
}

/** How deep a JSON text nests, read before parsing so a hostile file can't exhaust the parser. */
function nesting(text: string): number {
  let depth = 0;
  let max = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 92) i++;
      else if (c === 34) inString = false;
      continue;
    }
    if (c === 34) inString = true;
    else if (c === 123 || c === 91) max = Math.max(max, ++depth);
    else if (c === 125 || c === 93) depth--;
  }
  return max;
}

function countNodes(v: unknown, limit: number): number {
  let n = 0;
  const stack: unknown[] = [v];
  while (stack.length) {
    const x = stack.pop();
    if (++n > limit) return n;
    if (Array.isArray(x)) for (const y of x) stack.push(y);
    else if (x && typeof x === "object") for (const y of Object.values(x)) stack.push(y);
  }
  return n;
}

const decoder = new TextDecoder("utf-8", { fatal: true });

function decode(file: PackageFile, issues: IssueList): string | null {
  try {
    const text = decoder.decode(file.bytes);
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  } catch {
    issues.add(file.path, "", "ato.bad_encoding", "the file must be UTF-8 text");
    return null;
  }
}

function parseJson(file: PackageFile, issues: IssueList, maxBytes: number = LIMITS.jsonBytes): unknown {
  if (file.bytes.length > maxBytes) {
    issues.add(file.path, "", "ato.too_big", `a JSON file has at most ${maxBytes} bytes`);
    return undefined;
  }
  const text = decode(file, issues);
  if (text === null) return undefined;
  if (nesting(text) > LIMITS.jsonDepth) {
    issues.add(file.path, "", "ato.too_deep", `JSON nests at most ${LIMITS.jsonDepth} levels`);
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    issues.add(file.path, "", "ato.bad_json", `not valid JSON: ${(error as Error).message}`);
    return undefined;
  }
  if (countNodes(value, LIMITS.jsonNodes) > LIMITS.jsonNodes) {
    issues.add(file.path, "", "ato.too_big", `a JSON file holds at most ${LIMITS.jsonNodes} values`);
    return undefined;
  }
  return value;
}

function parseLocale(file: PackageFile, raw: unknown, issues: IssueList): Messages | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    issues.add(file.path, "", "ato.bad_locale", "a language file is an object of key → text");
    return null;
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > LIMITS.keysPerLocale) {
    issues.add(file.path, "", "ato.too_many", `at most ${LIMITS.keysPerLocale} texts per language`);
  }
  const out: Record<string, string> = {};
  for (const [k, v] of entries) {
    if (!MESSAGE_KEY.test(k)) {
      issues.add(file.path, k, "ato.bad_name", `bad text key "${k}"`);
      continue;
    }
    if (typeof v !== "string") {
      issues.add(file.path, k, "ato.bad_text", "a text must be a string");
      continue;
    }
    if (v.length > LIMITS.textChars) issues.add(file.path, k, "ato.too_long", `longer than ${LIMITS.textChars}`);
    out[k] = v;
  }
  return out;
}

function checkSignature(file: PackageFile, issues: IssueList): SignatureFile | null {
  const raw = parseJson(file, issues) as Record<string, unknown> | undefined;
  if (raw === undefined) return null;
  const b64 = /^[A-Za-z0-9+/]+={0,2}$/;
  if (
    !raw ||
    typeof raw !== "object" ||
    raw.alg !== "ed25519" ||
    typeof raw.key !== "string" ||
    typeof raw.sig !== "string" ||
    !b64.test(raw.key) ||
    !b64.test(raw.sig) ||
    Object.keys(raw).some((k) => !["alg", "key", "sig"].includes(k))
  ) {
    issues.add(SIGNATURE_FILE, "", "ato.bad_signature", 'signature.json is { "alg": "ed25519", "key", "sig" }');
    return null;
  }
  return { alg: "ed25519", key: raw.key, sig: raw.sig };
}

/** Message keys a data schema uses, with where. */
function schemaMessages(schema: DataSchema): { path: string; key: string }[] {
  const out: { path: string; key: string }[] = [];
  const add = (path: string, t: unknown) => {
    if (isMessage(t)) out.push({ path, key: t.t });
  };
  for (const [name, table] of Object.entries(schema.tables)) {
    const tp = pathOf("tables", name);
    add(pathOf(tp, "label"), table.label);
    add(pathOf(tp, "item"), table.item);
    add(pathOf(tp, "description"), table.description);
    for (const [key, field] of Object.entries(table.fields)) {
      const fp = pathOf(pathOf(tp, "fields"), key);
      add(pathOf(fp, "label"), field.label);
      add(pathOf(fp, "description"), field.description);
      field.options?.forEach((o, i) => {
        add(pathOf(pathOf(pathOf(fp, "options"), i), "label"), o.label);
      });
    }
  }
  return out;
}

/** Reads and checks a package's files; see the layout above. */
export function readPackage(input: readonly PackageFile[]): PackageRead {
  const issues = new IssueList();
  const files = unwrap([...input]);
  if (files.length > LIMITS.files) issues.add("", "", "ato.too_many", `a package has at most ${LIMITS.files} files`);
  let total = 0;
  const byPath = new Map<string, PackageFile>();
  for (const f of files) {
    total += f.bytes.length;
    if (!ALLOWED.some((re) => re.test(f.path))) {
      issues.add(f.path, "", "ato.unknown_file", "not a file a package may have");
      continue;
    }
    if (byPath.has(f.path)) issues.add(f.path, "", "ato.duplicate", "the file appears twice");
    byPath.set(f.path, f);
    if (!isJson(f.path) && f.bytes.length > LIMITS.skillBytes) {
      issues.add(f.path, "", "ato.too_big", `a text file has at most ${LIMITS.skillBytes} bytes`);
    }
  }
  if (total > LIMITS.unpackedBytes) issues.add("", "", "ato.too_big", "the package is too big once unpacked");

  const manifestFile = byPath.get("extension.json");
  if (!manifestFile) {
    issues.add("extension.json", "", "ato.required", "a package needs extension.json at its root");
    return { ok: false, issues: issues.items };
  }
  const manifest = parseManifest(parseJson(manifestFile, issues), issues);

  const locales: Record<string, Messages> = {};
  const localeFiles = [...byPath.values()].filter((f) => f.path.startsWith("locales/"));
  if (localeFiles.length > LIMITS.locales) issues.add("locales", "", "ato.too_many", "too many languages");
  for (const f of localeFiles) {
    const tag = f.path.slice("locales/".length, -".json".length);
    if (!LOCALE_TAG.test(tag)) {
      issues.add(f.path, "", "ato.bad_locale", `"${tag}" isn't a language tag ("en", "pt-BR")`);
      continue;
    }
    const messages = parseLocale(f, parseJson(f, issues), issues);
    if (messages) locales[tag] = messages;
  }
  const defaultLocale = manifest?.defaultLocale ?? "en";
  const hasLocales = Object.keys(locales).length > 0;
  if (hasLocales && !locales[defaultLocale]) {
    issues.add(`locales/${defaultLocale}.json`, "", "ato.required", "the default language's file is missing");
  }
  const keys = locales[defaultLocale] ? messageKeys(locales[defaultLocale]) : null;
  const checkKeys = (file: string, used: { path: string; key: string }[]) => {
    for (const u of used) {
      if (!keys) issues.add(file, u.path, "ato.no_locales", "texts by key need the package's languages (locales/)");
      else if (!keys.has(u.key)) {
        issues.add(file, pathOf(u.path, "t"), "ato.unknown_message", `no text "${u.key}" in the default language`);
      }
    }
  };
  if (manifest) checkKeys("extension.json", manifestMessages(manifest));

  const schemaFile = byPath.get("data/schema.json");
  const schema = parseSchema(schemaFile ? parseJson(schemaFile, issues) : undefined, issues) ?? { tables: {} };
  checkKeys("data/schema.json", schemaMessages(schema));

  // A content table's records come in its own file; a file names a content table (ADR 0275 §12).
  const content: Record<string, ContentRecord[]> = {};
  for (const f of byPath.values()) {
    const table = CONTENT_FILE.exec(f.path)?.[1];
    if (table === undefined) continue;
    const spec = Object.hasOwn(schema.tables, table) ? schema.tables[table] : undefined;
    if (!spec) {
      issues.add(f.path, "", "ato.unknown_table", `no table "${table}" in data/schema.json`);
      continue;
    }
    if (spec.content !== true) {
      issues.add(f.path, "", "ato.not_content", `the table "${table}" doesn't say "content": true in data/schema.json`);
      continue;
    }
    const raw = parseJson(f, issues, LIMITS.contentBytes);
    if (raw === undefined) continue;
    content[table] = parseContent({
      table,
      spec,
      raw,
      locales,
      defaultLocale,
      keys,
      issues,
    });
  }
  for (const [table, spec] of Object.entries(schema.tables)) {
    if (spec.content === true && !byPath.has(contentFile(table))) {
      issues.add(
        contentFile(table),
        "",
        "ato.required",
        `the content table "${table}" brings its records in this file`,
      );
    }
  }

  // Outside services (ADR 0276): checked after the tables, whose names agents' tools share.
  const connectionsFile = byPath.get(CONNECTIONS_FILE);
  const connections = connectionsFile ? parseConnections(parseJson(connectionsFile, issues), issues) : {};
  checkConnections(connections, schema, issues);
  checkKeys(CONNECTIONS_FILE, connectionMessages(connections));

  const viewFiles = [...byPath.values()].filter((f) => f.path.startsWith("views/"));
  if (viewFiles.length > LIMITS.views) issues.add("views", "", "ato.too_many", `at most ${LIMITS.views} views`);
  const rawViews = new Map<string, unknown>();
  for (const f of viewFiles) {
    const raw = parseJson(f, issues);
    if (raw !== undefined) rawViews.set(f.path.slice("views/".length, -".json".length), raw);
  }
  const params = new Map([...rawViews].map(([name, raw]) => [name, paramsOf(raw)] as const));
  const views: Record<string, ViewSpec> = {};
  const ops = new Map<string, Set<string>>();
  /** `table.insert|update` a video's `progress` writes → the first view that does. */
  const quiet = new Map<string, string>();
  const videoTexts = new Map<string, { key: string; type: "Video" | "Embed" }>();
  for (const [name, raw] of rawViews) {
    const checked = checkView({
      name,
      raw,
      schema,
      views: params,
      messages: keys,
      issues,
      connections,
      sensitive: manifest?.sensitive ?? [],
    });
    if (!checked) continue;
    views[name] = checked.view;
    for (const [op, fields] of checked.info.ops) {
      const set = ops.get(op) ?? new Set<string>();
      for (const f of fields) set.add(f);
      ops.set(op, set);
    }
    for (const op of checked.info.quiet) if (!quiet.has(op)) quiet.set(op, name);
    for (const v of checked.info.videoTexts) videoTexts.set(`${v.type}\n${v.key}`, v);
  }
  // A video's address written as a text of the package's languages must play in each of them (ADR 0275 §11).
  for (const { key, type } of videoTexts.values()) {
    for (const [tag, messages] of Object.entries(locales)) {
      if (!Object.hasOwn(messages, key)) continue;
      const problem = sourceProblem(type, messages[key] as string);
      if (problem) issues.add(`locales/${tag}.json`, key, "ato.bad_video", problem);
    }
  }

  if (manifest) {
    manifest.pages.forEach((p, i) => {
      const path = pathOf(pathOf("pages", i), "view");
      if (!rawViews.has(p.view)) issues.add("extension.json", path, "ato.unknown_view", `no view "${p.view}"`);
      else if ((params.get(p.view) ?? []).length) {
        issues.add("extension.json", path, "ato.bad_page", "a page's view takes no params");
      }
    });
    if (manifest.pages.length > LIMITS.pages) {
      issues.add("extension.json", "pages", "ato.too_many", `at most ${LIMITS.pages} pages`);
    }
    manifest.sensitive.forEach((s, i) => {
      const [table, op] = s.split(".");
      if (!table || !schema.tables[table] || !["insert", "update", "delete"].includes(op ?? "")) {
        issues.add(
          "extension.json",
          pathOf("sensitive", i),
          "ato.bad_value",
          `"${s}" isn't table.insert|update|delete`,
        );
      } else if (schema.tables[table]?.content === true) {
        issues.add(
          "extension.json",
          pathOf("sensitive", i),
          "ato.content_read_only",
          `"${table}" is content that comes with the package: nothing writes it`,
        );
      } else if (quiet.has(s)) {
        issues.add(
          "extension.json",
          pathOf("sensitive", i),
          "ato.bad_action",
          `a video's progress writes "${s}" in views/${quiet.get(s)}.json: a sensitive operation would stop it to ask`,
        );
      }
    });
  }

  const text = (path: string) => {
    const f = byPath.get(path);
    return f ? decode(f, issues) : null;
  };
  const guide = text("agents.md");
  const readme = text("README.md");
  // A README per language, for the languages it has (its texts' or its default): no README in a language it isn't in.
  const readmes: Record<string, string> = {};
  const readmeFiles = [...byPath.values()]
    .filter((f) => README_BY_LANGUAGE.test(f.path))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  for (const f of readmeFiles) {
    const tag = README_BY_LANGUAGE.exec(f.path)?.[1] ?? "";
    if (!LOCALE_TAG.test(tag)) {
      issues.add(f.path, "", "ato.bad_locale", `"${tag}" isn't a language tag ("en", "pt-BR")`);
      continue;
    }
    if (!Object.hasOwn(locales, tag) && tag !== defaultLocale) {
      issues.add(f.path, "", "ato.unknown_locale", `a README in "${tag}" needs that language (locales/${tag}.json)`);
      continue;
    }
    const body = decode(f, issues);
    if (body !== null) readmes[tag] = body;
  }
  text("LICENSE");
  const sigFile = byPath.get(SIGNATURE_FILE);
  const signature = sigFile ? checkSignature(sigFile, issues) : null;

  if (!issues.ok || !manifest) return { ok: false, issues: issues.items };
  return {
    ok: true,
    bundle: {
      manifest,
      schema,
      views,
      locales,
      guide,
      readme,
      readmes,
      ops: Object.fromEntries([...ops].sort().map(([k, v]) => [k, [...v].sort()])),
      content,
      connections,
    },
    files: files.filter((f) => f.path !== SIGNATURE_FILE),
    signature,
  };
}

/**
 * What a publisher signs: every file but the signature, as `sha256  path` lines sorted by path. The caller hashes the
 * files (SHA-256, hex) and checks the signature with the package's key (ed25519).
 */
export function signingPayload(entries: readonly { path: string; sha256: string }[]): string {
  const lines = [...entries]
    .filter((e) => e.path !== SIGNATURE_FILE)
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((e) => `${e.sha256}  ${e.path}`);
  return `agentes-extension-signature-v1\n${lines.join("\n")}\n`;
}

// ── Capabilities ──────────────────────────────────────────────────────────────────────────────────────────────────

/** What an extension can do, computed from its content: the consent screen shows these, an update that adds one asks again. */
export interface Capabilities {
  tables: { name: string; agents: { read: boolean; write: boolean; delete: boolean } }[];
  /** People's writes from its screens: `deals.insert`. */
  writes: string[];
  pages: string[];
  /** Opens web addresses (always after the person sees where). */
  links: boolean;
  /** Sends messages to agents for the person (always after the person confirms the text). */
  ask: boolean;
  /**
   * Asks the workspace's agents to work on its records in place (`agent.run`, ADR 0275): nothing changes until the
   * person applies their answer. Capabilities stored before it read it as missing: none.
   */
  agentRuns: boolean;
  /** Plays video files from web addresses (`Video`), only after the person presses play (ADR 0275 §11). */
  videos: boolean;
  /** Shows YouTube, Vimeo or Loom players (`Embed`), only after the person presses play. */
  embeds: boolean;
  sensitive: string[];
  /**
   * The outside services it reaches, what each asks for, reads, changes and sends, and what agents may use there
   * (ADR 0276). Capabilities stored before outside services existed have none.
   */
  connections: ConnectionCapability[];
}

function walkActions(v: unknown, found: Set<string>) {
  if (Array.isArray(v)) {
    for (const x of v) walkActions(x, found);
    return;
  }
  if (!v || typeof v !== "object") return;
  const o = v as Record<string, unknown>;
  if (Object.hasOwn(o, "link")) found.add("link");
  if (Object.hasOwn(o, "ask")) found.add("ask");
  const agentRun = Object.hasOwn(o, "agent.run");
  if (agentRun) found.add("agentRuns");
  if (o.type === "Video") found.add("video");
  if (o.type === "Embed") found.add("embed");
  // Into everything, an `apply` included; an answer's shape holds names, never actions (a value named `link`).
  for (const [k, x] of Object.entries(o)) if (!(agentRun && k === "returns")) walkActions(x, found);
}

export function capabilitiesOf(bundle: Bundle): Capabilities {
  const found = new Set<string>();
  for (const view of Object.values(bundle.views)) walkActions(view.root, found);
  return {
    tables: Object.entries(bundle.schema.tables)
      .map(([name, table]) => ({ name, agents: agentAccess(table) }))
      .sort((a, b) => (a.name < b.name ? -1 : 1)),
    writes: Object.keys(bundle.ops).sort(),
    pages: bundle.manifest.pages.map((p) => p.view),
    links: found.has("link"),
    ask: found.has("ask"),
    agentRuns: found.has("agentRuns"),
    videos: found.has("video"),
    embeds: found.has("embed"),
    sensitive: [...bundle.manifest.sensitive].sort(),
    connections: connectionCapabilities(bundle.connections ?? {}),
  };
}

/** What `after` can do that `before` couldn't: empty means an update needs no new consent. */
export function capabilityChanges(before: Capabilities | null, after: Capabilities): string[] {
  const out: string[] = [];
  const old = new Map((before?.tables ?? []).map((t) => [t.name, t.agents]));
  for (const t of after.tables) {
    const was = old.get(t.name);
    if (!was) out.push(`table:${t.name}`);
    if (t.agents.read && !was?.read) out.push(`agents.read:${t.name}`);
    if (t.agents.write && !was?.write) out.push(`agents.write:${t.name}`);
    if (t.agents.delete && !was?.delete) out.push(`agents.delete:${t.name}`);
  }
  const writes = new Set(before?.writes ?? []);
  for (const w of after.writes) if (!writes.has(w)) out.push(`writes:${w}`);
  if (after.links && !before?.links) out.push("links");
  if (after.ask && !before?.ask) out.push("ask");
  if (after.agentRuns && !before?.agentRuns) out.push("agentRuns");
  if (after.videos && !before?.videos) out.push("videos");
  if (after.embeds && !before?.embeds) out.push("embeds");
  const sensitive = new Set(after.sensitive);
  for (const s of before?.sensitive ?? []) if (!sensitive.has(s)) out.push(`unsensitive:${s}`);
  out.push(...connectionChanges(before?.connections ?? [], after.connections ?? []));
  return out;
}

/** Whether `next` may replace `current`: same extension, a newer version. */
export function updateProblem(current: Manifest, next: Manifest): string | null {
  if (current.id !== next.id) return "a different extension";
  if (compareVersions(next.version, current.version) <= 0) return "not a newer version";
  return null;
}

// ── Texts outside views ───────────────────────────────────────────────────────────────────────────────────────────

export const translationsOf = (bundle: Bundle): Translations => ({
  defaultLocale: bundle.manifest.defaultLocale,
  locales: bundle.locales,
});

/**
 * The README a person reads (ADR 0275 §3): the package's in the first of `wanted` (their languages, most preferred
 * first) it has one in, a regional one standing in for its language as its texts do (`pt` reads `README.pt-BR.md`),
 * else `README.md`: never one in a language the person doesn't read (the package's default or English).
 */
export function readmeFor(bundle: Pick<Bundle, "readme" | "readmes">, wanted: readonly string[]): string | null {
  // A package stored before READMEs came per language has none of them.
  const readmes = bundle.readmes ?? {};
  const base = (tag: string) => (tag.split("-")[0] ?? tag).toLowerCase();
  const read = new Set(wanted.map(base));
  const tag = localeChain(wanted, Object.keys(readmes), "").find((t) => read.has(base(t)));
  return (tag !== undefined ? readmes[tag] : undefined) ?? bundle.readme;
}

/** A manifest or schema text (a literal or `{ "t": key }`; formulas aren't read there) in a language chain. */
export function staticText(text: AtoText | undefined, tr: Translations, chain: readonly string[]): string {
  if (text === undefined) return "";
  if (typeof text === "string") return literalText(text);
  const params: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(text)) if (k !== "t" && typeof v !== "object") params[k] = v;
  return translate(tr, chain, text.t, params);
}
