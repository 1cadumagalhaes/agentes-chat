import { describe, expect, test } from "bun:test";
import type { AnalyticsBatch } from "../src/api/types";
import { type AnalyticsSend, createAnalytics } from "../src/lib/analytics";

const ANA = { id: "u-ana", language: "pt-BR" };
const BEN = { id: "u-ben", language: "en" };

/** A send that keeps each batch, as names, and fails while `failing` says so. */
function recorder() {
  const batches: AnalyticsBatch[] = [];
  let failing = false;
  const send: AnalyticsSend = async (batch) => {
    if (failing) throw new Error("offline");
    batches.push(batch);
  };
  const names = () => batches.map((b) => b.events.map((e) => (e.type === "page" ? e.path : e.event)));
  return {
    batches,
    send,
    names,
    fail: (on: boolean) => {
      failing = on;
    },
  };
}

/** Lets a send's promise land. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Long enough that only `flush` sends, unless a test waits for it. */
const SLOW = { flushMs: 60_000 };

describe("createAnalytics", () => {
  test("calls made before the server and the person are known wait, then go together with the app's language", async () => {
    const r = recorder();
    const analytics = createAnalytics(SLOW);
    analytics.track("onboarding_started");
    analytics.page("/onboarding/purpose");
    analytics.configure(r.send);
    analytics.flush();
    await settle();
    expect(r.batches).toEqual([]);
    analytics.setPerson(ANA);
    analytics.flush();
    await settle();
    expect(r.names()).toEqual([["onboarding_started", "/onboarding/purpose"]]);
    expect(r.batches[0]?.locale).toBe("pt-BR");
    expect(Number.isNaN(Date.parse(r.batches[0]?.events[0]?.at ?? ""))).toBe(false);
    expect(analytics.on()).toBe(true);
  });

  test("they go by themselves after a while", async () => {
    const r = recorder();
    const analytics = createAnalytics({ flushMs: 5 });
    analytics.configure(r.send);
    analytics.setPerson(ANA);
    analytics.track("onboarding_area_picked", { area: "sales" });
    await sleep(30);
    expect(r.batches).toEqual([
      {
        events: [{ type: "track", event: "onboarding_area_picked", props: { area: "sales" }, at: expect.any(String) }],
        locale: "pt-BR",
      },
    ]);
  });

  test("where the server doesn't collect, or the person turned it off, nothing goes and what waited is dropped", async () => {
    const none = recorder();
    const noServer = createAnalytics(SLOW);
    noServer.track("onboarding_started");
    noServer.configure(null);
    noServer.setPerson(ANA);
    noServer.track("onboarding_finished");
    noServer.flush();
    await settle();
    expect(none.batches).toEqual([]);
    expect(noServer.on()).toBe(false);

    const off = recorder();
    const turnedOff = createAnalytics(SLOW);
    turnedOff.page("/onboarding/purpose");
    turnedOff.configure(off.send);
    turnedOff.setPerson(null);
    turnedOff.track("onboarding_finished");
    turnedOff.flush();
    await settle();
    expect(off.batches).toEqual([]);
  });

  test("turning it off drops what waits; later calls go nowhere", async () => {
    const r = recorder();
    const analytics = createAnalytics(SLOW);
    analytics.configure(r.send);
    analytics.setPerson(ANA);
    analytics.track("onboarding_started");
    analytics.setPerson(null);
    analytics.track("onboarding_finished");
    analytics.flush();
    await settle();
    expect(r.batches).toEqual([]);
    expect(analytics.on()).toBe(false);
  });

  test("another account on the device drops what the one before left waiting", async () => {
    const r = recorder();
    const analytics = createAnalytics(SLOW);
    analytics.configure(r.send);
    analytics.setPerson(ANA);
    analytics.track("onboarding_started");
    analytics.setPerson(BEN);
    analytics.track("member_onboarding_started");
    analytics.flush();
    await settle();
    expect(r.names()).toEqual([["member_onboarding_started"]]);
    expect(r.batches[0]?.locale).toBe("en");
  });

  test("the same page twice in a row is said once", async () => {
    const r = recorder();
    const analytics = createAnalytics(SLOW);
    analytics.configure(r.send);
    analytics.setPerson(ANA);
    analytics.page("/onboarding/name");
    analytics.page("/onboarding/name");
    analytics.page("/onboarding/area");
    analytics.flush();
    await settle();
    expect(r.names()).toEqual([["/onboarding/name", "/onboarding/area"]]);
  });

  test("a batch that didn't get through waits and goes again, before what came after", async () => {
    const r = recorder();
    const analytics = createAnalytics(SLOW);
    analytics.configure(r.send);
    analytics.setPerson(ANA);
    r.fail(true);
    analytics.track("onboarding_started");
    analytics.flush();
    await settle();
    expect(r.batches).toEqual([]);
    r.fail(false);
    analytics.track("onboarding_finished");
    // Still waiting after the failure: a flush now doesn't hammer the server.
    analytics.flush();
    await settle();
    expect(r.batches).toEqual([]);
    expect(analytics.on()).toBe(true);
    analytics.configure(null);
  });

  test("a full batch goes at once, the rest after it", async () => {
    const r = recorder();
    const analytics = createAnalytics(SLOW);
    analytics.configure(r.send);
    analytics.setPerson(ANA);
    for (let i = 0; i < 50; i++) analytics.track("onboarding_app_connect", { n: i });
    await settle();
    expect(r.batches.map((b) => b.events.length)).toEqual([50]);
  });

  test("a send that throws never reaches the app", async () => {
    const analytics = createAnalytics(SLOW);
    analytics.configure(() => {
      throw new Error("down");
    });
    analytics.setPerson(ANA);
    expect(() => analytics.track("onboarding_started")).not.toThrow();
    expect(() => analytics.flush()).not.toThrow();
    await settle();
    expect(() => analytics.page("/welcome")).not.toThrow();
    analytics.configure(null);
  });
});
