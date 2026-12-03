import { ANALYTICS_LIBRARY, type AnalyticsCall, type ProductAnalyticsSender } from "@agenteschat/adapters";
import { and, type Database, type Executor, eq, ne, schema, sql } from "@agenteschat/db";
import { type EnqueueInput, enqueueBatch } from "./outbox";

/**
 * Product analytics (ADR 0274), sent by this server alone to the collector at `ANALYTICS_API_URL`: what the apps say
 * (`POST /api/app/events`: the onboarding's steps and a few events) and what happens inside the workspaces, whatever app
 * it was done from (web, phone, desktop, an agent, the API). Each event names the account that did it (its id) and
 * carries ids, counts and choices, never a name or anything anyone wrote; the person's e-mail and language go in
 * `identify`, when the collector hasn't had them from this process. A `first_*` event goes once per workspace, with the
 * first of its kind: its activation, step by step.
 *
 * Queued on the outbox (`PRODUCT_EVENT_JOB`), never in the way of what it describes: a failure to queue is dropped.
 * The job sends only while the person allows it (`users.product_analytics`), so turning it off holds back what was
 * queued too. With no collector at boot nothing is queued at all (`enableProductEvents`).
 */
export const PRODUCT_EVENT_JOB = "product_analytics.track";

/** Every event the server sends, by name: one list, so a collector's dashboards can be set up from it. */
export type ProductEvent =
  | "signed_up"
  | "workspace_created"
  | "connector_connected"
  | "first_connector_connected"
  | "skill_added"
  | "first_skill_added"
  | "agent_created"
  | "routine_created"
  | "first_routine_created"
  | "ai_account_connected"
  | "first_ai_account_connected"
  | "computer_connected"
  | "first_computer_connected"
  | "invitation_sent"
  | "first_invitation_sent"
  | "member_joined"
  | "first_member_joined"
  | "plan_started";

/** An event's properties: ids, counts and choices only. */
export type ProductEventProps = Record<string, string | number | boolean>;

let enabled = false;

/** At boot, with a collector (`Adapters.productAnalytics`): until then, and in tests, nothing is queued. */
export function enableProductEvents(on = true) {
  enabled = on;
}

/** Whether events are queued at all: a hook that reads something only for them skips it otherwise. */
export const productEventsOn = () => enabled;

/** One thing to send: an event or a step reached, with its own id (a collector drops a repeat) and when. */
export type ProductEventItem =
  | { type: "track"; id: string; event: string; props: ProductEventProps; at: string }
  | { type: "page"; id: string; path: string; at: string };

export interface ProductEventInput {
  /** The workspace it happened in; null for the account itself (`signed_up`). */
  orgId: string | null;
  /** Who did it; none (a routine, the system): nothing is sent. */
  userId: string | null | undefined;
  event: ProductEvent;
  props?: ProductEventProps;
  /** Sent once for this key, whoever else gets there too (two paths that see the same thing happen). */
  once?: string;
  /**
   * The workspace's first of its kind: `event` goes too when `is` says so, read after the thing was made (so `is` sees
   * it: one of its kind is the first). Queued once per workspace whatever `is` says later.
   */
  first?: { event: ProductEvent; is: (db: Executor) => Promise<boolean> };
}

/** The outbox job that sends `payload`. */
const jobOf = (orgId: string | null, payload: ProductEventPayload): EnqueueInput => ({
  orgId,
  kind: PRODUCT_EVENT_JOB,
  payload: payload as unknown as Record<string, unknown>,
  maxAttempts: 5,
});

/**
 * Queues one event (and its workspace's first, when it is one). It never throws. Best with the database once the change
 * committed; inside the change's transaction (where the hook has only that) the job commits with it.
 */
export async function productEvent(db: Executor, input: ProductEventInput): Promise<void> {
  const userId = input.userId;
  if (!enabled || !userId) return;
  try {
    const at = new Date().toISOString();
    const props: ProductEventProps = { ...input.props, ...(input.orgId ? { workspace: input.orgId } : {}) };
    // A key makes the outbox keep one job for it (`once`, a workspace's first).
    const job = (event: ProductEvent, key: string | null): EnqueueInput => ({
      ...jobOf(input.orgId, { userId, items: [{ type: "track", id: crypto.randomUUID(), event, props, at }] }),
      ...(key ? { dedupeKey: `${PRODUCT_EVENT_JOB}:${event}:${key}` } : {}),
    });
    const jobs = [job(input.event, input.once ?? null)];
    if (input.first && input.orgId && (await input.first.is(db))) jobs.push(job(input.first.event, input.orgId));
    await enqueueBatch(db, jobs);
  } catch {
    // Analytics never fails what it describes.
  }
}

/** What an app said (`POST /api/app/events`), already checked against `@agenteschat/tokens/analytics`. */
export type AppEventInput =
  | { type: "track"; event: string; props?: ProductEventProps; at?: string }
  | { type: "page"; path: string; at?: string };

/** How far an app's clock may be from the server's before the server's time stands in. */
const APP_CLOCK_AHEAD_MS = 5 * 60_000;
const APP_CLOCK_BEHIND_MS = 24 * 3_600_000;

/** When an app says it happened, or now: an app's clock may be wrong, and an event can wait a while to be sent. */
function appTime(at: string | undefined, now: number): string {
  const said = at ? Date.parse(at) : Number.NaN;
  if (Number.isNaN(said) || said > now + APP_CLOCK_AHEAD_MS || said < now - APP_CLOCK_BEHIND_MS) {
    return new Date(now).toISOString();
  }
  return new Date(said).toISOString();
}

/**
 * Queues what an app said, as one job for the person who is signed in, unless they turned analytics off (an app that
 * hasn't heard yet). It never throws, and with no collector it queues nothing.
 */
export async function queueAppEvents(
  db: Executor,
  input: { userId: string; events: AppEventInput[]; anonymousId?: string; userAgent?: string; locale?: string },
): Promise<void> {
  if (!enabled || input.events.length === 0) return;
  try {
    const [person] = await db
      .select({ on: schema.users.productAnalytics })
      .from(schema.users)
      .where(eq(schema.users.id, input.userId));
    if (!person?.on) return;
    const now = Date.now();
    const items: ProductEventItem[] = input.events.map((e) => {
      const id = crypto.randomUUID();
      const at = appTime(e.at, now);
      return e.type === "page"
        ? { type: "page", id, path: e.path, at }
        : { type: "track", id, event: e.event, props: e.props ?? {}, at };
    });
    const payload: ProductEventPayload = {
      userId: input.userId,
      items,
      ...(input.anonymousId ? { anonymousId: input.anonymousId } : {}),
      ...(input.userAgent ? { userAgent: input.userAgent } : {}),
      ...(input.locale ? { locale: input.locale } : {}),
    };
    await enqueueBatch(db, [jobOf(null, payload)]);
  } catch {
    // As above.
  }
}

/** How many rows of a count came back (`count(*)::int`), 0 for none. */
const counted = (rows: { n: number }[]) => rows[0]?.n ?? 0;
const n = sql<number>`count(*)::int`;

/**
 * `first.is` for each kind, read after the new one was made: removed and revoked ones count too, so a workspace's first
 * is its first ever.
 */
export const firstIn = {
  /** Apps of every kind: catalog and custom connections, mailboxes and databases. */
  connector: (orgId: string) => async (db: Executor) => {
    const [apps, mail, databases] = await Promise.all([
      db.select({ n }).from(schema.connectorConnections).where(eq(schema.connectorConnections.orgId, orgId)),
      db.select({ n }).from(schema.mailAccounts).where(eq(schema.mailAccounts.orgId, orgId)),
      db.select({ n }).from(schema.dbConnections).where(eq(schema.dbConnections.orgId, orgId)),
    ]);
    return counted(apps) + counted(mail) + counted(databases) <= 1;
  },
  skill: (orgId: string) => async (db: Executor) =>
    counted(await db.select({ n }).from(schema.skills).where(eq(schema.skills.orgId, orgId))) <= 1,
  /** Routines people set up: not a reminder, nor a dashboard widget's refresh. */
  routine: (orgId: string) => async (db: Executor) =>
    counted(
      await db
        .select({ n })
        .from(schema.routines)
        .where(
          and(
            eq(schema.routines.orgId, orgId),
            sql`coalesce(${schema.routines.target}->>'type', '') <> 'widget'`,
            sql`${schema.routines.target}->'reminder' is null`,
          ),
        ),
    ) <= 1,
  /** AI of every kind: API keys and plans signed in on a computer (not one still signing in). */
  aiAccount: (orgId: string) => async (db: Executor) => {
    const [keys, plans] = await Promise.all([
      db.select({ n }).from(schema.providerCredentials).where(eq(schema.providerCredentials.orgId, orgId)),
      db
        .select({ n })
        .from(schema.machineAccounts)
        .where(and(eq(schema.machineAccounts.orgId, orgId), ne(schema.machineAccounts.status, "signing_in"))),
    ]);
    return counted(keys) + counted(plans) <= 1;
  },
  /** Computers people connected (not the server's own, nor one the Cloud provides). */
  computer: (orgId: string) => async (db: Executor) =>
    counted(
      await db
        .select({ n })
        .from(schema.machines)
        .where(and(eq(schema.machines.orgId, orgId), eq(schema.machines.kind, "connected"))),
    ) <= 1,
  /** E-mail invitations and invite links. */
  invitation: (orgId: string) => async (db: Executor) => {
    const [mails, links] = await Promise.all([
      db.select({ n }).from(schema.organizationInvitations).where(eq(schema.organizationInvitations.orgId, orgId)),
      db.select({ n }).from(schema.organizationInviteLinks).where(eq(schema.organizationInviteLinks.orgId, orgId)),
    ]);
    return counted(mails) + counted(links) <= 1;
  },
  /** The first person in after whoever made the workspace. */
  member: (orgId: string) => async (db: Executor) =>
    counted(
      await db.select({ n }).from(schema.organizationMembers).where(eq(schema.organizationMembers.orgId, orgId)),
    ) <= 2,
};

export interface ProductEventPayload {
  userId: string;
  items: ProductEventItem[];
  /** For an app's events: the visitor cookie's value (`ANALYTICS_VISITOR_COOKIE`), its user agent and language. */
  anonymousId?: string;
  userAgent?: string;
  locale?: string;
}

/** How many people this process remembers having said to the collector. */
const IDENTIFIED_MAX = 10_000;
/** Who this process said to the collector, with what: `identify` goes again when any of it changes. */
const identified = new Set<string>();

/** Forgets who was said (a test starts afresh). */
export function forgetIdentified() {
  identified.clear();
}

function rememberIdentified(key: string) {
  identified.add(key);
  if (identified.size > IDENTIFIED_MAX) {
    const oldest = identified.values().next().value;
    if (oldest !== undefined) identified.delete(oldest);
  }
}

/**
 * The `PRODUCT_EVENT_JOB` handler: sends the job's events (after an `identify` when this process hasn't said the person
 * with these traits) unless the person turned analytics off meanwhile, or the collector is gone (a restart without it).
 * A collector's refusal is dropped; a failure to reach it throws, for a retry.
 */
export async function sendProductEvents(
  deps: { db: Database; sender: ProductAnalyticsSender | null | undefined },
  payload: ProductEventPayload,
): Promise<void> {
  if (!deps.sender || !Array.isArray(payload.items) || payload.items.length === 0) return;
  const [person] = await deps.db
    .select({ on: schema.users.productAnalytics, email: schema.users.email, locale: schema.users.locale })
    .from(schema.users)
    .where(eq(schema.users.id, payload.userId));
  if (!person?.on) return;
  const language = person.locale ?? payload.locale;
  const traits = { email: person.email, ...(language ? { language } : {}) };
  const context = {
    traits,
    ...(payload.userAgent ? { userAgent: payload.userAgent } : {}),
    library: { name: ANALYTICS_LIBRARY },
  };
  const who = {
    userId: payload.userId,
    ...(payload.anonymousId ? { anonymousId: payload.anonymousId } : {}),
  };
  const said = JSON.stringify([payload.userId, traits.email, traits.language ?? null, payload.anonymousId ?? null]);
  const calls: AnalyticsCall[] = [];
  if (!identified.has(said)) {
    calls.push({
      type: "identify",
      messageId: crypto.randomUUID(),
      ...who,
      traits,
      timestamp: new Date().toISOString(),
      context,
    });
  }
  for (const item of payload.items) {
    calls.push(
      item.type === "page"
        ? { type: "page", messageId: item.id, ...who, properties: { path: item.path }, timestamp: item.at, context }
        : {
            type: "track",
            messageId: item.id,
            ...who,
            event: item.event,
            properties: item.props,
            timestamp: item.at,
            context,
          },
    );
  }
  if ((await deps.sender.send(calls)) === "sent") rememberIdentified(said);
}
