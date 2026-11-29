import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Edition } from "@agenteschat/modules";
import { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { isPageRequest } from "./error-page";
import { securityHeaders, serveWebApp } from "./web-app";

/**
 * What a native server answers between listening and being ready (ADR 0060 §2). It listens as soon as its settings
 * are read, so the desktop app's window loads the web app, which paints the conversations saved on this device, while
 * the database opens and migrates. Until the boot is done:
 *
 * - `GET /api/health` answers 503 `{ "status": "starting", "step": … }`: never healthy, so nothing that waits for a
 *   ready server (the desktop app, a script, a proxy's check) counts it as one;
 * - every other address the server answers itself (the API, sign-in, the MCP endpoint, the installers, the app links)
 *   answers 503 `server_starting` with a `Retry-After`, which the apps take as "back in a moment" (`serverStarting` in
 *   packages/client) and never as an error; a person's browser opening one gets the page that opens it once the
 *   server answers (`unavailable.html`, ADR 0105);
 * - a WebSocket upgrade waits for the boot, up to `UPGRADE_WAIT_MS`, so the apps' live connection opens the moment
 *   the server is ready instead of after its reconnect backoff (`waitForReady`);
 * - the web app's files are served exactly as the ready app serves them (`serveWebApp`).
 *
 * Nothing here reads the database, a session or a secret.
 */

/** The code of the API's answer while the server starts (packages/client `SERVER_STARTING`). */
export const SERVER_STARTING = "server_starting";
/** Seconds the apps wait before they ask again: a start on this computer takes seconds. */
export const STARTING_RETRY_AFTER_S = 1;
/** How long a WebSocket upgrade waits for the boot before it gets the 503: under the server's idle timeout (120 s). */
export const UPGRADE_WAIT_MS = 30_000;

/** Where the boot is (`/api/health`'s `step`): opening the database, migrating it, starting everything else. */
export type StartingStep = "database" | "migrations" | "services";

export interface StartingInfo {
  version: string;
  edition: Edition;
  modules: string[];
  step: () => StartingStep;
}

/**
 * Addresses the ready app answers itself besides `/api/*` (`createApp`): never the web app's page meanwhile. A program
 * that asks one (an installer piped into a shell, an AI app's MCP client) must not get index.html with a 200.
 */
const SERVER_ADDRESSES = [
  /^\/\.well-known\//,
  /^\/mcp\/?$/,
  /^\/i\/[^/]+(\/ps)?\/?$/,
  /^\/migrate\.(sh|ps1)$/,
  /^\/install(\.sh)?$/,
  /^\/install\//,
  /^\/help(\/|$)/,
];

/** Whether the ready app answers `path` itself (the API, or one of `SERVER_ADDRESSES`), not the web app's files. */
export const answeredByServer = (path: string) =>
  path.startsWith("/api/") || SERVER_ADDRESSES.some((pattern) => pattern.test(path));

const json = (body: unknown, status: number) =>
  Response.json(body, {
    status,
    headers: { "retry-after": String(STARTING_RETRY_AFTER_S), "cache-control": "no-store" },
  });

/**
 * The API's answer while the server starts: 503 `server_starting`. The request was never run, so the apps may send it
 * again as it is, a write too.
 */
export const startingResponse = () =>
  json({ error: { code: SERVER_STARTING, message: "agentes.chat is starting. Try again in a moment." } }, 503);

/**
 * `/api/health` while the server starts: 503 with `status: "starting"` and where the boot is. The `error` beside it
 * carries the same code as the API's, so the apps' health read waits for the server like every other read.
 */
export const startingHealth = (info: StartingInfo) =>
  json(
    {
      status: "starting",
      step: info.step(),
      version: info.version,
      edition: info.edition,
      modules: info.modules,
      error: { code: SERVER_STARTING, message: "agentes.chat is starting." },
    },
    503,
  );

/**
 * The HTTP app of a native server while it starts (`startServer`'s `listenEarly`): the health answer, the 503 for
 * everything the server answers itself, and the web app's files. `webDir` absent: no files (as the ready app without
 * them).
 */
export function createStartingApp(info: StartingInfo, options: { webDir?: string; publicUrl: string }) {
  const app = new OpenAPIHono();
  app.use("*", securityHeaders(options.publicUrl));
  app.on(["GET", "HEAD"], "/api/health", () => startingHealth(info));
  const page = options.webDir ? join(options.webDir, "unavailable.html") : null;
  const waitingPage = page && existsSync(page) ? page : null;
  const starting = (c: Context) => {
    // A person's browser opening an address the server answers itself (a provider's return, an invite, a download):
    // the page that opens it again once the server answers, never the JSON on screen.
    if (waitingPage && isPageRequest(c.req.raw.headers, c.req.method)) {
      return new Response(Bun.file(waitingPage), {
        status: 503,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "retry-after": String(STARTING_RETRY_AFTER_S),
          "cache-control": "no-store",
        },
      });
    }
    return startingResponse();
  };
  app.use("*", async (c, next) => (answeredByServer(c.req.path) ? starting(c) : next()));
  if (options.webDir) serveWebApp(app, options.webDir);
  app.notFound((c) => c.text("Not found", 404));
  return app;
}

/** Whether a request asks for a WebSocket (the apps' live connection, a runner, a desktop's stream). */
export const isUpgrade = (req: Request) => req.headers.get("upgrade")?.toLowerCase() === "websocket";

/**
 * Resolves true once `ready` resolves, false after `ms` (or when the boot failed): a WebSocket upgrade waits this long
 * for the server, then gets the 503 and dials again on its own schedule.
 */
export function waitForReady(ready: Promise<unknown>, ms = UPGRADE_WAIT_MS): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  return Promise.race([
    ready.then(
      () => true,
      () => false,
    ),
    late,
  ]).finally(() => clearTimeout(timer));
}
