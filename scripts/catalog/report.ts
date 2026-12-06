/**
 * Reports a run's pictures to the private review service when PICTURES_URL and PICTURES_TOKEN are set: the pictures it
 * lacks, and main's run. A pull request's run is reported by `from-main.ts` with `reportPull`, from main's code: to the
 * service, and to GitHub as the commit status `Pictures` and one comment, edited in place, when the author opted in (a
 * `Pictures:` line in the description) or PICTURES_COMMENTS is `on`. Text only on GitHub: no picture ever goes there.
 *
 *   bun scripts/catalog/report.ts --manifest <file> [--diff <file> --part blobs] [--pictures <dir>]...
 *     [--coverage <file>] [--catalog <built catalog .tar.gz>] [--part blobs|run]
 *
 * With `--diff --part blobs` it sends a pull request's changed and added pictures; without `--diff`, main's run with
 * every picture and the coverage. `--part` does one half where main's run is reported from several jobs: `blobs` sends
 * the pictures the service lacks (and the catalog, when given) and nothing else; `run` all the rest, no picture.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { Manifest } from "./capture";
import { type Diff, details, HINT, storyCount } from "./compare";
import { parseIntent } from "./intent";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
type Env = Record<string, string | undefined>;

export type ServerState = "none" | "listed" | "unlisted" | "waiting" | "accepted" | "sent_back";
export type PullRequest = {
  number: number;
  state: string;
  title: string;
  body: string | null;
  html_url: string;
  draft?: boolean;
  user: { login: string };
  head: { sha: string; repo: { full_name: string } | null };
  base: { ref: string; repo: { full_name: string } };
};

export const MARKER = "<!-- pictures -->";
/** Who writes the comment: every workflow here posts with its own GITHUB_TOKEN. */
export const BOT = "github-actions[bot]";
const DETAILS = "<!-- pictures-details -->";
/** What a later decision needs to rewrite the comment's first lines: the counts and the page. */
export type CommentData = { commit: string; changed: number; unlisted: number; url: string | null; fork: boolean };

/**
 * The commit status for a state, worded as people read it in the pull request's checks. `why` says why a run was not
 * compared.
 */
export function statusOf(
  state: Diff["state"] | ServerState,
  changed: number | null,
  unlisted = 0,
  why = "",
): { state: "success" | "pending" | "failure" | "error"; description: string } {
  const n = changed === null ? "" : `${changed} changed. `;
  switch (state) {
    case "none":
      return { state: "success", description: "No picture changed" };
    case "listed":
      return { state: "success", description: `${changed} changed, all listed by the author` };
    case "unlisted":
      // Advisory: an unlisted change doesn't fail anything yet.
      return { state: "success", description: `${unlisted} changed that the author did not list` };
    case "needs_person":
      return { state: "success", description: `${changed} changed in the kit` };
    case "not_compared":
      return { state: "error", description: `Not compared with main: ${why}` };
    case "waiting":
      return { state: "pending", description: `${n}Waiting for a person.` };
    case "accepted":
      return { state: "success", description: `${n}Accepted by a maintainer.` };
    case "sent_back":
      return { state: "failure", description: `${n}Sent back with a note.` };
  }
}

/** The comment's first lines: what the status says, the page, and a sent-back note. */
export function commentHead(data: CommentData, description: string, note?: string) {
  return [
    MARKER,
    `<!-- pictures-data ${JSON.stringify(data)} -->`,
    `**Pictures:** ${description}`,
    ...(note ? ["", `Note: ${note}`] : []),
    ...(data.fork
      ? ["", "Pictures are not available for pull requests from forks: names only."]
      : data.url
        ? ["", `[See the pictures](${data.url})`]
        : []),
    DETAILS,
  ].join("\n");
}

/**
 * A listed name as inline code: titles, modes and errors come from the pull request's run, and as Markdown they could
 * write a line, a link, an image or a mention under the bot's name. No list item but "- and N more" lacks a slash.
 */
const asCode = (line: string) =>
  line.startsWith("- ") && !/^- and \d+ more$/.test(line) ? `- \`${line.slice(2).replaceAll("`", "'")}\`` : line;

/** `run` is the Catalog run whose pictures the comment speaks for, with its page. */
export function comment(
  diff: Diff,
  manifest: Manifest,
  data: CommentData,
  description: string,
  run?: { id: number; url: string },
) {
  return [
    commentHead(data, description),
    ...details(diff, manifest).map(asCode),
    ...(diff.changed.length && !diff.listed ? ["", HINT] : []),
    "",
    `For commit ${data.commit.slice(0, 7)}${run ? `, from [Catalog run ${run.id}](${run.url})` : ""}.`,
  ].join("\n");
}

/** The data `commentHead` wrote, and the details after it. */
export function parseComment(body: string) {
  const data = /<!-- pictures-data (\{.*\}) -->/.exec(body)?.[1];
  const at = body.indexOf(DETAILS);
  return {
    data: data ? (JSON.parse(data) as CommentData) : null,
    rest: at < 0 ? "" : body.slice(at + DETAILS.length),
  };
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call(fetch: Fetch, url: string, init: RequestInit) {
  const r = await fetch(url, init);
  if (!r.ok)
    throw new HttpError(r.status, `${init.method ?? "GET"} ${url}: ${r.status} ${(await r.text()).slice(0, 300)}`);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}

export function github(fetch: Fetch, env: Env) {
  const api = env.GITHUB_API_URL ?? "https://api.github.com";
  const headers = {
    authorization: `Bearer ${env.GITHUB_TOKEN}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "content-type": "application/json",
  };
  const req = (method: string, path: string, body?: unknown) =>
    call(fetch, `${api}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  /** The bot's comment: anyone can post the marker, and a comment of theirs must never be edited or believed. */
  const findComment = async (repo: string, pr: number) => {
    for (let page = 1; ; page++) {
      const list = (await req("GET", `/repos/${repo}/issues/${pr}/comments?per_page=100&page=${page}`)) as {
        id: number;
        body: string;
        user: { login: string } | null;
      }[];
      const found = list.find((c) => c.user?.login === BOT && c.body.includes(MARKER));
      if (found || list.length < 100) return found ?? null;
    }
  };
  return {
    get: (path: string) => req("GET", path),
    pull: (repo: string, pr: number) => req("GET", `/repos/${repo}/pulls/${pr}`) as Promise<PullRequest>,
    status: (
      repo: string,
      sha: string,
      s: { state: string; description: string },
      url: string | null,
      context = "Pictures",
    ) =>
      req("POST", `/repos/${repo}/statuses/${sha}`, {
        context,
        state: s.state,
        description: s.description,
        ...(url ? { target_url: url } : {}),
      }),
    findComment,
    /** Edits the comment, or writes it when `create`. */
    putComment: async (repo: string, pr: number, body: string, create: boolean) => {
      const found = await findComment(repo, pr);
      if (found) return req("PATCH", `/repos/${repo}/issues/comments/${found.id}`, { body });
      if (create) return req("POST", `/repos/${repo}/issues/${pr}/comments`, { body });
      return null;
    },
  };
}

export function site(fetch: Fetch, env: Env) {
  const base = (env.PICTURES_URL ?? "").replace(/\/+$/, "");
  const headers = { authorization: `Bearer ${env.PICTURES_TOKEN}` };
  const json = (method: string, path: string, body?: unknown) =>
    call(fetch, `${base}${path}`, {
      method,
      headers: { ...headers, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const bytes = (path: string, body: Uint8Array, type: string) =>
    call(fetch, `${base}${path}`, {
      method: "PUT",
      headers: { ...headers, "content-type": type },
      body: body as BodyInit,
    });
  return { json, bytes };
}

/** Whether the pull request asked for its status and comment. */
export const optedIn = (env: Env, body: string | null) => env.PICTURES_COMMENTS === "on" || parseIntent(body) !== null;

/**
 * The status main's code first wrote beside the pull request's own `Pictures`. Some still read it, so it keeps being
 * written with the same words as `Pictures` until they read `Pictures`.
 */
export const OLD_CONTEXT = "Pictures (from main)";

/** The statuses a pull request's result is written to: always the earlier name, and `Pictures` when the author opted in. */
export const contexts = (env: Env, body: string | null) => [OLD_CONTEXT, ...(optedIn(env, body) ? ["Pictures"] : [])];

const isFork = (pr: PullRequest) => pr.head.repo?.full_name !== pr.base.repo.full_name;

/** The hashes the service should hold: on a pull request what changed and was added, with its before; on main all. */
export function hashesToSend(manifest: Manifest, diff: Diff | null) {
  if (diff)
    return [...new Set([...diff.changed.flatMap((c) => [c.before, c.after]), ...diff.added.map((a) => a.after)])];
  return [
    ...new Set(manifest.stories.flatMap((s) => Object.values(s.shots).flatMap((x) => ("hash" in x ? [x.hash] : [])))),
  ];
}

async function sendBlobs(service: ReturnType<typeof site>, hashes: string[], dirs: string[]) {
  const { missing } = (await service.json("POST", "/api/ci/blobs/missing", { hashes })) as { missing: string[] };
  let sent = 0;
  const absent: string[] = [];
  const queue = [...missing];
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let hash = queue.shift(); hash; hash = queue.shift()) {
        const file = dirs.map((d) => join(d, `${hash}.png`)).find((f) => existsSync(f));
        if (!file) {
          absent.push(hash);
          continue;
        }
        await service.bytes(`/api/ci/blobs/${hash}`, readFileSync(file), "image/png");
        sent++;
      }
    }),
  );
  return { sent, absent: absent.length };
}

export type ReportInput = {
  manifest: Manifest;
  diff: Diff | null;
  pictures: string[];
  coverage: unknown;
  catalog: Uint8Array | null;
  /** One half of the report; both when absent. */
  part?: "blobs" | "run";
};

export async function report(input: ReportInput, env: Env, fetch: Fetch, log: (line: string) => void) {
  const hasSite = !!(env.PICTURES_URL && env.PICTURES_TOKEN);
  const service = hasSite ? site(fetch, env) : null;

  if (input.part === "blobs") {
    if (!service) return log("Pictures: PICTURES_URL is not set, so the pictures stay in CI.");
    const blobs = await sendBlobs(service, hashesToSend(input.manifest, input.diff), input.pictures);
    if (input.catalog)
      await service.bytes(`/api/ci/catalog/${input.manifest.commit}`, input.catalog, "application/gzip");
    return log(
      `Pictures: ${blobs.sent} new pictures sent${input.catalog ? " and the catalog" : ""}${blobs.absent ? `, ${blobs.absent} not found here` : ""}.`,
    );
  }
  if (input.diff) throw new Error("A pull request's run is reported by from-main.ts: here only --part blobs");
  if (!service) return log("Pictures: PICTURES_URL is not set, so main's pictures stay in CI.");
  const blobs =
    input.part === "run" ? null : await sendBlobs(service, hashesToSend(input.manifest, null), input.pictures);
  await service.json("POST", "/api/ci/main", {
    commit: input.manifest.commit,
    manifest: input.manifest,
    coverage: input.coverage,
  });
  if (input.catalog) await service.bytes(`/api/ci/catalog/${input.manifest.commit}`, input.catalog, "application/gzip");
  log(
    `Pictures: main at ${input.manifest.commit.slice(0, 7)} sent${blobs ? `, ${blobs.sent} new pictures` : ""}${input.catalog ? " and the catalog" : ""}${blobs?.absent ? `, ${blobs.absent} not found here` : ""}.`,
  );
}

/** `run` is the Catalog run reported, named in the comment. */
export type PullInput = {
  pr: PullRequest;
  manifest: Manifest;
  diff: Diff;
  kit: boolean;
  run?: { id: number; url: string };
};

/**
 * A pull request's run, worked out by main's code: posted to the review service when it is configured (not a fork's,
 * whose run sent no picture), whose state then words the status; then the statuses (`contexts`) on the pull request's
 * head and, when the author opted in, the comment. `link` is where a status points when the service gives no page.
 * Returns the status.
 */
export async function reportPull(
  { pr, manifest, diff, kit, run }: PullInput,
  env: Env,
  fetch: Fetch,
  log: (line: string) => void,
  link: string | null,
) {
  const repo = pr.base.repo.full_name;
  const fork = isFork(pr);
  let state: Diff["state"] | ServerState = diff.state;
  let url: string | null = null;
  // A run that compared nothing is not one to review.
  if (env.PICTURES_URL && env.PICTURES_TOKEN && !fork && diff.state !== "not_compared") {
    const answer = (await site(fetch, env).json("POST", "/api/ci/runs", {
      repo,
      pr: { number: pr.number, title: pr.title, author: pr.user.login, url: pr.html_url, draft: !!pr.draft },
      commit: pr.head.sha,
      kit,
      manifest,
      diff,
    })) as { state: ServerState; url: string; waiting: boolean };
    state = answer.state;
    url = answer.url;
    log(`Pictures: ${state}, ${url}`);
  }

  const changed = storyCount(diff.changed);
  const unlisted = storyCount(diff.unlisted);
  const status = statusOf(state, changed, unlisted, diff.not_compared);
  const gh = github(fetch, env);
  for (const context of contexts(env, pr.body)) await gh.status(repo, pr.head.sha, status, url ?? link, context);
  if (!optedIn(env, pr.body)) {
    log(`Pictures: "${status.description}" (${status.state}) as ${OLD_CONTEXT} only: the author didn't opt in.`);
    return status;
  }
  const data: CommentData = { commit: pr.head.sha, changed, unlisted, url, fork };
  await gh.putComment(repo, pr.number, comment(diff, manifest, data, status.description, run), state !== "none");
  log(`Pictures: "${status.description}" (${status.state}) on ${pr.head.sha.slice(0, 7)}, and the comment.`);
  return status;
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      manifest: { type: "string" },
      diff: { type: "string" },
      pictures: { type: "string", multiple: true },
      coverage: { type: "string" },
      catalog: { type: "string" },
      part: { type: "string" },
    },
  });
  if (values.part !== undefined && values.part !== "blobs" && values.part !== "run") {
    throw new Error(`--part ${values.part}: write blobs or run`);
  }
  if (!values.manifest) {
    throw new Error(
      "Usage: report.ts --manifest <file> [--diff <file> --part blobs] [--pictures <dir>]... [--coverage <file>] [--catalog <tar.gz>] [--part blobs|run]",
    );
  }
  const json = (file?: string) => (file ? JSON.parse(readFileSync(file, "utf8")) : null);
  await report(
    {
      manifest: json(values.manifest),
      diff: json(values.diff),
      pictures: values.pictures ?? [],
      coverage: json(values.coverage),
      catalog: values.catalog ? readFileSync(values.catalog) : null,
      part: values.part,
    },
    process.env,
    fetch,
    console.log,
  );
}
