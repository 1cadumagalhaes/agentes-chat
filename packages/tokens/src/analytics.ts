/**
 * The product analytics providers an installation can send to (`ANALYTICS_PROVIDER`): the one list the server's
 * config and its sender (`@agenteschat/adapters`), the auth-config the apps get, and the web app's adapters
 * (`apps/web/src/lib/analytics/`) read. A provider added here is refused by the type checker until the web app has its
 * adapter and the server says whether it sends events itself; `bun run docs:env` then writes it into `.env.example`.
 */
export interface AnalyticsProviderSpec {
  /** For the docs: who it is and what it needs, in one line. */
  about: string;
  /** Needs `ANALYTICS_API_KEY`, the project's public key that the browsers get. */
  needsKey: boolean;
  /** Needs `ANALYTICS_API_URL`: it has no address of its own. */
  needsUrl: boolean;
  /** Its own address, when `ANALYTICS_API_URL` is unset; null: none. */
  defaultUrl: string | null;
}

export const ANALYTICS_PROVIDERS = {
  himetrica: {
    about:
      "Himetrica: needs `ANALYTICS_API_KEY`; the server's own events need its server key (`hm_sk_…`) in `ANALYTICS_SECRET_KEY`",
    needsKey: true,
    needsUrl: false,
    defaultUrl: "https://app.himetrica.com",
  },
  http: {
    about:
      "any collector: each event posted as JSON in the Segment spec's shape (`type`, `event`, `properties`, `userId`, `timestamp`) to `ANALYTICS_API_URL`, which must accept this server's address (CORS)",
    needsKey: false,
    needsUrl: true,
    defaultUrl: null,
  },
} as const satisfies Record<string, AnalyticsProviderSpec>;

export type AnalyticsProviderId = keyof typeof ANALYTICS_PROVIDERS;

/** The providers' ids, for a schema's enum. */
export const ANALYTICS_PROVIDER_IDS = Object.keys(ANALYTICS_PROVIDERS) as [
  AnalyticsProviderId,
  ...AnalyticsProviderId[],
];

export const isAnalyticsProvider = (id: string): id is AnalyticsProviderId => Object.hasOwn(ANALYTICS_PROVIDERS, id);

/** Where a provider's events go: `ANALYTICS_API_URL`, else its own address; null when it has neither. */
export const analyticsUrlOf = (provider: AnalyticsProviderId, url: string | null | undefined): string | null =>
  url || ANALYTICS_PROVIDERS[provider].defaultUrl;
