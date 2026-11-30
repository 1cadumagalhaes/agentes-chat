import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import {
  afterFirstScreen,
  CONVERSATION_WAIT_MS,
  errorScreenShown,
  firstScreenPainted,
  firstScreenThere,
  firstScreenWatch,
  webVitalsHost,
} from "@/lib/vitals";

/**
 * The web's side of the speed reports (the shared part is tested in packages/client): which platform a page reports
 * as, when its opening can be timed, and what the desktop app adds to each report.
 */

const win = () => window as { __agentesDesktop?: unknown; __TAURI_INTERNALS__?: unknown };
let state: DocumentVisibilityState = "visible";
/** The page shows or hides, as the browser says it. */
const showing = (next: DocumentVisibilityState) => {
  state = next;
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
};

afterEach(() => {
  delete win().__agentesDesktop;
  delete win().__TAURI_INTERNALS__;
  // Back to the browser's own (on its prototype).
  delete (document as { visibilityState?: unknown }).visibilityState;
});

/** The desktop app on `platform`, answering `vitals` with `told` (or refusing it, as an app from before does). */
function inTheApp(platform: string, told: Record<string, unknown> | "refuse") {
  const asked: unknown[] = [];
  win().__agentesDesktop = { version: "0.8.18", platform };
  win().__TAURI_INTERNALS__ = {
    invoke: async (cmd: string, args: { request: { kind: string } }) => {
      asked.push(cmd === "this_mac" ? args.request : cmd);
      if (told === "refuse") throw "unknown request";
      return told;
    },
  };
  return asked;
}

describe("the web's speed reports", () => {
  test("a browser reports as the web, its opening timed from the navigation while it shows", () => {
    showing("visible");
    const host = webVitalsHost();
    expect(host.platform).toBe("web");
    expect(host.own).toBeUndefined();
    expect(host.startedAt()).toBe(0);
    expect(host.presence()).toBe("front");
    const seen: string[] = [];
    const off = host.onPresence((p) => seen.push(p));
    showing("hidden");
    showing("visible");
    off();
    showing("hidden");
    expect(seen).toEqual(["away", "front"]);
    // Hidden on the way to its first screen: that opening says nothing of the app.
    expect(host.startedAt()).toBeNull();
  });

  test("a page opened in a background tab has no opening to time", () => {
    showing("hidden");
    expect(webVitalsHost().startedAt()).toBeNull();
  });

  test("the desktop app reports as its system, with its own opening and its web view's memory", async () => {
    const asked = inTheApp("windows", { coldStartMs: 5400, webviewBytes: 412_000_000 });
    const host = webVitalsHost();
    expect(host.platform).toBe("windows");
    expect(await host.own?.()).toEqual({ coldStartMs: 5400, webviewBytes: 412_000_000 });
    expect(asked).toEqual([{ kind: "vitals" }]);

    // A Mac said nothing of its platform before Windows and Linux.
    inTheApp("mac", { webviewBytes: 190_000_000 });
    expect(webVitalsHost().platform).toBe("macos");
    inTheApp("linux", {});
    expect(webVitalsHost().platform).toBe("linux");
  });

  test("never the page's own opening in the app: an app from before, or one past what the server takes, sends none", async () => {
    // The key itself, `undefined`: it replaces the page's own opening in the report (`toStrictEqual`, never `{}`).
    inTheApp("mac", "refuse");
    expect(await webVitalsHost().own?.()).toStrictEqual({ coldStartMs: undefined });
    inTheApp("linux", { coldStartMs: 900_000, webviewBytes: 260_000_000 });
    expect(await webVitalsHost().own?.()).toStrictEqual({ coldStartMs: undefined, webviewBytes: 260_000_000 });
  });

  test("the desktop app's window without focus is in between, as one hidden to the tray whose page stays visible", () => {
    inTheApp("windows", {});
    showing("visible");
    let focused = true;
    const hasFocus = spyOn(document, "hasFocus").mockImplementation(() => focused);
    try {
      const host = webVitalsHost();
      expect(host.presence()).toBe("front");
      const seen: string[] = [];
      const off = host.onPresence((p) => seen.push(p));
      focused = false;
      window.dispatchEvent(new Event("blur"));
      focused = true;
      window.dispatchEvent(new Event("focus"));
      showing("hidden");
      off();
      expect(seen).toEqual(["between", "front", "away"]);

      // A browser's tab is in front while it shows, focused or not.
      delete win().__agentesDesktop;
      focused = false;
      showing("visible");
      expect(webVitalsHost().presence()).toBe("front");
    } finally {
      hasFocus.mockRestore();
    }
  });

  test("a first screen rendered in a hidden window lifts the app's cover at once: no frame comes until it shows", () => {
    const frames: FrameRequestCallback[] = [];
    const real = globalThis.requestAnimationFrame;
    Object.assign(globalThis, { requestAnimationFrame: (cb: FrameRequestCallback) => frames.push(cb) });
    const drawFrames = () => {
      for (let i = 0; i < 2; i++) for (const cb of frames.splice(0)) cb(0);
    };
    try {
      showing("hidden");
      const mac = inTheApp("mac", {});
      firstScreenPainted();
      expect(mac).toEqual(["page_ready"]);
      // Once it shows and draws, the cover isn't asked to go a second time.
      drawFrames();
      expect(mac).toEqual(["page_ready"]);

      // Linux waits for its frames: its next opening reads whether this one painted with the graphics card.
      const linux = inTheApp("linux", {});
      firstScreenPainted();
      expect(linux).toEqual([]);
      drawFrames();
      expect(linux).toEqual(["page_ready"]);

      // In sight, every system waits for the frames.
      showing("visible");
      const shown = inTheApp("windows", {});
      firstScreenPainted();
      expect(shown).toEqual([]);
      drawFrames();
      expect(shown).toEqual(["page_ready"]);
    } finally {
      Object.assign(globalThis, { requestAnimationFrame: real });
    }
  });
});

describe("when a page's first screen is there", () => {
  /** Timers the test runs by hand: what is due, and for when. */
  const fakeTimers = () => {
    const due = new Map<number, { run: () => void; ms: number }>();
    let next = 0;
    return {
      due,
      timers: {
        setTimeout: ((run: () => void, ms: number) => {
          next += 1;
          due.set(next, { run, ms });
          return next;
        }) as unknown as typeof setTimeout,
        clearTimeout: ((id: number) => void due.delete(id)) as unknown as typeof clearTimeout,
      },
      fire: () => {
        for (const [id, t] of [...due]) {
          due.delete(id);
          t.run();
        }
      },
    };
  };

  test("a conversation's first screen is its messages drawn, not the shell", () => {
    const clock = fakeTimers();
    let done = 0;
    const watch = firstScreenWatch(() => done++, CONVERSATION_WAIT_MS, clock.timers);
    watch.shellShown();
    watch.pageSettled("/org/$orgId/c/$channelId");
    expect(done).toBe(0);
    watch.conversationShown();
    expect(done).toBe(1);
    // Once: the cap that waited goes, and later rows or pages change nothing.
    expect(clock.due.size).toBe(0);
    watch.conversationShown();
    watch.pageSettled("/org/$orgId/home");
    expect(done).toBe(1);
  });

  test("a DM, a thread and a conversation drawn before the router settled count the same", () => {
    for (const route of [
      "/org/$orgId/dm/agent/$agentId",
      "/org/$orgId/dm/person/$userId",
      "/org/$orgId/threads/$threadId",
    ]) {
      let done = 0;
      const watch = firstScreenWatch(() => done++, CONVERSATION_WAIT_MS, fakeTimers().timers);
      watch.shellShown();
      watch.conversationShown();
      expect(done).toBe(0);
      watch.pageSettled(route);
      expect(done).toBe(1);
    }
  });

  test("any other page is there once the router settled on it", () => {
    let done = 0;
    const watch = firstScreenWatch(() => done++, CONVERSATION_WAIT_MS, fakeTimers().timers);
    watch.pageSettled("/login");
    // Not before the shell rendered.
    expect(done).toBe(0);
    watch.shellShown();
    expect(done).toBe(1);
  });

  test("a conversation that doesn't come in time never holds the opening: whatever is there, at the wait's end", () => {
    const clock = fakeTimers();
    let done = 0;
    const watch = firstScreenWatch(() => done++, CONVERSATION_WAIT_MS, clock.timers);
    watch.shellShown();
    expect([...clock.due.values()].map((t) => t.ms)).toEqual([CONVERSATION_WAIT_MS]);
    watch.pageSettled("/org/$orgId/c/$channelId");
    clock.fire();
    expect(done).toBe(1);
    watch.conversationShown();
    expect(done).toBe(1);
    // A router that never settled (a server still starting) is waited for no longer either.
    const stuck = fakeTimers();
    let ended = 0;
    firstScreenWatch(() => ended++, CONVERSATION_WAIT_MS, stuck.timers).shellShown();
    stuck.fire();
    expect(ended).toBe(1);
  });

  test("the error screen taking the screen ends the watch: nothing is said twice", () => {
    const clock = fakeTimers();
    let done = 0;
    const watch = firstScreenWatch(() => done++, CONVERSATION_WAIT_MS, clock.timers);
    watch.shellShown();
    watch.stop();
    expect(clock.due.size).toBe(0);
    watch.pageSettled("/login");
    watch.conversationShown();
    expect(done).toBe(0);
  });
});

// Last: it ends this page's opening for good.
test("what waits for the page's first screen runs once it is there, at a quiet moment, unless cancelled before", async () => {
  const ran: string[] = [];
  afterFirstScreen(() => ran.push("palette"));
  const cancel = afterFirstScreen(() => ran.push("gone"));
  await new Promise((r) => setTimeout(r, 350));
  expect(ran).toEqual([]);
  cancel();
  // The error screen took the screen: the opening is over.
  errorScreenShown();
  await firstScreenThere;
  await new Promise((r) => setTimeout(r, 350));
  expect(ran).toEqual(["palette"]);
});
