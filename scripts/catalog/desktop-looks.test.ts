import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { desktopCovers, desktopLooks, desktopPlaces, desktopRules, UNSEEN } from "./desktop-looks";

const roots: string[] = [];
function tree(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "catalog-desktop-looks-"));
  roots.push(root);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, "apps/web/src", file)), { recursive: true });
    writeFileSync(join(root, "apps/web/src", file), text);
  }
  return root;
}
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const LIB = `export const inDesktopApp = () => Boolean((window as any).__agentesDesktop);
export function desktopPlatform() {
  if (!inDesktopApp()) return null;
  return (window as any).__agentesDesktop.platform;
}
const invoke = () => (inDesktopApp() ? 1 : 0);
export const thisMac = { status: () => invoke() };
`;

test("the places that ask, through the hooks and helpers that pass it on", () => {
  const root = tree({
    "lib/desktop.ts": LIB,
    "hooks/useHere.ts": `import { inDesktopApp } from "@/lib/desktop";
export function useHere() {
  return inDesktopApp();
}`,
    "components/Bar.tsx": `import { useHere } from "@/hooks/useHere";
const local = () => useHere();
export function Bar() {
  return local() ? <header /> : null;
}
export function Plain() {
  return <Bar />;
}
export const Memo = memo(function Memo() {
  return desktopPlatform() === "mac";
});`,
    "components/Calm.tsx": `const local = () => false;
export function Calm() {
  return local();
}`,
    "components/Uses.tsx": `export function Uses() {
  return thisMac.status() && x.inDesktopApp();
}`,
    "main.tsx": `const api = make();
const platform = desktopPlatform();
if (platform) start();
function later() {}`,
    "components/Bar.test.tsx": `test(() => inDesktopApp());`,
  });
  expect(desktopPlaces(root)).toEqual(["components/Bar.tsx#Bar", "components/Bar.tsx#Memo", "main.tsx"]);
});

test("the stylesheet's rules that draw, with their media condition and no quotes", () => {
  const root = tree({
    "lib/desktop.ts": LIB,
    "desktop.css": `/* the bar { } */
:root { --titlebar-h: 48px; }
html[data-desktop="mac"] .bar,
html[data-desktop="linux"] .bar { padding: 0; }
@media (min-width: 761px) {
  html[data-desktop] .bar { border-bottom: 0; }
}
html[data-desktop] button { cursor: default; -webkit-user-select: none; }
html[data-desktop] .shell { cursor: default; height: 100vh; }`,
  });
  expect(desktopRules(root)).toEqual([
    "css/:root",
    "css/html[data-desktop=mac] .bar, html[data-desktop=linux] .bar",
    "css/(min-width: 761px) html[data-desktop] .bar",
    "css/html[data-desktop] .shell",
  ]);
});

test("what a picture can't show is kept apart", () => {
  const root = tree({
    "lib/desktop.ts": LIB,
    "main.tsx": "if (inDesktopApp()) go();",
    "desktop.css": ".a { top: 0; }",
  });
  expect(desktopLooks(root)).toEqual({ seen: ["css/.a"], unseen: ["main.tsx"] });
  expect(desktopLooks(tree({}))).toEqual({ seen: [], unseen: [] });
});

test("a story's desktop names, brackets in them included", () => {
  expect(
    desktopCovers(
      `covers: { route: "/x", desktop: ["main.tsx", 'css/html[data-desktop] .a', "css/(max-width: 760px) b"] }`,
    ),
  ).toEqual(["main.tsx", "css/html[data-desktop] .a", "css/(max-width: 760px) b"]);
  expect(desktopCovers(`covers: { files: ["a.tsx"] }`)).toEqual([]);
});

test("every name the unseen list gives is one the web app still has", () => {
  const { unseen } = desktopLooks(join(import.meta.dir, "../.."));
  expect(Object.keys(UNSEEN).filter((name) => !unseen.includes(name))).toEqual([]);
});
