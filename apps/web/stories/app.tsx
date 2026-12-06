import type { ApiClient } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { shownWhole } from "@agenteschat/client/lib/message-length";
import { isAppLocale } from "@agenteschat/i18n/locale";
import { redrawSkies, seededRandom } from "@agenteschat/ui";
import type { StoryContext, StoryObj } from "@storybook/react-vite";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { AppProviders, type AppServices } from "@/app/providers";
import { createQueryClient } from "@/app/query-client";
import { type LocaleCode, loadI18n, rememberLocale } from "@/i18n";
import { STORAGE_KEYS, storage } from "@/lib/storage";
import { createToastStore } from "@/lib/toast";
import { routeTree } from "@/routeTree.gen";
import { createFakeApi, type FakeState, fakeLiveOf, NOW, seedState } from "../test/fake-api";
import { createFakeAuth } from "../test/fake-auth";
import { FakeSocket, fakeSockets } from "../test/fake-socket";

export { ADA_ID, ATLAS_ID, ENG_ID, GENERAL_ID, NOW, ORG_ID } from "../test/fake-api";

type ScreenOptions = {
  /** Overrides for `seedState`, or a function that changes the seeded state (its return value replaces it). */
  state?: Partial<FakeState> | ((state: FakeState) => FakeState | undefined);
  /** The app's language when the catalog's `locale` global is left at English. */
  locale?: LocaleCode;
  /**
   * Puts things on the fake server's parts that `seedState` has no field for (`fakeDashboardsOf.get(api)`,
   * `fakeMachinesOf.get(api)`, ...), before the app reads anything.
   */
  prepare?: (api: ApiClient) => unknown;
  /** Runs once the app has loaded its data. */
  play?: StoryObj["play"];
};

/**
 * Freezes the page's clock at the fake workspace's `NOW`, as the picture capture does, so "2 min ago" reads the same
 * for a person opening the story.
 */
function fixClock() {
  const fixed = NOW.getTime();
  if (Date.now() === fixed) return;
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...args: unknown[]) {
      // @ts-expect-error: Date's overloads, forwarded as given.
      super(...(args.length ? args : [fixed]));
    }
    static override now() {
      return fixed;
    }
  }
  globalThis.Date = FixedDate as DateConstructor;
}

const seeded = (option: ScreenOptions["state"]) => {
  if (typeof option !== "function") return seedState(option);
  const state = seedState();
  return option(state) ?? state;
};

async function startApp(path: string, options: ScreenOptions, globals: StoryContext["globals"]) {
  fixClock();
  // The previous story held it (`holdStill`); Storybook changes stories without reloading the page.
  delete (performance as { now?: unknown }).now;
  // Seeded again for each story, after the catalog's own start drew a varying count: the skies place their pixel
  // agents with it, so they stand in the same places on every opening.
  Math.random = seededRandom(path);
  const locale: LocaleCode =
    isAppLocale(globals.locale) && globals.locale !== "en" ? globals.locale : (options.locale ?? "en");
  const theme = globals.theme === "dark" ? "dark" : "light";
  // What a browser keeps between visits is the app's start here: each story starts like a fresh browser, or one
  // story's saved view (a sidebar section folded, a list picked over cards) is the next one's picture. Storybook's own
  // keys share the origin and stay.
  for (const area of [localStorage, sessionStorage])
    for (const key of Object.keys(area)) if (!/storybook/i.test(key)) area.removeItem(key);
  shownWhole.clear();
  // The app follows the person's picks (this browser's and the server's) over the catalog's toolbar: they are the
  // toolbar's here. The fake server's Walter picked Portuguese otherwise.
  storage.set(STORAGE_KEYS.theme, theme);
  rememberLocale(locale, false);
  document.documentElement.lang = locale;
  const state = seeded(options.state);
  if (state.me) state.me.user = { ...state.me.user, locale, localeAuto: false };

  const api = createFakeApi(state);
  await options.prepare?.(api);
  const i18n = await loadI18n(locale);
  const toasts = createToastStore();
  const queryClient = createQueryClient({
    onUnauthorized: () => {},
    onMutationError: (m) => toasts.show(m, "error"),
    describeError: (error) => errorText(i18n.t, error, i18n.language),
  });
  queryClient.setDefaultOptions({ queries: { retry: false, refetchOnWindowFocus: false } });
  // The fake server is always reachable: every socket opens at once (a live file's goes to the fake live server).
  const sockets = fakeSockets({ live: fakeLiveOf.get(api)?.server });
  const services: AppServices = {
    api,
    auth: createFakeAuth().auth,
    queryClient,
    i18n,
    toasts,
    createSocket: (url) => {
      const socket = sockets.factory(url);
      if (socket instanceof FakeSocket) queueMicrotask(() => socket.open());
      return socket;
    },
  };
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { queryClient, api },
  });
  return { services, router };
}

type App = Awaited<ReturnType<typeof startApp>>;

const frame = () => new Promise((ok) => requestAnimationFrame(ok));
// Taken before any story runs: a story may stop `performance.now` to hold its skies still.
const clock = performance.now.bind(performance);
/**
 * One second in: the same instant on every run, and before any story's play ends. Never ahead of the page's frames: a
 * sky that wakes compares their times with this clock, and one ahead of them never draws (blank after a resize).
 */
const STILL_AT = 1000;

/** A picture on screen still downloading (an `<img loading="lazy">` below the fold never starts). */
const imageLoading = () =>
  [...document.images].some((img) => {
    if (img.complete) return false;
    const box = img.getBoundingClientRect();
    return img.loading !== "lazy" || (box.bottom > 0 && box.top < window.innerHeight);
  });

/**
 * Waits until the router has arrived at the path and no read, write or picture has been in flight for `quietMs`: a
 * page's code split off or a dialog loaded on demand leaves a gap between one read and the next.
 */
async function settled({ router, services }: App, quietMs = 300, timeoutMs = 15_000) {
  const until = clock() + timeoutMs;
  let quietSince = clock();
  // A smooth scroll to a section is a move too: it lands after the reads.
  const moved = () => {
    quietSince = clock();
  };
  document.addEventListener("scroll", moved, true);
  try {
    while (clock() < until) {
      const { status, isLoading, location, resolvedLocation } = router.state;
      const idle =
        status === "idle" &&
        !isLoading &&
        resolvedLocation?.href === location.href &&
        services.queryClient.isFetching() === 0 &&
        services.queryClient.isMutating() === 0 &&
        !imageLoading();
      if (!idle) quietSince = clock();
      else if (clock() - quietSince >= quietMs) return;
      await frame();
    }
  } finally {
    document.removeEventListener("scroll", moved, true);
  }
  const { status, location, resolvedLocation } = router.state;
  throw new Error(
    `The app did not settle at ${location.href}: router ${status}, at ${resolvedLocation?.href ?? "nothing yet"}, ${services.queryClient.isFetching()} reads in flight`,
  );
}

/**
 * Holds the page still for its picture: what a dialog's opening animates has finished, and `performance.now` stands at
 * one instant with the skies drawn again. The workspace's sky draws its clouds and stars at that clock on every redraw,
 * and the capture's resize for a page taller than the window is one, so two pictures in a row came out different.
 */
async function holdStill() {
  const ending = document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
  await Promise.all(ending.map((a) => a.finished.catch(() => undefined)));
  const still = Math.min(clock(), STILL_AT);
  performance.now = () => still;
  redrawSkies();
  await frame();
  await frame();
}

/**
 * A story of the real web app at `path` (`/org/<ORG_ID>/c/<ENG_ID>`), signed in as Walter in the fake workspace the
 * tests use, with a fresh fake server per story. The title and the rest of the meta stay in the story file.
 */
export function screen(path: string, options: ScreenOptions = {}): StoryObj {
  return {
    parameters: { layout: "fullscreen" },
    loaders: [async ({ globals }) => ({ app: await startApp(path, options, globals) })],
    render: (_args, { loaded }) => {
      const { services, router } = loaded.app as App;
      return (
        // A screen is pictured as the window shows it: the capture never trims a page that carries this mark. Held to
        // the window, so that nothing makes the catalog's page taller than it: the capture grows the window for a
        // taller page, and the skies redraw on that resize.
        <div data-whole-window="" style={{ position: "fixed", inset: 0, overflow: "hidden" }}>
          <AppProviders services={services}>
            <RouterProvider router={router} />
          </AppProviders>
        </div>
      );
    },
    play: async (context) => {
      const app = context.loaded.app as App;
      await settled(app);
      await options.play?.(context);
      // What the play opened may load its data late: it is pictured loaded.
      await settled(app);
      await holdStill();
    },
  };
}
