import { ApiError, serverStarting } from "../api/http";

/** Tries of a read an overloaded server turned away (503 `server_busy`), each after the wait it asked for. */
export const BUSY_RETRIES = 6;

/**
 * Tries of a request the server turned away while it starts (503 `server_starting`), each after the second it asks
 * for: about four minutes, longer than the desktop app lets the server on its computer take before it calls the start
 * failed (ADR 0066 §7). The screen keeps what it showed meanwhile (the conversations saved on this device).
 */
export const STARTING_RETRIES = 240;

const busy = (error: unknown): error is ApiError =>
  error instanceof ApiError && error.status === 503 && error.code === "server_busy";

/**
 * A query's `retry`: a read the server was too busy for is tried again up to `BUSY_RETRIES` times, one it turned away
 * while starting until it started (`STARTING_RETRIES`), anything else as `otherwise` says. With `busyRetryDelay`, the
 * web and phone apps come back when the server said, not all at once.
 */
export const retryBusy =
  (otherwise: (failureCount: number, error: unknown) => boolean) => (failureCount: number, error: unknown) =>
    busy(error)
      ? failureCount < BUSY_RETRIES
      : serverStarting(error)
        ? failureCount < STARTING_RETRIES
        : otherwise(failureCount, error);

/** A query's `retryDelay`: the server's `Retry-After` when it gave one, else React Query's own doubling. */
export const busyRetryDelay = (failureCount: number, error: unknown) =>
  (busy(error) || serverStarting(error)) && error.retryAfterMs
    ? error.retryAfterMs
    : Math.min(1000 * 2 ** failureCount, 30_000);

/**
 * A write's `retry`: only one the server turned away while it started goes again, as it was (the server never ran it),
 * until it started. Any other failure is the write's own, as without it.
 */
export const retryStarting = (failureCount: number, error: unknown) =>
  serverStarting(error) && failureCount < STARTING_RETRIES;

/**
 * `run`, asked again after the wait the server gives while it says it is starting, up to `STARTING_RETRIES` times:
 * what a page asks before its query cache exists (the session, the server's facts) resolves once the server is up,
 * instead of failing the page meanwhile. Any other failure is `run`'s own.
 */
export async function untilStarted<T>(
  run: () => Promise<T>,
  wait: (ms: number) => Promise<unknown> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await run();
    } catch (error) {
      if (!serverStarting(error) || tries >= STARTING_RETRIES) throw error;
      await wait(error.retryAfterMs ?? 1000);
    }
  }
}
