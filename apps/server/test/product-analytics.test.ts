import { afterEach, expect, test } from "bun:test";
import { asc, eq, schema } from "@agenteschat/db";
import { enableProductEvents, PRODUCT_EVENT_JOB, type ProductEventPayload } from "@agenteschat/engine";
import { browser, createTestServer, ORIGIN, signUp, type TestServer } from "./harness";

let t: TestServer;
afterEach(() => {
  enableProductEvents(false);
  return t.close();
});

type AuthConfig = { productAnalytics: boolean };
type Me = { user: { id: string; productAnalytics: boolean } };

const COLLECTOR = {
  ANALYTICS_API_URL: "https://collector.example/v1/batch",
  ANALYTICS_API_KEY: "collector-secret",
  ANALYTICS_VISITOR_COOKIE: "site_vid",
};

/** The analytics jobs queued, oldest first. */
async function queued(server: TestServer) {
  const rows = await server.db
    .select({ payload: schema.outbox.payload })
    .from(schema.outbox)
    .where(eq(schema.outbox.kind, PRODUCT_EVENT_JOB))
    .orderBy(asc(schema.outbox.createdAt), asc(schema.outbox.id));
  return rows.map((r) => r.payload as unknown as ProductEventPayload);
}

test("auth-config says whether the server collects, never where nor its key", async () => {
  t = await createTestServer();
  expect(((await (await browser(t)("/api/app/auth-config")).json()) as AuthConfig).productAnalytics).toBe(false);
  await t.close();

  t = await createTestServer({ env: COLLECTOR });
  const text = await (await browser(t)("/api/app/auth-config")).text();
  expect((JSON.parse(text) as AuthConfig).productAnalytics).toBe(true);
  expect(text).not.toContain("collector");
});

test("analytics is on for a new account until the person turns it off, on every device", async () => {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
  const bia = browser(t);
  await signUp(bia, "bia@example.com");
  expect(((await (await bia("/api/app/me")).json()) as Me).user.productAnalytics).toBe(true);

  expect((await bia("/api/app/me/product-analytics", { method: "PUT", json: { on: false } })).status).toBe(204);
  const phone = browser(t);
  await phone("/api/auth/sign-in/email", { json: { email: "bia@example.com", password: "correct horse battery" } });
  expect(((await (await phone("/api/app/me")).json()) as Me).user.productAnalytics).toBe(false);

  expect((await phone("/api/app/me/product-analytics", { method: "PUT", json: { on: true } })).status).toBe(204);
  expect(((await (await bia("/api/app/me")).json()) as Me).user.productAnalytics).toBe(true);
  expect((await bia("/api/app/me/product-analytics", { method: "PUT", json: { on: "no" } })).status).toBe(400);
  expect((await browser(t)("/api/app/me/product-analytics", { method: "PUT", json: { on: false } })).status).toBe(401);
});

test("what an app says is queued for its person, with the website's visitor and the app's agent", async () => {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true", ...COLLECTOR } });
  enableProductEvents();
  const bia = browser(t);
  await signUp(bia, "bia@example.com");
  const me = (await (await bia("/api/app/me")).json()) as Me;
  const before = (await queued(t)).length;

  const res = await t.app.request("/api/app/me/events", {
    method: "POST",
    headers: {
      origin: ORIGIN,
      "content-type": "application/json",
      cookie: `${bia.cookie()}; site_vid=visitor-123`,
      "user-agent": "Browser/1",
    },
    body: JSON.stringify({
      events: [
        { type: "page", path: "/onboarding/purpose", at: new Date().toISOString() },
        { type: "track", event: "onboarding_area_picked", props: { area: "sales" }, at: new Date().toISOString() },
      ],
      locale: "pt-BR",
    }),
  });
  expect(res.status).toBe(204);
  const jobs = (await queued(t)).slice(before);
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({
    userId: me.user.id,
    anonymousId: "visitor-123",
    userAgent: "Browser/1",
    locale: "pt-BR",
    items: [
      { type: "page", path: "/onboarding/purpose" },
      { type: "track", event: "onboarding_area_picked", props: { area: "sales" } },
    ],
  });
});

test("the events route takes only the known names, small properties, and a signed-in person", async () => {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true", ...COLLECTOR } });
  enableProductEvents();
  const bia = browser(t);
  await signUp(bia, "bia@example.com");
  const send = (events: unknown[]) => bia("/api/app/me/events", { json: { events } });
  const before = (await queued(t)).length;

  expect((await send([{ type: "track", event: "anything_at_all" }])).status).toBe(400);
  expect((await send([{ type: "page", path: "/settings/secret" }])).status).toBe(400);
  expect((await send([{ type: "track", event: "onboarding_started", props: { note: "x".repeat(201) } }])).status).toBe(
    400,
  );
  expect((await send([])).status).toBe(400);
  expect((await send(Array.from({ length: 51 }, () => ({ type: "track", event: "onboarding_started" })))).status).toBe(
    400,
  );
  expect(
    (await browser(t)("/api/app/me/events", { json: { events: [{ type: "track", event: "onboarding_started" }] } }))
      .status,
  ).toBe(401);
  expect((await queued(t)).length).toBe(before);

  // Turned off: taken, and nothing queued.
  await bia("/api/app/me/product-analytics", { method: "PUT", json: { on: false } });
  expect((await send([{ type: "track", event: "onboarding_started" }])).status).toBe(204);
  expect((await queued(t)).length).toBe(before);
});

test("with no collector the events route takes the batch and queues nothing", async () => {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
  enableProductEvents();
  const bia = browser(t);
  await signUp(bia, "bia@example.com");
  const before = (await queued(t)).length;
  const res = await bia("/api/app/me/events", { json: { events: [{ type: "track", event: "onboarding_started" }] } });
  expect(res.status).toBe(204);
  expect((await queued(t)).length).toBe(before);
});
