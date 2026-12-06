import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SIGNATURE_FILE } from "../packages/ato/src/index";
import { checkPackage, keyFingerprint } from "../packages/engine/src/extensions/package";
import { callLines, connectionLines, newKey, packFiles, readFolder, signFiles, viewCalls } from "./ato";

/** The author's tools (ADR 0275 §2) on the example CRM: what they pack is what an install reads. */

const CRM = join(import.meta.dir, "../examples/extensions/crm");
const GITHUB = join(import.meta.dir, "../examples/extensions/github");
const ROOT = join(import.meta.dir, "..");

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

describe("ato check on a package with an outside service (ADR 0276)", () => {
  test("the GitHub example passes and says each service and what each view calls, as its README counts", () => {
    const run = Bun.spawnSync(["bun", "scripts/ato.ts", "check", "examples/extensions/github"], { cwd: ROOT });
    expect(run.stderr.toString()).toBe("");
    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString().trimEnd().split("\n")).toEqual([
      "acme.github 1.0.0: ok (1 page, 4 views, 1 table; not signed)",
      "outside services:",
      "  github (GitHub): api.github.com · asks for a workspace key, pasted once · no signed identity",
      "    reads: commitRuns, issues, lastRun, limits, pulls, repo, runs, user",
      "    writes: rerunFailed (asks first)",
      "    agents: commitRuns, issues, lastRun, pulls, repo, rerunFailed, runs",
      "calls each view makes, at most:",
      "  add-repo: no calls when it opens; a press calls github.repo",
      "  home: 31 calls when it opens",
      "  repo: 13 calls when it opens; +1 when a condition holds (issues)",
      "  run: no calls when it opens; a press calls github.rerunFailed (asks first)",
    ]);
  });

  test("a package without one says nothing more", () => {
    const { bundle } = checkPackage(packFiles(readFolder(CRM).files));
    expect([...connectionLines(bundle), ...callLines(bundle)]).toEqual([]);
  });

  test("an each counts its source's items up to ten; a condition is read with the first state, or counts when it can't be", () => {
    const { bundle } = checkPackage(packFiles(readFolder(GITHUB).files));
    expect(viewCalls(bundle, "home")).toEqual({ atOpen: 31, later: [], actions: [] });
    expect(viewCalls(bundle, "repo")).toEqual({ atOpen: 13, later: [{ query: "issues", calls: 1 }], actions: [] });
    expect(viewCalls(bundle, "run")).toEqual({ atOpen: 0, later: [], actions: ["github.rerunFailed"] });

    const repo = bundle.views.repo;
    const data = repo?.data ?? {};
    if (!repo?.state || !data.prChecks || !data.issues) throw new Error("the example changed");
    // Opening on Issues: its call runs, and the pull requests' checks wait.
    repo.state.tab = "issues";
    expect(viewCalls(bundle, "repo")).toEqual({ atOpen: 4, later: [{ query: "prChecks", calls: 10 }], actions: [] });
    // A condition on the page's params can't be known before it opens: it counts.
    (data.prChecks as { when?: unknown }).when = "=params.name == 'web'";
    expect(viewCalls(bundle, "repo").atOpen).toBe(14);
    // An each over a single record sends nothing; over a table, its limit up to ten.
    (data.prChecks as { each?: string }).each = "repo";
    expect(viewCalls(bundle, "repo").atOpen).toBe(4);
    const home = bundle.views.home?.data ?? {};
    (home.repos as { limit?: number }).limit = 3;
    expect(viewCalls(bundle, "home").atOpen).toBe(10);
  });

  test("only a call action counts: an answer, a state key or a text's param named call is none", () => {
    const { bundle } = checkPackage(packFiles(readFolder(CRM).files));
    const root = bundle.views.deal?.root;
    const run = actionWith(root, "agent.run");
    const edit = actionWith(root, "set");
    if (!run || !edit) throw new Error("the example changed");
    // A legal answer name (ADR 0275 §13), typed like a field: "deals.nextStep" reads like a call's name.
    run.returns = { call: "deals.nextStep", closeDate: "deals.closeDate" };
    run["agent.run"] = { t: "deal.askText", call: "deals.company" };
    edit.set = { call: "deals.stage" };
    expect(viewCalls(bundle, "deal").actions).toEqual([]);
    // A call in the answer's apply still counts where one could be (the checker refuses it there, the count doesn't).
    run.apply = [{ call: "github.rerunFailed", params: { call: "a.b" } }];
    expect(viewCalls(bundle, "deal").actions).toEqual(["github.rerunFailed"]);
  });
});

/** The first action in a view's tree with `verb`, to change in place. */
function actionWith(node: unknown, verb: string): Record<string, unknown> | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const found = actionWith(n, verb);
      if (found) return found;
    }
    return null;
  }
  if (!node || typeof node !== "object") return null;
  const o = node as Record<string, unknown>;
  if (Object.hasOwn(o, verb)) return o;
  for (const v of Object.values(o)) {
    const found = actionWith(v, verb);
    if (found) return found;
  }
  return null;
}
