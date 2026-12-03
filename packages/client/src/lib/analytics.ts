import type { ProductAnalyticsConfig } from "../api/types";

/**
 * Product analytics, whatever the provider (`ANALYTICS_PROVIDER`), apart from the installation's usage report
 * (`TELEMETRY`): the apps speak to one `AnalyticsAdapter`, and each provider is an adapter of its own that a platform
 * loads only when the server names it. Nothing leaves before the person is signed in, and nothing at all once they
 * turned it off (`User.productAnalytics`, on by default): the onboarding says so in its first step, with the way to
 * turn it off, and Settings › Your account keeps the switch.
 *
 * What goes is small on purpose: the person's account id, e-mail (for the provider to match them with their payments)
 * and language, no name; the onboarding's steps as pages; and the events of `AnalyticsEvent` with properties that are
 * ids, counts and choices, never text anyone typed.
 */

// The providers' one list, for the apps' adapters (`ANALYTICS_PROVIDER`).
export {
  ANALYTICS_PROVIDER_IDS,
  ANALYTICS_PROVIDERS,
  type AnalyticsProviderId,
  isAnalyticsProvider,
} from "@agenteschat/tokens/analytics";

/** The steps of a flow, sent as pages: a funnel reads them in order. */
export type AnalyticsPage =
  | "/onboarding/purpose"
  | "/onboarding/name"
  | "/onboarding/area"
  | "/onboarding/agent"
  | "/onboarding/plan"
  | "/onboarding/ai"
  | "/onboarding/jev"
  | "/onboarding/celebrate"
  | "/member-onboarding/area"
  | "/member-onboarding/agent"
  | "/member-onboarding/ai"
  | "/welcome";

/** Every event the apps send, by name: one list, so a provider's dashboards can be set up from it. */
export type AnalyticsEvent =
  | "onboarding_started"
  | "onboarding_area_picked"
  | "onboarding_agent_created"
  | "onboarding_app_connect"
  | "onboarding_agent_done"
  | "onboarding_checkout_opened"
  | "onboarding_plan_skipped"
  | "onboarding_ai_connected"
  | "onboarding_ai_skipped"
  | "onboarding_finished"
  | "member_onboarding_started"
  | "member_onboarding_finished"
  | "welcome_tour_done";

/** An event's properties: ids, counts and choices only, never words someone typed. */
export type AnalyticsProps = Record<string, string | number | boolean>;

/**
 * Who the events are about: the account's id, its e-mail (the payment provider knows the person by it, so the
 * analytics provider can put their payments with their use) and the app's language, nothing else.
 */
export interface AnalyticsPerson {
  id: string;
  email: string;
  language: string;
}

/**
 * One provider. Calls never throw and never wait: an adapter that can't send drops the call. `reset` forgets the person
 * on this device (the next account starts anonymous); `stop` ends it for good, its listeners and timers gone.
 */
export interface AnalyticsAdapter {
  identify(person: AnalyticsPerson): void;
  page(path: AnalyticsPage): void;
  track(event: AnalyticsEvent, props?: AnalyticsProps): void;
  reset(): void;
  stop(): void;
}

/** Makes the adapter the server's config names; null where this platform has none for it. */
export type AnalyticsLoader = (config: ProductAnalyticsConfig) => Promise<AnalyticsAdapter | null>;

/** Calls made while the adapter loads wait, up to this many (the oldest go first). */
const WAITING_MAX = 50;

type Call = (adapter: AnalyticsAdapter) => void;

/**
 * The apps' one handle on analytics. `configure` takes the server's config (null: none), `setPerson` the signed-in
 * person who allows it (null: signed out or turned off). Only with both is the adapter loaded; losing either forgets
 * the person on this device and stops it. Calls made before both were first said (a screen's effects run before the
 * root's) wait for them, and go only if analytics is on; after that, with it off, `page` and `track` do nothing.
 */
export function createAnalytics(load: AnalyticsLoader) {
  let config: ProductAnalyticsConfig | null = null;
  let person: AnalyticsPerson | null = null;
  let configured = false;
  let personKnown = false;
  let adapter: AnalyticsAdapter | null = null;
  // Each load is a generation: one that lands after its config or person changed is stopped at once.
  let generation = 0;
  let loading = false;
  let waiting: Call[] = [];
  let identified: string | null = null;
  // The page last said: a screen that renders again doesn't say it twice.
  let lastPage: AnalyticsPage | null = null;

  const decided = () => configured && personKnown;
  const wanted = () => config !== null && person !== null;

  const drop = () => {
    waiting = [];
    identified = null;
    lastPage = null;
    if (!adapter) return;
    const was = adapter;
    adapter = null;
    try {
      was.reset();
      was.stop();
    } catch {
      // An adapter's failure never reaches the app.
    }
  };

  const run = (call: Call) => {
    if (adapter) {
      try {
        call(adapter);
      } catch {
        // As above.
      }
      return;
    }
    if (decided() && !(loading && wanted())) return;
    waiting.push(call);
    if (waiting.length > WAITING_MAX) waiting.shift();
  };

  const identify = () => {
    if (!adapter || !person || identified === person.id) return;
    // Another account on this device: the one before is forgotten first.
    if (identified !== null) adapter.reset();
    identified = person.id;
    adapter.identify(person);
  };

  const sync = () => {
    if (!decided()) return;
    if (!wanted()) {
      generation += 1;
      loading = false;
      drop();
      return;
    }
    if (adapter) {
      try {
        identify();
      } catch {
        // As above.
      }
      return;
    }
    if (loading || !config) return;
    loading = true;
    const mine = ++generation;
    load(config).then(
      (made) => {
        if (mine !== generation) {
          made?.stop();
          return;
        }
        loading = false;
        if (!made) {
          waiting = [];
          return;
        }
        adapter = made;
        try {
          identify();
        } catch {
          // As above.
        }
        const calls = waiting;
        waiting = [];
        for (const call of calls) run(call);
      },
      () => {
        if (mine !== generation) return;
        loading = false;
        waiting = [];
      },
    );
  };

  const sameConfig = (a: ProductAnalyticsConfig | null, b: ProductAnalyticsConfig | null) =>
    a === b || (a !== null && b !== null && a.provider === b.provider && a.key === b.key && a.url === b.url);

  return {
    configure(next: ProductAnalyticsConfig | null) {
      if (configured && sameConfig(config, next)) return;
      // Another provider or project: the one running stops (its calls with it), and the new one loads.
      if (adapter || loading) {
        generation += 1;
        loading = false;
        drop();
      }
      configured = true;
      config = next;
      sync();
    },
    setPerson(next: AnalyticsPerson | null) {
      const same = next?.id === person?.id && next?.email === person?.email && next?.language === person?.language;
      if (personKnown && same) return;
      personKnown = true;
      const samePerson = next !== null && person !== null && next.id === person.id;
      person = next;
      // Only the e-mail or the language changed: the same person, said again with them.
      if (samePerson && adapter && next) {
        identified = null;
        try {
          adapter.identify(next);
          identified = next.id;
        } catch {
          // As above.
        }
        return;
      }
      sync();
    },
    page(path: AnalyticsPage) {
      if (path === lastPage) return;
      lastPage = path;
      run((a) => a.page(path));
    },
    track(event: AnalyticsEvent, props?: AnalyticsProps) {
      run((a) => a.track(event, props));
    },
    /** Whether events go anywhere now (or will, once the adapter loads). */
    on: () => wanted(),
  };
}

export type Analytics = ReturnType<typeof createAnalytics>;
