/**
 * Videos in an extension's screens (ADR 0275 §11): which addresses `Video` (a video file) and `Embed` (a YouTube,
 * Vimeo or Loom video) play, the players' own addresses, and the messages those players send and take. Pure (no DOM,
 * no Node), so the server's check and both apps read an address the same way.
 */

/** The sites whose players `Embed` plays (ADR 0275 §11). */
export type VideoProvider = "youtube" | "vimeo" | "loom";

/** A site's video, as read from its address. `hash` is Vimeo's for an unlisted video. */
export interface EmbedVideo {
  provider: VideoProvider;
  id: string;
  hash: string | null;
  /** The address's own start (`t=`, `start=`, `#t=`), in whole seconds. */
  start: number | null;
}

/** A video file: where it plays from (no fragment) and what its cover shows. */
export interface VideoFile {
  /** The https address without its fragment. */
  url: string;
  /** The address as the cover shows it, whole: without `https://`, with its path and query. */
  shown: string;
  host: string;
  /** Its `#t=` start, in whole seconds. */
  start: number | null;
}

/** What a player says, in seconds (`duration` null while unknown). */
export type MediaReport =
  | { type: "play"; position: number; duration: number | null }
  | { type: "time"; position: number; duration: number | null }
  | { type: "pause"; position: number; duration: number | null }
  | { type: "end"; duration: number | null }
  | { type: "leave" };

/** A day: no start or position goes past it. */
export const MAX_VIDEO_SECONDS = 86_400;
/** The files `Video` plays, by the extension at the end of the address's path. */
export const VIDEO_FILE_TYPES = ["mp4", "webm", "mov", "m4v", "ogg", "ogv"] as const;
/** The pictures a `Video`'s `poster` may be, by the extension at the end of the address's path. */
export const POSTER_FILE_TYPES = ["jpg", "jpeg", "png", "webp"] as const;

/** Each site's name (a brand: never translated), the origin its player talks from, and its player's address. */
export const VIDEO_PROVIDERS: Readonly<Record<VideoProvider, { name: string; origin: string; frame: string }>> = {
  youtube: {
    name: "YouTube",
    origin: "https://www.youtube-nocookie.com",
    frame: "https://www.youtube-nocookie.com/embed/",
  },
  vimeo: { name: "Vimeo", origin: "https://player.vimeo.com", frame: "https://player.vimeo.com/video/" },
  loom: { name: "Loom", origin: "https://www.loom.com", frame: "https://www.loom.com/embed/" },
};

/** The only addresses the player page frames (its CSP's `frame-src`, and its own check before it frames one). */
export const EMBED_FRAME_SOURCES: readonly string[] = Object.values(VIDEO_PROVIDERS).map((p) => p.frame);

/** The server's page a site's player plays in. */
export const VIDEO_PAGE_PATH = "/embed/video";
/** The handshake with a player: every 250 ms, at most 40 times, until it answers. */
export const HELLO_EVERY_MS = 250;
export const HELLO_TRIES = 40;
/** No word from the player page this long after it loaded: the apps say the video didn't load. */
export const EMBED_ANSWER_MS = 15_000;
/** The longest message relayed from a player. */
export const RELAY_MAX = 512 * 1024;

// ── Addresses ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** The longest address read: a longer one is no video's. */
const MAX_ADDRESS = 2048;

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);
const VIMEO_HOSTS = new Set(["vimeo.com", "www.vimeo.com", "player.vimeo.com"]);
const LOOM_HOSTS = new Set(["loom.com", "www.loom.com"]);

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID = /^\d{1,15}$/;
const VIMEO_HASH = /^[A-Za-z0-9]{1,64}$/;
/** A Loom video's path segment: its 32 hex characters, maybe after a title slug. */
const LOOM_SEGMENT = /^(?:.*-)?([0-9a-f]{32})$/;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const SECONDS = /^\d+(?:\.\d+)?$/;
const CLOCK = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/;

/** The check's messages (developer-facing English, never translated). */
const EMBED_ADDRESS = "a YouTube, Vimeo or Loom address plays with Embed";
const NOT_A_FILE = "Video plays a video file at an https address (.mp4, .webm, .mov, .m4v, .ogg or .ogv)";
const FILE_ADDRESS = "a video file's address plays with Video";
const NOT_AN_EMBED = "Embed plays a YouTube, Vimeo or Loom address";
const PRIVATE_HOST = "a video file's address must name a public host, not an IP address or localhost";
const NOT_A_POSTER =
  "poster is a picture at an https address (.jpg, .jpeg, .png or .webp) on a named host, not an IP address or localhost";

interface Parts {
  url: URL;
  /** The text after the first `#`, as written (empty without one). */
  fragment: string;
}

/** A web address read once: http or https, without credentials, at most `MAX_ADDRESS` characters. */
function parts(source: string): Parts | null {
  if (typeof source !== "string") return null;
  const raw = source.trim();
  if (!raw || raw.length > MAX_ADDRESS) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  const hash = raw.indexOf("#");
  return { url, fragment: hash < 0 ? "" : raw.slice(hash + 1) };
}

/** The YouTube, Vimeo or Loom video an address names (only on the site's default port), or null. */
export function embedOf(source: string): EmbedVideo | null {
  const p = parts(source);
  if (p?.url.port !== "") return null;
  const { url, fragment } = p;
  const host = url.hostname.toLowerCase();
  const path = url.pathname.split("/").filter(Boolean);
  const query = url.searchParams;
  if (YOUTUBE_HOSTS.has(host)) {
    const id = youtubeId(host, path, query);
    if (!id) return null;
    return { provider: "youtube", id, hash: null, start: parseStart(query.get("t") ?? query.get("start")) };
  }
  if (VIMEO_HOSTS.has(host)) return vimeoOf(host, path, query, fragment);
  if (LOOM_HOSTS.has(host) && path.length === 2 && (path[0] === "share" || path[0] === "embed")) {
    const id = LOOM_SEGMENT.exec(path[1] ?? "")?.[1];
    return id ? { provider: "loom", id, hash: null, start: null } : null;
  }
  return null;
}

/** `youtu.be/<id>`, `/watch?v=<id>`, `/shorts/<id>`, `/live/<id>` and `/embed/<id>` (never a playlist). */
function youtubeId(host: string, path: string[], query: URLSearchParams): string | null {
  let id: string | null | undefined = null;
  if (host === "youtu.be") id = path.length === 1 ? path[0] : null;
  else if (path.length === 1 && path[0] === "watch") id = query.get("v");
  else if (path.length === 2 && (path[0] === "shorts" || path[0] === "live" || path[0] === "embed")) id = path[1];
  return id && id !== "videoseries" && YOUTUBE_ID.test(id) ? id : null;
}

/**
 * The id and hash in a Vimeo address: `player.vimeo.com/video/<id>?h=<hash>`, and on vimeo.com `/<id>`,
 * `/<id>/<hash>`, `/video/<id>`, `/channels/<name>/<id>` and `/groups/<name>/videos/<id>`.
 */
function vimeoPath(host: string, path: string[], query: URLSearchParams): [string | undefined, string | null] {
  const [a, b, c, d] = path;
  if (host === "player.vimeo.com") {
    return path.length === 2 && a === "video" ? [b, query.get("h") || null] : [undefined, null];
  }
  if (path.length === 1) return [a, null];
  if (path.length === 2) return a === "video" ? [b, null] : [a, b ?? null];
  if (path.length === 3 && a === "channels") return [c, null];
  if (path.length === 4 && a === "groups" && c === "videos") return [d, null];
  return [undefined, null];
}

function vimeoOf(host: string, path: string[], query: URLSearchParams, fragment: string): EmbedVideo | null {
  const [id, hash] = vimeoPath(host, path, query);
  if (!id || !VIMEO_ID.test(id)) return null;
  // An unlisted video's hash is part of its address: a wrong one is no video.
  if (hash !== null && !VIMEO_HASH.test(hash)) return null;
  const start = parseStart(new URLSearchParams(fragment).get("t") ?? query.get("t"));
  return { provider: "vimeo", id, hash, start };
}

/** An IP literal or a `localhost` name (ADR 0275 §11): a video file comes from a public host. */
function privateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return host.startsWith("[") || IPV4.test(host) || host === "localhost" || host.endsWith(".localhost");
}

/** The extension at the end of an address's path, lower case ("" without one). */
function pathType(url: URL): string {
  const path = url.pathname.toLowerCase();
  const dot = path.lastIndexOf(".");
  return dot < 0 ? "" : path.slice(dot + 1);
}

/** The address's path ends in a video file's extension (`VIDEO_FILE_TYPES`). */
const videoPath = (url: URL) => (VIDEO_FILE_TYPES as readonly string[]).includes(pathType(url));

/** A video file's address, `"private"` when it names no public host, or null when it isn't one. */
function readFile(source: string): VideoFile | "private" | null {
  const p = parts(source);
  if (p?.url.protocol !== "https:") return null;
  const { url, fragment } = p;
  if (!videoPath(url)) return null;
  if (privateHost(url.hostname)) return "private";
  const start = parseStart(new URLSearchParams(fragment).get("t"));
  url.hash = "";
  const href = url.href;
  return { url: href, shown: href.slice("https://".length), host: url.host, start };
}

/** The video file an address names: https (any port), a public host, and a video file's extension; else null. */
export function videoFile(source: string): VideoFile | null {
  const file = readFile(source);
  return file === "private" ? null : file;
}

/**
 * A `Video`'s `poster` (ADR 0275 §11): the address of a picture as a video file's is checked (https, a named public
 * host, any port), its path ending in `POSTER_FILE_TYPES`, without its fragment; else null. The apps never load it
 * themselves: the server fetches it and makes it small, so the person's device reaches no other site before play.
 */
export function posterOf(source: string | null | undefined): string | null {
  const p = typeof source === "string" ? parts(source) : null;
  if (p?.url.protocol !== "https:") return null;
  if (!(POSTER_FILE_TYPES as readonly string[]).includes(pathType(p.url)) || privateHost(p.url.hostname)) return null;
  p.url.hash = "";
  return p.url.href;
}

/** Why a literal `poster` can't be one (the check's message), or null when it can. */
export const posterProblem = (source: string): string | null => (posterOf(source) ? null : NOT_A_POSTER);

/**
 * What an address looks like, for the words a screen shows when its video can't play (ADR 0275 §11): `site` on
 * YouTube, Vimeo or Loom (one video or not: a playlist too), `file` a video file's (even over http or on a private
 * host), `other` neither.
 */
export function videoAddressKind(source: string): "site" | "file" | "other" {
  const p = parts(source);
  if (!p) return "other";
  const host = p.url.hostname.toLowerCase();
  if (YOUTUBE_HOSTS.has(host) || VIMEO_HOSTS.has(host) || LOOM_HOSTS.has(host)) return "site";
  return videoPath(p.url) ? "file" : "other";
}

/** Why `source` can't be this component's (the check's message), or null when it can. */
export function sourceProblem(type: "Video" | "Embed", source: string): string | null {
  if (type === "Video") {
    const file = readFile(source);
    if (file === "private") return PRIVATE_HOST;
    if (file) return null;
    return embedOf(source) ? EMBED_ADDRESS : NOT_A_FILE;
  }
  if (embedOf(source)) return null;
  return videoFile(source) ? FILE_ADDRESS : NOT_AN_EMBED;
}

/** `90`, `90.5`, `90s`, `1m30s`, `1h2m3s` → whole seconds (at most a day); anything else null. */
export function parseStart(raw: string | null | undefined): number | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase();
  if (SECONDS.test(s)) return Math.min(Math.floor(Number(s)), MAX_VIDEO_SECONDS);
  const m = CLOCK.exec(s);
  if (!m || (m[1] === undefined && m[2] === undefined && m[3] === undefined)) return null;
  const seconds = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return Math.min(seconds, MAX_VIDEO_SECONDS);
}

/** The start a video plays from: its `start` prop, else its address's, else 0; whole seconds within a day. */
export function startAt(own: number | null, fromAddress: number | null): number {
  const n = own ?? fromAddress ?? 0;
  return Number.isFinite(n) ? Math.min(Math.max(Math.floor(n), 0), MAX_VIDEO_SECONDS) : 0;
}

/** A finite number of seconds within a day, or null. */
export function videoSeconds(n: unknown): number | null {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= MAX_VIDEO_SECONDS ? n : null;
}

/** The player's own address: built from the id, the hash and the start only. */
export function embedUrl(video: EmbedVideo, at: { origin: string; start: number }): string {
  const start = startAt(at.start, null);
  const frame = VIDEO_PROVIDERS[video.provider].frame;
  const id = encodeURIComponent(video.id);
  if (video.provider === "youtube") {
    const query = new URLSearchParams({
      enablejsapi: "1",
      origin: at.origin,
      widget_referrer: at.origin,
      rel: "0",
      playsinline: "1",
      autoplay: "1",
    });
    if (start > 0) query.set("start", String(start));
    return `${frame}${id}?${query}`;
  }
  if (video.provider === "vimeo") {
    const hash = video.hash ? `h=${encodeURIComponent(video.hash)}&` : "";
    return `${frame}${id}?${hash}dnt=1&autoplay=1${start > 0 ? `#t=${start}s` : ""}`;
  }
  // Loom takes no start; without `autoplay` its player shows a play key of its own, so the person would press twice.
  return `${frame}${id}?autoplay=1`;
}

/** `0:05`, `4:05`, `1:02:03`. (Not `formatClock`: `@agenteschat/client/lib/format` has one for a time of day.) */
export function formatVideoTime(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

// ── Players ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** One player's messages: the handshake, what it says, and how to pause it. */
export interface PlayerTalk {
  /** Sent to the player again and again (`HELLO_EVERY_MS`, `HELLO_TRIES`) until it answers. */
  readonly hello: readonly string[];
  /** It answered: stop the handshake. */
  readonly heard: boolean;
  /** One message the player sent, as the page relayed it: what it means and what to send back. */
  hear(data: string): { reports: MediaReport[]; reply: string[] };
  /** Pauses it (another video or a voice message started). */
  readonly pause: string;
}

/** YouTube's and Vimeo's players talk; Loom's doesn't (null). */
export function talkFor(video: EmbedVideo, channel: string): PlayerTalk | null {
  if (video.provider === "youtube") return youtubeTalk(channel);
  if (video.provider === "vimeo") return vimeoTalk();
  return null;
}

/** A plain object, or null. */
const recordOf = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** JSON text of an object, at most `max` characters, as that object; anything else null. */
function jsonObject(text: unknown, max: number): Record<string, unknown> | null {
  if (typeof text !== "string" || text.length > max) return null;
  try {
    return recordOf(JSON.parse(text));
  } catch {
    return null;
  }
}

const NOTHING = (): { reports: MediaReport[]; reply: string[] } => ({ reports: [], reply: [] });

const YOUTUBE_EVENTS = new Set(["initialDelivery", "infoDelivery", "onReady", "onStateChange"]);

/**
 * YouTube's iframe player (its widget messages; `channel` is a random id per load). States: 1 playing, 2 paused,
 * 0 ended; 3 buffering, 5 cued and -1 unstarted only change the state.
 */
function youtubeTalk(channel: string): PlayerTalk {
  const command = (func: string, args: unknown[]) =>
    JSON.stringify({ event: "command", func, args, id: channel, channel: "widget" });
  let heard = false;
  let state: number | null = null;
  let time: number | null = null;
  let duration: number | null = null;
  return {
    hello: [JSON.stringify({ event: "listening", id: channel, channel: "widget" })],
    get heard() {
      return heard;
    },
    pause: command("pauseVideo", []),
    hear(data) {
      const msg = jsonObject(data, RELAY_MAX);
      const event = msg?.event;
      if (!msg || typeof event !== "string" || !YOUTUBE_EVENTS.has(event)) return NOTHING();
      const reply: string[] = [];
      if (!heard) {
        heard = true;
        reply.push(command("addEventListener", ["onStateChange"]));
      }
      let next: number | null = null;
      let timed = false;
      if (event === "onStateChange") {
        const info = msg.info;
        const value = typeof info === "number" ? info : recordOf(info)?.playerState;
        if (typeof value === "number") next = value;
      } else if (event === "initialDelivery" || event === "infoDelivery") {
        const info = recordOf(msg.info);
        const d = videoSeconds(info?.duration);
        if (d) duration = d;
        const t = videoSeconds(info?.currentTime);
        if (t !== null) {
          time = t;
          timed = true;
        }
        const playerState = info?.playerState;
        if (typeof playerState === "number") next = playerState;
      }
      const reports: MediaReport[] = [];
      const position = time ?? 0;
      if (next !== null && next !== state) {
        state = next;
        if (next === 1) reports.push({ type: "play", position, duration });
        else if (next === 2) reports.push({ type: "pause", position, duration });
        else if (next === 0) reports.push({ type: "end", duration });
      } else if (timed && state === 1) reports.push({ type: "time", position, duration });
      return { reports, reply };
    },
  };
}

/** The events Vimeo's player is asked for once it says it's ready. */
const VIMEO_EVENTS = ["play", "pause", "ended", "timeupdate"] as const;

/** Vimeo's player (player.js's messages). */
function vimeoTalk(): PlayerTalk {
  let heard = false;
  let playing = false;
  /** A `play`, `pause` or end came: a `timeupdate` while not playing is a seek, not a start. */
  let started = false;
  let position = 0;
  let duration: number | null = null;
  return {
    hello: ['{"method":"ping"}'],
    get heard() {
      return heard;
    },
    pause: '{"method":"pause"}',
    hear(data) {
      const msg = jsonObject(data, RELAY_MAX);
      const event = msg?.event;
      if (!msg || typeof event !== "string") return NOTHING();
      if (event === "ready") {
        if (heard) return NOTHING();
        heard = true;
        const reply = VIMEO_EVENTS.map((value) => JSON.stringify({ method: "addEventListener", value }));
        return { reports: [], reply };
      }
      const info = recordOf(msg.data);
      const seconds = videoSeconds(info?.seconds);
      if (seconds !== null) position = seconds;
      const d = videoSeconds(info?.duration);
      if (d) duration = d;
      const reports: MediaReport[] = [];
      if (event === "play") {
        playing = true;
        started = true;
        reports.push({ type: "play", position, duration });
      } else if (event === "pause") {
        playing = false;
        started = true;
        reports.push({ type: "pause", position, duration });
      } else if (event === "ended" || event === "finish") {
        playing = false;
        started = true;
        reports.push({ type: "end", duration });
      } else if (event === "timeupdate" || event === "playProgress") {
        if (playing) reports.push({ type: "time", position, duration });
        else if (!started) {
          // Started by `autoplay` before it heard what to send: it is playing already.
          playing = true;
          started = true;
          reports.push({ type: "play", position, duration }, { type: "time", position, duration });
        }
      }
      return { reports, reply: [] };
    },
  };
}

// ── The player page ───────────────────────────────────────────────────────────────────────────────────────────────

/** From the host to the player page on the web (the phone calls `window.__agentesVideo` instead). */
export type PageCommand =
  | { agentes: "video"; type: "start"; src: string; title: string }
  | { agentes: "video"; type: "post"; messages: string[] };

/** From the player page to the host. */
export type RelayMessage = { type: "load" } | { type: "player"; data: string };

/** A message from the player page, or null for anything else (a wrong `nonce` on the phone, a size, a shape). */
export function readRelay(raw: unknown, nonce: string | null): RelayMessage | null {
  const msg = typeof raw === "string" ? jsonObject(raw, RELAY_MAX + 1024) : recordOf(raw);
  if (msg?.agentes !== "video") return null;
  if (nonce !== null && msg.nonce !== nonce) return null;
  if (msg.type === "load") return { type: "load" };
  if (msg.type === "player" && typeof msg.data === "string" && msg.data.length <= RELAY_MAX) {
    return { type: "player", data: msg.data };
  }
  return null;
}
