/**
 * A pull request's pictures result, worked out by main's code: run by `.github/workflows/catalog-report.yml`, which
 * GitHub only ever runs from the default branch, so a pull request can't change what it says. Everything that comes
 * from the pull request is data: the `picture-manifest` its Catalog run uploaded (only `manifest.json`, read from the
 * zip without extracting it, checked for size and shape and built again), its description and its changed files (read
 * through the API). Main's pictures come from base.ts, the comparison from compare.ts. The run's own `diff.json` and
 * `summary.md` are not read.
 *
 *   bun scripts/catalog/from-main.ts --out <dir> [--cache <dir>] [--dry-run]
 *
 * After a Catalog run (`workflow_run`) it reports that run, unless a newer run of the commit finished first; after an
 * edit of a pull request's description or base (`pull_request_target`) it reports the last finished Catalog run of the
 * pull request's head commit, with no new pictures. When GitHub did not give main's pictures, or they were taken in
 * another environment, the status says the run was not compared with main, and is no success. It reports the run with
 * `reportPull` (report.ts): to the review site when PICTURES_URL and PICTURES_TOKEN are set, then the commit statuses
 * and the comment, and writes the job summary. `--cache` is base.ts's: main's lists kept from earlier runs. `--dry-run`
 * reads all it would read and prints what it would write instead, and never calls the review site. Needs
 * GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, GITHUB_TOKEN and GITHUB_REPOSITORY (and `gh` and `unzip`).
 */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { Manifest, Shot } from "./capture";
import { compare, incomparable, summary } from "./compare";
import { parseIntent } from "./intent";
import { contexts, github, type PullRequest, reportPull } from "./report";

/** The only workflow whose runs are reported: `workflow_run` matches workflows by name, which any pull request can take. */
export const CATALOG = ".github/workflows/catalog.yml";

export type Get = (path: string) => Promise<unknown>;
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
export type CatalogRun = {
  id: number;
  run_attempt: number;
  conclusion: string | null;
  event: string;
  path: string;
  head_sha: string;
  head_branch: string;
  head_repository: { full_name: string; owner: { login: string } } | null;
};

/**
 * The open pull requests a run of catalog.yml pictured: their head is the run's commit, from the run's repository, into
 * this one's default branch (`main`), which is what Catalog compares with. Found by branch, because for a fork's run
 * GitHub lists no pull request on the run.
 */
export const pullsOfRun = (run: CatalogRun, pulls: PullRequest[], repo: string, main: string) =>
  run.path !== CATALOG || !run.head_repository
    ? []
    : pulls.filter(
        (p) =>
          p.state === "open" &&
          p.head.sha === run.head_sha &&
          p.head.repo?.full_name === run.head_repository?.full_name &&
          p.base.repo.full_name === repo &&
          p.base.ref === main,
      );

/** The runs an edit may recompute from, newest first: catalog.yml's, of this pull request's head and repository. */
export const runsForEdit = (runs: CatalogRun[], pr: PullRequest) =>
  runs.filter(
    (r) =>
      r.path === CATALOG &&
      r.head_sha === pr.head.sha &&
      !!pr.head.repo &&
      r.head_repository?.full_name === pr.head.repo.full_name,
  );

/**
 * A finished run of the same commit newer than `run` (a higher id, or the same run re-run since), not cancelled: the
 * one the result speaks for. An older run, or an older attempt re-run late, must not overwrite its result.
 */
export const newerRun = (runs: CatalogRun[], run: CatalogRun) =>
  runs.find(
    (r) =>
      r.path === CATALOG &&
      r.head_sha === run.head_sha &&
      r.head_repository?.full_name === run.head_repository?.full_name &&
      r.conclusion !== "cancelled" &&
      (r.id > run.id || (r.id === run.id && r.run_attempt > run.run_attempt)),
  );

/** Whether a pull request touches the shared components, from its changed paths (a rename's old path included). */
export const touchesKit = (paths: string[]) => paths.some((p) => /^packages\/(ui\/src|tokens)\//.test(p));

/**
 * The kit flag from the pull request's changed files, a rename's old path included. The API lists at most 3,000
 * files: a pull request with more counts as touching the kit, so that a person looks.
 */
export async function kitOf(get: Get, repo: string, pr: number) {
  const paths: string[] = [];
  for (let page = 1; page <= 30; page++) {
    const files = (await get(`/repos/${repo}/pulls/${pr}/files?per_page=100&page=${page}`)) as {
      filename: string;
      previous_filename?: string;
    }[];
    paths.push(...files.flatMap((f) => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])]));
    if (files.length < 100) return touchesKit(paths);
  }
  return true;
}

/**
 * The commit the run's pictures sit on, when the manifest's commit is GitHub's test merge of this head (its second
 * parent) into another commit (its first parent): what main's pictures are compared with. Null for anything else.
 */
export function mergeParent(commit: { parents: { sha: string }[] } | null, head: string) {
  const [first, second, ...more] = commit?.parents ?? [];
  return first && second?.sha === head && !more.length ? first.sha : null;
}

/**
 * The commit main's pictures are taken from: the test merge's first parent when it is on the base branch, else the
 * merge base of the base branch and the head.
 */
export async function targetOf(get: Get, repo: string, commit: string, pr: PullRequest) {
  const merge = (await get(`/repos/${repo}/commits/${commit}`).catch(() => null)) as {
    parents: { sha: string }[];
  } | null;
  const parent = mergeParent(merge, pr.head.sha);
  const compared = (from: string, to: string) =>
    get(`/repos/${repo}/compare/${encodeURIComponent(from)}...${encodeURIComponent(to)}`) as Promise<{
      status: string;
      merge_base_commit: { sha: string };
    }>;
  // `ahead` or `identical`: the base branch is at or past the parent, so the parent is on it.
  if (parent && ["ahead", "identical"].includes((await compared(parent, pr.base.ref)).status)) return parent;
  return (await compared(pr.base.ref, pr.head.sha)).merge_base_commit.sha;
}

/** A fetch for `--dry-run`: it reads, and prints every other call as what it would have sent, answering `{}`. */
export const dryFetch =
  (fetch: Fetch, log: (line: string) => void): Fetch =>
  async (url, init) => {
    const method = init?.method ?? "GET";
    if (method === "GET") return fetch(url, init);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    log(`Would ${method} ${new URL(url).pathname}`);
    log(typeof body?.body === "string" ? body.body : JSON.stringify(body));
    return new Response("{}", { status: 200 });
  };

/**
 * What an event asks to report: the Catalog run, its `picture-manifest` artifact and the open pull requests whose head
 * it pictured, or why there is nothing to report. After a run of catalog.yml, that run, unless a newer run of the same
 * commit has finished; after an edit of the description or the base, the newest finished run of the pull request's
 * head that still has its artifact.
 */
export async function whatToReport(
  name: string | undefined,
  event: {
    repository: { default_branch: string };
    workflow_run?: CatalogRun;
    pull_request?: { number: number };
  },
  get: Get,
  pull: (repo: string, number: number) => Promise<PullRequest>,
  repo: string,
): Promise<{ pulls: PullRequest[]; run: number; artifact: number } | string> {
  const main = event.repository.default_branch;
  const manifestOf = async (id: number) => {
    const { artifacts } = (await get(`/repos/${repo}/actions/runs/${id}/artifacts?name=picture-manifest`)) as {
      artifacts: { id: number; expired: boolean }[];
    };
    // A re-run uploads it again: the newest is the run's last attempt.
    return artifacts.filter((a) => !a.expired).sort((a, b) => b.id - a.id)[0]?.id;
  };
  const finished = async (sha: string) =>
    (
      (await get(
        `/repos/${repo}/actions/workflows/catalog.yml/runs?head_sha=${sha}&event=pull_request&status=completed&per_page=20`,
      )) as { workflow_runs: CatalogRun[] }
    ).workflow_runs;
  if (name === "workflow_run" && event.workflow_run) {
    const run = event.workflow_run;
    if (run.event !== "pull_request" || run.path !== CATALOG || !run.head_repository) {
      return `Run ${run.id} is not a run of ${CATALOG} for a pull request: nothing to report.`;
    }
    const head = encodeURIComponent(`${run.head_repository.owner.login}:${run.head_branch}`);
    const pulls = pullsOfRun(
      run,
      (await get(`/repos/${repo}/pulls?state=open&head=${head}&per_page=100`)) as PullRequest[],
      repo,
      main,
    );
    if (!pulls.length) return `No open pull request into ${main} has this run's commit as its head: nothing to report.`;
    for (const newer of (await finished(run.head_sha)).filter((r) => newerRun([r], run))) {
      // A newer run with no list of pictures (one that failed before comparing) speaks for nothing.
      if (newer.id === run.id || (await manifestOf(newer.id)) !== undefined)
        return `Catalog run ${newer.id} (attempt ${newer.run_attempt}) of this commit finished after run ${run.id} (attempt ${run.run_attempt}): the result is that run's, so nothing is reported.`;
    }
    const artifact = await manifestOf(run.id);
    if (artifact === undefined)
      return "This Catalog run has no pictures' list (it failed before comparing): nothing to report.";
    return { pulls, run: run.id, artifact };
  }
  if (name === "pull_request_target" && event.pull_request) {
    const { number } = event.pull_request;
    // Read again, and redone whatever the edit was: the event's copy may be older than another edit or a push since,
    // and a waiting edit is dropped when a newer one queues, so the last to run speaks for the description as it is.
    const pr = await pull(repo, number);
    if (pr.state !== "open" || pr.base.ref !== main) return `#${number}: closed, or not into ${main}. Nothing to redo.`;
    for (const r of runsForEdit(await finished(pr.head.sha), pr)) {
      const artifact = await manifestOf(r.id);
      if (artifact !== undefined) return { pulls: [pr], run: r.id, artifact };
    }
    return "No finished Catalog run of this commit still has its pictures' list: nothing to report.";
  }
  throw new Error(`from-main.ts runs on workflow_run or pull_request_target, not ${name}`);
}

/**
 * The status when main's pictures could not be fetched, from base.ts's last line: never a pass, and within the 140
 * characters a status holds.
 */
export function notCompared(line: string) {
  const why = line.replace(/^Could not [^:]*: /, "").replace(/\.$/, "") || "main's pictures could not be fetched";
  const description = `Not compared with main: ${why}`;
  return { state: "error", description: description.length > 140 ? `${description.slice(0, 139)}…` : description };
}

/** The largest `manifest.json` read: a run of every story is about 1.2 MB. */
export const MAX_BYTES = 32 * 1024 * 1024;

/**
 * The artifact's `manifest.json`, read as JSON from its zip: `unzip -p` streams that one entry and extracts nothing to
 * disk, and is stopped past `max` bytes. Throws when the zip has no such entry or it is larger.
 */
export function readManifest(zip: string, max = MAX_BYTES): unknown {
  const entry = spawnSync("unzip", ["-p", zip, "manifest.json"], { maxBuffer: max });
  if (entry.error || entry.status !== 0) {
    throw new Error(`The run's manifest: manifest.json is not in the zip, or is more than ${max} bytes`);
  }
  return JSON.parse(entry.stdout.toString("utf8"));
}

const fail = (what: string, want: string): never => {
  throw new Error(`The run's manifest: ${what} is not ${want}`);
};
const object = (v: unknown, what: string) =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : fail(what, "an object");
const list = (v: unknown, what: string, max: number) =>
  Array.isArray(v) && v.length <= max ? v : fail(what, `a list of at most ${max}`);
/**
 * A text of at most `max` characters with no control character: these are printed in the job summary and the log, where
 * a line break would let a title write a line of its own. An error may have lines (only its first is printed).
 */
const text = (v: unknown, what: string, max = 500, lines = false) =>
  typeof v === "string" && v.length <= max && !/\p{Cc}/u.test(lines ? v.replace(/[\n\t]/g, "") : v)
    ? v
    : fail(what, `a text of at most ${max} characters and no control character`);
const matching = (v: unknown, what: string, pattern: RegExp) =>
  typeof v === "string" && pattern.test(v) ? v : fail(what, `${pattern}`);
const size = (v: unknown, what: string) =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 100_000 ? (v as number) : fail(what, "a size");

function shot(v: unknown, what: string): Shot {
  const o = object(v, what);
  if (o.unstable === true) return { unstable: true, ...(o.flat === true ? { flat: true as const } : {}) };
  if ("error" in o) return { error: text(o.error, `${what}.error`, 5000, true) };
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
  const { values } = parseArgs({
    options: { out: { type: "string" }, cache: { type: "string" }, "dry-run": { type: "boolean" } },
  });
  const { GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: path, GITHUB_REPOSITORY: repo } = process.env;
  if (!values.out || !path || !repo || !process.env.GITHUB_TOKEN) {
    throw new Error(
      "Usage: from-main.ts --out <dir> [--dry-run], with GITHUB_EVENT_PATH, GITHUB_REPOSITORY and GITHUB_TOKEN set",
    );
  }
  // Nothing printed below is a workflow command, whatever a pull request wrote in its manifest.
  console.log(`::stop-commands::${randomUUID()}`);
  const out = values.out;
  mkdirSync(out, { recursive: true });
  const event = JSON.parse(readFileSync(path, "utf8"));
  const say = (line: string) => {
    console.log(line);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
  };
  const dry = !!values["dry-run"];
  const send = dry ? dryFetch(fetch, console.log) : fetch;
  const env = dry ? { ...process.env, PICTURES_URL: undefined } : process.env;
  const gh = github(send, env);
  const found = await whatToReport(name, event, gh.get, gh.pull, repo);
  if (typeof found === "string") {
    say(found);
    process.exit(0);
  }
  const { pulls, run: runId, artifact } = found;

  // The zip is the pull request's to write: it is kept whole only up to the limit, and never extracted.
  const zip = join(out, `run-${runId}.zip`);
  const got = spawnSync("gh", ["api", `/repos/${repo}/actions/artifacts/${artifact}/zip`], { maxBuffer: MAX_BYTES });
  if (got.error || got.status !== 0) {
    throw new Error(
      `Catalog run ${runId}'s pictures' list could not be downloaded: ${got.error?.message ?? got.stderr}`,
    );
  }
  writeFileSync(zip, got.stdout);
  const server = process.env.GITHUB_SERVER_URL ?? "https://github.com";
  const runUrl = `${server}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`;
  let head: Manifest;
  try {
    head = checkedManifest(readManifest(zip));
  } catch (e) {
    const status = { state: "error", description: "The run's list of pictures is out of shape" };
    for (const pr of pulls) {
      for (const context of contexts(env, pr.body)) await gh.status(repo, pr.head.sha, status, runUrl, context);
    }
    throw e;
  }

  let failed = false;
  for (const pr of pulls) {
    try {
      const kit = await kitOf(gh.get, repo, pr.number);
      const target = await targetOf(gh.get, repo, head.commit, pr);
      const baseDir = join(out, `base-${target}`);
      if (!existsSync(baseDir)) {
        // Main's run still picturing is not waited for: the Catalog run already waited for it, and an edit waiting
        // behind this job must come in seconds.
        const args = [join(import.meta.dir, "base.ts"), "--target", target, "--out", baseDir, "--wait", "0"];
        if (values.cache) args.push("--cache", values.cache);
        const got = spawnSync("bun", args, { stdio: ["inherit", "pipe", "inherit"], encoding: "utf8" });
        process.stdout.write(got.stdout ?? "");
        if (got.status !== 0) {
          rmSync(baseDir, { recursive: true, force: true });
          const line = (got.stdout ?? "").trim().split("\n").at(-1) ?? "";
          // Said before the statuses are posted: when GitHub's limit is the cause, those posts usually fail too.
          say(`#${pr.number}: ${line || "base.ts failed"}`);
          const why = notCompared(line);
          for (const context of contexts(env, pr.body)) await gh.status(repo, pr.head.sha, why, runUrl, context);
          throw new Error(why.description);
        }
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
      const mainRuns = existsSync(join(baseDir, "runs.txt"))
        ? readFileSync(join(baseDir, "runs.txt"), "utf8").trim()
        : "none";

      const diff = compare(head, base, parseIntent(pr.body), kit, undefined, seen, true);
      writeFileSync(join(out, `diff-${pr.number}.json`), `${JSON.stringify(diff, null, 2)}\n`);
      const lines: string[] = [];
      const run = { id: runId, url: `${server}/${repo}/actions/runs/${runId}` };
      // Its lines go in this pull request's part of the job summary, below, and only there.
      const quiet = { ...env, GITHUB_STEP_SUMMARY: undefined };
      const names = contexts(env, pr.body);
      await reportPull({ pr, manifest: head, diff, kit, run, names }, quiet, send, (l) => lines.push(l), runUrl);
      say(
        [
          `# Pull request #${pr.number}, Catalog run ${runId}${dry ? " (a dry run: nothing was written)" : ""}`,
          "",
          ...lines,
          "",
          `Main's pictures: commit \`${target.slice(0, 7)}\`, main's runs ${mainRuns} (the first is compared with, the others are looks main drew before).`,
          "",
          summary(diff, head, incomparable(head, base), { base, seen }),
        ].join("\n"),
      );
    } catch (e) {
      failed = true;
      say(`#${pr.number}: not reported: ${(e as Error).message}`);
    }
  }
  if (failed) process.exitCode = 1;
}
