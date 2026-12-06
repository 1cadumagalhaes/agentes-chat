/**
 * A pull request's pictures result, worked out by main's code: run by `.github/workflows/catalog-report.yml`, which
 * GitHub only ever runs from the default branch, so a pull request can't change what it says. Everything that comes
 * from the pull request is data: the `picture-manifest` its Catalog run uploaded (only `manifest.json`, checked for
 * size and shape and written out again), its description and its changed files (read through the API). Main's
 * pictures come from base.ts, the comparison from compare.ts. The run's own `diff.json` and `summary.md` are not read.
 *
 *   bun scripts/catalog/from-main.ts --out <dir>
 *
 * After a Catalog run (`workflow_run`) it reports that run; after an edit of a pull request's description
 * (`pull_request_target`) it reports the last finished Catalog run of the pull request's head commit, with no new
 * pictures. It writes the commit status `Pictures (from main)` and the job summary, which also says whether the status
 * `Pictures` agrees. Needs GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, GITHUB_TOKEN and GITHUB_REPOSITORY (and `gh`).
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { Manifest, Shot } from "./capture";
import { compare, incomparable, storyCount, summary } from "./compare";
import { editMatters, parseIntent } from "./intent";
import { github, statusOf } from "./report";

export const CONTEXT = "Pictures (from main)";

type Status = { state: string; description: string };
export type Pull = {
  number: number;
  state: string;
  body: string | null;
  head: { sha: string; repo: { full_name: string } | null };
  base: { ref: string; repo: { full_name: string } };
};
export type CatalogRun = {
  id: number;
  event: string;
  head_sha: string;
  head_branch: string;
  head_repository: { full_name: string; owner: { login: string } } | null;
};

/**
 * The open pull requests a Catalog run pictured: their head is the run's commit, from the run's repository, into this
 * one. Found by branch, because for a fork's run GitHub lists no pull request on the run.
 */
export const pullsOfRun = (run: CatalogRun, pulls: Pull[], repo: string) =>
  pulls.filter(
    (p) =>
      p.state === "open" &&
      p.head.sha === run.head_sha &&
      !!run.head_repository &&
      p.head.repo?.full_name === run.head_repository.full_name &&
      p.base.repo.full_name === repo,
  );

/** Whether a pull request touches the shared components, from its changed paths (a rename's old path included). */
export const touchesKit = (paths: string[]) => paths.some((p) => /^packages\/(ui\/src|tokens)\//.test(p));

/**
 * The commit the run's pictures sit on, when the manifest's commit is GitHub's test merge of this head (its second
 * parent) into another commit (its first parent): what main's pictures are compared with. Null for anything else.
 */
export function mergeParent(commit: { parents: { sha: string }[] } | null, head: string) {
  const [first, second, ...more] = commit?.parents ?? [];
  return first && second?.sha === head && !more.length ? first.sha : null;
}

/** What the status `Pictures`, written by the pull request's own run, says against main's code. */
export function agreement(mine: Status, theirs: Status | null) {
  if (!theirs) return 'The status "Pictures" is not on this commit, so there is nothing to compare with.';
  if (theirs.state === mine.state && theirs.description === mine.description)
    return 'Agrees with the status "Pictures".';
  return `Disagrees with the status "Pictures": that says "${theirs.description}" (${theirs.state}), main's code says "${mine.description}" (${mine.state}).`;
}

/** The largest `manifest.json` read: a run of every story is about 1.2 MB. */
export const MAX_BYTES = 32 * 1024 * 1024;

/** A file of the artifact, read as JSON only when it is a plain file of at most `max` bytes. */
export function readJson(file: string, max = MAX_BYTES): unknown {
  const stat = lstatSync(file);
  if (!stat.isFile()) throw new Error(`${file} is not a plain file`);
  if (stat.size > max) throw new Error(`${file} has ${stat.size} bytes, more than ${max}`);
  return JSON.parse(readFileSync(file, "utf8"));
}

const fail = (what: string, want: string): never => {
  throw new Error(`The run's manifest: ${what} is not ${want}`);
};
const object = (v: unknown, what: string) =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : fail(what, "an object");
const list = (v: unknown, what: string, max: number) =>
  Array.isArray(v) && v.length <= max ? v : fail(what, `a list of at most ${max}`);
const text = (v: unknown, what: string, max = 500) =>
  typeof v === "string" && v.length <= max ? v : fail(what, `a text of at most ${max} characters`);
const matching = (v: unknown, what: string, pattern: RegExp) =>
  typeof v === "string" && pattern.test(v) ? v : fail(what, `${pattern}`);
const size = (v: unknown, what: string) =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 100_000 ? (v as number) : fail(what, "a size");

function shot(v: unknown, what: string): Shot {
  const o = object(v, what);
  if (o.unstable === true) return { unstable: true };
  if ("error" in o) return { error: text(o.error, `${what}.error`, 5000) };
  return {
    hash: matching(o.hash, `${what}.hash`, /^[0-9a-f]{64}$/),
    width: size(o.width, `${what}.width`),
    height: size(o.height, `${what}.height`),
    ...(o.flat === true ? { flat: true as const } : {}),
  };
}

/** The manifest as compare.ts reads it, built again from checked fields only; throws at the first one out of shape. */
export function checkedManifest(value: unknown): Manifest {
  const m = object(value, "the manifest");
  if (m.version !== 1) fail("version", "1");
  const env = object(m.environment, "environment");
  return {
    version: 1,
    commit: matching(m.commit, "commit", /^[0-9a-f]{40}$/),
    environment: {
      chrome: text(env.chrome, "environment.chrome"),
      os: text(env.os, "environment.os"),
      fonts: text(env.fonts, "environment.fonts"),
    },
    modes: list(m.modes, "modes", 50).map((v, i) => {
      const o = object(v, `modes[${i}]`);
      return {
        id: text(o.id, `modes[${i}].id`, 100),
        theme: o.theme === "light" || o.theme === "dark" ? o.theme : fail(`modes[${i}].theme`, "light or dark"),
        width: size(o.width, `modes[${i}].width`),
        scale:
          typeof o.scale === "number" && o.scale > 0 && o.scale <= 10 ? o.scale : fail(`modes[${i}].scale`, "a scale"),
        locale: text(o.locale, `modes[${i}].locale`, 50),
      };
    }),
    stories: list(m.stories, "stories", 50_000).map((v, i) => {
      const o = object(v, `stories[${i}]`);
      const shots = Object.entries(object(o.shots, `stories[${i}].shots`));
      if (shots.length > 50) fail(`stories[${i}].shots`, "at most 50 modes");
      return {
        id: text(o.id, `stories[${i}].id`),
        title: text(o.title, `stories[${i}].title`),
        name: text(o.name, `stories[${i}].name`),
        file: text(o.file, `stories[${i}].file`),
        tags: list(o.tags, `stories[${i}].tags`, 100).map((t, j) => text(t, `stories[${i}].tags[${j}]`, 100)),
        shots: Object.fromEntries(
          shots.map(([mode, s]) => [text(mode, `stories[${i}] mode`, 100), shot(s, `stories[${i}].shots.${mode}`)]),
        ),
      };
    }),
  };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { out: { type: "string" } } });
  const { GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: path, GITHUB_REPOSITORY: repo } = process.env;
  if (!values.out || !path || !repo || !process.env.GITHUB_TOKEN) {
    throw new Error("Usage: from-main.ts --out <dir>, with GITHUB_EVENT_PATH, GITHUB_REPOSITORY and GITHUB_TOKEN set");
  }
  const out = values.out;
  mkdirSync(out, { recursive: true });
  const event = JSON.parse(readFileSync(path, "utf8"));
  const gh = github(fetch, process.env);
  const say = (line: string) => {
    console.log(line);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
  };
  const hasManifest = async (id: number) => {
    const { artifacts } = (await gh.get(`/repos/${repo}/actions/runs/${id}/artifacts?name=picture-manifest`)) as {
      artifacts: { expired: boolean }[];
    };
    return artifacts.some((a) => !a.expired);
  };

  let pulls: Pull[];
  let runId: number | undefined;
  if (name === "workflow_run") {
    const run = event.workflow_run as CatalogRun;
    if (run.event !== "pull_request" || !run.head_repository) {
      say(`Catalog run ${run.id} is not a pull request's: nothing to report.`);
      process.exit(0);
    }
    const head = encodeURIComponent(`${run.head_repository.owner.login}:${run.head_branch}`);
    pulls = pullsOfRun(
      run,
      (await gh.get(`/repos/${repo}/pulls?state=open&head=${head}&per_page=100`)) as Pull[],
      repo,
    );
    if (await hasManifest(run.id)) runId = run.id;
  } else if (name === "pull_request_target") {
    const pr = event.pull_request as Pull;
    if (pr.state !== "open" || !editMatters(event)) {
      say(`#${pr.number}: closed, or the edit changes neither its base nor its \`Pictures:\` line. Nothing to redo.`);
      process.exit(0);
    }
    pulls = [pr];
    const { workflow_runs } = (await gh.get(
      `/repos/${repo}/actions/workflows/catalog.yml/runs?head_sha=${pr.head.sha}&event=pull_request&status=completed&per_page=20`,
    )) as { workflow_runs: { id: number }[] };
    for (const r of workflow_runs) {
      if (await hasManifest(r.id)) {
        runId = r.id;
        break;
      }
    }
  } else {
    throw new Error(`from-main.ts runs on workflow_run or pull_request_target, not ${name}`);
  }
  if (!pulls.length) {
    say("No open pull request has this run's commit as its head: nothing to report.");
    process.exit(0);
  }
  if (runId === undefined) {
    say(
      name === "workflow_run"
        ? "This Catalog run has no pictures' list (it compared nothing, as after an edit that changed nothing, or it failed first): nothing to report."
        : "No finished Catalog run of this commit still has its pictures' list: nothing to report.",
    );
    process.exit(0);
  }

  const download = join(out, `run-${runId}`);
  const got = spawnSync(
    "gh",
    ["run", "download", String(runId), "-R", repo, "-n", "picture-manifest", "-D", download],
    {
      stdio: "inherit",
    },
  );
  if (got.status !== 0) throw new Error(`Catalog run ${runId}'s pictures' list could not be downloaded`);
  const runUrl = `${process.env.GITHUB_SERVER_URL ?? "https://github.com"}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`;
  let head: Manifest;
  try {
    head = checkedManifest(readJson(join(download, "manifest.json")));
  } catch (e) {
    const status = { state: "error", description: "The run's list of pictures is out of shape" };
    for (const pr of pulls) await gh.status(repo, pr.head.sha, status, runUrl, CONTEXT);
    throw e;
  }

  let failed = false;
  for (const pr of pulls) {
    try {
      const paths: string[] = [];
      for (let page = 1; page <= 30; page++) {
        const files = (await gh.get(`/repos/${repo}/pulls/${pr.number}/files?per_page=100&page=${page}`)) as {
          filename: string;
          previous_filename?: string;
        }[];
        paths.push(...files.flatMap((f) => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])]));
        if (files.length < 100) break;
      }
      const kit = touchesKit(paths);

      // The run pictured the test merge named in its manifest; failing that, compare from where the pull request started.
      const merge = (await gh.get(`/repos/${repo}/commits/${head.commit}`).catch(() => null)) as {
        parents: { sha: string }[];
      } | null;
      const parent = mergeParent(merge, pr.head.sha);
      const compared = (from: string, to: string) =>
        gh.get(`/repos/${repo}/compare/${encodeURIComponent(from)}...${encodeURIComponent(to)}`) as Promise<{
          status: string;
          merge_base_commit: { sha: string };
        }>;
      const onBase = parent && ["ahead", "identical"].includes((await compared(parent, pr.base.ref)).status);
      const target = parent && onBase ? parent : (await compared(pr.base.ref, pr.head.sha)).merge_base_commit.sha;

      const baseDir = join(out, `base-${target}`);
      if (!existsSync(baseDir)) {
        // After an edit, in seconds: main's run still picturing is not waited for.
        const wait = name === "pull_request_target" ? "0" : "600";
        const args = [join(import.meta.dir, "base.ts"), "--target", target, "--out", baseDir, "--wait", wait];
        if (spawnSync("bun", args, { stdio: "inherit" }).status !== 0) throw new Error("base.ts failed");
      }
      const read = (file: string) => JSON.parse(readFileSync(file, "utf8")) as Manifest;
      const base = existsSync(join(baseDir, "manifest.json")) ? read(join(baseDir, "manifest.json")) : null;
      const seenDir = join(baseDir, "seen");
      const seen = existsSync(seenDir)
        ? readdirSync(seenDir)
            .map((d) => join(seenDir, d, "manifest.json"))
            .filter(existsSync)
            .map(read)
        : [];

      const diff = compare(head, base, parseIntent(pr.body), kit, undefined, seen);
      const status = statusOf(diff.state, storyCount(diff.changed), storyCount(diff.unlisted));
      await gh.status(repo, pr.head.sha, status, runUrl, CONTEXT);
      const statuses = (await gh.get(`/repos/${repo}/commits/${pr.head.sha}/statuses?per_page=100`)) as (Status & {
        context: string;
      })[];
      const theirs = statuses.find((s) => s.context === "Pictures") ?? null;
      writeFileSync(join(out, `diff-${pr.number}.json`), `${JSON.stringify(diff, null, 2)}\n`);
      say(
        [
          `# Pull request #${pr.number}, Catalog run ${runId}`,
          "",
          `${CONTEXT}: ${status.description} (${status.state}). ${agreement(status, theirs)}`,
          "",
          summary(diff, head, incomparable(head, base), { base, seen }).replace(
            /^## Pictures/,
            "## Pictures (from main)",
          ),
        ].join("\n"),
      );
    } catch (e) {
      failed = true;
      say(`#${pr.number}: not reported: ${(e as Error).message}`);
    }
  }
  if (failed) process.exitCode = 1;
}
