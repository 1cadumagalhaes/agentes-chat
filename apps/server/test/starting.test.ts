import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app";
import {
  answeredByServer,
  createStartingApp,
  SERVER_STARTING,
  type StartingInfo,
  waitForReady,
} from "../src/http/starting";

/**
 * What a native server answers between listening and being ready (ADR 0060 §2): the web app's files as the app serves
 * them, a health that is never healthy, and "starting" for everything else.
 */
let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "agentes-starting-"));
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "index.html"), '<!doctype html><div id="root"></div>');
  writeFileSync(join(dir, "assets", "app.js"), "console.log(1)");
  writeFileSync(join(dir, "unavailable.html"), "<!doctype html><p>Unavailable</p>");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const info: StartingInfo = { version: "1.2.3", edition: "selfhost", modules: [], step: () => "migrations" };
const starting = () => createStartingApp(info, { webDir: dir, publicUrl: "http://127.0.0.1:4310" });

test("its health is never healthy: 503 starting, with where the boot is", async () => {
  const res = await starting().request("/api/health");
  expect(res.status).toBe(503);
  expect(res.headers.get("retry-after")).toBe("1");
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.json()).toMatchObject({
    status: "starting",
    step: "migrations",
    version: "1.2.3",
    edition: "selfhost",
    error: { code: SERVER_STARTING },
  });
});

test("everything else the server answers says server_starting; a browser gets the page that waits", async () => {
  const app = starting();
  for (const path of [
    "/api/app/me",
    "/api/auth/get-session",
    "/api/instance",
    "/mcp",
    "/i/abc123",
    "/i/abc123/ps",
    "/migrate.sh",
    "/install",
    "/install/docker-compose.yml",
    "/.well-known/assetlinks.json",
    "/help/run-on-your-computer",
  ]) {
    const res = await app.request(path);
    const said = { path, status: res.status, retry: res.headers.get("retry-after") };
    expect(said).toEqual({ path, status: 503, retry: "1" });
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(SERVER_STARTING);
  }
  const write = await app.request("/api/app/organizations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  expect(write.status).toBe(503);
  // A provider's return, an invite, a download a person opened: the page that opens it once the server answers.
  const page = await app.request("/api/app/connectors/oauth/callback?code=x", {
    headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" },
  });
  expect(page.status).toBe(503);
  expect(page.headers.get("content-type")).toContain("text/html");
  expect(await page.text()).toContain("Unavailable");
});

test("the web app's files and pages come as the ready app serves them", async () => {
  const app = starting();
  const ping = async () => {};
  const ready = createApp({ edition: "selfhost", version: "1", modules: [], pingDatabase: ping, webDir: dir });
  for (const path of ["/", "/org/o1/c/c1", "/login", "/assets/app.js", "/assets/gone.js", "/robots.txt"]) {
    const [early, later] = await Promise.all([app.request(path), ready.request(path)]);
    expect({ path, status: early.status }).toEqual({ path, status: later.status });
    expect(await early.text()).toBe(await later.text());
    for (const header of ["cache-control", "content-security-policy", "x-frame-options", "x-robots-tag"]) {
      const value = early.headers.get(header);
      expect({ path, header, value }).toEqual({ path, header, value: later.headers.get(header) });
    }
  }
});

test("which addresses the ready app answers itself, never with the web app's page", () => {
  for (const path of [
    "/api/health",
    "/mcp",
    "/mcp/",
    "/.well-known/oauth-authorization-server",
    "/i/x",
    "/i/x/ps",
    "/migrate.ps1",
    "/install.sh",
    "/help",
  ]) {
    expect({ path, server: answeredByServer(path) }).toEqual({ path, server: true });
  }
  const pages = ["/", "/org/o1", "/assets/a.js", "/sw.js", "/runner/agentes-runner.mjs", "/invite/t", "/helpful"];
  for (const path of pages) expect({ path, server: answeredByServer(path) }).toEqual({ path, server: false });
});

test("a WebSocket upgrade waits for the boot, and no longer than its wait", async () => {
  expect(await waitForReady(Promise.resolve(), 1_000)).toBe(true);
  expect(await waitForReady(new Promise(() => {}), 20)).toBe(false);
  expect(await waitForReady(Promise.reject(new Error("the server didn't start")), 1_000)).toBe(false);
});
