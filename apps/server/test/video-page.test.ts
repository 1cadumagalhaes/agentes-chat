import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RELAY_MAX } from "@agenteschat/ato";
import { createApp } from "../src/app";

/**
 * The page an extension's video site plays in (ADR 0275 §11): a page of its own, whose policy frames only the three
 * players' paths and runs only its own script and style, framed by the app alone. The app's own policy never names a
 * video site. Served by the same app as the built web app, which must never answer for it.
 */
let dir: string;
let app: ReturnType<typeof createApp>;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "agentes-video-page-"));
  writeFileSync(join(dir, "index.html"), '<!doctype html><div id="root"></div>');
  app = createApp({ edition: "cloud", version: "test", modules: [], pingDatabase: async () => {}, webDir: dir });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A policy's directives, by name. */
function directives(policy: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of policy.split(";")) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) out.set(name, values);
  }
  return out;
}

/** The CSP source that allows exactly `text`. */
const sha256 = (text: string) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

/** The text between `open` and the next `close` in `html`. */
function between(html: string, open: string, close: string): string {
  const from = html.indexOf(open);
  const to = html.indexOf(close, from);
  if (from < 0 || to < 0) throw new Error(`no ${open} in the page`);
  return html.slice(from + open.length, to);
}

describe("the video page", () => {
  test("its own page: it frames only the three players and runs only its own script and style", async () => {
    const res = await app.request("/embed/video");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    // Not the web app's page.
    expect(html).not.toContain('<div id="root">');
    const policy = directives(res.headers.get("content-security-policy") ?? "");
    expect(policy.get("default-src")).toEqual(["'none'"]);
    expect(policy.get("frame-src")).toEqual([
      "https://www.youtube-nocookie.com/embed/",
      "https://player.vimeo.com/video/",
      "https://www.loom.com/embed/",
    ]);
    expect(policy.get("frame-ancestors")).toEqual(["'self'"]);
    expect(policy.get("base-uri")).toEqual(["'none'"]);
    expect(policy.get("script-src")).toEqual([sha256(between(html, "<script>", "</script>"))]);
    expect(policy.get("style-src")).toEqual([sha256(between(html, "<style>", "</style>"))]);
  });

  test("framed by the app only; the players learn where they play (YouTube needs a referrer)", async () => {
    const res = await app.request("/embed/video");
    expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  });

  test("the app's own pages keep their policy: framed by nobody, and no video site among their frames", async () => {
    const res = await app.request("/");
    expect(await res.text()).toContain('<div id="root">');
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    const policy = res.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("frame-ancestors 'none'");
    for (const site of ["youtube", "vimeo", "loom"]) expect(policy).not.toContain(site);
  });
});

// ── The page's script, run against stand-ins for its window, document and parent: the relay's own checks ──────────

const APP = "https://app.acme.example";
const YOUTUBE = "https://www.youtube-nocookie.com";
const PLAYER = `${YOUTUBE}/embed/dQw4w9WgXcQ?enablejsapi=1`;

interface Message {
  data: unknown;
  source: unknown;
  origin: string;
}

/** The player's frame the script makes: what it was given, and what was posted to it. */
interface PlayerFrame {
  attributes: Record<string, string>;
  title: string;
  src: string;
  contentWindow: { postMessage: (message: string, origin: string) => void };
  posted: { message: string; origin: string }[];
  setAttribute(name: string, value: string): void;
  addEventListener(type: string, listener: () => void): void;
  /** The player's page loaded. */
  load(): void;
}

function playerFrame(): PlayerFrame {
  const loads: (() => void)[] = [];
  const frame: PlayerFrame = {
    attributes: {},
    title: "",
    src: "",
    posted: [],
    contentWindow: { postMessage: (message, origin) => frame.posted.push({ message, origin }) },
    setAttribute: (name, value) => {
      frame.attributes[name] = value;
    },
    addEventListener: (type, listener) => {
      if (type === "load") loads.push(listener);
    },
    load: () => {
      for (const listener of loads) listener();
    },
  };
  return frame;
}

/** The served page's script, run on its own. `bridge`: inside the phone's web view, with the app's bridge. */
async function runPage({ bridge = false } = {}) {
  const html = await (await app.request("/embed/video")).text();
  const listeners: ((e: Message) => void)[] = [];
  const toParent: { message: Record<string, unknown>; origin: string }[] = [];
  const toApp: Record<string, unknown>[] = [];
  const framed: PlayerFrame[] = [];
  const parent = {
    postMessage: (message: Record<string, unknown>, origin: string) => toParent.push({ message, origin }),
  };
  const win: Record<string, unknown> = {
    parent,
    addEventListener: (type: string, listener: (e: Message) => void) => {
      if (type === "message") listeners.push(listener);
    },
  };
  if (bridge) win.ReactNativeWebView = { postMessage: (text: string) => toApp.push(JSON.parse(text)) };
  const doc = {
    createElement: () => playerFrame(),
    body: { appendChild: (frame: PlayerFrame) => framed.push(frame) },
  };
  new Function("window", "document", "location", "URL", between(html, "<script>", "</script>"))(
    win,
    doc,
    { origin: APP },
    URL,
  );
  /** A message reaching the page's window: from its parent at the app's origin, unless said otherwise. */
  const message = (data: unknown, source: unknown = parent, origin = APP) => {
    for (const listener of listeners) listener({ data, source, origin });
  };
  const api = win.__agentesVideo as { start: (config: unknown) => void; post: (messages: unknown) => void };
  return { parent, framed, toParent, toApp, message, api };
}

const start = (src = PLAYER) => ({ agentes: "video", type: "start", src, title: "Welcome" });

describe("the video page's relay", () => {
  test("it frames a player only when its parent asks, at the app's origin, for one of the three players", async () => {
    const page = await runPage();
    // Another window, or the parent at another origin.
    page.message(start(), {});
    page.message(start(), page.parent, "https://evil.example");
    // Not a player's address, one that only begins like a player's host, or one too long to be ours.
    page.message(start("https://evil.example/embed/x"));
    page.message(start("https://www.youtube-nocookie.com.evil.example/embed/x"));
    page.message(start(`${YOUTUBE}/watch?v=dQw4w9WgXcQ`));
    page.message(start(`${PLAYER}&pad=${"a".repeat(2100)}`));
    page.message({ type: "start", src: PLAYER });
    expect(page.framed).toEqual([]);

    page.message(start());
    expect(page.framed).toHaveLength(1);
    const frame = page.framed[0] as PlayerFrame;
    expect(frame.src).toBe(PLAYER);
    expect(frame.title).toBe("Welcome");
    // Sandboxed, with no way to navigate the app.
    const sandbox = frame.attributes.sandbox?.split(" ") ?? [];
    expect(sandbox).toContain("allow-scripts");
    expect(sandbox.some((flag) => flag.startsWith("allow-top-navigation"))).toBe(false);
    // Once per load.
    page.message(start("https://player.vimeo.com/video/76979871"));
    expect(page.framed).toHaveLength(1);
  });

  test("it relays only what its player says, from that frame at the player's origin, to the app's origin", async () => {
    const page = await runPage();
    page.message(start());
    const frame = page.framed[0] as PlayerFrame;
    frame.load();
    const said = '{"event":"onReady"}';
    page.message(said, frame.contentWindow, YOUTUBE);
    // Not the player: another window at its origin, the player at another origin, or more than a player says.
    page.message('{"event":"other"}', {}, YOUTUBE);
    page.message('{"event":"other"}', frame.contentWindow, "https://evil.example");
    page.message("x".repeat(RELAY_MAX + 1), frame.contentWindow, YOUTUBE);
    // A player's object, as its text.
    page.message({ event: "ready" }, frame.contentWindow, YOUTUBE);
    expect(page.toParent).toEqual([
      { message: { type: "load", agentes: "video" }, origin: APP },
      { message: { type: "player", data: said, agentes: "video" }, origin: APP },
      { message: { type: "player", data: '{"event":"ready"}', agentes: "video" }, origin: APP },
    ]);
  });

  test("it posts the app's messages to its player only, at its origin, 20 at most, none too long", async () => {
    const page = await runPage();
    // Nothing to post to before there is a player.
    page.message({ agentes: "video", type: "post", messages: ["early"] });
    page.message(start());
    const frame = page.framed[0] as PlayerFrame;
    const messages = Array.from({ length: 25 }, (_, i) => (i === 3 ? "x".repeat(4097) : `m${i}`));
    page.message({ agentes: "video", type: "post", messages });
    // From anyone but its parent at the app's origin: nothing.
    page.message({ agentes: "video", type: "post", messages: ["from elsewhere"] }, {});
    page.message({ agentes: "video", type: "post", messages: ["from elsewhere"] }, page.parent, "https://evil.example");
    expect(frame.posted.map((p) => p.message)).toEqual(
      Array.from({ length: 20 }, (_, i) => `m${i}`).filter((m) => m !== "m3"),
    );
    expect(new Set(frame.posted.map((p) => p.origin))).toEqual(new Set([YOUTUBE]));
  });

  test("in the phone's web view it starts only from the app, and every message carries the load's secret", async () => {
    const page = await runPage({ bridge: true });
    // Anyone can post to the page there: a message never starts it.
    page.message(start());
    expect(page.framed).toEqual([]);
    page.api.start({ src: PLAYER, nonce: "n1" });
    const frame = page.framed[0] as PlayerFrame;
    frame.load();
    page.message('{"event":"onReady"}', frame.contentWindow, YOUTUBE);
    expect(page.toApp).toEqual([
      { type: "load", agentes: "video", nonce: "n1" },
      { type: "player", data: '{"event":"onReady"}', agentes: "video", nonce: "n1" },
    ]);
    expect(page.toParent).toEqual([]);
    // Nor do the app's messages come by post there: the app calls the page.
    page.message({ agentes: "video", type: "post", messages: ["m0"] });
    expect(frame.posted).toEqual([]);
    page.api.post(["m1"]);
    expect(frame.posted).toEqual([{ message: "m1", origin: YOUTUBE }]);
  });
});
