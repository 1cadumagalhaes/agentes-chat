import type { AnalyticsProviderId } from "@agenteschat/tokens/analytics";

/**
 * Product analytics this server sends itself (`ANALYTICS_PROVIDER` with `ANALYTICS_SECRET_KEY`): what happens inside
 * the workspaces, whatever app it was done from. One sender per provider (`SENDERS`, one entry for each provider of
 * `@agenteschat/tokens/analytics`); the browsers' own events go through the web app's adapters. Sent from the
 * `product_analytics.track` outbox job, never in a request. Apart from the installation's usage report (`TELEMETRY`).
 */

/** One event: the account it is about (its id only), its name, ids, counts and choices, and when it happened. */
export interface ProductEventMessage {
  userId: string;
  event: string;
  properties: Record<string, string | number | boolean>;
  at: Date;
}

export interface ProductAnalyticsSender {
  readonly provider: AnalyticsProviderId;
  /**
   * `sent`, or `refused` when the provider said no for good (a bad key, a plan's limit, a malformed event): the job
   * drops it. Throws when it couldn't answer, so the job tries again.
   */
  send(message: ProductEventMessage): Promise<"sent" | "refused">;
}

/** The provider as the config resolved it (`productAnalyticsOf`): `url` is already its own address when unset. */
export interface ProductAnalyticsSenderConfig {
  provider: AnalyticsProviderId;
  key: string | null;
  secretKey: string | null;
  url: string | null;
}

const TIMEOUT_MS = 10_000;

/** A provider's answer: a 4xx other than 429 won't change on a retry; anything else not 2xx might. */
async function answer(res: Response): Promise<"sent" | "refused"> {
  await res.body?.cancel().catch(() => undefined);
  if (res.ok) return "sent";
  if (res.status >= 400 && res.status < 500 && res.status !== 429) return "refused";
  throw new Error(`product analytics: the provider answered ${res.status}`);
}

/** One JSON POST, as every provider's sender makes it. */
const postJson = (fetchFn: typeof fetch, url: string, headers: Record<string, string>, body: unknown) =>
  fetchFn(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).then(answer);

/**
 * `address` without the slashes it ends with, read from the end: not by `/\/+$/`, which reads each run of slashes that
 * doesn't end it again from each of its slashes, quadratic in its length.
 */
function withoutTrailingSlashes(address: string): string {
  let end = address.length;
  while (end > 0 && address.charAt(end - 1) === "/") end--;
  return address.slice(0, end);
}

type MakeSender = (config: ProductAnalyticsSenderConfig, fetchFn: typeof fetch) => ProductAnalyticsSender | null;

/**
 * Each provider's sender, or null for one with no server API (the browsers' events alone). A provider added to the
 * list must have its entry here: the type checker says so.
 */
const SENDERS: Record<AnalyticsProviderId, MakeSender | null> = {
  // Himetrica's server API takes its secret key alone (`hm_sk_…`) and finds the person by their account id.
  himetrica: (config, fetchFn) => {
    const { secretKey, url } = config;
    if (!secretKey || !url) return null;
    const endpoint = `${withoutTrailingSlashes(url)}/api/v1/track`;
    return {
      provider: "himetrica",
      send: (m) =>
        postJson(
          fetchFn,
          endpoint,
          { "x-api-key": secretKey },
          { userId: m.userId, eventName: m.event, properties: m.properties, timestamp: m.at.toISOString() },
        ),
    };
  },
  // The Segment spec's track call, as the browsers' `http` adapter sends it.
  http: (config, fetchFn) => {
    const { url } = config;
    if (!url) return null;
    const key = config.secretKey ?? config.key;
    return {
      provider: "http",
      send: (m) =>
        postJson(fetchFn, url, key ? { authorization: `Bearer ${key}` } : {}, {
          type: "track",
          userId: m.userId,
          event: m.event,
          properties: m.properties,
          messageId: crypto.randomUUID(),
          timestamp: m.at.toISOString(),
          context: { library: { name: "agentes.chat-server" } },
        }),
    };
  },
};

/** The sender the config names, or null: no provider, one with no server API, or one missing what it needs. */
export function createProductAnalyticsSender(
  config: ProductAnalyticsSenderConfig | null,
  fetchFn: typeof fetch = fetch,
): ProductAnalyticsSender | null {
  if (!config) return null;
  return SENDERS[config.provider]?.(config, fetchFn) ?? null;
}
