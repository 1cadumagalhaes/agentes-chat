import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Manifest } from "./capture";
import type { Diff } from "./compare";
import { fakeFetch } from "./fake-fetch";
import {
  BOT,
  hashesToSend,
  MARKER,
  OLD_CONTEXT,
  type PullRequest,
  parseComment,
  report,
  reportPull,
  statusOf,
} from "./report";

const dir = mkdtempSync(join(tmpdir(), "catalog-report-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const manifest: Manifest = {
  version: 1,
  commit: "merge0000",
  environment: { chrome: "HeadlessChrome/140", os: "linux-x64", fonts: "f" },
  modes: [{ id: "light-1280", theme: "light", width: 1280, scale: 1, locale: "en" }],
  stories: [
    {
      id: "kit-button--primary",
      title: "Kit/Actions/Button",
      name: "Primary",
      file: "./Button.stories.tsx",
      tags: [],
      shots: { "light-1280": { hash: "aa", width: 1, height: 1 }, "dark-1280": { hash: "bb", width: 1, height: 1 } },
    },
    {
      id: "kit-chip--new",
      title: "Kit/Chip",
      name: "New",
      file: "./Chip.stories.tsx",
      tags: [],
      shots: { "light-1280": { hash: "cc", width: 1, height: 1 }, "dark-1280": { unstable: true } },
    },
  ],
};
const diff: Diff = {
  base_commit: "main1111",
  changed: [{ story: "kit-button--primary", mode: "light-1280", before: "a0", after: "aa" }],
  added: [{ story: "kit-chip--new", mode: "light-1280", after: "cc" }],
  removed: [],
  unstable: [{ story: "kit-chip--new", mode: "dark-1280" }],
  errors: [],
  listed: null,
  unlisted: [{ story: "kit-button--primary", mode: "light-1280" }],
  state: "needs_person",
};

const pull = (body: string | null, headRepo = "acme/app"): PullRequest => ({
  number: 7,
  state: "open",
  title: "Rounder buttons",
  body,
  html_url: "https://github.com/acme/app/pull/7",
  draft: false,
  user: { login: "walter" },
  head: { sha: "head2222abc", repo: { full_name: headRepo } },
  base: { ref: "main", repo: { full_name: "acme/app" } },
});
const RUN = "https://github.com/acme/app/actions/runs/9";

const pictures = join(dir, "pictures");
mkdirSync(pictures, { recursive: true });
for (const h of ["aa", "bb", "cc"]) writeFileSync(join(pictures, `${h}.png`), `png ${h}`);
const input = { manifest, diff, pictures: [pictures], coverage: null, catalog: null };
const SITE = { PICTURES_URL: "https://pictures.example.com/", PICTURES_TOKEN: "test-token-not-real" };
const GH = { GITHUB_TOKEN: "fake-github-token", GITHUB_REPOSITORY: "acme/app" };

describe("statuses, worded as the table says", () => {
  test.each([
    ["none", 0, 0, "success", "No picture changed"],
    ["listed", 4, 0, "success", "4 changed, all listed by the author"],
    ["unlisted", 5, 2, "success", "2 changed that the author did not list"],
    ["needs_person", 12, 0, "success", "12 changed in the kit"],
    ["waiting", 12, 0, "pending", "12 changed. Waiting for a person."],
    ["accepted", 12, 0, "success", "12 changed. Accepted by a maintainer."],
    ["sent_back", 12, 0, "failure", "12 changed. Sent back with a note."],
    ["accepted", null, 0, "success", "Accepted by a maintainer."],
    ["not_compared", 0, 0, "error", "Not compared with main: it has no pictures for this commit"],
  ] as const)("%s", (state, changed, unlisted, want, description) => {
    expect(statusOf(state, changed, unlisted, "it has no pictures for this commit")).toEqual({
      state: want,
      description,
    });
  });
});

describe("report", () => {
  test("nothing configured: one line, no call", async () => {
    const { fetch, calls } = fakeFetch({});
    const lines: string[] = [];
    await report({ ...input, part: "blobs" }, {}, fetch, (l) => lines.push(l));
    await report({ ...input, diff: null }, {}, fetch, (l) => lines.push(l));
    expect(calls).toEqual([]);
    expect(lines).toHaveLength(2);
  });

  test("a pull request's run is not reported here, only its pictures", async () => {
    const { fetch, calls } = fakeFetch({});
    await expect(report(input, SITE, fetch, () => {})).rejects.toThrow("from-main.ts");
    await expect(report({ ...input, part: "run" }, SITE, fetch, () => {})).rejects.toThrow("from-main.ts");
    expect(calls).toEqual([]);
  });
});

describe("a pull request's run, from main's code", () => {
  const github = (comments: { id: number; body: string; user?: { login: string } }[] = []) => ({
    "GET /repos/acme/app/issues/7/comments": () => comments.map((c) => ({ user: { login: BOT }, ...c })),
    "POST /repos/acme/app/statuses/head2222abc": () => ({}),
    "POST /repos/acme/app/issues/7/comments": () => ({}),
    "PATCH /repos/acme/app/issues/comments/\\d+": () => ({}),
  });
  const statuses = (calls: { url: string; body: unknown }[]) =>
    calls.filter((c) => c.url.includes("/statuses/")).map((c) => c.body);
  const run = { manifest, diff, kit: true };

  test("with the service: the run with no picture, its state on the earlier status name only when not opted in", async () => {
    const { fetch, calls } = fakeFetch({
      "POST /api/ci/runs": () => ({ state: "waiting", url: "https://pictures.example.com/pr/7", waiting: true }),
      ...github(),
    });
    const lines: string[] = [];
    const status = await reportPull(
      { ...run, pr: pull("Rounder.") },
      { ...SITE, ...GH },
      fetch,
      (l) => lines.push(l),
      RUN,
    );
    expect(calls.filter((c) => new URL(c.url).host === "pictures.example.com").map((c) => c.url)).toEqual([
      "https://pictures.example.com/api/ci/runs",
    ]);
    expect(calls[0]?.body).toEqual({
      repo: "acme/app",
      pr: {
        number: 7,
        title: "Rounder buttons",
        author: "walter",
        url: "https://github.com/acme/app/pull/7",
        draft: false,
      },
      commit: "head2222abc",
      kit: true,
      manifest,
      diff,
    });
    expect(status).toEqual({ state: "pending", description: "1 changed. Waiting for a person." });
    expect(statuses(calls)).toEqual([
      {
        context: OLD_CONTEXT,
        state: "pending",
        description: "1 changed. Waiting for a person.",
        target_url: "https://pictures.example.com/pr/7",
      },
    ]);
    expect(calls.some((c) => c.url.includes("/comments"))).toBe(false);
    expect(lines.at(-1)).toContain("didn't opt in");
  });

  test("opted in by a Pictures line: both statuses with the same words, and one comment, with no picture in it", async () => {
    const { fetch, calls } = fakeFetch(github([{ id: 1, body: "Looks good" }]));
    await reportPull({ ...run, pr: pull("Pictures: none") }, GH, fetch, () => {}, RUN);
    const words = { state: "success", description: "1 changed in the kit", target_url: RUN };
    expect(statuses(calls)).toEqual([
      { context: OLD_CONTEXT, ...words },
      { context: "Pictures", ...words },
    ]);
    const posted = calls.find((c) => c.method === "POST" && c.url.endsWith("/comments"))?.body as { body: string };
    expect(posted.body).toStartWith(MARKER);
    expect(posted.body).toContain("**Pictures:** 1 changed in the kit");
    expect(posted.body).toContain("- `Kit/Actions/Button/Primary`");
    expect(posted.body).toContain("- `Kit/Chip/New (dark-1280)`");
    expect(posted.body).not.toMatch(/<img|\.png|!\[/);
  });

  test("names from the run are code in the comment: no line, link, image, mention or hidden text of their own", async () => {
    const forged = {
      ...manifest,
      stories: manifest.stories.map((s, i) =>
        i
          ? s
          : {
              ...s,
              title: "Kit/<br><b>Pictures:</b> Accepted by a maintainer. <!--",
              name: "[Sign in](https://phish.example) @org/team ![x](https://tracker.example/p.png) `x`",
            },
      ),
    };
    const { fetch, calls } = fakeFetch(github());
    await reportPull({ ...run, manifest: forged, pr: pull("Pictures: none") }, GH, fetch, () => {}, RUN);
    const posted = calls.find((c) => c.method === "POST" && c.url.endsWith("/comments"))?.body as { body: string };
    expect(posted.body).toContain(
      "\n- `Kit/<br><b>Pictures:</b> Accepted by a maintainer. <!--/[Sign in](https://phish.example) @org/team ![x](https://tracker.example/p.png) 'x'`\n",
    );
    const outsideCode = posted.body.replace(/`[^`\n]*`/g, "");
    expect(outsideCode).not.toMatch(/<br>|<b>|\]\(|@org|<!--$/m);
  });

  test("the comment names the Catalog run it speaks for", async () => {
    const { fetch, calls } = fakeFetch(github());
    const catalog = { id: 41, url: "https://github.com/acme/app/actions/runs/41" };
    await reportPull({ ...run, run: catalog, pr: pull("Pictures: none") }, GH, fetch, () => {}, RUN);
    const posted = calls.find((c) => c.method === "POST" && c.url.endsWith("/comments"))?.body as { body: string };
    expect(posted.body).toEndWith(
      "For commit head222, from [Catalog run 41](https://github.com/acme/app/actions/runs/41).",
    );
  });

  test("a comment with the marker by anyone but the bot is neither edited nor read", async () => {
    const forged = `${MARKER}\n<!-- pictures-data {"commit":"head2222abc","url":"https://phish.example"} -->`;
    const { fetch, calls } = fakeFetch(github([{ id: 5, body: forged, user: { login: "mallory" } }]));
    await reportPull({ ...run, pr: pull("Pictures: none") }, GH, fetch, () => {}, RUN);
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/issues/7/comments"))).toBe(true);
  });

  test("not compared: never sent to the service, an error on both statuses, and a comment that says so", async () => {
    const none: Diff = {
      ...diff,
      base_commit: null,
      changed: [],
      unlisted: [],
      state: "not_compared",
      not_compared: "it has no pictures for this commit",
    };
    const { fetch, calls } = fakeFetch({ "POST /api/ci/runs": () => ({}), ...github() });
    await reportPull({ ...run, diff: none, pr: pull("Pictures: none") }, { ...SITE, ...GH }, fetch, () => {}, RUN);
    expect(calls.some((c) => c.url.endsWith("/api/ci/runs"))).toBe(false);
    const words = { state: "error", description: "Not compared with main: it has no pictures for this commit" };
    expect(statuses(calls)).toEqual([
      { context: OLD_CONTEXT, ...words, target_url: RUN },
      { context: "Pictures", ...words, target_url: RUN },
    ]);
    const posted = calls.find((c) => c.method === "POST" && c.url.endsWith("/comments"))?.body as { body: string };
    expect(posted.body).toContain("**Pictures:** Not compared with main: it has no pictures for this commit");
    expect(posted.body).not.toContain("No picture changed");
  });

  test("the comment is edited in place, and the page linked, when the service is set", async () => {
    const { fetch, calls } = fakeFetch({
      "POST /api/ci/runs": () => ({ state: "accepted", url: "https://pictures.example.com/pr/7", waiting: false }),
      ...github([{ id: 42, body: `${MARKER}\nold` }]),
    });
    await reportPull({ ...run, pr: pull(null) }, { ...SITE, ...GH, PICTURES_COMMENTS: "on" }, fetch, () => {}, RUN);
    expect(statuses(calls).at(-1)).toEqual({
      context: "Pictures",
      state: "success",
      description: "1 changed. Accepted by a maintainer.",
      target_url: "https://pictures.example.com/pr/7",
    });
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/comments"))).toBe(false);
    const patched = calls.find((c) => c.method === "PATCH")?.body as { body: string };
    expect(patched.body).toContain("[See the pictures](https://pictures.example.com/pr/7)");
    expect(parseComment(patched.body).data).toEqual({
      commit: "head2222abc",
      changed: 1,
      unlisted: 1,
      url: "https://pictures.example.com/pr/7",
      fork: false,
    });
  });

  test("nothing changed: both statuses, and no new comment", async () => {
    const none = { ...diff, changed: [], added: [], unlisted: [], state: "none" as const };
    const { fetch, calls } = fakeFetch(github());
    await reportPull({ ...run, diff: none, pr: pull("Pictures: none") }, GH, fetch, () => {}, RUN);
    expect(statuses(calls).map((s) => (s as { description: string }).description)).toEqual([
      "No picture changed",
      "No picture changed",
    ]);
    expect(calls.some((c) => c.method !== "GET" && c.url.includes("/comments"))).toBe(false);
  });

  test("a fork: never sent to the service, names only, and its status and comment written all the same", async () => {
    const { fetch, calls } = fakeFetch(github());
    await reportPull({ ...run, pr: pull("Pictures: none", "joao/app") }, { ...SITE, ...GH }, fetch, () => {}, RUN);
    expect(calls.some((c) => new URL(c.url).host === "pictures.example.com")).toBe(false);
    expect(statuses(calls)).toHaveLength(2);
    const posted = calls.find((c) => c.method === "POST" && c.url.endsWith("/comments"))?.body as { body: string };
    expect(posted.body).toContain("Pictures are not available for pull requests from forks");
    expect(posted.body).not.toContain("See the pictures");
    expect(parseComment(posted.body).data).toMatchObject({ url: null, fork: true });
  });

  test("a service that fails writes no status", async () => {
    const { fetch, calls } = fakeFetch({
      "POST /api/ci/runs": () => new Response("down", { status: 502 }),
      ...github(),
    });
    await expect(
      reportPull({ ...run, pr: pull("Pictures: none") }, { ...SITE, ...GH }, fetch, () => {}, RUN),
    ).rejects.toThrow("502");
    expect(statuses(calls)).toEqual([]);
  });
});

describe("report, main and the pictures", () => {
  test("main: every picture, the manifest with the coverage, and the catalog", async () => {
    const { fetch, calls } = fakeFetch({
      "POST /api/ci/blobs/missing": () => ({ missing: ["bb"] }),
      "PUT /api/ci/blobs/bb": () => new Response("", { status: 201 }),
      "POST /api/ci/main": () => ({}),
      "PUT /api/ci/catalog/merge0000": () => new Response("", { status: 201 }),
    });
    const lines: string[] = [];
    const catalog = new Uint8Array([31, 139]);
    await report({ ...input, diff: null, coverage: { kit: 1 }, catalog }, SITE, fetch, (l) => lines.push(l));
    expect(calls[0]?.body).toEqual({ hashes: ["aa", "bb", "cc"] });
    expect(calls.find((c) => c.url.endsWith("/api/ci/main"))?.body).toEqual({
      commit: "merge0000",
      manifest,
      coverage: { kit: 1 },
    });
    expect(calls.every((c) => c.url.startsWith("https://pictures.example.com/api/ci/"))).toBe(true);
    expect(lines).toEqual(["Pictures: main at merge00 sent, 1 new pictures and the catalog."]);
  });

  test("in two halves: the pictures (and main's catalog) alone, then the run with no picture", async () => {
    const { fetch, calls } = fakeFetch({
      "POST /api/ci/blobs/missing": (b) => ({ missing: (b as { hashes: string[] }).hashes }),
      "PUT /api/ci/blobs/\\w+": () => new Response("", { status: 201 }),
      "PUT /api/ci/catalog/merge0000": () => new Response("", { status: 201 }),
      "POST /api/ci/main": () => ({}),
    });
    const lines: string[] = [];
    const log = (l: string) => lines.push(l);
    const catalog = new Uint8Array([31, 139]);

    await report({ ...input, part: "blobs" }, SITE, fetch, log);
    await report({ ...input, diff: null, catalog, part: "blobs" }, SITE, fetch, log);
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      "POST /api/ci/blobs/missing",
      "PUT /api/ci/blobs/aa",
      "PUT /api/ci/blobs/cc",
      "POST /api/ci/blobs/missing",
      "PUT /api/ci/blobs/aa",
      "PUT /api/ci/blobs/bb",
      "PUT /api/ci/blobs/cc",
      "PUT /api/ci/catalog/merge0000",
    ]);
    expect(lines).toEqual([
      "Pictures: 2 new pictures sent, 1 not found here.",
      "Pictures: 3 new pictures sent and the catalog.",
    ]);

    calls.length = 0;
    lines.length = 0;
    await report({ ...input, diff: null, coverage: { kit: 1 }, part: "run" }, SITE, fetch, log);
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual(["POST /api/ci/main"]);
    expect(lines).toEqual(["Pictures: main at merge00 sent."]);
  });

  test("a service that fails fails the report", async () => {
    const { fetch } = fakeFetch({ "POST /api/ci/blobs/missing": () => new Response("down", { status: 502 }) });
    await expect(report({ ...input, diff: null }, SITE, fetch, () => {})).rejects.toThrow("502");
  });

  test("what a pull request sends: changed with its before, and added; main sends all", () => {
    expect(hashesToSend(manifest, diff)).toEqual(["a0", "aa", "cc"]);
    expect(hashesToSend(manifest, null)).toEqual(["aa", "bb", "cc"]);
  });
});
