import { describe, expect, test } from "bun:test";
import {
  EMBED_FRAME_SOURCES,
  type EmbedVideo,
  embedOf,
  embedUrl,
  formatVideoTime,
  MAX_VIDEO_SECONDS,
  type PlayerTalk,
  parseStart,
  posterOf,
  posterProblem,
  RELAY_MAX,
  readRelay,
  sourceProblem,
  startAt,
  talkFor,
  videoAddressKind,
  videoFile,
  videoSeconds,
} from "../src/video";

const ID = "dQw4w9WgXcQ";
const LOOM = "0123456789abcdef0123456789abcdef";

const youtube = (start: number | null = null): EmbedVideo => ({ provider: "youtube", id: ID, hash: null, start });
const vimeo = (hash: string | null = null, start: number | null = null): EmbedVideo => ({
  provider: "vimeo",
  id: "76979871",
  hash,
  start,
});
const loom: EmbedVideo = { provider: "loom", id: LOOM, hash: null, start: null };

const EMBED_ADDRESS = "a YouTube, Vimeo or Loom address plays with Embed";
const NOT_A_FILE = "Video plays a video file at an https address (.mp4, .webm, .mov, .m4v, .ogg or .ogv)";
const FILE_ADDRESS = "a video file's address plays with Video";
const NOT_AN_EMBED = "Embed plays a YouTube, Vimeo or Loom address";
const PRIVATE_HOST = "a video file's address must name a public host, not an IP address or localhost";

describe("embedOf", () => {
  test("YouTube addresses, as copied from the browser", () => {
    expect(embedOf(`https://www.youtube.com/watch?v=${ID}`)).toEqual(youtube());
    expect(embedOf(`https://m.youtube.com/watch?v=${ID}&list=PL123`)).toEqual(youtube());
    expect(embedOf(`https://youtu.be/${ID}?t=1m30s`)).toEqual(youtube(90));
    expect(embedOf(`https://www.youtube.com/shorts/${ID}`)).toEqual(youtube());
    expect(embedOf(`https://www.youtube.com/live/${ID}`)).toEqual(youtube());
    expect(embedOf(`https://www.youtube.com/embed/${ID}?start=42`)).toEqual(youtube(42));
    expect(embedOf(`https://www.youtube-nocookie.com/embed/${ID}`)).toEqual(youtube());
    expect(embedOf(`  https://youtube.com/watch?v=${ID}  `)).toEqual(youtube());
  });

  test("Vimeo addresses, an unlisted one's hash included", () => {
    expect(embedOf("https://vimeo.com/76979871")).toEqual(vimeo());
    expect(embedOf("https://vimeo.com/76979871/8272103f6e")).toEqual(vimeo("8272103f6e"));
    expect(embedOf("https://player.vimeo.com/video/76979871?h=8272103f6e")).toEqual(vimeo("8272103f6e"));
    expect(embedOf("https://player.vimeo.com/video/76979871?h=")).toEqual(vimeo());
    expect(embedOf("https://vimeo.com/video/76979871")).toEqual(vimeo());
    expect(embedOf("https://vimeo.com/channels/staffpicks/76979871")).toEqual(vimeo());
    expect(embedOf("https://vimeo.com/groups/name/videos/76979871")).toEqual(vimeo());
    expect(embedOf("https://vimeo.com/76979871#t=1m2s")).toEqual(vimeo(null, 62));
    // A wrong hash is no video: the player would refuse it.
    expect(embedOf("https://vimeo.com/76979871/not-a-hash")).toBeNull();
  });

  test("Loom addresses, a title before the id included; a Loom never starts later", () => {
    expect(embedOf(`https://www.loom.com/share/${LOOM}`)).toEqual(loom);
    expect(embedOf(`https://www.loom.com/share/Weekly-demo-${LOOM}?sid=x`)).toEqual(loom);
    expect(embedOf(`https://www.loom.com/embed/${LOOM}`)).toEqual(loom);
    expect(embedOf(`https://loom.com/share/${LOOM}?t=30`)).toEqual(loom);
    expect(embedOf("https://www.loom.com/share/weekly-demo")).toBeNull();
  });
});

describe("videoFile", () => {
  test("a video file at an https address: played without its fragment, shown whole", () => {
    expect(videoFile("https://cdn.acme.example/v/intro.mp4?token=abc#t=30")).toEqual({
      url: "https://cdn.acme.example/v/intro.mp4?token=abc",
      shown: "cdn.acme.example/v/intro.mp4?token=abc",
      host: "cdn.acme.example",
      start: 30,
    });
    for (const type of ["WEBM", "mov", "m4v", "ogg", "ogv"]) {
      expect(videoFile(`https://cdn.acme.example/a.${type}`)?.url).toBe(`https://cdn.acme.example/a.${type}`);
    }
    // A port is fine for a file.
    expect(videoFile("https://cdn.acme.example:8443/a.mp4")).toEqual({
      url: "https://cdn.acme.example:8443/a.mp4",
      shown: "cdn.acme.example:8443/a.mp4",
      host: "cdn.acme.example:8443",
      start: null,
    });
    expect(embedOf("https://cdn.acme.example/a.mp4")).toBeNull();
  });

  test("a file comes from a public host: never an IP address or localhost (ADR 0275 §11)", () => {
    for (const source of [
      "https://192.168.0.10/a.mp4",
      "https://127.0.0.1/a.mp4",
      "https://[::1]/a.mp4",
      "https://localhost/a.mp4",
      "https://cdn.localhost/a.mp4",
      // Other ways to write an IP address, which the address reader turns into the usual one (on the phone too, where
      // it is a polyfill), and names with the root's trailing dot.
      "https://0x7f.1/a.mp4",
      "https://127.1/a.mp4",
      "https://2130706433/a.mp4",
      "https://0.0.0.0/a.mp4",
      "https://127.0.0.1./a.mp4",
      "https://[::ffff:127.0.0.1]/a.mp4",
      "https://localhost./a.mp4",
    ]) {
      expect({ source, file: videoFile(source), problem: sourceProblem("Video", source) }).toEqual({
        source,
        file: null,
        problem: PRIVATE_HOST,
      });
    }
    expect(videoFile("https://videos.acme.example/a.mp4")?.host).toBe("videos.acme.example");
  });
});

describe("posterOf", () => {
  test("a picture at an https address on a named host, without its fragment (ADR 0275 §11)", () => {
    expect(posterOf("https://cdn.acme.example/covers/intro.jpg")).toBe("https://cdn.acme.example/covers/intro.jpg");
    expect(posterOf("https://cdn.acme.example/c/a.WEBP?v=2#top")).toBe("https://cdn.acme.example/c/a.WEBP?v=2");
    expect(posterOf("https://cdn.acme.example/c/a.png")).not.toBeNull();
    expect(posterProblem("https://cdn.acme.example/c/a.jpeg")).toBeNull();
    for (const source of [
      "http://cdn.acme.example/c/a.jpg",
      "https://cdn.acme.example/c/a.gif",
      "https://cdn.acme.example/c/a.svg",
      "https://cdn.acme.example/c/page",
      "https://127.0.0.1/a.jpg",
      "https://localhost/a.jpg",
      "https://[::1]/a.png",
      "https://10.1.2.3/a.webp",
      "data:image/png;base64,AAAA",
      "",
    ]) {
      expect([source, posterOf(source)]).toEqual([source, null]);
      expect(posterProblem(source)).toContain("poster is a picture at an https address");
    }
    expect(posterOf(null)).toBeNull();
    expect(posterOf(undefined)).toBeNull();
  });
});

describe("addresses that are neither", () => {
  test("no file and no site's video", () => {
    for (const source of [
      "http://cdn.acme.example/a.mp4",
      "https://acme.example/video",
      "https://acme.example/a.mp4.html",
      "https://user:pw@cdn.acme.example/a.mp4",
      `https://user@www.youtube.com/watch?v=${ID}`,
      "https://www.youtube.com/playlist?list=PL123",
      "https://www.youtube.com/@acme",
      "https://youtu.be/abc",
      "https://www.youtube.com/embed/videoseries?list=PL123",
      `https://www.youtube.com:8443/watch?v=${ID}`,
      "https://vimeo.com/showcase/123",
      "https://vimeo.com/acme",
      "https://www.dailymotion.com/video/x7tgad0",
      "javascript:alert(1)",
      "data:video/mp4;base64,AA==",
      `https://www.youtube.com/watch?v=${ID}&pad=${"a".repeat(2100)}`,
      "",
      // A site's name inside another host's.
      `https://www.youtube.com.evil.example/watch?v=${ID}`,
      `https://youtube.com.evil.example/embed/${ID}`,
      "https://vimeo.com.evil.example/76979871",
      `https://www.loom.com.evil.example/share/${LOOM}`,
      // A backslash ends the host (it is a slash in a web address): the host is the one before it.
      `https://evil.example\\@www.youtube.com/watch?v=${ID}`,
      // …and after it is the path: `/@evil.example/watch` is no video's.
      `https://www.youtube.com\\@evil.example/watch?v=${ID}`,
    ]) {
      expect({ source, embed: embedOf(source), file: videoFile(source) }).toEqual({ source, embed: null, file: null });
    }
  });

  test("what one looks like, for the words a screen shows when it can't play (ADR 0275 §11)", () => {
    // On a site, one video or not.
    for (const source of [
      "https://www.youtube.com/playlist?list=PL123",
      `https://www.youtube.com:8443/watch?v=${ID}`,
      "https://vimeo.com/showcase/123",
      `https://www.loom.com/share/${LOOM}`,
    ]) {
      expect({ source, kind: videoAddressKind(source) }).toEqual({ source, kind: "site" });
    }
    // A video file's, even one this app won't fetch.
    for (const source of ["http://cdn.acme.example/a.mp4", "https://127.0.0.1/a.webm", "https://localhost/a.MOV"]) {
      expect({ source, kind: videoAddressKind(source) }).toEqual({ source, kind: "file" });
    }
    for (const source of [
      "https://www.dailymotion.com/video/x7tgad0",
      "https://acme.example/a.mp4.html",
      `https://www.youtube.com.evil.example/watch?v=${ID}`,
      "javascript:alert(1)",
      "not an address",
      "",
    ]) {
      expect({ source, kind: videoAddressKind(source) }).toEqual({ source, kind: "other" });
    }
  });
});

describe("sourceProblem", () => {
  test("says which component plays an address", () => {
    const file = "https://cdn.acme.example/a.mp4";
    const site = `https://youtu.be/${ID}`;
    expect(sourceProblem("Video", file)).toBeNull();
    expect(sourceProblem("Embed", site)).toBeNull();
    expect(sourceProblem("Video", site)).toBe(EMBED_ADDRESS);
    expect(sourceProblem("Video", "https://acme.example/video")).toBe(NOT_A_FILE);
    expect(sourceProblem("Embed", file)).toBe(FILE_ADDRESS);
    expect(sourceProblem("Embed", "https://www.dailymotion.com/video/x7tgad0")).toBe(NOT_AN_EMBED);
    expect(sourceProblem("Embed", "https://127.0.0.1/a.mp4")).toBe(NOT_AN_EMBED);
  });
});

describe("starts", () => {
  test("parseStart reads seconds and h/m/s, at most a day", () => {
    expect(parseStart("90")).toBe(90);
    expect(parseStart("90.9")).toBe(90);
    expect(parseStart("90s")).toBe(90);
    expect(parseStart("1m30s")).toBe(90);
    expect(parseStart("1h2m3s")).toBe(3723);
    expect(parseStart(" 1M30S ")).toBe(90);
    expect(parseStart("200000")).toBe(MAX_VIDEO_SECONDS);
    for (const raw of ["", "abc", "1m30", "-5", "1e3", null, undefined]) expect(parseStart(raw)).toBeNull();
  });

  test("startAt: the prop wins, 0 included; else the address's; whole seconds within a day", () => {
    expect(startAt(0, 90)).toBe(0);
    expect(startAt(12.7, 90)).toBe(12);
    expect(startAt(null, 90)).toBe(90);
    expect(startAt(null, null)).toBe(0);
    expect(startAt(-5, 90)).toBe(0);
    expect(startAt(100_000, null)).toBe(MAX_VIDEO_SECONDS);
    expect(startAt(Number.NaN, 90)).toBe(0);
  });

  test("videoSeconds takes a finite number within a day", () => {
    expect(videoSeconds(12.5)).toBe(12.5);
    expect(videoSeconds(0)).toBe(0);
    for (const v of [-1, MAX_VIDEO_SECONDS + 1, Number.NaN, Number.POSITIVE_INFINITY, "12", null, undefined]) {
      expect(videoSeconds(v)).toBeNull();
    }
  });

  test("formatVideoTime", () => {
    expect([5, 245, 3723, -1, Number.NaN].map(formatVideoTime)).toEqual(["0:05", "4:05", "1:02:03", "0:00", "0:00"]);
  });
});

describe("embedUrl", () => {
  const origin = "http://localhost:3000";
  const query = "origin=http%3A%2F%2Flocalhost%3A3000&widget_referrer=http%3A%2F%2Flocalhost%3A3000";
  const player = `https://www.youtube-nocookie.com/embed/${ID}?enablejsapi=1&${query}&rel=0&playsinline=1&autoplay=1`;

  test("YouTube's player, with and without a start", () => {
    expect(embedUrl(youtube(), { origin, start: 0 })).toBe(player);
    expect(embedUrl(youtube(), { origin, start: 90.6 })).toBe(`${player}&start=90`);
  });

  test("Vimeo's, with an unlisted video's hash and a start", () => {
    const url = embedUrl(vimeo("8272103f6e"), { origin, start: 62 });
    expect(url).toBe("https://player.vimeo.com/video/76979871?h=8272103f6e&dnt=1&autoplay=1#t=62s");
    expect(embedUrl(vimeo(), { origin, start: 0 })).toBe("https://player.vimeo.com/video/76979871?dnt=1&autoplay=1");
  });

  test("Loom's plays at the press (one press, not its own play key too), and takes no start", () => {
    expect(embedUrl(loom, { origin, start: 30 })).toBe(`https://www.loom.com/embed/${LOOM}?autoplay=1`);
  });

  test("the player page frames only the three players", () => {
    expect(EMBED_FRAME_SOURCES).toEqual([
      "https://www.youtube-nocookie.com/embed/",
      "https://player.vimeo.com/video/",
      "https://www.loom.com/embed/",
    ]);
  });
});

describe("talkFor", () => {
  const say = (message: unknown) => JSON.stringify(message);

  test("YouTube: the handshake, then states and times", () => {
    const talk = talkFor(youtube(), "c1") as PlayerTalk;
    const hear = (message: unknown) => talk.hear(say(message)).reports;
    const command = (func: string, args: string[]) =>
      say({ event: "command", func, args, id: "c1", channel: "widget" });
    expect(talk.hello).toEqual([say({ event: "listening", id: "c1", channel: "widget" })]);
    expect(talk.heard).toBe(false);
    const listen = command("addEventListener", ["onStateChange"]);
    expect(talk.hear(say({ event: "onReady", info: null }))).toEqual({ reports: [], reply: [listen] });
    expect(talk.heard).toBe(true);
    const playing = { event: "infoDelivery", info: { playerState: 1, currentTime: 12, duration: 600 } };
    expect(hear(playing)).toEqual([{ type: "play", position: 12, duration: 600 }]);
    const time = { event: "infoDelivery", info: { currentTime: 13 } };
    expect(hear(time)).toEqual([{ type: "time", position: 13, duration: 600 }]);
    expect(hear({ event: "onStateChange", info: 2 })).toEqual([{ type: "pause", position: 13, duration: 600 }]);
    expect(hear({ event: "onStateChange", info: 2 })).toEqual([]);
    expect(hear({ event: "infoDelivery", info: { currentTime: 14 } })).toEqual([]);
    expect(hear({ event: "onStateChange", info: { playerState: 0 } })).toEqual([{ type: "end", duration: 600 }]);
    expect(talk.pause).toBe(command("pauseVideo", []));
  });

  test("YouTube: the handshake is answered only once, and garbage says nothing", () => {
    const talk = talkFor(youtube(), "c1") as PlayerTalk;
    const huge = say({ event: "onReady", pad: "x".repeat(RELAY_MAX) });
    for (const data of ["not json", "[1,2]", "null", say({ event: "other" }), huge]) {
      expect(talk.hear(data)).toEqual({ reports: [], reply: [] });
    }
    expect(talk.heard).toBe(false);
    expect(talk.hear(say({ event: "initialDelivery", info: { duration: 600 } })).reply).toHaveLength(1);
    expect(talk.hear(say({ event: "initialDelivery", info: { duration: 600 } })).reply).toEqual([]);
    expect(talk.heard).toBe(true);
  });

  test("Vimeo: ping, ready once, then its events", () => {
    const talk = talkFor(vimeo(), "c1") as PlayerTalk;
    const hear = (event: string, data?: unknown) => talk.hear(say({ event, data })).reports;
    expect(talk.hello).toEqual(['{"method":"ping"}']);
    const subscribe = ["play", "pause", "ended", "timeupdate"].map((value) =>
      say({ method: "addEventListener", value }),
    );
    expect(talk.hear(say({ event: "ready" }))).toEqual({ reports: [], reply: subscribe });
    expect(talk.heard).toBe(true);
    expect(talk.hear(say({ event: "ready" }))).toEqual({ reports: [], reply: [] });
    expect(hear("play", { seconds: 3, duration: 42 })).toEqual([{ type: "play", position: 3, duration: 42 }]);
    expect(hear("timeupdate", { seconds: 4.2, duration: 42 })).toEqual([{ type: "time", position: 4.2, duration: 42 }]);
    expect(hear("pause", { seconds: 5 })).toEqual([{ type: "pause", position: 5, duration: 42 }]);
    // A seek while paused: no time watched.
    expect(hear("timeupdate", { seconds: 9 })).toEqual([]);
    expect(hear("finish", { seconds: 42 })).toEqual([{ type: "end", duration: 42 }]);
    expect(talk.pause).toBe('{"method":"pause"}');
  });

  test("Vimeo started by autoplay before it heard what to send: its first timeupdate is a play", () => {
    const talk = talkFor(vimeo(), "c1") as PlayerTalk;
    const hear = (event: string, data?: unknown) => talk.hear(say({ event, data })).reports;
    expect(hear("timeupdate", { seconds: 1.5, duration: 42 })).toEqual([
      { type: "play", position: 1.5, duration: 42 },
      { type: "time", position: 1.5, duration: 42 },
    ]);
    expect(hear("playProgress", { seconds: 2.5 })).toEqual([{ type: "time", position: 2.5, duration: 42 }]);
  });

  test("Loom's player says nothing", () => {
    expect(talkFor(loom, "c1")).toBeNull();
  });
});

describe("readRelay", () => {
  test("only the player page's messages", () => {
    const player = JSON.stringify({ agentes: "video", type: "player", data: "{}" });
    expect(readRelay({ agentes: "video", type: "load" }, null)).toEqual({ type: "load" });
    expect(readRelay(player, null)).toEqual({ type: "player", data: "{}" });
    expect(readRelay({ agentes: "other", type: "load" }, null)).toBeNull();
    expect(readRelay({ agentes: "video", type: "start" }, null)).toBeNull();
    expect(readRelay({ agentes: "video", type: "player", data: 5 }, null)).toBeNull();
    expect(readRelay({ agentes: "video", type: "player", data: "x".repeat(RELAY_MAX + 1) }, null)).toBeNull();
    const padded = JSON.stringify({ agentes: "video", type: "load", pad: "x".repeat(RELAY_MAX + 1024) });
    expect(readRelay(padded, null)).toBeNull();
    for (const raw of ["not json", [{ agentes: "video", type: "load" }], null, 5]) {
      expect(readRelay(raw, null)).toBeNull();
    }
  });

  test("on the phone, each message carries the load's nonce", () => {
    const load = (nonce?: string) => JSON.stringify({ agentes: "video", type: "load", nonce });
    expect(readRelay(load("n1"), "n1")).toEqual({ type: "load" });
    expect(readRelay(load("n2"), "n1")).toBeNull();
    expect(readRelay(load(), "n1")).toBeNull();
    // On the web there's no nonce to check.
    expect(readRelay(load("n2"), null)).toEqual({ type: "load" });
  });
});
