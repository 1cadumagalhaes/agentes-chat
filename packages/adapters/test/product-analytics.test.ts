import { describe, expect, test } from "bun:test";
import { createProductAnalyticsSender, type ProductEventMessage } from "../src/product-analytics";

const MESSAGE: ProductEventMessage = {
  userId: "u-ana",
  event: "first_connector_connected",
  properties: { workspace: "org-1", kind: "catalog" },
  at: new Date("2026-12-03T12:00:00.000Z"),
};

/** A fetch that answers `status` and keeps what it was asked. */
function fakeFetch(status = 200) {
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)),
    });
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
}

describe("createProductAnalyticsSender", () => {
  test("Himetrica: the track endpoint with the secret key, under the account id", async () => {
    const { calls, fetchFn } = fakeFetch();
    const sender = createProductAnalyticsSender(
      { provider: "himetrica", key: "pub", secretKey: "hm_sk_test", url: "https://app.himetrica.com/" },
      fetchFn,
    );
    expect(sender?.provider).toBe("himetrica");
    expect(await sender?.send(MESSAGE)).toBe("sent");
    expect(calls).toEqual([
      {
        url: "https://app.himetrica.com/api/v1/track",
        headers: { "content-type": "application/json", "x-api-key": "hm_sk_test" },
        body: {
          userId: "u-ana",
          eventName: "first_connector_connected",
          properties: { workspace: "org-1", kind: "catalog" },
          timestamp: "2026-12-03T12:00:00.000Z",
        },
      },
    ]);
  });

  test("Himetrica without its secret key sends nothing from the server", () => {
    const { fetchFn } = fakeFetch();
    expect(
      createProductAnalyticsSender(
        { provider: "himetrica", key: "pub", secretKey: null, url: "https://app.himetrica.com" },
        fetchFn,
      ),
    ).toBeNull();
  });

  test("http: a track call to the collector, with the secret key (or the public one) as the bearer", async () => {
    const { calls, fetchFn } = fakeFetch();
    const url = "https://collector.example/v1/events";
    const withSecret = createProductAnalyticsSender({ provider: "http", key: "pub", secretKey: "sec", url }, fetchFn);
    const publicOnly = createProductAnalyticsSender({ provider: "http", key: "pub", secretKey: null, url }, fetchFn);
    expect(await withSecret?.send(MESSAGE)).toBe("sent");
    expect(await publicOnly?.send(MESSAGE)).toBe("sent");
    expect(calls.map((c) => [c.url, c.headers.authorization])).toEqual([
      [url, "Bearer sec"],
      [url, "Bearer pub"],
    ]);
    expect(calls[0]?.body).toMatchObject({
      type: "track",
      userId: "u-ana",
      event: "first_connector_connected",
      properties: { workspace: "org-1", kind: "catalog" },
      timestamp: "2026-12-03T12:00:00.000Z",
      context: { library: { name: "agentes.chat-server" } },
    });
    expect(typeof calls[0]?.body.messageId).toBe("string");
    expect(calls[0]?.body.messageId).not.toBe(calls[1]?.body.messageId);
  });

  test("a refusal for good is `refused`; one that may pass on a retry throws", async () => {
    const config = { provider: "http" as const, key: "pub", secretKey: null, url: "https://collector.example" };
    for (const status of [400, 401, 403, 413]) {
      expect(await createProductAnalyticsSender(config, fakeFetch(status).fetchFn)?.send(MESSAGE)).toBe("refused");
    }
    for (const status of [429, 500, 503]) {
      await expect(createProductAnalyticsSender(config, fakeFetch(status).fetchFn)?.send(MESSAGE)).rejects.toThrow(
        String(status),
      );
    }
  });

  test("no provider, or one without an address, is no sender", () => {
    expect(createProductAnalyticsSender(null)).toBeNull();
    expect(createProductAnalyticsSender({ provider: "http", key: "pub", secretKey: "sec", url: null })).toBeNull();
  });
});
