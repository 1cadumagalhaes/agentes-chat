import { describe, expect, test } from "bun:test";
import { ANALYTICS_LIBRARY, type AnalyticsCall, createProductAnalyticsSender } from "../src/product-analytics";

const BATCH: AnalyticsCall[] = [
  {
    type: "identify",
    messageId: "m-1",
    userId: "u-ana",
    traits: { email: "ana@example.com", language: "pt-BR" },
    timestamp: "2026-12-03T12:00:00.000Z",
    context: { traits: { email: "ana@example.com", language: "pt-BR" }, library: { name: ANALYTICS_LIBRARY } },
  },
  {
    type: "track",
    messageId: "m-2",
    userId: "u-ana",
    event: "first_connector_connected",
    properties: { workspace: "org-1", kind: "catalog" },
    timestamp: "2026-12-03T12:00:01.000Z",
    context: { traits: { email: "ana@example.com", language: "pt-BR" }, library: { name: ANALYTICS_LIBRARY } },
  },
];

/** A fetch that answers `status` and keeps what it was asked. */
function fakeFetch(status = 200) {
  const calls: { url: string; headers: Record<string, string>; body: { batch: unknown; sentAt: string } }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
}

describe("createProductAnalyticsSender", () => {
  test("posts the batch as it is to the collector, with its key as the bearer", async () => {
    const { calls, fetchFn } = fakeFetch();
    const sender = createProductAnalyticsSender({ url: "https://collector.example/v1/batch", key: "k" }, fetchFn);
    expect(await sender?.send(BATCH)).toBe("sent");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://collector.example/v1/batch");
    expect(calls[0]?.headers).toEqual({ "content-type": "application/json", authorization: "Bearer k" });
    expect(calls[0]?.body.batch).toEqual(BATCH);
    expect(Number.isNaN(Date.parse(calls[0]?.body.sentAt ?? ""))).toBe(false);
  });

  test("without a key, no authorization header", async () => {
    const { calls, fetchFn } = fakeFetch();
    await createProductAnalyticsSender({ url: "https://collector.example", key: null }, fetchFn)?.send(BATCH);
    expect(calls[0]?.headers).toEqual({ "content-type": "application/json" });
  });

  test("a refusal for good is `refused`; one that may pass on a retry throws", async () => {
    const config = { url: "https://collector.example", key: null };
    for (const status of [400, 401, 403, 404, 413]) {
      expect(await createProductAnalyticsSender(config, fakeFetch(status).fetchFn)?.send(BATCH)).toBe("refused");
    }
    for (const status of [408, 429, 500, 503]) {
      await expect(createProductAnalyticsSender(config, fakeFetch(status).fetchFn)?.send(BATCH)).rejects.toThrow(
        String(status),
      );
    }
  });

  test("no collector, no sender", () => {
    expect(createProductAnalyticsSender(null)).toBeNull();
  });
});
