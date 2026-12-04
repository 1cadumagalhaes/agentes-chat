import { type MediaReport, type PlayerTalk, type RelayMessage, readRelay, VIDEO_PAGE_PATH } from "@agenteschat/ato";
import { originOf } from "@agenteschat/client/lib/server";

/*
 * An extension's video site on the phone (ADR 0275 §11): the app's side of the server's `/embed/video`, in a web view,
 * as the agent's screen and a session's terminal are (`screen-page.ts`, `terminal-page.ts`). The page frames the
 * site's player and relays what it says; the app reads it (`talkFor`) and answers through the page. Pure, so it is
 * unit-tested.
 */

/** What `whenAppAway` reads of React Native's `AppState`. */
export interface AppStateLike {
  addEventListener(type: "change", listener: (state: string) => void): { remove(): void };
}

/**
 * The phone app leaving the foreground, where an extension's videos save their place (ADR 0275 §11): to the
 * background, or first to the app switcher on iOS (`inactive`), from which it may be closed with no other word. Calls
 * `then` each time; returns the stop.
 */
export function whenAppAway(appState: AppStateLike, then: () => void): () => void {
  const subscription = appState.addEventListener("change", (state) => {
    if (state === "background" || state === "inactive") then();
  });
  return () => subscription.remove();
}

/** The server's player page (ADR 0275 §11), at the same place as the server's other pages (`terminalPageUrl`). */
export const videoPageUrl = (server: string) => `${server}${VIDEO_PAGE_PATH}`;

/** What the player's web view does with an address: loads it, opens it through the app, or leaves it. */
export type EmbedStep = "load" | "outside" | "refuse";

const parsed = (url: string): URL | null => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

const isWeb = (url: URL) => url.protocol === "https:" || url.protocol === "http:";

/**
 * Where the player's web view may go. Its own page loads; a frame (on iOS, where frames come here too) loads any web
 * address (the page's own policy holds the players' frames to their paths); the page itself going anywhere else is
 * an outside address, opened only through the app (shown first), never in the view. Android only asks for the page.
 */
export function embedNavigation(pageUrl: string, request: { url: string; isTopFrame?: boolean }): EmbedStep {
  const to = parsed(request.url);
  if (!to) return "refuse";
  if (request.isTopFrame === false) return isWeb(to) || to.protocol === "about:" ? "load" : "refuse";
  // Android never says which frame: it asks for the page's own navigations, and for a frame's only when it isn't a
  // web or `about:` address, so what it asks is held as the page's.
  if (to.href === "about:blank") return "load";
  const page = parsed(pageUrl);
  if (page && to.origin === page.origin && to.pathname === page.pathname) return "load";
  return isWeb(to) ? "outside" : "refuse";
}

/** JSON for code the app injects, U+2028 and U+2029 escaped too: a value stays a value, never the end of a line. */
const json = (value: unknown) =>
  JSON.stringify(value)
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

/**
 * The script that starts the page's player (JSON escaped, U+2028/U+2029 too). No package text goes in it (ADR 0275
 * §11): the address is built only from the video's checked id, hash and start, and the title stays with the web view's
 * `accessibilityLabel`.
 */
export const startScript = (config: { src: string; nonce: string }) =>
  `window.__agentesVideo&&window.__agentesVideo.start(${json({ src: config.src, nonce: config.nonce })});true;`;

/** The player's messages, through the page: each one the player's own JSON text, passed as a string. */
export const postScript = (messages: readonly string[]) =>
  `window.__agentesVideo&&window.__agentesVideo.post(${json(messages)});true;`;

/** One message of the page: from its own origin and with this load's secret, or null. */
export function relayFrom(pageUrl: string, from: { url: string; data: string }, nonce: string): RelayMessage | null {
  const origin = originOf(pageUrl);
  return origin !== null && originOf(from.url) === origin ? readRelay(from.data, nonce) : null;
}

/** What the player's box does with what its player says (`EmbedPlayer`). */
export interface PlayerSide {
  /** The player's answers, back through the page. */
  post(messages: string[]): void;
  /** It plays: whatever else plays gives way (`claimEmbedded`). */
  claim(): void;
  /** It paused or ended: it no longer holds the app's one at a time (`releaseEmbedded`). */
  release(): void;
  /** Where it is, to the runtime (the latest node's `report`). */
  report(report: MediaReport): void;
}

/**
 * One message of the player, as the page relayed it: its answers go back first, then each report, a `play` taking the
 * app's one at a time before the runtime hears it, a `pause` or an `end` giving it back.
 */
export function hearPlayer(talk: PlayerTalk, data: string, side: PlayerSide) {
  const { reports, reply } = talk.hear(data);
  if (reply.length > 0) side.post(reply);
  for (const r of reports) {
    if (r.type === "play") side.claim();
    else if (r.type === "pause" || r.type === "end") side.release();
    side.report(r);
  }
}
