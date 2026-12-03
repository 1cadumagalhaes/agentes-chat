import { afterEach, expect, test } from "bun:test";
import type { ProductAnalyticsSender, ProductEventMessage } from "@agenteschat/adapters";
import { asc, type Database, eq, schema } from "@agenteschat/db";
import { createTestDatabase } from "@agenteschat/db/testing";
import {
  createOrganization,
  enableProductEvents,
  firstIn,
  PRODUCT_EVENT_JOB,
  type ProductEventPayload,
  productEvent,
  productEventsOn,
  sendProductEvent,
  setMyProductAnalytics,
} from "../src";
import { addMember, addUser } from "./fixtures";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  enableProductEvents(false);
  await close?.();
  close = undefined;
});

async function start() {
  const { db, close: done } = await createTestDatabase();
  close = done;
  return db;
}

/** The product events queued, oldest first. */
async function queued(db: Database) {
  const rows = await db
    .select({ payload: schema.outbox.payload, dedupeKey: schema.outbox.dedupeKey })
    .from(schema.outbox)
    .where(eq(schema.outbox.kind, PRODUCT_EVENT_JOB))
    .orderBy(asc(schema.outbox.createdAt), asc(schema.outbox.id));
  return rows.map((r) => ({ ...(r.payload as unknown as ProductEventPayload), dedupeKey: r.dedupeKey }));
}

/** A sender that keeps what it was given. */
function recordingSender() {
  const sent: ProductEventMessage[] = [];
  const sender: ProductAnalyticsSender = {
    provider: "http",
    send: async (message) => {
      sent.push(message);
      return "sent";
    },
  };
  return { sent, sender };
}

test("nothing is queued until the server has a sender; then a new workspace is one event, under its maker", async () => {
  const db = await start();
  const owner = await addUser(db, "owner");
  expect(productEventsOn()).toBe(false);
  await createOrganization(db, owner.id, { name: "Before" });
  expect(await queued(db)).toEqual([]);

  enableProductEvents();
  expect(productEventsOn()).toBe(true);
  const { organization } = await createOrganization(db, owner.id, { name: "After", mode: "personal" });
  const events = await queued(db);
  expect(events.map(({ userId, event, props, dedupeKey }) => ({ userId, event, props, dedupeKey }))).toEqual([
    {
      userId: owner.id,
      event: "workspace_created",
      props: { mode: "personal", workspace: organization.id },
      dedupeKey: null,
    },
  ]);
  expect(Number.isNaN(Date.parse(events[0]?.at ?? ""))).toBe(false);
});

test("`once` and a workspace's first are queued once; with no person behind it, nothing is", async () => {
  const db = await start();
  enableProductEvents();
  const owner = await addUser(db, "owner");
  const { organization } = await createOrganization(db, owner.id, { name: "Team" });
  const orgId = organization.id;
  const before = (await queued(db)).length;

  const first = { event: "first_skill_added" as const, is: async () => true };
  await productEvent(db, { orgId, userId: owner.id, event: "skill_added", props: { source: "zip" }, first });
  await productEvent(db, { orgId, userId: owner.id, event: "skill_added", props: { source: "zip" }, first });
  await productEvent(db, { orgId, userId: owner.id, event: "member_joined", once: `${orgId}:${owner.id}` });
  await productEvent(db, { orgId, userId: owner.id, event: "member_joined", once: `${orgId}:${owner.id}` });
  await productEvent(db, { orgId, userId: null, event: "routine_created" });
  await productEvent(db, { orgId, userId: undefined, event: "routine_created" });

  const events = (await queued(db)).slice(before);
  expect(events.map((e) => [e.event, e.dedupeKey])).toEqual([
    ["skill_added", null],
    ["first_skill_added", `${PRODUCT_EVENT_JOB}:first_skill_added:${orgId}`],
    ["skill_added", null],
    ["member_joined", `${PRODUCT_EVENT_JOB}:member_joined:${orgId}:${owner.id}`],
  ]);
  expect(events[0]?.props).toEqual({ source: "zip", workspace: orgId });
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

test("the job sends only while the person allows it, and nothing without a sender", async () => {
  const db = await start();
  const person = await addUser(db, "person");
  const payload: ProductEventPayload = {
    userId: person.id,
    event: "first_connector_connected",
    props: { workspace: "org-1", kind: "catalog" },
    at: "2026-12-03T12:00:00.000Z",
  };
  const { sent, sender } = recordingSender();

  await sendProductEvent({ db, sender }, payload);
  expect(sent).toEqual([
    {
      userId: person.id,
      event: "first_connector_connected",
      properties: { workspace: "org-1", kind: "catalog" },
      at: new Date("2026-12-03T12:00:00.000Z"),
    },
  ]);

  // Turned off after it was queued: what was waiting stays here.
  await setMyProductAnalytics(db, person.id, false);
  await sendProductEvent({ db, sender }, payload);
  expect(sent).toHaveLength(1);

  await setMyProductAnalytics(db, person.id, true);
  await sendProductEvent({ db, sender: null }, payload);
  await sendProductEvent({ db, sender }, { ...payload, userId: "gone" });
  expect(sent).toHaveLength(1);
});
