import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type EmbedVideo, type MediaReport, type PlayerTalk, talkFor, VIDEO_PAGE_PATH } from "@agenteschat/ato";
import type { RNode, RStack } from "@agenteschat/ato/runtime";
import { coverImageSource, staysRow } from "../../src/features/extensions/logic";
import {
  type AppStateLike,
  embedNavigation,
  hearPlayer,
  postScript,
  relayFrom,
  startScript,
  videoPageUrl,
  whenAppAway,
} from "../../src/features/extensions/video";

/** An extension's YouTube, Vimeo or Loom video on the phone (ADR 0275 §11): the app's side of the player page. */

const SERVER = "https://app.example.test";
const PAGE = `${SERVER}/embed/video`;
const NONCE = "load-1";
const LINE_SEPARATOR = String.fromCharCode(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);

/** Runs code the app injects against a stand-in for the page's `window.__agentesVideo`: the calls it made. */
function runInPage(js: string): [string, unknown][] {
  const calls: [string, unknown][] = [];
  const page = {
    __agentesVideo: {
      start: (config: unknown) => calls.push(["start", config]),
      post: (messages: unknown) => calls.push(["post", messages]),
    },
  };
  new Function("window", js)(page);
  return calls;
}

describe("an extension's video site on the phone (ADR 0275 §11)", () => {
  test("the player page is the server's own", () => {
    expect(VIDEO_PAGE_PATH).toBe("/embed/video");
    expect(videoPageUrl(SERVER)).toBe(PAGE);
    expect(videoPageUrl("http://localhost:3000")).toBe("http://localhost:3000/embed/video");
  });

  test("the web view loads its page and the players' frames; anything else the page opens goes through the app", () => {
    const top = (url: string) => embedNavigation(PAGE, { url, isTopFrame: true });
    const frame = (url: string) => embedNavigation(PAGE, { url, isTopFrame: false });
    expect(top(PAGE)).toBe("load");
    expect(top(`${PAGE}?again=1`)).toBe("load");
    expect(top("about:blank")).toBe("load");
    expect(top("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("outside");
    expect(top(`${SERVER}/`)).toBe("outside");
    // Its path on another origin (a redirect) isn't its page.
    expect(top("https://elsewhere.example.test/embed/video")).toBe("outside");
    expect(top("http://app.example.test/embed/video")).toBe("outside");
    // Nothing but a web address ever leaves through the app.
    expect(top("javascript:alert(1)")).toBe("refuse");
    expect(top("intent://scan/#Intent;scheme=zxing;end")).toBe("refuse");
    expect(top("vnd.youtube://dQw4w9WgXcQ")).toBe("refuse");
    expect(top("about:srcdoc")).toBe("refuse");
    expect(top("not an address")).toBe("refuse");
    // iOS asks for frames too: the players' load (the page's own policy holds them to their paths).
    expect(frame("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1")).toBe("load");
    expect(frame("https://player.vimeo.com/video/76979871?dnt=1")).toBe("load");
    expect(frame("about:blank")).toBe("load");
    expect(frame("intent://scan/#Intent;scheme=zxing;end")).toBe("refuse");
    expect(frame("javascript:alert(1)")).toBe("refuse");
    // Android never says which frame: what it asks is held as the page's.
    const loom = "https://www.loom.com/share/0123456789abcdef0123456789abcdef";
    expect(embedNavigation(PAGE, { url: PAGE })).toBe("load");
    expect(embedNavigation(PAGE, { url: loom })).toBe("outside");
    expect(embedNavigation(PAGE, { url: "intent://scan/#Intent;end" })).toBe("refuse");
  });

  test("starting the player names only its address and this load's secret, as data", () => {
    const src = "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1&start=90";
    const js = startScript({ src, nonce: NONCE });
    const config = JSON.stringify({ src, nonce: NONCE });
    expect(js).toBe(`window.__agentesVideo&&window.__agentesVideo.start(${config});true;`);
    expect(runInPage(js)).toEqual([["start", { src, nonce: NONCE }]]);
    // A title, or any other text a package writes, stays out of code the app injects.
    const withTitle = { src, nonce: NONCE, title: "</script><script>alert(1)</script>" };
    expect(startScript(withTitle)).toBe(js);
    // A page that isn't the player's (an older server's) runs it without failing.
    expect(() => new Function("window", js)({})).not.toThrow();
  });

  test("a player's messages reach the page as the same strings, whatever they hold", () => {
    const messages = [
      '{"event":"listening","id":"c1","channel":"widget"}',
      '{"method":"addEventListener","value":"play"}',
      "it's quoted",
      'say "hi"',
      "back\\slash",
      "</script><script>alert(1)</script>",
      `a${LINE_SEPARATOR}line${PARAGRAPH_SEPARATOR}apart`,
    ];
    const js = postScript(messages);
    expect(js.startsWith("window.__agentesVideo&&window.__agentesVideo.post([")).toBe(true);
    expect(js.endsWith("]);true;")).toBe(true);
    expect(runInPage(js)).toEqual([["post", messages]]);
    // The line and paragraph separators go as escapes: an older engine ends a line at them, even in a string.
    expect(js.includes(LINE_SEPARATOR) || js.includes(PARAGRAPH_SEPARATOR)).toBe(false);
    expect(js).toContain("\\u2028");
    expect(js).toContain("\\u2029");
    expect(runInPage(postScript([]))).toEqual([["post", []]]);
  });

  test("it hears only its page, from its origin and with this load's secret", () => {
    const relay = (message: unknown, url = PAGE) => relayFrom(PAGE, { url, data: JSON.stringify(message) }, NONCE);
    const data = '{"event":"infoDelivery","info":{"playerState":1}}';
    const load = { agentes: "video", type: "load", nonce: NONCE };
    const player = { agentes: "video", type: "player", data, nonce: NONCE };
    expect(relay(load)).toEqual({ type: "load" });
    expect(relay(player)).toEqual({ type: "player", data });
    // Another origin, even at the page's path.
    expect(relay(load, "https://elsewhere.example.test/embed/video")).toBeNull();
    expect(relay(player, "http://app.example.test/embed/video")).toBeNull();
    expect(relay(load, "not an address")).toBeNull();
    // Another load's secret, or none: a frame calling the app's bridge itself doesn't know it.
    expect(relay({ ...load, nonce: "load-2" })).toBeNull();
    expect(relay({ ...player, nonce: undefined })).toBeNull();
    expect(relay({ type: "load", nonce: NONCE })).toBeNull();
    expect(relayFrom(PAGE, { url: PAGE, data: "not json" }, NONCE)).toBeNull();
  });

  test("a row holding a video goes one under the other: a video takes the column's width", () => {
    const part = (type: string) => ({ type, key: type }) as unknown as RNode;
    const row = (children: RNode[]): RStack => ({
      type: "Stack",
      key: "s",
      direction: "horizontal",
      gap: "medium",
      align: "start",
      justify: "start",
      wrap: false,
      children,
    });
    expect(staysRow(row([part("Text"), part("Button")]))).toBe(true);
    for (const type of ["Video", "Embed"])
      expect({ type, row: staysRow(row([part("Text"), part(type)])) }).toEqual({ type, row: false });
  });

  test("a player's answers go back first, and its play takes the app's one at a time before it is told", () => {
    const log: string[] = [];
    /** What each message sent back asks for: YouTube's command, or the event Vimeo is asked for. */
    const asked = (m: string) => JSON.parse(m).func ?? JSON.parse(m).value;
    const side = {
      post: (messages: string[]) => log.push(...messages.map((m) => `post ${asked(m)}`)),
      claim: () => log.push("claim"),
      release: () => log.push("release"),
      report: (r: MediaReport) => log.push(`report ${r.type}`),
    };
    const video = (provider: "youtube" | "vimeo", id: string): EmbedVideo => ({ provider, id, hash: null, start: 0 });

    const youtube = talkFor(video("youtube", "dQw4w9WgXcQ"), "c1") as PlayerTalk;
    const say = (info: Record<string, number>) =>
      hearPlayer(youtube, JSON.stringify({ event: "infoDelivery", info }), side);
    say({ playerState: 1, currentTime: 0, duration: 600 });
    expect(log).toEqual(["post addEventListener", "claim", "report play"]);
    log.length = 0;
    say({ currentTime: 1 });
    say({ playerState: 2 });
    say({ playerState: 0 });
    expect(log).toEqual(["report time", "release", "report pause", "release", "report end"]);
    // Nothing it means: nothing done.
    log.length = 0;
    hearPlayer(youtube, "not json", side);
    expect(log).toEqual([]);

    // Vimeo started by itself before it heard what to send: it plays, then its time goes on.
    const vimeo = talkFor(video("vimeo", "76979871"), "c2") as PlayerTalk;
    hearPlayer(vimeo, JSON.stringify({ event: "ready" }), side);
    hearPlayer(vimeo, JSON.stringify({ event: "timeupdate", data: { seconds: 3, duration: 600 } }), side);
    expect(log).toEqual([
      "post play",
      "post pause",
      "post ended",
      "post timeupdate",
      "claim",
      "report play",
      "report time",
    ]);
  });

  test("the app leaving the foreground saves each video's place: to the background, or first to the switcher", () => {
    let listener: ((state: string) => void) | null = null;
    let removed = 0;
    const appState: AppStateLike = {
      addEventListener: (_type, l) => {
        listener = l;
        return { remove: () => void removed++ };
      },
    };
    let saved = 0;
    const stop = whenAppAway(appState, () => void saved++);
    const go = (state: string) => listener?.(state);
    go("active");
    expect(saved).toBe(0);
    // iOS goes through the switcher (`inactive`) before the background: each is heard, the second saves nothing new.
    go("inactive");
    go("background");
    expect(saved).toBe(2);
    go("active");
    expect(saved).toBe(2);
    stop();
    expect(removed).toBe(1);
  });
});

describe("a video's cover picture on the phone (ADR 0275 §11)", () => {
  const src = (path: string) => readFileSync(join(import.meta.dir, "../../src", path), "utf8");

  test("asked of this server's cover route with the session's headers, never of the video's site", () => {
    const asked: [string, number][] = [];
    const coverUrl = (source: string, width: 480 | 960) => {
      asked.push([source, width]);
      return `${SERVER}/api/app/organizations/o1/extensions/e1/cover?${new URLSearchParams({ source, width: String(width) })}`;
    };
    const video = "https://www.youtube.com/watch?v=WhWc3b3KhnY";
    const headers = { cookie: "session=1", "x-agentes-client": "mobile" };
    const image = coverImageSource(coverUrl, video, 960, headers);
    expect(asked).toEqual([[video, 960]]);
    expect(new URL(image.uri).origin).toBe(SERVER);
    expect(new URL(image.uri).searchParams.get("source")).toBe(video);
    expect(image.headers).toBe(headers);
    // Its own entry in the image cache, per size: the same video is the same picture.
    expect(image.cacheKey).toBe(`extension-cover:960:${video}`);
  });

  test("the cover lays the picture under its words, shown once it loads with its scrim; one that fails leaves it plain", () => {
    const cover = src("features/extensions/AtoVideo.tsx");
    const body = cover.slice(cover.indexOf("function VideoCover("), cover.indexOf("/** A video file (ADR 0275 §11)"));
    expect(body).toContain("api.extensions.coverUrl(orgId, extensionId, source, w)");
    expect(body).toContain("appHeaders(cookie)");
    expect(body).toContain("style={[StyleSheet.absoluteFill, onPicture ? null : styles.hidden]}");
    expect(body).toContain("onLoad={() => setShown(true)}");
    expect(body).toContain("onError={() => setFailed(true)}");
    expect(body).toContain("{onPicture ? <LinearGradient colors={SCRIM}");
    // Nothing of a video site is ever an image's address here.
    expect(cover).not.toMatch(/ytimg|vimeocdn|loom\.com/);
  });
});
