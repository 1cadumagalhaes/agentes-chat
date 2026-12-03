import {
  ANALYTICS_BATCH_MAX,
  type AnalyticsEvent,
  type AnalyticsPage,
  type AnalyticsProps,
} from "@agenteschat/tokens/analytics";
import type { AnalyticsAppEvent, AnalyticsBatch } from "../api/types";

/**
 * Product analytics in the apps (ADR 0274), apart from the installation's usage report (`TELEMETRY`): the apps tell
 * their own server what the person did (`POST /me/events`), and the server alone sends it on to its collector, with the
 * person's e-mail and language. No app talks to the collector or loads anyone else's code. Nothing is said before the
 * person is signed in, and nothing at all once they turned it off (`User.productAnalytics`, on by default): the
 * onboarding says so in its first step, with the way to turn it off, and Settings › Your account keeps the switch.
 *
 * What an app says is small on purpose: the onboarding's steps as pages, and the events of `AnalyticsEvent` with
 * properties that are ids, counts and choices, never text anyone typed.
 */

export {
  ANALYTICS_EVENTS,
  ANALYTICS_PAGES,
  type AnalyticsEvent,
  type AnalyticsPage,
  type AnalyticsProps,
} from "@agenteschat/tokens/analytics";

/** Sends one batch to the server (`account.sendEvents`); rejects when it didn't get there. */
export type AnalyticsSend = (batch: AnalyticsBatch) => Promise<void>;

/** Who is signed in: their account's id (another account starts afresh) and the app's language. */
export interface AnalyticsPerson {
  id: string;
  language: string;
}

export interface AnalyticsOptions {
  /** How long events wait to go together. */
  flushMs?: number;
}

const FLUSH_MS = 10_000;
/** Events kept while they wait or can't get through: the oldest go first. */
const QUEUE_MAX = 100;
/** After a batch that didn't get through, the next try waits this long, doubled each time up to the most. */
const BACKOFF_MIN_MS = 30_000;
const BACKOFF_MAX_MS = 5 * 60_000;

/**
 * The apps' one handle on analytics. `configure` takes how to reach the server where it collects (null: it doesn't),
 * `setPerson` the signed-in person who allows it (null: signed out or turned off). Events wait in a queue and go
 * together every few seconds, or when the app calls `flush` (as its page hides); losing the server or the person drops
 * them. Calls made before both were first said (a screen's effects run before the root's) wait for them, and go only
 * if analytics is on; after that, with it off, `page` and `track` do nothing.
 */
export function createAnalytics(options: AnalyticsOptions = {}) {
  const flushMs = options.flushMs ?? FLUSH_MS;
  let send: AnalyticsSend | null = null;
  let person: AnalyticsPerson | null = null;
  let configured = false;
  let personKnown = false;
  let queue: AnalyticsAppEvent[] = [];
  // The page last said: a screen that renders again doesn't say it twice.
  let lastPage: AnalyticsPage | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let sending = false;
  let backoffMs = 0;
  let backoffUntil = 0;

  const decided = () => configured && personKnown;
  const wanted = () => send !== null && person !== null;

  const stopTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  const drop = () => {
    queue = [];
    lastPage = null;
    backoffMs = 0;
    backoffUntil = 0;
    stopTimer();
  };

  const schedule = (inMs = flushMs) => {
    if (timer || queue.length === 0 || !decided() || !wanted()) return;
    timer = setTimeout(() => {
      timer = null;
      flush();
    }, inMs);
  };

  const keep = (events: AnalyticsAppEvent[]) => {
    queue = events.length > QUEUE_MAX ? events.slice(events.length - QUEUE_MAX) : events;
  };

  function flush() {
    if (!decided() || !wanted() || sending || queue.length === 0) return;
    const to = send;
    const who = person;
    if (!to || !who) return;
    const wait = backoffUntil - Date.now();
    if (wait > 0) {
      schedule(wait);
      return;
    }
    stopTimer();
    const events = queue.slice(0, ANALYTICS_BATCH_MAX);
    queue = queue.slice(events.length);
    sending = true;
    let done: Promise<void>;
    try {
      done = to({ events, ...(who.language ? { locale: who.language } : {}) });
    } catch (error) {
      done = Promise.reject(error);
    }
    done.then(
      () => {
        sending = false;
        backoffMs = 0;
        backoffUntil = 0;
        if (queue.length >= ANALYTICS_BATCH_MAX) flush();
        else schedule();
      },
      () => {
        sending = false;
        // Another account or server meanwhile: what this one said isn't theirs to send.
        if (send !== to || person?.id !== who.id) return;
        keep([...events, ...queue]);
        backoffMs = Math.min(backoffMs === 0 ? BACKOFF_MIN_MS : backoffMs * 2, BACKOFF_MAX_MS);
        backoffUntil = Date.now() + backoffMs;
        schedule(backoffMs);
      },
    );
  }

  const add = (event: AnalyticsAppEvent) => {
    if (decided() && !wanted()) return;
    keep([...queue, event]);
    if (queue.length >= ANALYTICS_BATCH_MAX) flush();
    else schedule();
  };

  return {
    configure(next: AnalyticsSend | null) {
      if (configured && next === send) return;
      configured = true;
      send = next;
      if (!next) drop();
      else schedule();
    },
    setPerson(next: AnalyticsPerson | null) {
      if (personKnown && next?.id === person?.id && next?.language === person?.language) return;
      // Another account on this device: what the one before said waited for them, not for this one.
      if (personKnown && next?.id !== person?.id) drop();
      personKnown = true;
      person = next;
      if (!next) drop();
      else schedule();
    },
    page(path: AnalyticsPage) {
      if (path === lastPage) return;
      lastPage = path;
      add({ type: "page", path, at: new Date().toISOString() });
    },
    track(event: AnalyticsEvent, props?: AnalyticsProps) {
      add({ type: "track", event, ...(props ? { props } : {}), at: new Date().toISOString() });
    },
    /** Sends what waits now (the page is hiding, or a test wants it); a send still on its way goes first. */
    flush,
    /** Whether events go anywhere now. */
    on: () => wanted(),
  };
}

export type Analytics = ReturnType<typeof createAnalytics>;
