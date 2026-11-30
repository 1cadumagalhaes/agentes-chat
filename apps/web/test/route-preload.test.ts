import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { FIRST_PAGES, pageFiles, preloadRoutes, ROUTE_FILES, routeFiles } from "../vite-route-preload";

const INDEX = readFileSync(join(import.meta.dir, "../index.html"), "utf8");

const chunk = (fileName: string, facadeModuleId: string | null, imports: string[] = [], css: string[] = []) => ({
  type: "chunk",
  fileName,
  facadeModuleId,
  imports,
  viteMetadata: { importedCss: new Set(css) },
});
const split = (route: string) => `/srv/app/apps/web${route}?tsr-split=component`;

/** A build: the entry's two files, the workspace's and a channel's page chunks sharing one, each with a stylesheet. */
const BUNDLE = {
  a: chunk("assets/main-a.js", "/srv/app/apps/web/index.html", ["assets/vendor-b.js"]),
  b: chunk("assets/vendor-b.js", null),
  c: chunk(
    "assets/shell-c.js",
    split(FIRST_PAGES.workspace?.route ?? ""),
    ["assets/vendor-b.js", "assets/shared-d.js"],
    ["assets/shell-c.css"],
  ),
  d: chunk("assets/shared-d.js", null),
  e: chunk("assets/channel-e.js", split(FIRST_PAGES.channel?.route ?? ""), ["assets/shared-d.js", "assets/chat-f.js"]),
  f: chunk("assets/chat-f.js", null, [], ["assets/chat-f.css"]),
  g: { type: "asset", fileName: "assets/main-g.css" },
};
const HTML = `<head><script type="module" crossorigin src="/assets/main-a.js"></script>
<link rel="modulepreload" crossorigin href="/assets/vendor-b.js"><link rel="stylesheet" href="/assets/main-g.css">
<link rel="icon" href="/favicon.ico"></head>`;

/** index.html's inline scripts run at `path`, with the build's map in place: the files they preload, by kind. */
function preloadedAt(path: string, map: string) {
  const doc = new DOMParser().parseFromString(INDEX.replace(ROUTE_FILES, map), "text/html");
  const globals = {
    window: {},
    document: doc,
    location: { href: `https://app.agentes.chat${path}`, pathname: path, reload: () => {} },
    navigator: { languages: ["en"], language: "en" },
    localStorage: { getItem: () => null },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
  };
  for (const script of doc.querySelectorAll("script:not([src])"))
    new Function(...Object.keys(globals), script.textContent ?? "")(...Object.values(globals));
  return [...doc.querySelectorAll("link[rel=modulepreload], link[rel=preload]")].map(
    (l) =>
      `${l.getAttribute("rel")} ${l.getAttribute("as")} ${l.getAttribute("crossorigin") ?? "-"} ${l.getAttribute("href")}`,
  );
}

describe("the first page's code loads with the app", () => {
  test("each page lists what the router will ask for and the page doesn't load already, every file once", () => {
    const map = routeFiles(BUNDLE, "/", pageFiles(HTML, "/"));
    const filesOf = (page: string) => (map.pages[page] ?? []).map((i) => map.files[i]);
    expect(filesOf("workspace")).toEqual(["/assets/shell-c.js", "/assets/shared-d.js", "/assets/shell-c.css"]);
    expect(filesOf("channel")).toEqual([
      "/assets/channel-e.js",
      "/assets/shared-d.js",
      "/assets/chat-f.js",
      "/assets/chat-f.css",
    ]);
    expect(map.files).toHaveLength(new Set(map.files).size);
    // A page the build has no chunk for is left out, not listed empty.
    expect(map.pages.home).toBeUndefined();
  });

  test("index.html preloads the workspace and the conversation its address names, as the app's own preloads do", () => {
    const plugin = preloadRoutes();
    (plugin.configResolved as unknown as (config: { base: string }) => void)({ base: "/" });
    const hook = plugin.transformIndexHtml as unknown as {
      handler: (html: string, ctx: { bundle: typeof BUNDLE }) => string;
    };
    const filled = hook.handler(`${HTML}<script>const map = ${ROUTE_FILES};</script>`, { bundle: BUNDLE });
    const map = /const map = (\{.*\});/.exec(filled)?.[1] ?? "";
    expect(JSON.parse(map).files).toContain("/assets/channel-e.js");

    expect(preloadedAt("/org/o1/c/c1", map)).toEqual([
      "modulepreload script  /assets/shell-c.js",
      "modulepreload script  /assets/shared-d.js",
      "preload style  /assets/shell-c.css",
      "modulepreload script  /assets/channel-e.js",
      "modulepreload script  /assets/chat-f.js",
      "preload style  /assets/chat-f.css",
    ]);
    expect(preloadedAt("/org/o1/home", map)).toEqual([
      "modulepreload script  /assets/shell-c.js",
      "modulepreload script  /assets/shared-d.js",
      "preload style  /assets/shell-c.css",
    ]);
    expect(preloadedAt("/login", map)).toEqual([]);
  });

  test("every first page names a route file the app has (a renamed one would quietly preload nothing)", () => {
    for (const { route } of Object.values(FIRST_PAGES))
      expect(existsSync(join(import.meta.dir, "..", route))).toBe(true);
  });

  test("in development there is no map: nothing is preloaded", () => {
    expect(INDEX).toContain(ROUTE_FILES);
    expect(preloadedAt("/org/o1/c/c1", "{}")).toEqual([]);
  });
});
