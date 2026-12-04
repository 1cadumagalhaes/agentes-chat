import { createHash, createPublicKey, verify } from "node:crypto";
import {
  type Bundle,
  issueLine,
  LIMITS,
  PACKAGE_MEDIA_TYPE,
  type PackageFile,
  readPackage,
  type SignatureFile,
  signingPayload,
} from "@agenteschat/ato";
import { ValidationError } from "../errors";
import { fetchPublicDocument } from "../net-guard";
import { inflateZipEntry, listZip, type ZipListing } from "../zip";

/**
 * Reading a `.agentes` file (ADR 0275 §2): the archive within the package limits, checked before anything is
 * inflated; the package read and checked by `@agenteschat/ato` (never run: it holds no code); and its signature, when
 * it has one, verified against exactly its files. Nothing here touches the database.
 */

/** A package read, checked and, when signed, verified: what an install stores. */
export interface CheckedPackage {
  bundle: Bundle;
  /** SHA-256 of the package file, hex: what the person agreed to install, compared again when it is installed. */
  sha256: string;
  /** The publisher's ed25519 public key (base64, raw 32 bytes) that signed it; null for an unsigned package. */
  signingKey: string | null;
}

/** The DER header of an ed25519 public key in SubjectPublicKeyInfo form: the raw 32 bytes follow it. */
const ED25519_SPKI = Buffer.from("302a300506032b6570032100", "hex");

/** SHA-256 of a file's bytes, hex. */
export const fileSha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** The files of a `.agentes` archive, within the package limits, checked before anything is inflated. */
export function unzipPackage(buffer: Uint8Array): PackageFile[] {
  if (buffer.byteLength > LIMITS.packageBytes) {
    throw new ValidationError(`A package has at most ${LIMITS.packageBytes} bytes`, "extension.too_large", {
      max: LIMITS.packageBytes,
    });
  }
  let listing: ZipListing[];
  try {
    listing = listZip(buffer);
  } catch {
    throw new ValidationError("This file isn't a .agentes package", "extension.not_a_package");
  }
  if (listing.length > LIMITS.files) {
    throw new ValidationError(`A package has at most ${LIMITS.files} files`, "extension.too_many_files", {
      max: LIMITS.files,
    });
  }
  if (listing.some((f) => f.symlink)) {
    throw new ValidationError("A package can't hold links", "extension.not_a_package");
  }
  if (listing.reduce((n, f) => n + f.size, 0) > LIMITS.unpackedBytes) {
    throw new ValidationError("The package is too big once unpacked", "extension.too_large", {
      max: LIMITS.unpackedBytes,
    });
  }
  try {
    // Each entry inflates to exactly its declared size, so the sum checked above bounds the whole archive.
    return listing.map((f) => ({ path: f.path, bytes: inflateZipEntry(buffer, f) }));
  } catch {
    throw new ValidationError("The package file is damaged", "extension.not_a_package");
  }
}

/** Whether `sig` signs exactly these files (each path and its SHA-256), by its own key. */
export function signatureValid(files: readonly PackageFile[], sig: SignatureFile): boolean {
  const key = Buffer.from(sig.key, "base64");
  const signature = Buffer.from(sig.sig, "base64");
  if (key.length !== 32 || signature.length !== 64) return false;
  const payload = signingPayload(files.map((f) => ({ path: f.path, sha256: fileSha256(f.bytes) })));
  try {
    const publicKey = createPublicKey({ key: Buffer.concat([ED25519_SPKI, key]), format: "der", type: "spki" });
    return verify(null, Buffer.from(payload, "utf8"), publicKey, signature);
  } catch {
    return false;
  }
}

/** A key as people compare it with what its publisher shows: the start of its SHA-256 in groups of four. */
export function keyFingerprint(key: string): string {
  const hex = fileSha256(Buffer.from(key, "base64")).slice(0, 32);
  return (hex.match(/.{4}/g) ?? [hex]).join(" ");
}

/** Reads, checks and verifies a package file. Throws a `ValidationError` naming what is wrong. */
export function checkPackage(buffer: Uint8Array): CheckedPackage {
  const read = readPackage(unzipPackage(buffer));
  if (!read.ok) {
    throw new ValidationError(
      `The package has ${read.issues.length === 1 ? "a problem" : `${read.issues.length} problems`}`,
      "extension.invalid",
      { issues: read.issues.slice(0, 50).map(issueLine) },
    );
  }
  if (read.signature && !signatureValid(read.files, read.signature)) {
    throw new ValidationError("The package's signature doesn't match its files", "extension.bad_signature");
  }
  return { bundle: read.bundle, sha256: fileSha256(buffer), signingKey: read.signature?.key ?? null };
}

/** Fetches a package file from a public https address: no redirects, private addresses refused, size and time capped. */
export type PackageFetcher = (url: URL) => Promise<Uint8Array>;

export const fetchPackageFile: PackageFetcher = async (url) => {
  const doc = await fetchPublicDocument(url, {
    maxBytes: LIMITS.packageBytes,
    timeoutMs: 20_000,
    accept: `${PACKAGE_MEDIA_TYPE}, application/zip;q=0.9, application/octet-stream;q=0.8`,
  });
  return new Uint8Array(doc.body.buffer, doc.body.byteOffset, doc.body.byteLength);
};

/** An extension's address as typed: https only, no credentials in it. */
export function packageUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ValidationError("That isn't a web address", "extension.bad_url");
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new ValidationError("The address must start with https://", "extension.bad_url");
  }
  return url;
}

/** Downloads a package, turning the network's reasons into one error the apps can name. */
export async function downloadPackage(fetcher: PackageFetcher, url: URL): Promise<Uint8Array> {
  try {
    return await fetcher(url);
  } catch (error) {
    const reason = error instanceof Error && /^[a-z_]{1,40}$/.test(error.message) ? error.message : "fetch_failed";
    throw new ValidationError(`Couldn't download the package (${reason})`, "extension.fetch_failed", { reason });
  }
}
