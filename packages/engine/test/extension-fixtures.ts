import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { signingPayload } from "@agenteschat/ato";
import { fileSha256 } from "../src/extensions/package";
import { zip } from "../src/zip";

/** The example extensions every test installs (`examples/extensions`). */
export const EXAMPLES = join(import.meta.dir, "../../../examples/extensions");

/** An example's files as text, by path inside the package. */
export function exampleFiles(name: string): Map<string, string> {
  const root = join(EXAMPLES, name);
  const out = new Map<string, string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir).sort()) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else out.set(relative(root, full), readFileSync(full, "utf8"));
    }
  };
  walk(root);
  return out;
}

/** Changes one JSON file of a package in place. */
export function editJson(files: Map<string, string>, path: string, edit: (json: Record<string, unknown>) => void) {
  const json = JSON.parse(files.get(path) ?? "{}") as Record<string, unknown>;
  edit(json);
  files.set(path, JSON.stringify(json, null, 2));
  return files;
}

export const withVersion = (files: Map<string, string>, version: string) =>
  editJson(files, "extension.json", (m) => {
    m.version = version;
  });

export interface Publisher {
  privateKey: KeyObject;
  /** The raw public key, base64, as `signature.json` carries it. */
  key: string;
}

export function newPublisher(): Publisher {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const der = publicKey.export({ format: "der", type: "spki" });
  return { privateKey, key: Buffer.from(der.subarray(der.length - 32)).toString("base64") };
}

/** Adds `signature.json`, signing every other file as the package format says. */
export function signFiles(files: Map<string, string>, publisher: Publisher) {
  files.delete("signature.json");
  const payload = signingPayload(
    [...files].map(([path, text]) => ({ path, sha256: fileSha256(new TextEncoder().encode(text)) })),
  );
  const sig = sign(null, Buffer.from(payload, "utf8"), publisher.privateKey).toString("base64");
  files.set("signature.json", JSON.stringify({ alg: "ed25519", key: publisher.key, sig }));
  return files;
}

/** The package file, as bytes and as the base64 an app sends. */
export function pack(files: Map<string, string>, folder?: string) {
  const bytes = zip([...files].map(([path, text]) => [folder ? `${folder}/${path}` : path, text]));
  return { bytes, base64: Buffer.from(bytes).toString("base64"), sha256: fileSha256(bytes) };
}
