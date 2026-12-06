import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agreement,
  type CatalogRun,
  checkedManifest,
  mergeParent,
  type Pull,
  pullsOfRun,
  readJson,
  touchesKit,
} from "./from-main";

const dir = mkdtempSync(join(tmpdir(), "catalog-from-main-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const HEAD = "a".repeat(40);
const run: CatalogRun = {
  id: 1,
  event: "pull_request",
  head_sha: HEAD,
  head_branch: "feat/rounder",
  head_repository: { full_name: "walter/app", owner: { login: "walter" } },
};
const pull = (number: number, over: Partial<Pull> = {}): Pull => ({
  number,
  state: "open",
  body: null,
  head: { sha: HEAD, repo: { full_name: "walter/app" } },
  base: { ref: "main", repo: { full_name: "acme/app" } },
  ...over,
});

describe("which pull requests a run belongs to", () => {
  test("open, same head commit, from the run's repository, into this one", () => {
    const pulls = [
      pull(1),
      pull(2, { state: "closed" }),
      pull(3, { head: { sha: "b".repeat(40), repo: { full_name: "walter/app" } } }),
      pull(4, { head: { sha: HEAD, repo: { full_name: "joao/app" } } }),
      pull(5, { base: { ref: "main", repo: { full_name: "other/app" } } }),
      pull(6, { head: { sha: HEAD, repo: null } }),
      pull(7),
    ];
    expect(pullsOfRun(run, pulls, "acme/app").map((p) => p.number)).toEqual([1, 7]);
  });

  test("a run whose repository is gone belongs to none", () => {
    expect(pullsOfRun({ ...run, head_repository: null }, [pull(1)], "acme/app")).toEqual([]);
  });
});

describe("the kit flag", () => {
  test.each([
    [["apps/web/src/App.tsx"], false],
    [["packages/ui/stories/Button.stories.tsx", "packages/ui/package.json"], false],
    [["apps/web/a.ts", "packages/ui/src/Button.tsx"], true],
    [["packages/tokens/colors.json"], true],
    [["xpackages/ui/src/a.ts"], false],
    [[], false],
  ])("%p", (paths, want) => {
    expect(touchesKit(paths)).toBe(want);
  });
});

describe("the commit main's pictures are compared with", () => {
  const parents = (...shas: string[]) => ({ parents: shas.map((sha) => ({ sha })) });
  test("the first parent of the test merge of this head", () => {
    expect(mergeParent(parents("m".repeat(40), HEAD), HEAD)).toBe("m".repeat(40));
  });
  test.each([
    ["no commit", null],
    ["not a merge", parents(HEAD)],
    ["a merge of another head", parents("m".repeat(40), "b".repeat(40))],
    ["three parents", parents("m".repeat(40), HEAD, "c".repeat(40))],
  ])("none for %s", (_, commit) => {
    expect(mergeParent(commit, HEAD)).toBeNull();
  });
});

describe("agreement with the status the pull request's run wrote", () => {
  const mine = { state: "success", description: "2 changed that the author did not list" };
  test("agrees", () => {
    expect(agreement(mine, { ...mine })).toBe('Agrees with the status "Pictures".');
  });
  test("disagrees, and prints both", () => {
    const said = agreement(mine, { state: "success", description: "No picture changed" });
    expect(said).toContain('"No picture changed" (success)');
    expect(said).toContain('"2 changed that the author did not list" (success)');
  });
  test("no status to compare with", () => {
    expect(agreement(mine, null)).toContain("not on this commit");
  });
});

const hash = "f".repeat(64);
const good = {
  version: 1,
  commit: "c".repeat(40),
  environment: { chrome: "Chrome/158", os: "linux-x64", fonts: "f1" },
  modes: [{ id: "light-1280", theme: "light", width: 1280, scale: 1, locale: "en" }],
  stories: [
    {
      id: "kit-button--primary",
      title: "Kit/Actions/Button",
      name: "Primary",
      file: "./Button.stories.tsx",
      tags: ["long-text"],
      shots: {
        "light-1280": { hash, width: 10, height: 20 },
        "dark-1280": { hash, width: 10, height: 20, flat: true },
        "light-390": { unstable: true },
        "dark-390": { error: "Boom" },
      },
    },
  ],
};

describe("the manifest's shape", () => {
  test("a good one reads back as it is", () => {
    expect(checkedManifest(structuredClone(good))).toEqual(good as never);
  });

  test("fields compare.ts does not know are dropped", () => {
    const m = structuredClone(good) as Record<string, unknown> & typeof good;
    m.extra = "x";
    (m.stories[0] as Record<string, unknown>).run = "rm -rf /";
    (m.stories[0]?.shots["light-1280"] as Record<string, unknown>).note = "x";
    expect(checkedManifest(m)).toEqual(good as never);
  });

  const [story] = good.stories;
  const withStory = (over: Record<string, unknown>) => ({ ...good, stories: [{ ...story, ...over }] });
  const withShot = (over: Record<string, unknown>) =>
    withStory({ shots: { "light-1280": { hash, width: 10, height: 20, ...over } } });
  test.each([
    ["not an object", []],
    ["another version", { ...good, version: 2 }],
    ["a commit that is no sha", { ...good, commit: "HEAD" }],
    ["a hash that is no sha-256", withShot({ hash: "aa" })],
    ["a size that is no integer", withShot({ width: 1.5 })],
    ["a theme of its own", { ...good, modes: [{ ...good.modes[0], theme: "sepia" }] }],
    ["a title too long", withStory({ title: "x".repeat(501) })],
    ["tags that are no list", withStory({ tags: "a" })],
    ["too many stories", { ...good, stories: Array(50_001).fill(story) }],
    ["a shot that is nothing", withStory({ shots: { "de-390": 3 } })],
  ])("throws for %s", (_, manifest) => {
    expect(() => checkedManifest(manifest)).toThrow("The run's manifest");
  });
});

describe("reading a file of the artifact", () => {
  test("JSON within the limit", () => {
    const file = join(dir, "small.json");
    writeFileSync(file, '{"a":1}');
    expect(readJson(file)).toEqual({ a: 1 });
  });
  test("refuses a file over the limit", () => {
    const file = join(dir, "big.json");
    writeFileSync(file, `"${"x".repeat(100)}"`);
    expect(() => readJson(file, 50)).toThrow("more than 50");
  });
  test("refuses a link", () => {
    const target = join(dir, "target.json");
    writeFileSync(target, "{}");
    const link = join(dir, "link.json");
    symlinkSync(target, link);
    expect(() => readJson(link)).toThrow("not a plain file");
  });
});
