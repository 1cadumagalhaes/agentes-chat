import { afterEach, expect, test } from "bun:test";
import { browser, createTestServer, signUp, type TestServer } from "./harness";

let t: TestServer;
afterEach(() => t.close());

type AuthConfig = { productAnalytics: { provider: string; key: string | null; url: string | null } | null };
type Me = { user: { productAnalytics: boolean } };

test("auth-config names the provider and its public key, never the secret one; none set: null", async () => {
  t = await createTestServer();
  expect(((await (await browser(t)("/api/app/auth-config")).json()) as AuthConfig).productAnalytics).toBeNull();
  await t.close();

  t = await createTestServer({
    env: { ANALYTICS_PROVIDER: "himetrica", ANALYTICS_API_KEY: "pub", ANALYTICS_SECRET_KEY: "hm_sk_test" },
  });
  const res = await browser(t)("/api/app/auth-config");
  const text = await res.text();
  expect((JSON.parse(text) as AuthConfig).productAnalytics).toEqual({
    provider: "himetrica",
    key: "pub",
    url: "https://app.himetrica.com",
  });
  expect(text).not.toContain("hm_sk_test");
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
