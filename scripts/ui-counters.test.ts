import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { added, count, type Hit, type Tree } from "./ui-counters";

const where = (tree: Tree) =>
  Object.fromEntries(Object.entries(count(tree)).map(([id, hits]) => [id, hits.map((h) => `${h.file}:${h.line}`)]));

test("kit-boundary: each selector naming an .ac-* class in app CSS, comments and at-rule preludes left out", () => {
  const css = [
    ".page .ac-btn:hover { color: var(--ink); }",
    "/* .ac-card in prose */",
    ".a,",
    "  .ac-row { margin: 0; }",
    "@media (max-width: 640px) { .ac-chip { gap: 0; } }",
    ".mine { color: red; }",
  ].join("\n");
  const hits = where(new Map([["apps/desktop/src/shell.css", css]]));
  expect(hits["kit-boundary"]).toEqual([
    "apps/desktop/src/shell.css:1",
    "apps/desktop/src/shell.css:4",
    "apps/desktop/src/shell.css:5",
  ]);
  expect(where(new Map([["packages/ui/src/styles/button.css", css]]))["kit-boundary"]).toEqual([]);
});

test("raw-elements: a raw button, input or textarea and a clickable div, span, li or tr in app TSX", () => {
  const tsx = [
    "<Button onClick={go}>ok</Button>",
    "<button type='button'>x</button>",
    '<input value="a" />',
    "<textarea />",
    "<div onClick={() => go(a > b)}>",
    "<div className='row'>",
    "<li",
    "  onClick={pick}>",
  ].join("\n");
  expect(where(new Map([["apps/web/src/pages/Page.tsx", tsx]]))["raw-elements"]).toEqual(
    [2, 3, 4, 5, 7].map((n) => `apps/web/src/pages/Page.tsx:${n}`),
  );
});

test("type-raw: font-size and the font shorthand in px or rem, in app CSS and the kit's sheets but not tokens.css", () => {
  const css = [
    ".a { font-size: 13px; }",
    ".b { font: 600 0.8rem/1.2 var(--font); }",
    ".c { font-size: var(--text-sm); }",
    ".d { font-weight: 600; line-height: 20px; }",
  ].join("\n");
  const tree = new Map([
    ["apps/web/src/a.css", css],
    ["packages/ui/src/styles/chip.css", css],
    ["packages/ui/src/styles/tokens.css", css],
  ]);
  expect(where(tree)["type-raw"]).toEqual([
    "apps/web/src/a.css:1",
    "apps/web/src/a.css:2",
    "packages/ui/src/styles/chip.css:1",
    "packages/ui/src/styles/chip.css:2",
  ]);
});

test("breakpoints: a width query off 640/760/1199 (or 641/761/1200), both bounds of a range, em and rem always off", () => {
  const css = [
    "@media (max-width: 640px) { .a { gap: 0; } }",
    "@media (min-width: 761px) and (max-width: 1199px) { .a { gap: 0; } }",
    "@media (max-width: 900px) { .a { gap: 0; } }",
    "@media (641px <= width < 900px) { .a { gap: 0; } }",
    "@media (max-width: 40em) { .a { gap: 0; } }",
    "@media (min-height: 500px) { .a { gap: 0; } }",
  ].join("\n");
  expect(where(new Map([["apps/web/src/a.css", css]])).breakpoints).toEqual([
    "apps/web/src/a.css:3",
    "apps/web/src/a.css:4",
    "apps/web/src/a.css:5",
  ]);
});

test("added: a hit that moved to another file or only changed line is not new; a copy is", () => {
  const hit = (file: string, line: number, text: string): Hit => ({ file, line, text });
  const base = [hit("a.css", 1, ".x .ac-btn {"), hit("a.css", 9, ".y .ac-row {")];
  expect(added(base, [hit("a.css", 3, ".x .ac-btn {"), hit("b.css", 1, ".y .ac-row {")])).toEqual([]);
  expect(added(base, [...base, hit("b.css", 2, ".x .ac-btn {")])).toEqual([hit("b.css", 2, ".x .ac-btn {")]);
});

/* End to end: the script against a temporary repository with a base commit and a head. */
const repo = mkdtempSync(join(tmpdir(), "ui-counters-"));
afterAll(() => rmSync(repo, { recursive: true, force: true }));
const sh = (...args: string[]) =>
  Bun.spawnSync(
    ["git", "-c", "user.name=Ada", "-c", "user.email=ada@example.com", "-c", "commit.gpgsign=false", ...args],
    {
      cwd: repo,
    },
  );
const put = (files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
};
const commit = (files: Record<string, string>) => {
  put(files);
  sh("add", "-A");
  sh("commit", "-q", "--no-verify", "-m", "step");
};
const run = () => {
  const r = Bun.spawnSync(["bun", join(import.meta.dir, "ui-counters.ts"), "--base", "HEAD~1"], { cwd: repo });
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};

const BASE = {
  "apps/web/src/page.css": ".page { color: var(--ink); }\n.page .ac-chip { color: var(--ink); }\n",
  "apps/web/src/Page.tsx": "export const Page = () => <div>hi</div>;\n",
  "apps/desktop/src/shell.css": ".shell { gap: var(--space-2); }\n",
  "packages/ui/src/styles/tokens.css": ":root { --text-sm: 13px; }\n",
};

const REST = ".page h2 { font-size: 15px; }\n@media (max-width: 900px) { .page { gap: 0; } }\n";

test("a head that adds one of each fails, naming each counter and its new line", () => {
  sh("init", "-q");
  commit(BASE);
  commit({
    "apps/web/src/page.css": `${BASE["apps/web/src/page.css"]}.page .ac-btn { margin: 0 }\n${REST}`,
    "apps/web/src/Page.tsx": "export const Page = () => <button onClick={go}>hi</button>;\n",
  });
  const { code, out } = run();
  expect(code).toBe(1);
  expect(out).toContain("kit-boundary: 1 → 2 (1 more)");
  expect(out).toContain("This pull request adds 1 app style that restyles a shared component (.ac-*).");
  expect(out).toContain("apps/web/src/page.css:3  .page .ac-btn { margin: 0 }");
  expect(out).toContain("This pull request adds 1 raw control");
  expect(out).toContain("apps/web/src/Page.tsx:1  export const Page = () => <button onClick={go}>hi</button>;");
  expect(out).toContain("This pull request adds 1 font size in raw px or rem.");
  expect(out).toContain("apps/web/src/page.css:4  .page h2 { font-size: 15px; }");
  expect(out).toContain("This pull request adds 1 width query off the documented breakpoints.");
  expect(out).toContain("apps/web/src/page.css:5  @media (max-width: 900px) { .page { gap: 0; } }");
  expect(out).not.toContain(".ac-chip");
});

test("a head that moves a hit to another file passes", () => {
  commit({
    "apps/web/src/page.css": `${BASE["apps/web/src/page.css"]}${REST}`,
    "apps/desktop/src/shell.css": `${BASE["apps/desktop/src/shell.css"]}.page .ac-btn { margin: 0 }\n`,
  });
  const { code, out } = run();
  expect(code).toBe(0);
  expect(out).toContain("kit-boundary: 2 → 2 (same)");
});

test("a head that removes a hit passes and prints the drop", () => {
  commit({ "apps/desktop/src/shell.css": BASE["apps/desktop/src/shell.css"] });
  const { code, out } = run();
  expect(code).toBe(0);
  expect(out).toContain("kit-boundary: 2 → 1 (1 fewer)");
  expect(out).not.toContain("This pull request adds");
});
