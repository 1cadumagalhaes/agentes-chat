import { afterEach, expect, test } from "bun:test";
import type { AnalyticsCall, ProductAnalyticsSender } from "@agenteschat/adapters";
import { asc, type Database, eq, schema } from "@agenteschat/db";
import { createTestDatabase } from "@agenteschat/db/testing";
import {
  createOrganization,
  enableProductEvents,
  firstIn,
  forgetIdentified,
  PRODUCT_EVENT_JOB,
  type ProductEventPayload,
  productEvent,
  productEventsOn,
  queueAppEvents,
  sendProductEvents,
  setMyProductAnalytics,
} from "../src";
import { addMember, addUser } from "./fixtures";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  enableProductEvents(false);
  forgetIdentified();
  await close?.();
  close = undefined;
});

async function start() {
  const { db, close: done } = await createTestDatabase();
  close = done;
  return db;
}

/** The analytics jobs queued, oldest first. */
async function queued(db: Database) {
  const rows = await db
    .select({ payload: schema.outbox.payload, dedupeKey: schema.outbox.dedupeKey, orgId: schema.outbox.orgId })
    .from(schema.outbox)
    .where(eq(schema.outbox.kind, PRODUCT_EVENT_JOB))
    .orderBy(asc(schema.outbox.createdAt), asc(schema.outbox.id));
  return rows.map((r) => ({ payload: r.payload as unknown as ProductEventPayload, dedupeKey: r.dedupeKey }));
}

/** The events of the jobs queued, by name, with their jobs' keys. */
async function queuedEvents(db: Database) {
  return (await queued(db)).flatMap(({ payload, dedupeKey }) =>
    payload.items.map((item) => ({ userId: payload.userId, item, dedupeKey })),
  );
}

/** A sender that keeps what it was given and answers `answer`. */
function recordingSender(answer: "sent" | "refused" = "sent") {
  const sent: AnalyticsCall[][] = [];
  const sender: ProductAnalyticsSender = {
    send: async (batch) => {
      sent.push(batch);
      return answer;
    },
  };
  return { sent, sender };
}

test("nothing is queued until the server has a collector; then a new workspace is one event, under its maker", async () => {
  const db = await start();
  const owner = await addUser(db, "owner");
  expect(productEventsOn()).toBe(false);
  await createOrganization(db, owner.id, { name: "Before" });
  await queueAppEvents(db, { userId: owner.id, events: [{ type: "track", event: "onboarding_started" }] });
  expect(await queued(db)).toEqual([]);

  enableProductEvents();
  expect(productEventsOn()).toBe(true);
  const { organization } = await createOrganization(db, owner.id, { name: "After", mode: "personal" });
  const events = await queuedEvents(db);
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    userId: owner.id,
    item: { type: "track", event: "workspace_created", props: { mode: "personal", workspace: organization.id } },
    dedupeKey: null,
  });
  const item = events[0]?.item;
  expect(typeof item?.id).toBe("string");
  expect(Number.isNaN(Date.parse(item?.at ?? ""))).toBe(false);
});

test("`once` and a workspace's first are queued once; with no person behind it, nothing is", async () => {
  const db = await start();
  enableProductEvents();
  const owner = await addUser(db, "owner");
  const { organization } = await createOrganization(db, owner.id, { name: "Team" });
  const orgId = organization.id;
  const before = (await queuedEvents(db)).length;

  const first = { event: "first_skill_added" as const, is: async () => true };
  await productEvent(db, { orgId, userId: owner.id, event: "skill_added", props: { source: "zip" }, first });
  await productEvent(db, { orgId, userId: owner.id, event: "skill_added", props: { source: "zip" }, first });
  await productEvent(db, { orgId, userId: owner.id, event: "member_joined", once: `${orgId}:${owner.id}` });
  await productEvent(db, { orgId, userId: owner.id, event: "member_joined", once: `${orgId}:${owner.id}` });
  await productEvent(db, { orgId, userId: null, event: "routine_created" });
  await productEvent(db, { orgId, userId: undefined, event: "routine_created" });

  const events = (await queuedEvents(db)).slice(before);
  expect(events.map((e) => [e.item.type === "track" ? e.item.event : e.item.path, e.dedupeKey])).toEqual([
    ["skill_added", null],
    ["first_skill_added", `${PRODUCT_EVENT_JOB}:first_skill_added:${orgId}`],
    ["skill_added", null],
    ["member_joined", `${PRODUCT_EVENT_JOB}:member_joined:${orgId}:${owner.id}`],
  ]);
  expect(events[0]?.item).toMatchObject({ props: { source: "zip", workspace: orgId } });
});

test("a check that fails never fails what the event describes", async () => {
  const db = await start();
  enableProductEvents();
  const owner = await addUser(db, "owner");
  const { organization } = await createOrganization(db, owner.id, { name: "Team" });
  const broken = {
    event: "first_routine_created" as const,
    is: async (): Promise<boolean> => {
      throw new Error("down");
    },
  };
  await expect(
    productEvent(db, { orgId: organization.id, userId: owner.id, event: "routine_created", first: broken }),
  ).resolves.toBeUndefined();
});

test("the first member is the first one in after whoever made the workspace", async () => {
  const db = await start();
  const owner = await addUser(db, "owner");
  const { organization } = await createOrganization(db, owner.id, { name: "Team" });
  const isFirst = firstIn.member(organization.id);
  await addMember(db, organization.id, "member", "first");
  expect(await isFirst(db)).toBe(true);
  await addMember(db, organization.id, "member", "second");
  expect(await isFirst(db)).toBe(false);
});

test("what an app said is one job, in order, with the app's time unless its clock is far off", async () => {
  const db = await start();
  enableProductEvents();
  const person = await addUser(db, "person");
  const fresh = new Date(Date.now() - 60_000).toISOString();
  await queueAppEvents(db, {
    userId: person.id,
    events: [
      { type: "page", path: "/onboarding/purpose", at: fresh },
      { type: "track", event: "onboarding_area_picked", props: { area: "sales" }, at: "2001-01-01T00:00:00.000Z" },
      { type: "track", event: "onboarding_started", at: new Date(Date.now() + 3_600_000).toISOString() },
    ],
    anonymousId: "visitor-1",
    userAgent: "Browser/1",
    locale: "pt-BR",
  });
  const jobs = await queued(db);
  expect(jobs).toHaveLength(1);
  const payload = jobs[0]?.payload;
  expect(payload).toMatchObject({
    userId: person.id,
    anonymousId: "visitor-1",
    userAgent: "Browser/1",
    locale: "pt-BR",
  });
  expect(payload?.items.map((i) => (i.type === "page" ? i.path : i.event))).toEqual([
    "/onboarding/purpose",
    "onboarding_area_picked",
    "onboarding_started",
  ]);
  expect(payload?.items[0]?.at).toBe(fresh);
  // Too old and too far ahead: the server's time.
  for (const item of payload?.items.slice(1) ?? [])
    expect(Math.abs(Date.parse(item.at) - Date.now())).toBeLessThan(60_000);
  expect(new Set(payload?.items.map((i) => i.id)).size).toBe(3);
});

test("the job says who the person is once, then their events, while they allow it", async () => {
  const db = await start();
  const person = await addUser(db, "person");
  // The account's language wins over the app's.
  await db.update(schema.users).set({ locale: "en" }).where(eq(schema.users.id, person.id));
  const email = person.email;
  const payload: ProductEventPayload = {
    userId: person.id,
    items: [
      { type: "page", id: "e-1", path: "/onboarding/area", at: "2026-12-03T12:00:00.000Z" },
      {
        type: "track",
        id: "e-2",
        event: "onboarding_area_picked",
        props: { area: "sales" },
        at: "2026-12-03T12:00:01.000Z",
      },
    ],
    anonymousId: "visitor-1",
    userAgent: "Browser/1",
    locale: "pt-BR",
  };
  const { sent, sender } = recordingSender();

  await sendProductEvents({ db, sender }, payload);
  const context = {
    traits: { email, language: "en" },
    userAgent: "Browser/1",
    library: { name: "agentes.chat-server" },
  };
  expect(sent).toHaveLength(1);
  const [identify, page, track] = sent[0] ?? [];
  expect(identify).toMatchObject({
    type: "identify",
    userId: person.id,
    anonymousId: "visitor-1",
    traits: { email, language: "en" },
    context,
  });
  expect(page).toEqual({
    type: "page",
    messageId: "e-1",
    userId: person.id,
    anonymousId: "visitor-1",
    properties: { path: "/onboarding/area" },
    timestamp: "2026-12-03T12:00:00.000Z",
    context,
  });
  expect(track).toMatchObject({
    type: "track",
    messageId: "e-2",
    event: "onboarding_area_picked",
    properties: { area: "sales" },
  });

  // Said once: the next batch is the events alone, until the e-mail changes.
  await sendProductEvents({ db, sender }, payload);
  expect(sent[1]?.map((c) => c.type)).toEqual(["page", "track"]);
  await db.update(schema.users).set({ email: "new@example.com" }).where(eq(schema.users.id, person.id));
  await sendProductEvents({ db, sender }, payload);
  expect(sent[2]?.map((c) => c.type)).toEqual(["identify", "page", "track"]);

  // Turned off after it was queued: what was waiting stays here.
  await setMyProductAnalytics(db, person.id, false);
  await sendProductEvents({ db, sender }, payload);
  expect(sent).toHaveLength(3);

  await setMyProductAnalytics(db, person.id, true);
  await sendProductEvents({ db, sender: null }, payload);
  await sendProductEvents({ db, sender }, { ...payload, userId: "gone" });
  expect(sent).toHaveLength(3);
});

test("a refused batch says who the person is again next time; the app's language stands in for none", async () => {
  const db = await start();
  const person = await addUser(db, "person");
  await db.update(schema.users).set({ locale: null }).where(eq(schema.users.id, person.id));
  const payload: ProductEventPayload = {
    userId: person.id,
    items: [{ type: "track", id: "e-1", event: "skill_added", props: {}, at: "2026-12-03T12:00:00.000Z" }],
    locale: "es",
  };
  const refused = recordingSender("refused");
  await sendProductEvents({ db, sender: refused.sender }, payload);
  const { sent, sender } = recordingSender();
  await sendProductEvents({ db, sender }, payload);
  expect(sent[0]?.map((c) => c.type)).toEqual(["identify", "track"]);
  const identify = sent[0]?.[0];
  expect(identify?.type === "identify" && identify.traits.language).toBe("es");
  expect(identify && "anonymousId" in identify).toBe(false);
});
