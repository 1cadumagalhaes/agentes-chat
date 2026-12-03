import { describe, expect, test } from "bun:test";
import type { ProductAnalyticsConfig } from "../src/api/types";
import { type AnalyticsAdapter, type AnalyticsLoader, createAnalytics } from "../src/lib/analytics";

const CONFIG: ProductAnalyticsConfig = { provider: "http", key: "pub", url: "https://collector.example/v1/events" };
const ANA = { id: "u-ana", email: "ana@example.com", language: "pt-BR" };
const BEN = { id: "u-ben", email: "ben@example.com", language: "en" };

/** A loader whose adapters write every call to one log, and how many times it loaded. */
function recorder() {
  const log: string[] = [];
  let loads = 0;
  const adapter: AnalyticsAdapter = {
    identify: (p) => log.push(`identify ${p.id} ${p.email} ${p.language}`),
    page: (path) => log.push(`page ${path}`),
    track: (event, props) => log.push(`track ${event}${props ? ` ${JSON.stringify(props)}` : ""}`),
    reset: () => log.push("reset"),
    stop: () => log.push("stop"),
  };
  const load: AnalyticsLoader = async () => {
    loads += 1;
    return adapter;
  };
  return { log, load, loads: () => loads };
}

/** Lets the loader's promise land. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createAnalytics", () => {
  test("calls made before the config and the person are known wait, then go after the identify", async () => {
    const { log, load } = recorder();
    const analytics = createAnalytics(load);
    analytics.track("onboarding_started");
    analytics.page("/onboarding/purpose");
    analytics.configure(CONFIG);
    await settle();
    expect(log).toEqual([]);
    analytics.setPerson(ANA);
    await settle();
    expect(log).toEqual([
      "identify u-ana ana@example.com pt-BR",
      "track onboarding_started",
      "page /onboarding/purpose",
    ]);
    expect(analytics.on()).toBe(true);
  });

  test("with no provider, or the person turned it off, nothing loads and the waiting calls are dropped", async () => {
    const none = recorder();
    const noProvider = createAnalytics(none.load);
    noProvider.track("onboarding_started");
    noProvider.configure(null);
    noProvider.setPerson(ANA);
    noProvider.track("onboarding_finished");
    await settle();
    expect(none.loads()).toBe(0);
    expect(none.log).toEqual([]);
    expect(noProvider.on()).toBe(false);

    const off = recorder();
    const turnedOff = createAnalytics(off.load);
    turnedOff.page("/onboarding/purpose");
    turnedOff.configure(CONFIG);
    turnedOff.setPerson(null);
    turnedOff.track("onboarding_finished");
    await settle();
    expect(off.loads()).toBe(0);
    expect(off.log).toEqual([]);
  });

  test("turning it off forgets the person and stops the adapter; later calls go nowhere", async () => {
    const { log, load } = recorder();
    const analytics = createAnalytics(load);
    analytics.configure(CONFIG);
    analytics.setPerson(ANA);
    await settle();
    analytics.setPerson(null);
    analytics.track("onboarding_finished");
    analytics.page("/welcome");
    await settle();
    expect(log).toEqual(["identify u-ana ana@example.com pt-BR", "reset", "stop"]);
    expect(analytics.on()).toBe(false);
  });

  test("a new e-mail or language says the same person again; another account starts after a reset", async () => {
    const { log, load, loads } = recorder();
    const analytics = createAnalytics(load);
    analytics.configure(CONFIG);
    analytics.setPerson(ANA);
    await settle();
    analytics.setPerson({ ...ANA, email: "ana@new.example.com" });
    analytics.setPerson({ ...ANA, email: "ana@new.example.com" });
    analytics.setPerson(BEN);
    await settle();
    expect(log).toEqual([
      "identify u-ana ana@example.com pt-BR",
      "identify u-ana ana@new.example.com pt-BR",
      "reset",
      "identify u-ben ben@example.com en",
    ]);
    expect(loads()).toBe(1);
  });

  test("the same page twice in a row is said once", async () => {
    const { log, load } = recorder();
    const analytics = createAnalytics(load);
    analytics.configure(CONFIG);
    analytics.setPerson(ANA);
    await settle();
    analytics.page("/onboarding/name");
    analytics.page("/onboarding/name");
    analytics.page("/onboarding/area");
    expect(log.filter((line) => line.startsWith("page"))).toEqual(["page /onboarding/name", "page /onboarding/area"]);
  });

  test("another provider stops the one running and loads the new one", async () => {
    const { log, load, loads } = recorder();
    const analytics = createAnalytics(load);
    analytics.configure(CONFIG);
    analytics.setPerson(ANA);
    await settle();
    analytics.configure(CONFIG);
    analytics.configure({ ...CONFIG, key: "other" });
    await settle();
    expect(loads()).toBe(2);
    expect(log).toEqual([
      "identify u-ana ana@example.com pt-BR",
      "reset",
      "stop",
      "identify u-ana ana@example.com pt-BR",
    ]);
  });

  test("an adapter that throws never reaches the app", async () => {
    const throwing: AnalyticsAdapter = {
      identify: () => {
        throw new Error("down");
      },
      page: () => {
        throw new Error("down");
      },
      track: () => {
        throw new Error("down");
      },
      reset: () => {
        throw new Error("down");
      },
      stop: () => {
        throw new Error("down");
      },
    };
    const analytics = createAnalytics(async () => throwing);
    analytics.configure(CONFIG);
    analytics.setPerson(ANA);
    await settle();
    expect(() => analytics.track("onboarding_started")).not.toThrow();
    expect(() => analytics.page("/welcome")).not.toThrow();
    expect(() => analytics.setPerson(null)).not.toThrow();
  });

  test("a loader that fails drops the waiting calls", async () => {
    const analytics = createAnalytics(() => Promise.reject(new Error("no script")));
    analytics.track("onboarding_started");
    analytics.configure(CONFIG);
    analytics.setPerson(ANA);
    await settle();
    expect(() => analytics.track("onboarding_finished")).not.toThrow();
  });
});
