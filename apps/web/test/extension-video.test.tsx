import { afterAll, afterEach, beforeAll, describe, expect, jest, test } from "bun:test";
import { domWindow, setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { type Bundle, EMBED_ANSWER_MS, type PageCommand, readPackage } from "@agenteschat/ato";
import { claimPlayback, releasePlayback } from "@agenteschat/ui";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, fakeExtensionsOf, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/**
 * An extension's videos on the web (ADR 0275 §11): a cover until the person presses play, a file in the app's own
 * player, a YouTube, Vimeo or Loom video in the server's player page, what they play saved by the view's `progress`,
 * an address that can't play said so, and what a package with videos may do in its install review.
 */

afterEach(() => cleanup());

// No frame loads here: the player page is stubbed, as its own test covers it on the server.
let framesLoaded = false;
beforeAll(() => {
  const settings = domWindow().happyDOM.settings;
  framesLoaded = settings.enableIframePageLoading;
  settings.enableIframePageLoading = false;
});
afterAll(() => {
  domWindow().happyDOM.settings.enableIframePageLoading = framesLoaded;
});

const ORIGIN = "http://localhost:3000";
const click = (el: Element) => act(async () => fireEvent.click(el));
const dialog = () => screen().getAllByRole("dialog").at(-1) as HTMLElement;
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

/** A video's `progress`: one record of where it is. */
const save = (video: string) => ({
  "data.insert": "progress",
  values: { video, position: "=position", percent: "=percent" },
});

const WELCOME = {
  type: "Embed",
  source: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  title: "Welcome",
  start: 90,
  on: { progress: save("welcome") },
};
const INTRO = {
  type: "Video",
  source: "https://cdn.acme.example/v/intro.mp4",
  title: "Intro",
  start: 90,
  on: { progress: save("intro") },
};
const DEMO = { type: "Embed", source: "https://www.loom.com/share/0123456789abcdef0123456789abcdef", title: "Demo" };
// From a formula: a literal address that isn't a video is refused at install.
const ELSEWHERE = { type: "Embed", source: "=state.elsewhere", title: "Elsewhere" };
/** Shown until the page's "Hide" is pressed: its box goes while the screen stays. */
const hideable = (node: object) => ({ ...node, visible: "=!state.hide" });
const HIDE = { type: "Button", label: "Hide", on: { press: { set: { hide: true } } } };

interface LessonsOptions {
  version?: string;
  /** Its video file and no site's player. */
  filesOnly?: boolean;
  /** The page's parts instead of its four videos. */
  children?: object[];
}

/** A package with videos, read as the server reads it. */
function lessons(options: LessonsOptions = {}): Bundle {
  const read = readPackage([
    {
      path: "extension.json",
      bytes: encode({
        ato: "2026-12",
        id: "acme.lessons",
        version: options.version ?? "1.0.0",
        name: "Lessons",
        publisher: { name: "Acme" },
        pages: [{ view: "home", label: "Lessons" }],
      }),
    },
    {
      path: "data/schema.json",
      bytes: encode({
        ato: "2026-12",
        tables: {
          progress: {
            label: "Progress",
            item: "Progress",
            title: "video",
            fields: {
              video: { type: "text", label: "Video", required: true },
              position: { type: "number", label: "Position" },
              percent: { type: "number", label: "Percent" },
            },
          },
        },
      }),
    },
    {
      path: "views/home.json",
      bytes: encode({
        ato: "2026-12",
        state: {
          elsewhere: "https://www.dailymotion.com/video/x7tgad0",
          file: "https://cdn.acme.example/v/intro.mp4",
          site: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          hide: false,
        },
        root: {
          type: "Page",
          title: "Lessons",
          children: options.children ?? (options.filesOnly ? [INTRO] : [WELCOME, INTRO, DEMO, ELSEWHERE]),
        },
      }),
    },
  ]);
  if (!read.ok) throw new Error(`the Lessons package should read: ${JSON.stringify(read.issues)}`);
  return read.bundle;
}

function extensionsApi() {
  const state = seedState();
  const api = createFakeApi(state);
  const ext = fakeExtensionsOf.get(api);
  if (!ext) throw new Error("no extensions fake");
  return { state, api, ext };
}

/** The Lessons page, installed. */
async function openLessons(options: LessonsOptions = {}) {
  const { state, api, ext } = extensionsApi();
  ext.add(lessons(options));
  await renderApp(`/org/${ORG_ID}/extensions/ext-1/home`, { api });
  await settle(10);
  return { ext, state };
}

/** A message as the window gets it: from `source`, at `origin`. */
const message = (data: unknown, source: unknown, origin = ORIGIN) =>
  act(async () => {
    window.dispatchEvent(new MessageEvent("message", { data, source: source as MessageEventSource, origin }));
  });

/** Welcome pressed and its player page loaded: what the app posts to the page, and the player's words relayed. */
async function playWelcome() {
  await click(screen().getByRole("button", { name: "Tocar: Welcome" }));
  const frame = document.querySelector(".ext-video iframe") as HTMLIFrameElement;
  const posted: PageCommand[] = [];
  const page = { postMessage: (command: PageCommand) => posted.push(command) };
  Object.defineProperty(frame, "contentWindow", { configurable: true, value: page });
  await act(async () => fireEvent.load(frame));
  await message({ agentes: "video", type: "load" }, page);
  const player = (info: Record<string, number>) =>
    message({ agentes: "video", type: "player", data: JSON.stringify({ event: "infoDelivery", info }) }, page);
  return { posted, player };
}

/** A stylesheet's text, its comments left out. */
const stylesheet = async (path: string) =>
  (await Bun.file(new URL(path, import.meta.url).pathname).text()).replace(/\/\*[\s\S]*?\*\//g, "");
/** The body of the first rule whose selector is `selector`. */
const ruleOf = (css: string, selector: string) =>
  css.split(new RegExp(`\\n *${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{`))[1]?.split("}")[0] ?? "";

describe("an extension's videos", () => {
  test("a cover per video until the press, nothing loaded: its title, where it's from, where it starts", async () => {
    await openLessons();
    const page = document.querySelector(".ext-frame") as HTMLElement;
    expect(page.querySelector("iframe")).toBeNull();
    expect(page.querySelector("video")).toBeNull();
    // A file's whole address: it may carry what a formula put in it, so it's seen before it plays.
    const intro = screen().getByRole("button", { name: "Tocar: Intro" });
    expect(intro.textContent).toContain("Intro");
    expect(intro.textContent).toContain("cdn.acme.example/v/intro.mp4");
    expect(intro.textContent).toContain("cdn.acme.example/v/intro.mp4 · começa em 1:30");
    const welcome = screen().getByRole("button", { name: "Tocar: Welcome" });
    expect(welcome.textContent).toContain("YouTube · começa em 1:30");
    // Loom's player takes no start.
    const demo = screen().getByRole("button", { name: "Tocar: Demo" });
    expect(demo.textContent).toContain("Loom");
    expect(demo.textContent).not.toContain("começa em");
  });

  test("a cover's picture comes from this server, asked by the video's address; nothing reaches the site before play", async () => {
    await openLessons({
      children: [
        WELCOME,
        DEMO,
        { ...INTRO, poster: "https://cdn.acme.example/covers/intro.jpg" },
        { ...INTRO, title: "Bare" },
      ],
    });
    const page = document.querySelector(".ext-frame") as HTMLElement;
    const pictureOf = (name: string) =>
      screen()
        .getByRole("button", { name: `Tocar: ${name}` })
        .closest(".ext-video")
        ?.querySelector<HTMLImageElement>("img.ext-video__picture") ?? null;
    const cover = (source: string) =>
      `/api/app/organizations/${ORG_ID}/extensions/ext-1/cover?${new URLSearchParams({ source, width: "480" })}`;
    // A site's video by its address, a file by its poster; a file with none keeps the plain cover.
    expect(pictureOf("Welcome")?.getAttribute("src")).toBe(cover(WELCOME.source));
    expect(pictureOf("Demo")?.getAttribute("src")).toBe(cover(DEMO.source));
    expect(pictureOf("Intro")?.getAttribute("src")).toBe(cover("https://cdn.acme.example/covers/intro.jpg"));
    expect(pictureOf("Bare")).toBeNull();
    // Decorative (the button names the video), and nothing on the page points at a video site or the poster's host.
    expect(pictureOf("Welcome")?.getAttribute("alt")).toBe("");
    const addresses = [...page.querySelectorAll("[src], [href], [srcset], [poster]")].flatMap((el) =>
      ["src", "href", "srcset", "poster"].map((a) => el.getAttribute(a) ?? ""),
    );
    expect(addresses.filter((a) => /^(https?:)?\/\//.test(a))).toEqual([]);
    // Shown once it arrives, the scrim and the light words with it; a picture that fails leaves the plain cover.
    const welcome = pictureOf("Welcome") as HTMLImageElement;
    expect(welcome.closest(".ext-video")?.hasAttribute("data-picture")).toBe(false);
    await act(async () => fireEvent.load(welcome));
    expect(welcome.closest(".ext-video")?.hasAttribute("data-picture")).toBe(true);
    const demo = pictureOf("Demo") as HTMLImageElement;
    await act(async () => fireEvent.error(demo));
    expect(pictureOf("Demo")).toBeNull();
    expect(screen().getByRole("button", { name: "Tocar: Demo" }).textContent).toContain("Loom");
    // The picture lies under the cover's words in the same box: nothing moves when it arrives.
    const css = await stylesheet("../src/components/extensions/extensions.css");
    expect(ruleOf(css, ".ext-video__picture")).toContain("position: absolute");
    expect(ruleOf(css, ".ext-video__picture")).toContain("opacity: 0");
  });

  test("a cover grows with its words: the address is never cut off, nor under the play key", async () => {
    // A long address (a signed link, or data a formula put in it): its host and its end are both on the cover.
    const token = "a".repeat(1500);
    await openLessons({ children: [{ ...INTRO, source: `https://cdn.acme.example/v/intro.mp4?token=${token}` }] });
    const cover = screen().getByRole("button", { name: "Tocar: Intro" });
    expect(cover.textContent).toContain(`cdn.acme.example/v/intro.mp4?token=${token}`);
    const css = await stylesheet("../src/components/extensions/extensions.css");
    // The box takes the cover's height; the cover is 16:9 at least, and clips nothing, so it grows past that.
    expect(ruleOf(css, ".ext-video[data-cover]")).toContain("aspect-ratio: auto");
    const rule = ruleOf(css, ".ext-video__cover");
    expect(rule).toContain("aspect-ratio: 16 / 9");
    expect(rule).not.toContain("overflow");
    expect(rule).not.toContain("position: absolute");
    // The page's type, not a button's.
    expect(rule).toContain("font: inherit");
    // The play key and the words in rows of their own: nothing lies over anything.
    expect(rule).toContain("grid-template-rows: 1fr auto 1fr");
    expect(ruleOf(css, ".ext-video__cover .ac-video__big")).toContain("position: static");
    expect(ruleOf(css, ".ext-video__caption")).not.toContain("position: absolute");
    expect(ruleOf(css, ".ext-video__meta")).toContain("overflow-wrap: anywhere");
  });

  test("a site's video plays in the server's player page, heard only from its frame; its progress saved", async () => {
    const { ext } = await openLessons();
    await click(screen().getByRole("button", { name: "Tocar: Welcome" }));
    const frame = document.querySelector(".ext-video iframe") as HTMLIFrameElement;
    expect(frame.getAttribute("src")).toBe("/embed/video");
    expect(frame.getAttribute("title")).toBe("Welcome");
    expect(frame.getAttribute("allow")).toContain("autoplay");
    expect(frame.getAttribute("allow")).toContain("fullscreen");
    expect(frame.hasAttribute("allowfullscreen")).toBe(true);

    // The page in the frame: what the app posts to it.
    const posted: { message: PageCommand; origin: string }[] = [];
    const page = { postMessage: (command: PageCommand, origin: string) => posted.push({ message: command, origin }) };
    Object.defineProperty(frame, "contentWindow", { configurable: true, value: page });
    await act(async () => fireEvent.load(frame));
    expect(posted).toEqual([
      {
        message: {
          agentes: "video",
          type: "start",
          src: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1&origin=http%3A%2F%2Flocalhost%3A3000&widget_referrer=http%3A%2F%2Flocalhost%3A3000&rel=0&playsinline=1&autoplay=1&start=90",
          title: "Welcome",
        },
        origin: ORIGIN,
      },
    ]);

    // Anyone else saying the player loaded is not heard: another window, or the page's frame at another origin.
    const loaded = { agentes: "video", type: "load" };
    await message(loaded, window);
    await message(loaded, page, "https://acme.example");
    expect(posted).toHaveLength(1);
    // Until then the frame is black: the kit's waiting mark is over it.
    const waiting = () => frame.parentElement?.querySelector(".ac-video__waiting") ?? null;
    expect(waiting()).not.toBeNull();
    // The page says it: the handshake with YouTube's player starts.
    await message(loaded, page);
    expect(waiting()).toBeNull();
    const hello = posted[1]?.message;
    if (hello?.type !== "post") throw new Error("no handshake posted");
    expect(JSON.parse(hello.messages[0] ?? "")).toMatchObject({ event: "listening", channel: "widget" });

    // What the player says, relayed: it answers (and is asked for its state changes), plays, and its time goes on.
    const player = (info: Record<string, number>) =>
      message({ agentes: "video", type: "player", data: JSON.stringify({ event: "infoDelivery", info }) }, page);
    await player({ playerState: 1, currentTime: 0, duration: 600 });
    const sent = posted.flatMap((p) => (p.message.type === "post" ? p.message.messages : []));
    expect(sent.map((m) => JSON.parse(m).func)).toContain("addEventListener");
    for (let s = 1; s <= 11; s++) await player({ currentTime: s });
    await settle(10);
    // Ten seconds watched: one save, where it was.
    expect(ext.records.get("ext-1")?.get("progress")).toEqual([
      expect.objectContaining({ video: "welcome", position: 10, percent: 1 }),
    ]);
  });

  test("a video file plays in the app's player from its start, and the listeners are on before it plays", async () => {
    const { ext } = await openLessons();
    await click(screen().getByRole("button", { name: "Tocar: Intro" }));
    const video = document.querySelector(".ext-video video") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBe("https://cdn.acme.example/v/intro.mp4#t=90");
    // The press played it, and that first `play` was heard: the time reports after it count as watched.
    expect(video.paused).toBe(false);
    Object.defineProperty(video, "duration", { configurable: true, value: 600 });
    for (let s = 1; s <= 10; s++) {
      video.currentTime = s;
      await act(async () => fireEvent.timeUpdate(video));
    }
    await settle(10);
    expect(ext.records.get("ext-1")?.get("progress")).toEqual([
      expect.objectContaining({ video: "intro", position: 10, percent: 1 }),
    ]);
  });

  test("a Loom can't be paused: something else starting puts its cover back", async () => {
    await openLessons();
    await click(screen().getByRole("button", { name: "Tocar: Demo" }));
    expect(document.querySelector(".ext-video iframe")?.getAttribute("title")).toBe("Demo");
    // Another video, or a voice message, starts.
    const other = () => {};
    await act(async () => claimPlayback(other));
    releasePlayback(other);
    expect(document.querySelector(".ext-video iframe")).toBeNull();
    expect(screen().getByRole("button", { name: "Tocar: Demo" })).toBeTruthy();
  });

  test("one plays at a time: a site's video playing pauses a file, and gives way to what starts next", async () => {
    await openLessons();
    const welcome = await playWelcome();
    // The file pressed while the site's player only loaded: it plays.
    await click(screen().getByRole("button", { name: "Tocar: Intro" }));
    const video = document.querySelector(".ext-video video") as HTMLVideoElement;
    expect(video.paused).toBe(false);
    // YouTube's player says it plays: the file pauses.
    await welcome.player({ playerState: 1, currentTime: 0, duration: 600 });
    expect(video.paused).toBe(true);
    // Something else starts (another video, a voice message): YouTube's player is told to pause.
    const other = () => {};
    await act(async () => claimPlayback(other));
    releasePlayback(other);
    const last = welcome.posted.at(-1);
    if (last?.type !== "post") throw new Error("nothing posted to the player");
    expect(last.messages.map((m) => JSON.parse(m).func)).toEqual(["pauseVideo"]);
  });

  test("a video's box gone while its screen stays saves where each one was", async () => {
    const { ext } = await openLessons({ children: [hideable(WELCOME), hideable(INTRO), HIDE] });
    const welcome = await playWelcome();
    await welcome.player({ playerState: 1, currentTime: 0, duration: 600 });
    for (let s = 1; s <= 5; s++) await welcome.player({ currentTime: s });
    await click(screen().getByRole("button", { name: "Tocar: Intro" }));
    const video = document.querySelector(".ext-video video") as HTMLVideoElement;
    Object.defineProperty(video, "duration", { configurable: true, value: 600 });
    for (let s = 1; s <= 5; s++) {
      video.currentTime = s;
      await act(async () => fireEvent.timeUpdate(video));
    }
    await settle(4);
    // Five seconds each: too soon for a save while they play.
    expect(ext.records.get("ext-1")?.get("progress") ?? []).toEqual([]);
    await click(screen().getByRole("button", { name: "Hide" }));
    await settle(10);
    expect(document.querySelector(".ext-video")).toBeNull();
    const saved = ext.records.get("ext-1")?.get("progress") ?? [];
    expect(saved).toHaveLength(2);
    expect(saved).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ video: "welcome", position: 5 }),
        expect.objectContaining({ video: "intro", position: 5 }),
      ]),
    );
  });

  test("the page hidden, then closing: each video saves its place once, in a request outliving the page", async () => {
    const { ext, state } = await openLessons({ filesOnly: true });
    const writes = () => state.calls.filter((c) => c.method === "extensions.write").map((c) => c.args);
    await click(screen().getByRole("button", { name: "Tocar: Intro" }));
    const video = document.querySelector(".ext-video video") as HTMLVideoElement;
    Object.defineProperty(video, "duration", { configurable: true, value: 600 });
    for (let s = 1; s <= 5; s++) {
      video.currentTime = s;
      await act(async () => fireEvent.timeUpdate(video));
    }
    await settle(4);
    // Five seconds: too soon for a save while it plays.
    expect(writes()).toEqual([]);
    // Another tab, or a reload or the tab closing on the way: the page is hidden first.
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
      await settle(6);
      expect(ext.records.get("ext-1")?.get("progress")).toEqual([
        expect.objectContaining({ video: "intro", position: 5, percent: 0 }),
      ]);
      expect(writes()).toEqual([["ext-1", expect.objectContaining({ op: "insert" }), { keepalive: true }]]);
      // Then it goes away: nothing moved since, so nothing more is sent.
      await act(async () => void window.dispatchEvent(new Event("pagehide")));
      await settle(6);
      expect(writes()).toHaveLength(1);
    } finally {
      Reflect.deleteProperty(document, "visibilityState");
    }
    // Leaving the screen afterwards: that place is saved already.
    cleanup();
    await settle(6);
    expect(writes()).toHaveLength(1);
  });

  test("a player page that never answers: the video didn't play, and Try again brings its cover back", async () => {
    await openLessons();
    await click(screen().getByRole("button", { name: "Tocar: Welcome" }));
    const frame = document.querySelector(".ext-video iframe") as HTMLIFrameElement;
    Object.defineProperty(frame, "contentWindow", { configurable: true, value: { postMessage: () => {} } });
    jest.useFakeTimers();
    try {
      await act(async () => fireEvent.load(frame));
      await act(async () => void jest.advanceTimersByTime(EMBED_ANSWER_MS));
    } finally {
      // happy-dom's own 0 ms batch runs before the timers are real again (as in hover-cards.test.tsx).
      jest.runOnlyPendingTimers();
      jest.useRealTimers();
    }
    expect(document.querySelector(".ext-video iframe")).toBeNull();
    const notice = screen().getByText("Este vídeo não tocou").closest(".ext-stack") as HTMLElement;
    expect(notice.textContent).toContain("O vídeo não carregou. Confira a conexão ou abra no site dele.");
    expect(within(notice).getByRole("button", { name: "Abrir endereço" })).toBeTruthy();
    await click(within(notice).getByRole("button", { name: "Tentar de novo" }));
    expect(screen().queryByText("Este vídeo não tocou")).toBeNull();
    expect(screen().getByRole("button", { name: "Tocar: Welcome" })).toBeTruthy();
  });

  test("a video's end asks only once the question on screen is answered, never in its place", async () => {
    const intro = { ...INTRO, on: { ...INTRO.on, end: { confirm: "Mark it watched?", toast: "Watched" } } };
    const startOver = {
      type: "Button",
      label: "Start over",
      on: { press: { confirm: "Start over?", toast: "Started over" } },
    };
    await openLessons({ children: [intro, startOver] });
    await click(screen().getByRole("button", { name: "Tocar: Intro" }));
    const video = document.querySelector(".ext-video video") as HTMLVideoElement;
    await click(screen().getByRole("button", { name: "Start over" }));
    await settle(2);
    expect(screen().getByRole("dialog", { name: "Start over?" })).toBeTruthy();
    // The video ends while the person reads the question: its own waits.
    await act(async () => fireEvent.ended(video));
    await settle(6);
    expect(screen().getAllByRole("dialog")).toHaveLength(1);
    expect(screen().getByRole("dialog", { name: "Start over?" })).toBeTruthy();
    await click(within(dialog()).getByRole("button", { name: "Cancelar" }));
    await settle(2);
    expect(screen().getAllByRole("dialog")).toHaveLength(1);
    expect(screen().getByRole("dialog", { name: "Mark it watched?" })).toBeTruthy();
  });

  test("an address it can't play says so, with the address to open once the person sees it whole", async () => {
    await openLessons();
    expect(screen().getByText("Este vídeo não toca aqui")).toBeTruthy();
    // Neither a site's video nor a file's: both kinds that play here are named.
    expect(
      screen().getByText(
        "Aqui só toca o endereço de um vídeo do YouTube, do Vimeo ou do Loom, ou um link direto para um arquivo de vídeo (como .mp4).",
      ),
    ).toBeTruthy();
    await click(screen().getByRole("button", { name: "Abrir endereço" }));
    await settle(2);
    const ask = screen().getByRole("dialog", { name: "Abrir www.dailymotion.com?" });
    expect(ask.querySelector(".ext-link-out")?.textContent).toBe("https://www.dailymotion.com/video/x7tgad0");
  });

  test("each component says what plays in it; an address that is neither names both kinds", async () => {
    await openLessons({
      children: [
        { type: "Video", source: "=state.elsewhere", title: "Elsewhere" },
        { type: "Video", source: "=state.site", title: "A site's, as a file" },
        { type: "Embed", source: "=state.file", title: "A file, as a site's" },
      ],
    });
    const notes = [...document.querySelectorAll(".ext-notice__text")].map((n) => n.textContent);
    expect(notes).toEqual([
      "Aqui só toca o endereço de um vídeo do YouTube, do Vimeo ou do Loom, ou um link direto para um arquivo de vídeo (como .mp4).",
      "Aqui só toca um arquivo de vídeo (.mp4, .webm, .mov, .m4v, .ogg ou .ogv) num endereço https público.",
      "No app só toca o endereço de um vídeo do YouTube, do Vimeo ou do Loom, não de uma playlist ou de um canal.",
    ]);
  });
});

describe("Settings › Extensões, a package with videos", () => {
  const openSettings = async (api: ReturnType<typeof createFakeApi>) => {
    await renderApp(`/org/${ORG_ID}/settings/extensions`, { api });
    await settle(8);
  };
  /** Picks `file` with the dialog's file button (the hidden input behind it). */
  const pickFile = (d: HTMLElement, file: File) =>
    act(async () => fireEvent.change(within(d).getByLabelText("Escolher arquivo"), { target: { files: [file] } }));
  const next = () => click(within(dialog()).getByRole("button", { name: "Continuar" }));

  test("the install review says what its videos do before anything loads", async () => {
    const { api, ext } = extensionsApi();
    await openSettings(api);
    await click(screen().getByRole("button", { name: "Instalar extensão" }));
    ext.nextPreview = ext.previewOf(lessons());
    await pickFile(dialog(), new File(["pk"], "lessons.agentes"));
    await next();
    await settle(6);
    const review = screen().getByRole("dialog", { name: "Instalar Lessons?" });
    expect(review.textContent).toContain(
      "Toca arquivos de vídeo da internet, mostrando de onde cada um vem, só depois que você aperta o play.",
    );
    expect(review.textContent).toContain(
      "Mostra vídeos do YouTube, do Vimeo ou do Loom, que só carregam depois que você aperta o play.",
    );
  });

  test("an update that adds a site's player asks for it", async () => {
    const { api, ext } = extensionsApi();
    ext.add(lessons({ filesOnly: true }));
    await openSettings(api);
    const trigger = screen().getByRole("button", { name: "Ações de Lessons" });
    trigger.focus();
    await act(async () => {
      fireEvent.keyDown(trigger, { key: "Enter" });
      fireEvent.keyUp(trigger, { key: "Enter" });
    });
    await act(() => new Promise((r) => setTimeout(r, 0)));
    await click(within(screen().getByRole("menu")).getByRole("menuitem", { name: "Atualizar" }));
    await settle(6);

    const preview = ext.previewOf(lessons({ version: "1.1.0" }));
    expect(preview.changes).toEqual(["embeds"]);
    ext.nextPreview = preview;
    await pickFile(dialog(), new File(["v2"], "lessons-1.1.0.agentes"));
    await next();
    await settle(6);
    const review = screen().getByRole("dialog", { name: "Atualizar Lessons?" });
    expect(review.textContent).toContain("Mostrar vídeos do YouTube, do Vimeo ou do Loom");
  });
});
