import type { Plugin } from "vite";

/** Where index.html's inline script takes the first pages' files: empty in development, where it preloads nothing. */
export const ROUTE_FILES = "/* ROUTE_FILES */ {}";

/**
 * The pages a window most often opens on, each by the route file whose page code the router plugin splits out
 * (`?tsr-split=component`) and the addresses that open it. The workspace's shell is under every page of a workspace.
 */
export const FIRST_PAGES: Record<string, { route: string; path: RegExp }> = {
  workspace: { route: "/src/routes/org.$orgId.tsx", path: /^\/org\/[^/]+/ },
  channel: { route: "/src/routes/org.$orgId.c.$channelId.tsx", path: /^\/org\/[^/]+\/c\/[^/]+/ },
  agentDm: { route: "/src/routes/org.$orgId.dm.agent.$agentId.tsx", path: /^\/org\/[^/]+\/dm\/agent\/[^/]+/ },
  personDm: { route: "/src/routes/org.$orgId.dm.person.$userId.tsx", path: /^\/org\/[^/]+\/dm\/person\/[^/]+/ },
  home: { route: "/src/routes/org.$orgId.home.tsx", path: /^\/org\/[^/]+\/home\/?$/ },
};

/** What the build tells about one output chunk (Rolldown's, with Vite's metadata). */
interface Chunk {
  type: "chunk";
  fileName: string;
  facadeModuleId: string | null;
  imports: string[];
  viteMetadata?: { importedCss: Set<string> };
}

/** index.html's map: every file once, and each page's files by their place in that list. */
export interface RouteFiles {
  files: string[];
  pages: Record<string, number[]>;
  paths: Record<string, string>;
}

/** The files a built page already loads: its scripts, module preloads and stylesheets, as bundle file names. */
export function pageFiles(html: string, base: string): Set<string> {
  const files = new Set<string>();
  for (const [, url = ""] of html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g))
    if (url.startsWith(base)) files.add(url.slice(base.length));
  return files;
}

/**
 * Each first page's files beyond what the page loads anyway (`loaded`): its page chunk, the chunks that chunk imports
 * (the router asks for them together once the page's route matches) and their stylesheets.
 */
export function routeFiles(bundle: Record<string, { type: string }>, base: string, loaded: Set<string>): RouteFiles {
  const chunks = new Map<string, Chunk>();
  for (const out of Object.values(bundle)) if (out.type === "chunk") chunks.set((out as Chunk).fileName, out as Chunk);
  const closure = (file: string, into: Set<string>) => {
    if (into.has(file)) return;
    into.add(file);
    for (const dep of chunks.get(file)?.imports ?? []) closure(dep, into);
  };
  const id = (chunk: Chunk) => chunk.facadeModuleId?.replaceAll("\\", "/") ?? "";
  const files: string[] = [];
  const index = new Map<string, number>();
  const at = (file: string) => {
    let i = index.get(file);
    if (i === undefined) {
      i = files.push(base + file) - 1;
      index.set(file, i);
    }
    return i;
  };
  const pages: Record<string, number[]> = {};
  const paths: Record<string, string> = {};
  for (const [page, { route, path }] of Object.entries(FIRST_PAGES)) {
    const chunk = [...chunks.values()].find((c) => id(c).endsWith(`${route}?tsr-split=component`));
    if (!chunk) continue;
    const own = new Set<string>();
    closure(chunk.fileName, own);
    const css = new Set<string>();
    for (const file of own) for (const sheet of chunks.get(file)?.viteMetadata?.importedCss ?? []) css.add(sheet);
    pages[page] = [...own, ...css].filter((f) => !loaded.has(f)).map(at);
    paths[page] = path.source;
  }
  return { files, pages, paths };
}

/**
 * The first page's own code loads with the app instead of after it: the router asks for a page's chunks only once
 * the app has run, its session checked; index.html's inline script asks for them as the page loads, by its address.
 */
export function preloadRoutes(): Plugin {
  let base = "/";
  return {
    name: "agentes:preload-routes",
    apply: "build",
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        if (!html.includes(ROUTE_FILES) || !ctx.bundle) return html;
        return html.replace(ROUTE_FILES, JSON.stringify(routeFiles(ctx.bundle, base, pageFiles(html, base))));
      },
    },
  };
}
