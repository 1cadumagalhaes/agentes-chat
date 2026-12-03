import type { ProductAnalyticsConfig } from "@agenteschat/client";
import type { AnalyticsAdapter, AnalyticsPerson } from "@agenteschat/client/lib/analytics";

/** A message's id: `randomUUID` only exists on https (and localhost); a server on a plain address gets a random one. */
const messageId = () =>
  typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

/**
 * Any collector (`ANALYTICS_PROVIDER=http`): each call is one JSON POST to `ANALYTICS_API_URL` in the Segment spec's
 * shape (`type` identify, page or track; `userId`, `event`, `name`, `properties`, `traits` with the e-mail and the
 * language, `messageId`, `timestamp`, `context.locale`), which many collectors take as it is, with
 * `Authorization: Bearer <ANALYTICS_API_KEY>` when there is a key. Nothing but what the app names: no address, no title, no cookie (`credentials: "omit"`). The collector
 * must accept this server's address (CORS).
 */
export function httpAdapter(config: ProductAnalyticsConfig): AnalyticsAdapter | null {
  const url = config.url;
  if (!url) return null;
  let person: AnalyticsPerson | null = null;
  let stopped = false;

  const post = (message: Record<string, unknown>) => {
    if (stopped || !person) return;
    const body = {
      ...message,
      userId: person.id,
      messageId: messageId(),
      timestamp: new Date().toISOString(),
      context: { locale: person.language, library: { name: "agentes.chat-web" } },
    };
    void fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(config.key ? { authorization: `Bearer ${config.key}` } : {}),
      },
      body: JSON.stringify(body),
      credentials: "omit",
      keepalive: true,
    }).catch(() => undefined);
  };

  return {
    identify: (next) => {
      person = next;
      post({ type: "identify", traits: { email: next.email, language: next.language } });
    },
    page: (path) => post({ type: "page", name: path, properties: { path } }),
    track: (event, props) => post({ type: "track", event, properties: props ?? {} }),
    reset: () => {
      person = null;
    },
    stop: () => {
      stopped = true;
    },
  };
}
