import type { ApiClient } from "@agenteschat/client";
import { type AppPresence, createVitals, type VitalsHost } from "@agenteschat/client/lib/vitals";
import type { QueryClient } from "@tanstack/react-query";
import type { FileRoutesById } from "@/routeTree.gen";
import { type DesktopVitals, desktopPlatform, pageReady, thisMac } from "./desktop";

/**
 * How fast the app runs in this browser, or in the desktop app (`@agenteschat/client/lib/vitals`): from the page's
 * navigation to its first screen painted, how late its JavaScript ran, the heap where the browser says it (Chromium and
 * WebView2; WebKit doesn't), the reads after each return to the tab, and the socket's reconnects. In the desktop app it
 * reports as the app's system, its opening is the app's own (from the app's start to that first screen) and the memory
 * of its web view goes with each report.
 */

/** The server refuses a report with a longer one (apps/server `client-vitals.ts`). */
const OPENING_MAX_MS = 600_000;
const DESKTOP_PLATFORMS = { mac: "macos", windows: "windows", linux: "linux" } as const;

/** This page's side of the measures, read from the window as it is now. */
export function webVitalsHost(): VitalsHost {
  const desktop = desktopPlatform();
  // A desktop window hidden to the tray or minimised can keep its page visible (WebView2 is never told, as `sight`
  // says, packages/ui/src/sight.ts): there a window without focus is in between, no stall probe and no return counted.
  const presence = (): AppPresence =>
    document.visibilityState === "hidden" ? "away" : !desktop || document.hasFocus() ? "front" : "between";
  // A page loaded hidden (a tab opened in the background) paints only once it shows: that opening isn't timed.
  let timed = document.visibilityState !== "hidden";
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") timed = false;
  });
  return {
    platform: desktop ? DESKTOP_PLATFORMS[desktop] : "web",
    now: () => performance.now(),
    // `performance.now()` counts from the navigation's start.
    startedAt: () => (timed ? 0 : null),
    heapBytes: () => (performance as { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize,
    presence,
    onPresence: (listener) => {
      const changed = () => listener(presence());
      document.addEventListener("visibilitychange", changed);
      window.addEventListener("focus", changed);
      window.addEventListener("blur", changed);
      return () => {
        document.removeEventListener("visibilitychange", changed);
        window.removeEventListener("focus", changed);
        window.removeEventListener("blur", changed);
      };
    },
    ...(desktop && {
      own: async () => {
        // An older app refuses: no opening then, never the page's own (a reload, another server's page).
        const told: DesktopVitals = await thisMac.vitals().catch(() => ({}));
        const opening = told.coldStartMs;
        return {
          coldStartMs: typeof opening === "number" && opening <= OPENING_MAX_MS ? opening : undefined,
          ...(typeof told.webviewBytes === "number" ? { webviewBytes: told.webviewBytes } : {}),
        };
      },
    }),
  };
}

/** This page's, made at the boot (`startVitals`): nothing touches the page before. */
let vitals: ReturnType<typeof createVitals> | null = null;

/** The page's reports to its server, from the boot on; returns the stop. */
export function startVitals(api: ApiClient, queryClient: QueryClient) {
  vitals ??= createVitals(webVitalsHost());
  return vitals.start(api, queryClient);
}

/** The realtime socket came back. */
export const countReconnect = () => vitals?.countReconnect();

/**
 * The first screen is on the glass (two frames after it rendered): the opening ends, and in the desktop app the cover
 * over its window goes (`pageReady`). A desktop window out of sight (made hidden at login, apps/desktop main_window.rs
 * `warm`) gets no frame until it shows, and draws what is rendered the moment it does: its cover goes now, so showing it
 * finds the site. Not on Linux, where the app's next opening reads whether this one painted with the graphics card
 * (apps/desktop graphics.rs). The page's opening calls it through `firstScreen`; the error screen at once.
 */
export function firstScreenPainted() {
  const platform = desktopPlatform();
  const early = platform !== null && platform !== "linux" && document.visibilityState === "hidden";
  if (early) pageReady(true);
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      vitals?.markLaunchedAt();
      if (!early) pageReady();
    }),
  );
}

/**
 * The longest a first screen waits for its conversation once the shell rendered: a server that is slow or still
 * starting never holds the opening, or the desktop app's cover, for longer.
 */
export const CONVERSATION_WAIT_MS = 1_500;

/** The pages whose main content is a conversation: their first screen is the conversation drawn (`conversationShown`). */
const CONVERSATION_ROUTES: ReadonlySet<string> = new Set<keyof FileRoutesById>([
  "/org/$orgId/c/$channelId",
  "/org/$orgId/dm/agent/$agentId",
  "/org/$orgId/dm/person/$userId",
  "/org/$orgId/threads/$threadId",
]);

type Timers = Pick<typeof globalThis, "setTimeout" | "clearTimeout">;

/**
 * When a page's first screen counts as there (`done`, once): the shell rendered (`shellShown`), the router settled on
 * its first page (`pageSettled`) and, when that page is a conversation, its messages are drawn (`conversationShown`:
 * the rows, or what stands for them, as the page has them). At most `waitMs` after the shell: then whatever is there.
 * Every other page is there once the router settled on it. `stop`: something else (the error screen) took the screen.
 */
export function firstScreenWatch(done: () => void, waitMs = CONVERSATION_WAIT_MS, timers: Timers = globalThis) {
  let shell = false;
  /** The first page the router settled on: a conversation or not; null until it settled. */
  let conversation: boolean | null = null;
  let drawn = false;
  let over = false;
  let cap: ReturnType<typeof setTimeout> | null = null;
  const end = (run: boolean) => {
    if (over) return;
    over = true;
    if (cap) timers.clearTimeout(cap);
    cap = null;
    if (run) done();
  };
  const check = () => {
    if (shell && conversation !== null && (!conversation || drawn)) end(true);
  };
  return {
    shellShown() {
      if (shell || over) return;
      shell = true;
      cap = timers.setTimeout(() => end(true), waitMs);
      check();
    },
    pageSettled(routeId: string | undefined) {
      if (conversation !== null) return;
      conversation = routeId !== undefined && CONVERSATION_ROUTES.has(routeId);
      check();
    },
    conversationShown() {
      drawn = true;
      check();
    },
    stop() {
      end(false);
    },
  };
}

/**
 * This page's opening (ADR 0265, amendment 2026-11-29): the root's first render, the router's first settled page and
 * the conversation's rows decide when the opening ends and the desktop app's cover lifts (`firstScreenPainted`).
 */
let openingEnded: () => void = () => {};
/** Resolves once this page's first screen is there (`firstScreenWatch`), or the error screen took its place. */
export const firstScreenThere = new Promise<void>((resolve) => {
  openingEnded = resolve;
});
const firstScreen = firstScreenWatch(() => {
  firstScreenPainted();
  openingEnded();
});

/** The root rendered: the shell is there (a mount effect). */
export const shellShown = () => firstScreen.shellShown();
/** The router settled on a page (`onResolved`): only the first counts. */
export const pageSettled = (routeId: string | undefined) => firstScreen.pageSettled(routeId);
/** A conversation drew its messages, or what stands for them (empty, an error, the way in for who isn't in it). */
export const conversationShown = () => firstScreen.conversationShown();
/** The error screen took the screen: the opening ends there, painted now (`firstScreenPainted`). */
export function errorScreenShown() {
  firstScreen.stop();
  firstScreenPainted();
  openingEnded();
}

/**
 * Runs `run` at the first quiet moment once this page's first screen is there (`firstScreenThere`): for what nothing on
 * that screen shows, kept out of the opening's own work. Returns the cancel.
 */
export function afterFirstScreen(run: () => void): () => void {
  let stop: (() => void) | null = null;
  let gone = false;
  void firstScreenThere.then(() => {
    if (gone) return;
    const idle = globalThis as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    if (idle.requestIdleCallback) {
      const handle = idle.requestIdleCallback(run, { timeout: 2_000 });
      stop = () => idle.cancelIdleCallback?.(handle);
    } else {
      const timer = setTimeout(run, 300);
      stop = () => clearTimeout(timer);
    }
  });
  return () => {
    gone = true;
    stop?.();
  };
}
