import type { ProductAnalyticsConfig } from "@agenteschat/client";
import type { AnalyticsAdapter, AnalyticsPage } from "@agenteschat/client/lib/analytics";
import { HimetricaClient } from "@himetrica/tracker-js";

/**
 * Keys of an address that may carry someone's data: an app's sign-in comes back with the mailbox's address in
 * `?account=` (the onboarding's agent step) until the page clears it. The SDK sends the address's query with every
 * call, so a call waits while one of these is there.
 */
const PRIVATE_KEYS = ["account", "mail", "email", "token", "code", "state"] as const;
/** How often a waiting call looks at the address again, and for how long before it is dropped. */
const RECHECK_MS = 250;
const RECHECK_MAX = 20;

const privateAddress = () => {
  const query = new URLSearchParams(window.location.search);
  return PRIVATE_KEYS.some((k) => query.has(k));
};

/**
 * Himetrica (`ANALYTICS_PROVIDER=himetrica`) through its SDK, with nothing of its own on: no page views from the
 * address (only the steps the app names, whose paths hold no id), no error capture (the app reports its own), no
 * vitals. The SDK itself stays off on localhost and inside a frame.
 */
export function himetricaAdapter(config: ProductAnalyticsConfig): AnalyticsAdapter | null {
  if (!config.key) return null;
  const client = new HimetricaClient({
    apiKey: config.key,
    ...(config.url ? { apiUrl: config.url } : {}),
    autoTrackPageViews: false,
    autoTrackErrors: false,
    interceptConsole: false,
    trackVitals: false,
  });
  // The SDK holds an event until a page view went: the last step named, else the app itself.
  let lastPage = "/app";
  let paged = false;
  let waiting: (() => void)[] = [];
  let timer: ReturnType<typeof setInterval> | null = null;

  const flush = () => {
    const calls = waiting;
    waiting = [];
    for (const call of calls) call();
  };
  const send = (call: () => void) => {
    if (!privateAddress() && waiting.length === 0) {
      call();
      return;
    }
    waiting.push(call);
    if (timer) return;
    let tries = 0;
    timer = setInterval(() => {
      tries += 1;
      if (!privateAddress()) flush();
      else if (tries < RECHECK_MAX) return;
      else waiting = [];
      if (timer) clearInterval(timer);
      timer = null;
    }, RECHECK_MS);
  };
  const pageView = (path: string) => {
    client.trackPageView(path);
    paged = true;
  };

  return {
    // The e-mail lets the project's payments integration find the person by the address they pay with.
    identify: (person) =>
      send(() => client.identify({ userId: person.id, email: person.email, metadata: { language: person.language } })),
    page: (path: AnalyticsPage) => {
      lastPage = path;
      send(() => pageView(path));
    },
    track: (event, props) =>
      send(() => {
        if (!paged) pageView(lastPage);
        client.track(event, props);
      }),
    reset: () => {
      waiting = [];
      paged = false;
      client.reset();
    },
    stop: () => {
      waiting = [];
      if (timer) clearInterval(timer);
      timer = null;
      client.destroy();
    },
  };
}
