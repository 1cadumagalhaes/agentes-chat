import { afterAll, afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import * as reports from "@agenteschat/adapters/error-reports";
import { NetworkError } from "@agenteschat/client";
import "./app-state";

mock.module("expo-constants", () => ({ default: {} }));

const fake = reports.createFakeErrorReporter();
const created = spyOn(reports, "createErrorReporter").mockResolvedValue(fake);
const { catchGlobalErrors, reportError, reportsOn, startErrorReports } = await import("../src/lib/error-reports");

type Tracker = { allRejections: boolean; onUnhandled: (id: number, error: unknown) => void };
const g = globalThis as { HermesInternal?: unknown };

afterEach(() => {
  delete g.HermesInternal;
  fake.reports.length = 0;
});
afterAll(() => created.mockRestore());

describe("phone error reports: off unless the server names where they go", () => {
  it("a server with no reports configured gets none, and what waited is dropped", async () => {
    reportError(new Error("before the server answered"));
    await startErrorReports(null);
    reportError(new Error("after"));
    expect(reportsOn()).toBe(false);
    expect(fake.reports).toHaveLength(0);
  });
});

describe("phone error reports: promises nobody awaited", () => {
  it("in a release build, Hermes's unhandled rejections are reported, the network's are not", async () => {
    let tracker: Tracker | undefined;
    g.HermesInternal = {
      enablePromiseRejectionTracker: (options: Tracker) => {
        tracker = options;
      },
    };
    catchGlobalErrors(true);
    expect(tracker?.allRejections).toBe(true);
    await startErrorReports({ dsn: "https://public@errors.example.com/1", environment: "test", release: "" });
    const bug = new Error("boom");
    tracker?.onUnhandled(1, bug);
    tracker?.onUnhandled(2, new NetworkError(new Error("offline")));
    tracker?.onUnhandled(3, new Error("fetch failed: The Internet connection appears to be offline."));
    expect(fake.reports).toHaveLength(1);
    expect(fake.reports[0]?.error).toBe(bug);
    expect(fake.reports[0]?.unhandled).toBe(true);
    expect(fake.reports[0]?.tags).toMatchObject({ rejection: true, os: "ios" });
  });

  it("a dev build keeps React Native's own tracker", () => {
    let called = false;
    g.HermesInternal = {
      enablePromiseRejectionTracker: () => {
        called = true;
      },
    };
    catchGlobalErrors(false);
    expect(called).toBe(false);
  });
});
