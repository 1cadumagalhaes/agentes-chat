import type { Config } from "@agenteschat/config";
import type { Database } from "@agenteschat/db";
import { hostLook, normalizeHost } from "@agenteschat/engine";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { MiddlewareHandler } from "hono";
import { serveStatic } from "hono/bun";
import { ownHosts } from "../operator/hosts";
import { isLoopbackHost } from "./native-hosts";

/**
 * The web app's files and the headers every answer carries, shared by the app (`createApp`) and by what a native server
 * answers while it starts (`http/starting.ts`, ADR 0060 §2), so a page loaded during a start is the same page.
 */

export const APP_CSP =
  "frame-ancestors 'none'; base-uri 'self'; frame-src 'self' blob: data: https://challenges.cloudflare.com";

/**
 * Security headers on every response: the app may not be framed (clickjacking of approval, merge and deploy cards),
 * <base> is pinned to our own origin, and HSTS is sent where the instance is served over TLS. `frame-src` keeps a frame
 * on our pages from navigating itself to another site with what it holds: an agent's page has no other way out (ADR
 * 0019), and no policy inside the page can stop that. Frames are our own blobs (pages, PDFs) and the bot check.
 */
export function securityHeaders(publicUrl: string | undefined): MiddlewareHandler {
  const httpsPublicUrl = publicUrl?.startsWith("https:") ?? false;
  return async (c, next) => {
    await next();
    const h = c.res.headers;
    if (!h.has("x-frame-options")) h.set("x-frame-options", "DENY");
    if (!h.has("content-security-policy")) h.set("content-security-policy", APP_CSP);
    // Never on a loopback address: a native server's own window opens it over http there (ADR 0265 §5).
    if (httpsPublicUrl && !h.has("strict-transport-security") && !isLoopbackHost(c.req.header("host"))) {
      h.set("strict-transport-security", "max-age=63072000");
    }
  };
}

/**
 * The built web app (Vite's SPA in `webDir`) on `app`, after its own routes: the files, the SPA for every other page,
 * and 404s for build files and crawler files this build doesn't ship. `services`: with the database, a registered
 * host's pages are marked as its own (ADR 0194); without it (a native server still starting) they never are, which a
 * native server never has anyway.
 */
export function serveWebApp(app: OpenAPIHono, webDir: string, services?: { db?: Database; config?: Config }) {
  // The build writes each script and stylesheet compressed beside it (apps/web/scripts/compress-dist.ts): a server
  // with nothing in front of it sends 1/4 of the bytes. Pages stay plain (their HTML is rewritten for a host).
  const assets = serveStatic({ root: webDir, precompressed: true });
  // Client-side routing: unknown non-API paths render the web app.
  const spa = serveStatic({ root: webDir, path: "index.html" });
  const isApi = (path: string) => path.startsWith("/api/");
  // The runner bundle (ADR 0025): always revalidated, JavaScript, and never the SPA when missing.
  app.get("/runner/*", async (c) => {
    const res = await assets(c, async () => {});
    if (!res) return c.text("Not found", 404);
    res.headers.set("cache-control", "no-cache");
    if (c.req.path.endsWith(".mjs")) res.headers.set("content-type", "text/javascript; charset=utf-8");
    return res;
  });
  // The service worker (browser push, ADR 0071): at the root so it controls the whole app, always
  // revalidated so a new deploy's worker takes over, JavaScript, and never the SPA when missing.
  app.get("/sw.js", async (c) => {
    const res = await assets(c, async () => {});
    if (!res) return c.text("Not found", 404);
    res.headers.set("cache-control", "no-cache");
    res.headers.set("content-type", "text/javascript; charset=utf-8");
    return res;
  });
  // Emails' pictures and font: fetched by mail clients and Gmail's image proxy, so readable without a
  // session and from any origin; never the SPA when missing. A changed picture gets a new name.
  app.get("/email/*", async (c) => {
    const res = await assets(c, async () => {});
    if (!res) return c.text("Not found", 404);
    res.headers.set("cache-control", "public, max-age=31536000, immutable");
    res.headers.set("access-control-allow-origin", "*");
    return res;
  });
  // Hashed build files never change: the browser (and the Mac app's window) opens them from disk.
  // index.html is always revalidated, so a new deploy shows on the next open.
  // No page of the app belongs in a search engine's index, whatever its status: sign-in pages and made-up
  // addresses all answer with the same page. A header, never a robots.txt: a crawler kept out can't read it.
  // On a registered host (ADR 0194) the page says so on its <html> before the app knows the host, so index.html's
  // boot rules hide the product's mark. Every page from WEB_DIR passes here, the SPA fallback included.
  // On a hostname that is neither the server's own nor registered, the app's page is a 404 marked
  // data-unknown-host, and the web shows only its "not set up yet" screen. Only with the operator API on: hosts
  // register only through it, so without it every name a proxy sends is the server's own.
  const db = services?.db;
  const config = services?.config;
  const own = config ? ownHosts(config) : new Set<string>();
  const unknownHost = (host: string | undefined) => {
    const name = normalizeHost(host);
    return Boolean(config?.OPERATOR_API_TOKEN && name && !own.has(name));
  };
  const appPage = (path: string) => !path.endsWith(".html") || path === "/index.html";
  app.use("/*", async (c, next) => {
    await next();
    if (isApi(c.req.path)) return;
    const html = c.res.headers.get("content-type")?.startsWith("text/html");
    if (html && db && c.res.ok && c.req.method === "GET") {
      const host = c.req.header("host");
      const mark = (await hostLook(db, host))
        ? "data-host"
        : appPage(c.req.path) && unknownHost(host)
          ? "data-unknown-host"
          : null;
      if (mark) {
        let page = (await c.res.text()).replace("<html", `<html ${mark}`);
        // The web app manifest (ADR 0249) installs the product's name and icon; a registered host wears its own.
        if (mark === "data-host") page = page.replace(/<link rel="manifest"[^>]*>\s*/, "");
        c.res.headers.delete("content-length");
        // The address may be registered a moment later: nothing keeps this answer.
        if (mark === "data-unknown-host") c.res.headers.set("cache-control", "no-store");
        c.res = new Response(page, {
          status: mark === "data-unknown-host" ? 404 : c.res.status,
          headers: c.res.headers,
        });
      }
    }
    if (html) c.res.headers.set("x-robots-tag", "noindex");
    if (!c.res.ok || c.res.headers.has("cache-control")) return;
    if (html) c.res.headers.set("cache-control", "no-cache");
    else if (c.req.path.startsWith("/assets/"))
      c.res.headers.set("cache-control", "public, max-age=31536000, immutable");
  });
  app.use("/*", (c, next) => (isApi(c.req.path) ? next() : assets(c, next)));
  // A build file that isn't here (asked by a page from before a deploy) is a 404, never index.html: the boot fallback
  // and `vite:preloadError` then load the new version. No CDN keeps the 404.
  app.get("/assets/*", (c) => c.text("Not found", 404, { "cache-control": "no-store" }));
  // Files crawlers and agents ask every site for: one this build doesn't ship is a 404, never index.html with a 200.
  // Exact addresses at the root, never a pattern: an address inside a workspace may end like a file (a wiki page's
  // slug), and the router tests a pattern against the rest of the path, not one segment.
  const crawlerFiles = [
    "/robots.txt",
    "/llms.txt",
    "/llms-full.txt",
    "/ads.txt",
    "/app-ads.txt",
    "/humans.txt",
    "/security.txt",
    "/sitemap.xml",
    "/sitemap_index.xml",
    "/sitemap-index.xml",
  ];
  app.on("GET", crawlerFiles, (c) => c.text("Not found", 404));
  app.get("/*", (c, next) => (isApi(c.req.path) ? next() : spa(c, next)));
}
