/**
 * `ato`: the tools of an extension's author (ADR 0275 §2). A package is checked by the code the server runs to install
 * one (`checkPackage`), so what passes here installs there, with the same words for what doesn't.
 *
 *   bun run ato check <folder | file.agentes>   every problem, each with its file and path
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
  PACKAGE_EXTENSION,
  type PackageFile,
  SIGNATURE_FILE,
  type SignatureFile,
  signingPayload,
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
