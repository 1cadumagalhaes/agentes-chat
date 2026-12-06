import { sql } from "drizzle-orm";
import {
  index,
  integer,
  json,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { agents } from "./agents";
import { users } from "./auth";
import { organizations } from "./tenancy";

/**
 * Extensions installed in a workspace (ADR 0275): a checked `.agentes` package of screens in the Ato language, the
 * data tables they keep, and the tools agents get from those tables. One install per package id and workspace.
 * `bundle` is the package as read and checked when installed (the engine's `Bundle` from `@agenteschat/ato`), so a
 * screen, query, write or tool never reads the package again; `capabilities` is what the workspace agreed to
 * (`capabilitiesOf`), and an update that asks for more needs a new yes from an admin. `signing_key` pins the
 * publisher's key on the first signed install: an update signed by another key, or unsigned, is refused.
 */
export const extensions = pgTable(
  "extensions",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** The package's id: `acme.crm`. */
    key: text().notNull(),
    version: text().notNull(),
    /** Name and publisher in the package's default language, for lists and the audit log. */
    name: text().notNull(),
    publisher: text().notNull(),
    /**
     * `json`, not `jsonb`: the package keeps the order it was written in. jsonb sorts an object's keys (by length,
     * then bytes), and a screen's order means something: an agent's answer shows its named values in the order the
     * screen wrote them (ADR 0275 §13).
     */
    bundle: json().$type<Record<string, unknown>>().notNull(),
    capabilities: jsonb().$type<Record<string, unknown>>().notNull(),
    /** SHA-256 of the package file as installed, hex. */
    packageSha256: text().notNull(),
    /** `file` (uploaded) or `url` (fetched from `source_url`, which an update fetches again). */
    source: text().$type<"file" | "url">().notNull(),
    sourceUrl: text(),
    /** The publisher's ed25519 public key (base64, raw 32 bytes), when the package was signed. */
    signingKey: text(),
    /** `active`, or `disabled` by an admin: no screens and no tools, its data kept. */
    status: text().$type<"active" | "disabled">().notNull().default("active"),
    installedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    updatedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("extensions_org_key_idx").on(t.orgId, t.key)],
);

/**
 * The records of an extension's tables (ADR 0275 §6): one row per record, its fields in `data`, checked against the
 * table's schema on every write (`checkRecord`). `search_text` is its title and text fields folded for search
 * (`searchTextOf`). `created_by` and `updated_by` say who wrote it: `user:<id>` or `agent:<id>`. Removing the
 * extension removes its records.
 */
export const extensionRecords = pgTable(
  "extension_records",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    extensionId: uuid()
      .notNull()
      .references(() => extensions.id, { onDelete: "cascade" }),
    /** The table's name in the package's schema: `deals`. */
    tableName: text().notNull(),
    data: jsonb().$type<Record<string, unknown>>().notNull(),
    searchText: text().notNull().default(""),
    createdBy: text().notNull(),
    updatedBy: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("extension_records_table_idx").on(t.extensionId, t.tableName, t.id),
    index("extension_records_org_idx").on(t.orgId),
  ],
);

/**
 * A connection's non-secret setup per install (ADR 0276 §3A.5, §3A.6): a host the workspace set, its settings and an
 * OAuth client id. Not secrets, so kept plain; the credentials themselves are Vault items (`vault_bindings`).
 */
export const extensionConnections = pgTable(
  "extension_connections",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    extensionId: uuid()
      .notNull()
      .references(() => extensions.id, { onDelete: "cascade" }),
    /** The connection's name in the package's `connections.json`. */
    connection: text().notNull(),
    /** A host the workspace set (`from: "settings"`); null for a fixed one. */
    host: text(),
    settings: jsonb().$type<Record<string, string | number>>().notNull().default({}),
    clientId: text(),
    updatedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("extension_connections_idx").on(t.extensionId, t.connection), index().on(t.orgId)],
);

/**
 * A workspace as one package's services know it (ADR 0276 §6.6): a random pseudonym, and the version of its signing
 * key. Per package id, not per install, so a reinstall keeps both and a service that bound this workspace's key
 * still knows it.
 */
export const extensionIdentities = pgTable(
  "extension_identities",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** The package's id: `acme.crm`. */
    packageKey: text().notNull(),
    /** The workspace's pseudonym for this package: 16 random bytes, base64url. */
    subject: text().notNull(),
    keyVersion: integer().notNull().default(1),
    /** Until then the previous key is still published (7 days after a new key is made). */
    previousUntil: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("extension_identities_idx").on(t.orgId, t.packageKey), uniqueIndex().on(t.subject)],
);

/**
 * A person as one package's services know them (ADR 0276 §6.6): a random pseudonym, made the first time they are
 * named to it, and whether its service linked them. Deleted when they leave the workspace: they come back a stranger.
 */
export const extensionSubjects = pgTable(
  "extension_subjects",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    packageKey: text().notNull(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    subject: text().notNull(),
    linkedAt: timestamp({ withTimezone: true }),
    /** What the service said the person is, once linked. */
    account: text(),
    /** `connected` or `needs_reconnect`. */
    status: text().notNull().default("connected"),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("extension_subjects_idx").on(t.orgId, t.packageKey, t.userId), uniqueIndex().on(t.subject)],
);

/** How a screen run stands (ADR 0275): working, or one end. */
export type ExtensionAgentRunStatus = "running" | "answered" | "failed" | "stopped";

/**
 * An agent a person asked to work in place on an extension's screen (ADR 0275): the run's ledger, read only by that
 * person (`user_id`). It keeps the request, the answer's shape (`returns`), the record it is about (`{ table, id }`)
 * and one end: `answered` (the answer, checked like a record write, and the agent's line on why), `failed` (a coded
 * reason, and the agent's own words when it said it couldn't) or `stopped`. The answer is written nowhere else until
 * the person applies it, as their own write. `bad_answers` counts answers the check refused (the second ends the run);
 * `continued_channel_id` is the conversation the person moved it to, once. Rows that ended go after a week.
 */
export const extensionAgentRuns = pgTable(
  "extension_agent_runs",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    extensionId: uuid()
      .notNull()
      .references(() => extensions.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    agentId: uuid()
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    /** The background run that does the work, in the person's hidden room with the agent (`room_id`). */
    runId: uuid().notNull(),
    roomId: uuid().notNull(),
    request: text().notNull(),
    returns: jsonb().$type<unknown>().notNull(),
    record: jsonb().$type<{ table: string; id: string }>(),
    status: text().$type<ExtensionAgentRunStatus>().notNull().default("running"),
    /** The coded reason of a failure or a stop (the app translates it). */
    code: text(),
    answer: jsonb().$type<unknown>(),
    why: text(),
    failedText: text(),
    badAnswers: smallint().notNull().default(0),
    continuedChannelId: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    // A person's runs in the last hour (the rate cap) and their list.
    index("extension_agent_runs_user_idx").on(t.orgId, t.userId, t.createdAt),
    // The open ones (the cap per screen, and stopping them when the extension goes off).
    index("extension_agent_runs_open_idx").on(t.orgId, t.extensionId, t.userId).where(sql`${t.status} = 'running'`),
    uniqueIndex("extension_agent_runs_run_idx").on(t.runId),
  ],
);
