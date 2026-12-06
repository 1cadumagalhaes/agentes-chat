import { isAppLocale } from "@agenteschat/i18n/locale";
import { redrawSkies, seededRandom } from "@agenteschat/ui";
import type { StoryContext, StoryObj } from "@storybook/react-vite";
import { I18nextProvider } from "react-i18next";
import "../src/styles.css";
import { AppProvider } from "../src/app";
import { DesktopStore } from "../src/control/store";
import { fakeHostAt } from "../src/dev/address";
import { DevFrame } from "../src/dev/DevFrame";
import { writePref } from "../src/hooks";
import type { LayerRoute } from "../src/host/types";
import { LOCALE_PREF, loadDesktopI18n } from "../src/i18n";
import { KitText } from "../src/ui/kit-words";
import { ToastProvider } from "../src/ui/Toast";

/** Storybook's own keys in the frame's address; every other one is the design address of the story before. */
const STORYBOOK_PARAMS = ["id", "viewMode", "globals", "args"];

/**
 * Puts `address` in the frame's own address: the fake host, the dev frame (`?paused=1`) and the first run (`?first=`)
 * read their options from it, as in `bun run dev`.
 */
export function putAddress(address: string) {
  const params = new URLSearchParams(location.search);
  for (const key of [...params.keys()]) if (!STORYBOOK_PARAMS.includes(key)) params.delete(key);
  for (const [key, value] of new URLSearchParams(address)) params.set(key, value);
  history.replaceState(history.state, "", `${location.pathname}?${params}`);
  return params;
}

/** The `route=` of a design address: the app layer's first route. */
export const routeAt = (route: LayerRoute) => `route=${encodeURIComponent(JSON.stringify(route))}`;

/** Each story starts like a freshly installed app: no preference of a story before. Storybook's own keys stay. */
export function freshStorage() {
  for (const area of [localStorage, sessionStorage])
    for (const key of Object.keys(area)) if (!/storybook/i.test(key)) area.removeItem(key);
}

/** The app's language from the catalog's toolbar, as if picked in its settings (the cover reads it there too). */
export function pickedLocale(globals: StoryContext["globals"]) {
  const locale = isAppLocale(globals.locale) ? globals.locale : "en";
  if (locale !== "en") writePref(LOCALE_PREF, locale);
  return locale;
}

const realFetch = window.fetch.bind(window);
/**
 * No network: anything past the catalog's own address answers as `answer` does. The windows look for a new version of
 * the app (no release: 404); the cover asks whether a server answers at all (`reject`: it doesn't).
 */
export function offline(answer: "notFound" | "reject") {
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.origin === location.origin) return realFetch(input, init);
    return answer === "reject"
      ? Promise.reject(new TypeError("Failed to fetch"))
      : Promise.resolve(new Response(null, { status: 404 }));
  }) as typeof fetch;
}

const frame = () => new Promise((ok) => requestAnimationFrame(ok));
// Taken before any story holds it still.
const clock = performance.now.bind(performance);

/**
 * Waits until nothing on the page has changed for `quietMs` and the fonts are in: the fake host answers after a
 * pause (discovery, a server's check, a runner's start). A window that keeps ticking is pictured after `timeoutMs`.
 */
export async function quiet(quietMs = 600, timeoutMs = 12_000) {
  let last = clock();
  const watch = new MutationObserver(() => {
    last = clock();
  });
  watch.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  const until = clock() + timeoutMs;
  try {
    while (clock() < until && (clock() - last < quietMs || document.fonts.status !== "loaded")) await frame();
  } finally {
    watch.disconnect();
  }
}

/**
 * Holds the page still for its picture, as the web app's stories do: animations finished, `performance.now` stopped at
 * one instant (`at`, one second in by default) and the skies drawn again at it.
 */
export async function holdStill(at = Math.min(clock(), 1000)) {
  const ending = document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
  await Promise.all(ending.map((a) => a.finished.catch(() => undefined)));
  const still = at;
  performance.now = () => still;
  redrawSkies();
  await frame();
  await frame();
}

async function startWindow(address: string, globals: StoryContext["globals"]) {
  // The story before may have stopped it (`holdStill`); Storybook changes stories without reloading the page.
  delete (performance as { now?: unknown }).now;
  freshStorage();
  const locale = pickedLocale(globals);
  offline("notFound");
  // Seeded for each story: a folder picked or a runner added draws from it.
  Math.random = seededRandom(address);
  const host = fakeHostAt(putAddress(`${address}&bare=1`));
  const store = new DesktopStore(host, {});
  store.start();
  const i18n = await loadDesktopI18n(locale, host.platform);
  document.documentElement.lang = i18n.language;
  return { host, store, i18n };
}

type Window = Awaited<ReturnType<typeof startWindow>>;

/**
 * A story of one of the app's windows at its real size (the popover, the notch, the main window's app layer), drawn by
 * the app's own code on the fake host. `address` is the dev frame's (`window=app&scenario=here&phase=failing`, every
 * option in `src/host/fake.ts`, `src/dev/DevFrame.tsx` and `src/dev/first-run-start.ts`).
 */
export type WindowOptions = {
  /** Runs once the window has settled: a click to open something. */
  play?: StoryObj["play"];
  /** What the story shows of the app's windows and states, for the catalog's coverage (`scripts/catalog/coverage.ts`). */
  covers?: string[];
};

export function desktopWindow(address: string, options: WindowOptions = {}): StoryObj {
  return {
    parameters: { layout: "fullscreen", covers: options.covers },
    loaders: [async ({ globals }) => ({ window: await startWindow(address, globals) })],
    render: (_args, { loaded }) => {
      const { host, store, i18n } = loaded.window as Window;
      return (
        <I18nextProvider i18n={i18n}>
          <KitText>
            <AppProvider host={host} store={store}>
              <ToastProvider>
                {/* The dev frame's page fills the catalog's window, as it fills the browser's. */}
                <div style={{ height: "100vh" }}>
                  <DevFrame host={host} />
                </div>
              </ToastProvider>
            </AppProvider>
          </KitText>
        </I18nextProvider>
      );
    },
    play: async (context) => {
      await quiet();
      await options.play?.(context);
      await quiet();
      await holdStill();
    },
  };
}
