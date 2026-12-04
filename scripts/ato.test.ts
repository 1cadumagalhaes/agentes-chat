import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SIGNATURE_FILE } from "../packages/ato/src/index";
import { checkPackage, keyFingerprint } from "../packages/engine/src/extensions/package";
import { newKey, packFiles, readFolder, signFiles } from "./ato";

/** The author's tools (ADR 0275 §2) on the example CRM: what they pack is what an install reads. */

const CRM = join(import.meta.dir, "../examples/extensions/crm");

/** A copy of the CRM to change, removed after `run`. */
function withCopy(run: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "ato-"));
  try {
    cpSync(CRM, join(dir, "crm"), { recursive: true });
    run(join(dir, "crm"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const codeOf = (fn: () => unknown) => {
  try {
    fn();
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
};

describe("ato", () => {
  test("a folder packs to the same bytes every time, and an install reads it as the folder", () => {
    const { files, leftOut } = readFolder(CRM);
    expect(leftOut).toEqual([]);
    const packed = packFiles(files);
    expect(packFiles([...files].reverse())).toEqual(packed);
    const checked = checkPackage(packed);
    expect(checked.bundle.manifest.id).toBe("acme.crm");
    expect(checked.signingKey).toBeNull();
  });

  test("signed, an install knows the key; a file changed after signing is refused", () => {
    const key = newKey();
    const { files } = readFolder(CRM);
    const signature = signFiles(files, key.privatePem);
    expect(signature.key).toBe(key.publicKey);
    const signed = [...files, { path: SIGNATURE_FILE, bytes: new TextEncoder().encode(JSON.stringify(signature)) }];
    expect(checkPackage(packFiles(signed)).signingKey).toBe(key.publicKey);
    expect(keyFingerprint(key.publicKey)).toMatch(/^[0-9a-f]{4}( [0-9a-f]{4}){7}$/);

    const changed = signed.map((f) =>
      f.path === "README.md" ? { ...f, bytes: new TextEncoder().encode("# Something else") } : f,
    );
    expect(codeOf(() => checkPackage(packFiles(changed)))).toBe("extension.bad_signature");
  });

  test("only an ed25519 key signs", () => {
    const { files } = readFolder(CRM);
    const other = generateKeyPairSync("x25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    expect(codeOf(() => signFiles(files, other))).toContain("ed25519");
  });

  test("what a system leaves in a folder stays out and is named; a link is refused", () => {
    withCopy((dir) => {
      writeFileSync(join(dir, ".DS_Store"), "x");
      writeFileSync(join(dir, "views", ".view.json.swp"), "x");
      const { files, leftOut } = readFolder(dir);
      expect(leftOut).toEqual([".DS_Store", "views/.view.json.swp"]);
      expect(files.some((f) => f.path.includes(".DS_Store"))).toBe(false);
      expect(checkPackage(packFiles(files)).bundle.manifest.id).toBe("acme.crm");

      symlinkSync(join(dir, "README.md"), join(dir, "views", "linked.json"));
      expect(codeOf(() => readFolder(dir))).toContain("views/linked.json is a link");
    });
  });

  test("a problem is named with its file and path, as the server names it", () => {
    withCopy((dir) => {
      writeFileSync(join(dir, "views", "broken.json"), JSON.stringify({ ato: "2026-12", root: { type: "Marquee" } }));
      let issues: unknown;
      try {
        checkPackage(packFiles(readFolder(dir).files));
      } catch (error) {
        issues = (error as { params?: { issues?: unknown } }).params?.issues;
      }
      expect(Array.isArray(issues) && issues.some((i) => String(i).includes("views/broken.json root.type"))).toBe(true);
    });
  });
});
