import { afterEach, beforeEach, expect, test } from "bun:test";
import { type Database, schema } from "@agenteschat/db";
import { createTestDatabase } from "@agenteschat/db/testing";
import { createMemoryRateLimiter, createPostgresRateLimiter, type RateLimiter } from "../src";

/**
 * A batch of an extension's calls costs one rate statement per key (ADR 0276 §6.4): `take` counts one consume as
 * that many, in both limiters, and rides in the rule so a wrapper that passes the rule along keeps it.
 */

let db: Database;
let close: () => Promise<void>;
const stops: (() => void)[] = [];
beforeEach(async () => {
  ({ db, close } = await createTestDatabase());
});
afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  await close();
});

const limiters: [string, () => RateLimiter][] = [
  ["memory", () => createMemoryRateLimiter()],
  [
    "postgres",
    () => {
      const limiter = createPostgresRateLimiter(db);
      stops.push(limiter.stop);
      return limiter;
    },
  ],
];

for (const [name, make] of limiters) {
  test(`${name}: take counts as that many on a fresh window and on a running one`, async () => {
    const limiter = make();
    const rule = { limit: 10, windowMs: 60_000 };
    expect(await limiter.consume("calls:a", { ...rule, take: 4 })).toMatchObject({ allowed: true, remaining: 6 });
    expect(await limiter.consume("calls:a", { ...rule, take: 5 })).toMatchObject({ allowed: true, remaining: 1 });
    // Past the limit by the batch: refused as a whole.
    expect(await limiter.consume("calls:a", { ...rule, take: 2 })).toMatchObject({ allowed: false, remaining: 0 });
  });

  test(`${name}: without take, a consume counts one; a bad take counts one`, async () => {
    const limiter = make();
    const rule = { limit: 3, windowMs: 60_000 };
    expect(await limiter.consume("calls:b", rule)).toMatchObject({ allowed: true, remaining: 2 });
    expect(await limiter.consume("calls:b", { ...rule, take: 0 })).toMatchObject({ remaining: 1 });
    expect(await limiter.consume("calls:b", { ...rule, take: 1.5 })).toMatchObject({ remaining: 0 });
    expect((await limiter.consume("calls:b", rule)).allowed).toBe(false);
  });

  test(`${name}: a wrapper written (key, rule) => inner.consume(key, rule) keeps the take`, async () => {
    const inner = make();
    const seen: string[] = [];
    const wrapper: RateLimiter = {
      consume: (key, rule) => {
        seen.push(key);
        return inner.consume(key, rule);
      },
      release: (key) => inner.release(key),
    };
    expect(await wrapper.consume("calls:c", { limit: 5, windowMs: 60_000, take: 5 })).toMatchObject({
      allowed: true,
      remaining: 0,
    });
    expect((await wrapper.consume("calls:c", { limit: 5, windowMs: 60_000 })).allowed).toBe(false);
    expect(seen).toEqual(["calls:c", "calls:c"]);
  });
}

test("postgres: a batch is one row and one statement per key, whatever it takes", async () => {
  const limiter = createPostgresRateLimiter(db);
  stops.push(limiter.stop);
  await limiter.consume("calls:d", { limit: 300, windowMs: 60_000, take: 31 });
  const rows = await db.select().from(schema.rateLimits);
  expect(rows.map((r) => [r.key, r.count])).toEqual([["calls:d", 31]]);
  // A window that ended starts again at the take, not at one.
  await db.update(schema.rateLimits).set({ resetAt: new Date(Date.now() - 1) });
  expect(await limiter.consume("calls:d", { limit: 300, windowMs: 60_000, take: 7 })).toMatchObject({
    allowed: true,
    remaining: 293,
  });
});
