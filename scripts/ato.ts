/**
 * `ato`: the tools of an extension's author (ADR 0275 §2). A package is checked by the code the server runs to install
 * one (`checkPackage`), so what passes here installs there, with the same words for what doesn't.
 *
 *   bun run ato check <folder | file.agentes>   every problem, each with its file and path; with outside services,
 *                                               each one and the calls each view makes at most
 *   bun run ato keygen <private-key.pem>         a publisher key; shows the fingerprint to publish
 *   bun run ato sign <folder> --key <file>       writes signature.json over every other file
 *   bun run ato pack <folder> [--out <file>]     checks, then writes <id>-<version>.agentes
 *
 * Signing is optional and proves who made a package: an install shows the key's fingerprint, and an update of a
 * signed install needs the same key. The private key never goes in the package or the repository.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject, sign as signBytes } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  type Bundle,
  type CallQuerySpec,
  type CredentialGet,
  compile,
  connectionCapabilities,
  evaluate,
  FUNCTIONS,
  isCallQuery,
  isMessage,
  LIMITS,
  localeChain,
  PACKAGE_EXTENSION,
  type PackageFile,
  SIGNATURE_FILE,
  type SignatureFile,
  signingPayload,
  staticText,
  translationsOf,
  truthy,
  type Value,
  verbOf,
} from "../packages/ato/src/index";
import {
  type CheckedPackage,
  checkPackage,
  fileSha256,
  keyFingerprint,
} from "../packages/engine/src/extensions/package";
import { zip } from "../packages/engine/src/zip";

/** What a system or an editor leaves in a folder: never part of a package, and said so. */
const LEFT_OUT = /^(?:\..*|Thumbs\.db|desktop\.ini)$/i;

/** A folder's files as a package's, with what was left out. A link is refused: a package holds files only. */
export function readFolder(dir: string): { files: PackageFile[]; leftOut: string[] } {
  const files: PackageFile[] = [];
  const leftOut: string[] = [];
  const walk = (folder: string) => {
    for (const name of readdirSync(folder).sort()) {
      const full = join(folder, name);
      const path = relative(dir, full).split("\\").join("/");
      if (LEFT_OUT.test(name)) {
        leftOut.push(path);
        continue;
      }
      const info = lstatSync(full);
      if (info.isSymbolicLink()) throw new Error(`${path} is a link: a package holds files only`);
      if (info.isDirectory()) walk(full);
      else files.push({ path, bytes: new Uint8Array(readFileSync(full)) });
    }
  };
  walk(dir);
  return { files, leftOut };
}

/** The archive of these files in a fixed order, with no times in it: the same files always pack to the same bytes. */
export function packFiles(files: readonly PackageFile[]): Uint8Array {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return zip(sorted.map((f) => [f.path, f.bytes]));
}

/** A key's public half as a package carries it: the raw 32 bytes, base64. */
const rawPublicKey = (key: KeyObject) =>
  Buffer.from(key.export({ type: "spki", format: "der" }))
    .subarray(-32)
    .toString("base64");

/** A new publisher key: the private key as PKCS#8 PEM (as `openssl genpkey -algorithm ed25519` writes it). */
export function newKey(): { privatePem: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    privatePem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKey: rawPublicKey(publicKey),
  };
}

/** `signature.json` for these files: the publisher's key and its signature over every other file's SHA-256. */
export function signFiles(files: readonly PackageFile[], privatePem: string): SignatureFile {
  const key = createPrivateKey(privatePem);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("the key isn't an ed25519 private key");
  const payload = signingPayload(files.map((f) => ({ path: f.path, sha256: fileSha256(f.bytes) })));
  return {
    alg: "ed25519",
    key: rawPublicKey(createPublicKey(key)),
    sig: signBytes(null, Buffer.from(payload, "utf8"), key).toString("base64"),
  };
}

/** A package's problems as lines, from the server's own refusal; anything else as it is. */
function problemLines(error: unknown): string[] {
  const e = error as { code?: unknown; message?: unknown; params?: { issues?: unknown } };
  const issues = e.params?.issues;
  if (Array.isArray(issues) && issues.length > 0) return issues.map(String);
  const message = typeof e.message === "string" ? e.message : String(error);
  // A file changed after signing: the fix is to sign again (or to remove signature.json).
  if (e.code === "extension.bad_signature")
    return [`${message}: sign it again (bun run ato sign <folder> --key <file>)`];
  return [message];
}

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function summary(bundle: Bundle, checked: CheckedPackage): string {
  const m = bundle.manifest;
  // The records its content tables come with (ADR 0275 §12).
  const content = Object.values(bundle.content ?? {}).reduce((n, records) => n + records.length, 0);
  const parts = [
    many(m.pages.length, "page"),
    many(Object.keys(bundle.views).length, "view"),
    many(Object.keys(bundle.schema.tables).length, "table"),
    ...(content > 0 ? [many(content, "content record")] : []),
  ];
  const signed = checked.signingKey ? `signed, key ${keyFingerprint(checked.signingKey)}` : "not signed";
  return `${m.id} ${m.version}: ok (${parts.join(", ")}; ${signed})`;
}

/** Rows a table query reads when it names no `limit`: the server's default (`DEFAULT_ROWS` in the engine). */
const TABLE_ROWS = 100;

/** What a credential asks of the workspace or of each person, in the review's terms (ADR 0276 §7.3). */
function asksFor(owner: "workspace" | "person", get: CredentialGet): string {
  const what = get === "paste" ? "key, pasted once" : get === "oauth" ? "account, connected once" : get;
  return owner === "workspace" ? `a workspace ${what}` : `each person's own ${what}`;
}

/**
 * Each outside service (ADR 0276 §7.3): where it reaches, what it asks for, whether requests carry the signed
 * identity, and its calls: reads, writes (those that ask first said so) and those agents may use.
 */
export function connectionLines(bundle: Bundle): string[] {
  const tr = translationsOf(bundle);
  const lang = bundle.manifest.defaultLocale;
  const chain = localeChain([lang], Object.keys(bundle.locales), lang);
  const lines = connectionCapabilities(bundle.connections).flatMap((c) => {
    const label = staticText(bundle.connections[c.name]?.label, tr, chain);
    const asks = [
      ...(c.credentials.workspace ? [asksFor("workspace", c.credentials.workspace)] : []),
      ...(c.credentials.person ? [asksFor("person", c.credentials.person)] : []),
    ];
    const first = new Set(c.sensitive);
    return [
      [
        `  ${c.name}${label && label !== c.name ? ` (${label})` : ""}: ${c.host || "a host the workspace sets"}`,
        asks.length ? `asks for ${asks.join(" and ")}` : "asks for nothing",
        c.identity ? "signs who asks" : "no signed identity",
      ].join(" · "),
      `    reads: ${c.reads.join(", ") || "none"}`,
      `    writes: ${c.writes.map((w) => (first.has(w) ? `${w} (asks first)` : w)).join(", ") || "none"}`,
      `    agents: ${c.agents.join(", ") || "none"}`,
    ];
  });
  return lines.length ? ["outside services:", ...lines] : [];
}

/**
 * What holds values, never actions, under each verb: a key named `call` there is no call. An `agent.run`'s `returns`
 * holds the answer's names, and a value may be named `call` (ADR 0275 §13); `set`, `values` and `params` hold a state
 * key's, a field's or a param's value.
 */
const VALUES_UNDER: Partial<Record<string, string>> = {
  "agent.run": "returns",
  set: "set",
  "data.insert": "values",
  "data.update": "values",
  open: "params",
  call: "params",
};

/**
 * The calls a view's actions make (`{ "call": "<connection>.<call>" }`), anywhere in its tree: only an action whose verb
 * is `call` (a text of the package's languages with a param named `call` is none), never inside what holds values.
 */
function actionCalls(node: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) for (const n of node) actionCalls(n, out);
  else if (node && typeof node === "object" && !isMessage(node)) {
    const o = node as Record<string, unknown>;
    const verb = verbOf(o);
    if (verb === "call" && typeof o.call === "string" && o.call.includes(".")) out.add(o.call);
    const values = verb ? VALUES_UNDER[verb] : undefined;
    for (const [k, v] of Object.entries(o)) if (k !== values) actionCalls(v, out);
  }
  return out;
}

export interface ViewCalls {
  /** What its call queries send when it opens, at most. */
  atOpen: number;
  /** Queries that wait for a condition the first state doesn't meet, with what each would send. */
  later: { query: string; calls: number }[];
  /** `<connection>.<call>` its actions make. */
  actions: string[];
}

/**
 * What a view sends to outside services (ADR 0276 §4.1): a call query is one call, an `each` one per item of its
 * source up to `LIMITS.eachItems` (a table's `limit`, a list call's `max`; a single record or a count gives none).
 * A `when` is read with the view's first state; one that reads anything else counts as running.
 */
export function viewCalls(bundle: Bundle, name: string): ViewCalls {
  const view = bundle.views[name];
  const data = view?.data ?? {};
  const state = (view?.state ?? {}) as Value;
  const runs = (q: CallQuerySpec): boolean => {
    if (q.when === undefined) return true;
    if (typeof q.when !== "string" || !q.when.startsWith("=")) return truthy(q.when as Value);
    try {
      const formula = compile(q.when.slice(1), { functions: FUNCTIONS });
      if ([...formula.roots].some((root) => root !== "state")) return true;
      return truthy(evaluate(formula, { state }, { locale: bundle.manifest.defaultLocale }));
    } catch {
      return true;
    }
  };
  const callsOf = (q: CallQuerySpec): number => {
    if (q.each === undefined) return 1;
    const source = Object.hasOwn(data, q.each) ? data[q.each] : undefined;
    if (!source) return 0;
    if (!isCallQuery(source)) {
      if (source.count || source.sum !== undefined || source.id !== undefined) return 0;
      return Math.min(source.limit ?? TABLE_ROWS, LIMITS.eachItems);
    }
    const [connection = "", call = ""] = source.from.split(".");
    const service = Object.hasOwn(bundle.connections, connection) ? bundle.connections[connection] : undefined;
    const result = service && Object.hasOwn(service.calls, call) ? service.calls[call]?.result : undefined;
    return result?.kind === "list" ? Math.min(result.max, LIMITS.eachItems) : 0;
  };
  let atOpen = 0;
  const later: ViewCalls["later"] = [];
  for (const [query, spec] of Object.entries(data)) {
    if (!isCallQuery(spec)) continue;
    const source = spec.each !== undefined && Object.hasOwn(data, spec.each) ? data[spec.each] : undefined;
    const now = runs(spec) && (!source || !isCallQuery(source) || runs(source));
    if (now) atOpen += callsOf(spec);
    else later.push({ query, calls: callsOf(spec) });
  }
  return { atOpen, later, actions: [...actionCalls(view?.root)].sort() };
}

/** Each view that calls an outside service, with what it sends when it opens: what the README's limits count. */
export function callLines(bundle: Bundle): string[] {
  const first = new Set(
    Object.entries(bundle.connections).flatMap(([connection, c]) =>
      Object.entries(c.calls)
        .filter(([, call]) => call.sensitive)
        .map(([call]) => `${connection}.${call}`),
    ),
  );
  const lines: string[] = [];
  for (const name of Object.keys(bundle.views).sort()) {
    const { atOpen, later, actions } = viewCalls(bundle, name);
    if (atOpen === 0 && later.length === 0 && actions.length === 0) continue;
    const parts = [atOpen === 0 ? "no calls when it opens" : `${many(atOpen, "call")} when it opens`];
    if (later.length) {
      const n = later.reduce((sum, l) => sum + l.calls, 0);
      parts.push(`+${n} when a condition holds (${later.map((l) => l.query).join(", ")})`);
    }
    if (actions.length)
      parts.push(`a press calls ${actions.map((a) => (first.has(a) ? `${a} (asks first)` : a)).join(", ")}`);
    lines.push(`  ${name}: ${parts.join("; ")}`);
  }
  return lines.length ? ["calls each view makes, at most:", ...lines] : [];
}

/** A path as typed from here, or whole when it is elsewhere. */
const shown = (path: string) => {
  const rel = relative(process.cwd(), path);
  return rel && !rel.startsWith("..") ? rel : path;
};

/** Reads a folder or a `.agentes` file the way an install does. */
function check(target: string): { checked: CheckedPackage; bytes: Uint8Array; leftOut: string[] } {
  if (statSync(target).isDirectory()) {
    const { files, leftOut } = readFolder(target);
    const bytes = packFiles(files);
    return { checked: checkPackage(bytes), bytes, leftOut };
  }
  const bytes = new Uint8Array(readFileSync(target));
  return { checked: checkPackage(bytes), bytes, leftOut: [] };
}

function fail(lines: string[]): never {
  for (const line of lines) console.error(line);
  process.exit(1);
}

function main(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { key: { type: "string" }, out: { type: "string" } },
  });
  const [command, target] = positionals;
  if (!command || !target) {
    fail([
      "usage: bun run ato check <folder | file.agentes>",
      "       bun run ato keygen <private-key.pem>",
      "       bun run ato sign <folder> --key <private-key.pem>",
      "       bun run ato pack <folder> [--out <file.agentes>]",
    ]);
  }
  const path = resolve(target);
  if (command === "keygen") {
    if (existsSync(path)) fail([`${target} exists: a new key never replaces one`]);
    const key = newKey();
    writeFileSync(path, key.privatePem, { mode: 0o600, flag: "wx" });
    console.log(`private key: ${target} (keep it out of the package and the repository)`);
    console.log(`public key:  ${key.publicKey}`);
    console.log(`fingerprint: ${keyFingerprint(key.publicKey)} (publish it where people get the extension)`);
    return;
  }
  if (!existsSync(path)) fail([`${target} doesn't exist`]);
  if (command === "check" || command === "pack") {
    let read: ReturnType<typeof check>;
    try {
      read = check(path);
    } catch (error) {
      const lines = problemLines(error);
      fail([
        `${target}: ${lines.length === 1 ? "1 problem" : `${lines.length} problems`}`,
        ...lines.map((l) => `  ${l}`),
      ]);
    }
    if (read.leftOut.length) console.log(`left out: ${read.leftOut.join(", ")}`);
    console.log(summary(read.checked.bundle, read.checked));
    for (const line of [...connectionLines(read.checked.bundle), ...callLines(read.checked.bundle)]) console.log(line);
    if (command === "pack") {
      if (!statSync(path).isDirectory()) fail(["pack takes a folder"]);
      const m = read.checked.bundle.manifest;
      const out = resolve(values.out ?? `${m.id}-${m.version}${PACKAGE_EXTENSION}`);
      writeFileSync(out, read.bytes);
      console.log(`wrote ${shown(out)} (${read.bytes.byteLength} bytes, sha256 ${fileSha256(read.bytes)})`);
    }
    return;
  }
  if (command === "sign") {
    if (!values.key) fail(["sign needs --key <private-key.pem> (make one with: bun run ato keygen <file>)"]);
    if (!statSync(path).isDirectory()) fail(["sign takes a folder"]);
    const { files } = readFolder(path);
    const signature = signFiles(
      files.filter((f) => f.path !== SIGNATURE_FILE),
      readFileSync(resolve(values.key), "utf8"),
    );
    writeFileSync(join(path, SIGNATURE_FILE), `${JSON.stringify(signature, null, 2)}\n`);
    try {
      const { checked } = check(path);
      console.log(summary(checked.bundle, checked));
    } catch (error) {
      fail([`signed, but the package has problems:`, ...problemLines(error).map((l) => `  ${l}`)]);
    }
    return;
  }
  fail([`unknown command "${command}": check, keygen, sign or pack`]);
}

if (import.meta.main) main(process.argv.slice(2));
