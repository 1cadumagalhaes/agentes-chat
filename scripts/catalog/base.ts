/**
 * Which of main's runs a run compares its pictures with: the newest run of a commit the target is or descends from.
 * A pull request is then never blamed for what a commit before it changed while main's own run was still picturing,
 * nor for what main changed after it.
 *
 *   bun scripts/catalog/base.ts --target <revision> --out <dir> [--wait <seconds>]
 *
 * Downloads that run's `picture-manifest` into <dir>, after waiting (10 minutes at most) while that run is still
 * going. With no such run, a target that can't be resolved, or main's runs that can't be listed, it says why and
 * exits 0: every picture then counts as added. A pull request on another branch than main has no base: the checkout
 * stops at its first parent, which main's history does not reach.
 */
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";

export type MainRun = { databaseId: number; headSha: string; status: string; conclusion: string | null };

/**
 * The run to compare with, from main's runs newest first: "wait" while the nearest ancestor's run is still going,
 * null when no ancestor has a successful run. A failed run is passed over for an older one, and the run `self` (the
 * one asking) is never its own base.
 */
export function pickBase(
  runs: MainRun[],
  isAncestor: (sha: string) => boolean,
  self?: number,
): MainRun | "wait" | null {
  for (const run of runs) {
    if (run.databaseId === self || !isAncestor(run.headSha)) continue;
    if (run.status !== "completed") return "wait";
    if (run.conclusion === "success") return run;
  }
  return null;
}

const run = (command: string, args: string[]) => spawnSync(command, args, { encoding: "utf8" });

if (import.meta.main) {
  const { values } = parseArgs({
    options: { target: { type: "string" }, out: { type: "string" }, wait: { type: "string", default: "600" } },
  });
  const repo = process.env.GITHUB_REPOSITORY;
  if (!values.target || !values.out || !repo) {
    throw new Error("Usage: base.ts --target <revision> --out <dir> [--wait <seconds>], with GITHUB_REPOSITORY set");
  }
  const out = values.out;
  const self = Number(process.env.GITHUB_RUN_ID) || undefined;
  // Commits alone, far enough back to see which of main's recent runs the target descends from.
  const fetched = run("git", ["fetch", "--no-tags", "--depth=300", "--filter=tree:0", "origin", "main"]);
  if (fetched.status !== 0) console.log(`Could not fetch main's history: ${fetched.stderr.trim()}`);
  const resolved = run("git", ["rev-parse", "--verify", "--quiet", `${values.target}^{commit}`]);
  const target = resolved.stdout.trim();
  if (resolved.status !== 0 || !target) {
    console.log(`The commit to compare with (${values.target}) is not known here: every picture counts as added.`);
    process.exit(0);
  }
  const isAncestor = (sha: string) => run("git", ["merge-base", "--is-ancestor", sha, target]).status === 0;
  const list = (): MainRun[] | null => {
    const got = run("gh", [
      "run",
      "list",
      "-R",
      repo,
      "-w",
      "catalog.yml",
      "-b",
      "main",
      "-e",
      "push",
      "-L",
      "40",
      "--json",
      "databaseId,headSha,status,conclusion",
    ]);
    try {
      if (got.status !== 0) throw new Error(got.stderr.trim());
      return JSON.parse(got.stdout) as MainRun[];
    } catch (e) {
      console.log(`Could not list main's runs: ${(e as Error).message}`);
      return null;
    }
  };
  const deadline = Date.now() + Number(values.wait) * 1000;
  let runs = list();
  if (!runs) {
    console.log("No pictures from main to compare with: every picture counts as added.");
    process.exit(0);
  }
  let pick = pickBase(runs, isAncestor, self);
  while (pick === "wait" && Date.now() < deadline) {
    console.log("Main's run for this commit is still picturing: waiting for it.");
    await Bun.sleep(20_000);
    runs = list() ?? runs;
    pick = pickBase(runs, isAncestor, self);
  }
  if (pick === "wait") {
    console.log("Main's run did not finish in time: comparing with the one before it.");
    pick = pickBase(
      runs.filter((r) => r.status === "completed"),
      isAncestor,
      self,
    );
  }
  if (!pick || pick === "wait") {
    console.log("No pictures from main to compare with yet: every picture counts as added.");
  } else {
    const got = run("gh", [
      "run",
      "download",
      String(pick.databaseId),
      "-R",
      repo,
      "-n",
      "picture-manifest",
      "-D",
      out,
    ]);
    console.log(
      got.status === 0
        ? `Comparing with main's run ${pick.databaseId} (${pick.headSha.slice(0, 7)})`
        : `Main's run ${pick.databaseId} no longer has its pictures' list: every picture counts as added.`,
    );
  }
}
