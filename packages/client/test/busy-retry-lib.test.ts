import { expect, test } from "bun:test";
import { ApiError, createRequester, serverStarting } from "../src/api/http";
import {
  BUSY_RETRIES,
  busyRetryDelay,
  retryBusy,
  retryStarting,
  STARTING_RETRIES,
  untilStarted,
} from "../src/lib/busy-retry";

const busy = new ApiError(503, "server_busy", "busy", undefined, 7_000);

test("a read the server was too busy for is tried again after the wait it asked for, the rest as before", () => {
  const retry = retryBusy((count) => count < 1);
  expect(retry(BUSY_RETRIES - 1, busy)).toBe(true);
  expect(retry(BUSY_RETRIES, busy)).toBe(false);
  expect(retry(0, new ApiError(500, "internal_error", "x"))).toBe(true);
  expect(retry(1, new ApiError(500, "internal_error", "x"))).toBe(false);
  expect(busyRetryDelay(0, busy)).toBe(7_000);
  expect(busyRetryDelay(2, new ApiError(503, "http_503", "proxy"))).toBe(4_000);
  expect(busyRetryDelay(9, new Error("x"))).toBe(30_000);
});

test("a busy server's Retry-After reaches the ApiError", async () => {
  const fetch = (async () =>
    Response.json(
      { error: { code: "server_busy", message: "busy" } },
      { status: 503, headers: { "retry-after": "9" } },
    )) as unknown as typeof globalThis.fetch;
  const error = await createRequester({ fetch })("/a").catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).retryAfterMs).toBe(9_000);
});

const starting = new ApiError(503, "server_starting", "starting", undefined, 1_000);

test("a request the server turned away while starting goes again each second until it started, a write too", () => {
  const retry = retryBusy(() => false);
  expect(retry(0, starting)).toBe(true);
  expect(retry(STARTING_RETRIES - 1, starting)).toBe(true);
  expect(retry(STARTING_RETRIES, starting)).toBe(false);
  expect(busyRetryDelay(7, starting)).toBe(1_000);
  // A write goes again only when the server never ran it.
  expect(retryStarting(0, starting)).toBe(true);
  expect(retryStarting(STARTING_RETRIES, starting)).toBe(false);
  expect(retryStarting(0, new ApiError(503, "server_busy", "busy"))).toBe(false);
  expect(retryStarting(0, new ApiError(503, "http_503", "proxy"))).toBe(false);
  expect(retryStarting(0, new ApiError(500, "internal_error", "x"))).toBe(false);
});

test("what a page asks first waits for a server that is starting, and fails as before otherwise", async () => {
  const waits: number[] = [];
  const wait = async (ms: number) => {
    waits.push(ms);
  };
  let calls = 0;
  const up = await untilStarted(async () => {
    calls++;
    if (calls < 3) throw starting;
    return "up";
  }, wait);
  expect(up).toBe("up");
  expect(waits).toEqual([1_000, 1_000]);
  const refused = new ApiError(401, "unauthorized", "no");
  const failed = await untilStarted(async () => {
    throw refused;
  }, wait).catch((e: unknown) => e);
  expect(failed).toBe(refused);
  expect(waits).toHaveLength(2);
});

test("a starting server's answer is told apart from a busy one and from a proxy's", async () => {
  const fetch = (async () =>
    Response.json(
      { error: { code: "server_starting", message: "starting" } },
      { status: 503, headers: { "retry-after": "1" } },
    )) as unknown as typeof globalThis.fetch;
  const error = await createRequester({ fetch })("/a").catch((e: unknown) => e);
  expect(serverStarting(error)).toBe(true);
  expect((error as ApiError).retryAfterMs).toBe(1_000);
  expect(serverStarting(new ApiError(503, "server_busy", "busy"))).toBe(false);
  expect(serverStarting(new ApiError(503, "http_503", "proxy"))).toBe(false);
});
