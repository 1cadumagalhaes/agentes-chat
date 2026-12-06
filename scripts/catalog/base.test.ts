import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agreed, earlier, type MainRun, pickBase } from "./base";

const run = (headSha: string, status = "completed", conclusion: string | null = "success"): MainRun => ({
  databaseId: headSha.charCodeAt(0),
  headSha,
  status,
  conclusion,
});
// main: a, then b, then c (newest). The lists are newest first, as `gh run list` gives them.
const ancestorsOf =
  (...shas: string[]) =>
  (sha: string) =>
    shas.includes(sha);

test("a pull request on b compares with b's run, not with c's that main got later", () => {
  expect(pickBase([run("c"), run("b"), run("a")], ancestorsOf("a", "b"))).toMatchObject({ headSha: "b" });
});

test("while the run of the commit it sits on is still picturing, it waits instead of taking the one before", () => {
  expect(pickBase([run("b", "in_progress", null), run("a")], ancestorsOf("a", "b"))).toBe("wait");
});

test("a failed run is passed over for the last one that worked", () => {
  expect(pickBase([run("b", "completed", "failure"), run("a")], ancestorsOf("a", "b"))).toMatchObject({ headSha: "a" });
});

test("a commit that touched no picture has no run of its own: the nearest ancestor's is taken", () => {
  expect(pickBase([run("a")], ancestorsOf("a", "b"))).toMatchObject({ headSha: "a" });
});

test("no ancestor with a run that worked gives none", () => {
  expect(pickBase([run("c"), run("b", "completed", "cancelled")], ancestorsOf("a", "b"))).toBeNull();
});

test("the run that asks is never its own base, even when it pictures an ancestor", () => {
  const self = run("b", "in_progress", null);
  expect(pickBase([self, run("a")], ancestorsOf("a", "b"), self.databaseId)).toMatchObject({ headSha: "a" });
});

test("a newer run still going on a commit the target doesn't descend from is no reason to wait", () => {
  expect(pickBase([run("c", "in_progress", null), run("b"), run("a")], ancestorsOf("a", "b"))).toMatchObject({
    headSha: "b",
  });
});

test("the runs before the base that worked, of commits the target descends from, newest first, at most as many as asked", () => {
  const runs = ["g", "f", "e", "d", "c", "b", "a"].map((sha) =>
    run(sha, "completed", sha === "d" ? "failure" : "success"),
  );
  const all = ancestorsOf("a", "b", "c", "d", "e", "f");
  expect(earlier(runs, all, runs[1] as MainRun).map((r) => r.headSha)).toEqual(["e", "c", "b", "a"]);
  expect(earlier(runs, all, runs[1] as MainRun, 3).map((r) => r.headSha)).toEqual(["e", "c", "b"]);
  expect(earlier(runs, ancestorsOf("a", "b"), runs[4] as MainRun).map((r) => r.headSha)).toEqual(["b", "a"]);
  expect(earlier(runs, all, runs[6] as MainRun)).toEqual([]);
});

test("the parts of one run compare with main's runs only when every part chose the same ones", () => {
  expect(agreed(["47 45 44\n", "47 45 44\n"])).toEqual([47, 45, 44]);
  expect(agreed(["none\n", "none\n"])).toEqual([]);
  expect(agreed(["47 45\n", "none\n"])).toBeNull();
  expect(agreed(["47 45\n", "46 45\n"])).toBeNull();
  expect(agreed(["47 45\n", "47\n"])).toBeNull();
});

test("GitHub refusing calls: no pictures from main, or with --strict a failure", () => {
  const dir = mkdtempSync(join(tmpdir(), "catalog-base-"));
  try {
    const gh = join(dir, "gh");
    writeFileSync(gh, "#!/bin/sh\necho 'API rate limit exceeded' >&2\nexit 1\n");
    chmodSync(gh, 0o755);
    const base = (out: string, ...more: string[]) =>
      spawnSync(
        "bun",
        [join(import.meta.dir, "base.ts"), "--target", "a".repeat(40), "--out", join(dir, out), "--wait", "0", ...more],
        {
          encoding: "utf8",
          env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "acme/app" },
        },
      );
    const loose = base("loose");
    expect(loose.status).toBe(0);
    expect(readFileSync(join(dir, "loose", "runs.txt"), "utf8")).toBe("none\n");
    const strict = base("strict", "--strict");
    expect(strict.status).toBe(1);
    expect(strict.stdout).toContain("Not compared: main's runs could not be listed.");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([
  ["a commit GitHub did not compare", "exit 1", "exit 1", "Not compared: GitHub did not compare bbbbbbb with aaaaaaa."],
  ["main's run not downloaded", "echo ahead", "exit 1", "Not compared: main's run 5 could not be downloaded."],
])("with --strict, %s fails", (_, compare, download, said) => {
  const dir = mkdtempSync(join(tmpdir(), "catalog-base-"));
  try {
    const listed = JSON.stringify([
      { databaseId: 5, headSha: "b".repeat(40), status: "completed", conclusion: "success" },
    ]);
    writeFileSync(
      join(dir, "gh"),
      `#!/bin/sh\ncase "$1 $2" in\n  "run list") echo '${listed}' ;;\n  "run download") ${download} ;;\n  api*) ${compare} ;;\nesac\n`,
    );
    chmodSync(join(dir, "gh"), 0o755);
    const got = spawnSync(
      "bun",
      [
        join(import.meta.dir, "base.ts"),
        "--target",
        "a".repeat(40),
        "--out",
        join(dir, "out"),
        "--wait",
        "0",
        "--strict",
      ],
      { encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "acme/app" } },
    );
    expect(got.status).toBe(1);
    expect(got.stdout.trim().split("\n").at(-1)).toBe(said);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
