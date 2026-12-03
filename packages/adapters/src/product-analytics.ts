/**
 * Product analytics (ADR 0274), sent by this server alone (`ANALYTICS_API_URL`): the apps' events reach it through
 * `POST /api/app/events`, the workspaces' own are its, and both leave from the `product_analytics.track` outbox job,
 * never in a request. One collector, one format: a JSON batch of calls in the Segment spec's shape, so any collector
 * that takes it (or a relay of the installation's own in front of another) works. Apart from the installation's usage
 * report (`TELEMETRY`).
 */

/** Fields every call carries: its own id (the same on a retry, so a collector can drop a repeat) and when it was. */
interface AnalyticsCallBase {
  messageId: string;
  /** The account's id. */
  userId: string;
  /** The visitor id a website on this domain gave the person before they signed up (`ANALYTICS_VISITOR_COOKIE`). */
  anonymousId?: string;
  /** ISO 8601. */
  timestamp: string;
  context: {
    /** The person's e-mail and language, as `identify` says them: a collector that keeps no state finds them here. */
    traits: AnalyticsTraits;
    /** The app's user agent, for a call an app sent. */
    userAgent?: string;
    library: { name: string };
  };
}

/** Who the person is: their e-mail (a collector can match their payments by it) and language, never a name. */
export interface AnalyticsTraits {
  email: string;
  language?: string;
}

export interface AnalyticsIdentify extends AnalyticsCallBase {
  type: "identify";
  traits: AnalyticsTraits;
}

/** Something they did: its name, and ids, counts and choices only. */
export interface AnalyticsTrack extends AnalyticsCallBase {
  type: "track";
  event: string;
  properties: Record<string, string | number | boolean>;
}

/** A step of a flow they reached (`properties.path`). */
export interface AnalyticsPageCall extends AnalyticsCallBase {
  type: "page";
  properties: { path: string };
}

export type AnalyticsCall = AnalyticsIdentify | AnalyticsTrack | AnalyticsPageCall;

export interface ProductAnalyticsSender {
  /**
   * `sent`, or `refused` when the collector said no for good (a bad key, a malformed batch): the job drops it. Throws
   * when it couldn't answer, so the job tries again.
   */
  send(batch: AnalyticsCall[]): Promise<"sent" | "refused">;
}

/** The collector as the config resolved it (`productAnalyticsOf`). */
export interface ProductAnalyticsSenderConfig {
  url: string;
  key: string | null;
}

/** The name calls carry in `context.library`. */
export const ANALYTICS_LIBRARY = "agentes.chat-server";

const TIMEOUT_MS = 10_000;

/** The collector's answer: a 4xx other than 408 and 429 won't change on a retry; anything else not 2xx might. */
async function answer(res: Response): Promise<"sent" | "refused"> {
  await res.body?.cancel().catch(() => undefined);
  if (res.ok) return "sent";
  if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) return "refused";
  throw new Error(`product analytics: the collector answered ${res.status}`);
}

/** The sender for the config's collector, or null: none set. */
export function createProductAnalyticsSender(
  config: ProductAnalyticsSenderConfig | null,
  fetchFn: typeof fetch = fetch,
): ProductAnalyticsSender | null {
  if (!config) return null;
  const { url, key } = config;
  return {
    send: async (batch) =>
      fetchFn(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ batch, sentAt: new Date().toISOString() }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }).then(answer),
  };
}
