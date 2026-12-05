import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { agents } from "./agents";
import { users } from "./auth";
import { extensions } from "./extensions";
import { agentRuns } from "./runtime";
import { organizations } from "./tenancy";
import { routines } from "./work";

/**
 * A source the Vault reads items from (ADR 0144): 1Password, Bitwarden or a module's own. What it needs to sign in
 * (a token, an API key, a master password) is envelope-encrypted (ADR 0007) and bound to (org, id, owner): it never
 * leaves the server. `ownerUserId` null = a team connection (`manage_credentials`), else only its owner's.
 * The audience columns are the default access of its items (`vault_items.access_from_connection`).
 */
export const vaultConnections = pgTable(
  "vault_connections",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** The source's kind (`onepassword`, `bitwarden`, a module's). */
    kind: text().notNull(),
    /** Null = the team's. */
    ownerUserId: text().references(() => users.id, { onDelete: "cascade" }),
    /** What it reads, for people: a vault's or a folder's name. */
    label: text().notNull(),
    /** Non-secret settings the source kept (a server address, a folder's name), shown on screen. */
    config: jsonb().$type<Record<string, string>>().notNull().default({}),
    /** The source's `secret` as JSON, sealed. */
    secretCiphertext: text().notNull(),
    wrappedDataKey: text().notNull(),
    kekId: text().notNull(),
    audienceEveryone: boolean().notNull().default(false),
    audienceRoleIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    audienceUserIds: text().array().notNull().default(sql`'{}'::text[]`),
    allAgents: boolean().notNull().default(false),
    agentIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    /** `ready`, `error` (`errorCode` says why) or `syncing`. */
    status: text().notNull().default("ready"),
    /** A `VaultSourceErrorCode` while `status` is `error`; never the provider's own words. */
    errorCode: text(),
    syncedAt: timestamp({ withTimezone: true }),
    createdByUserId: text().references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.orgId)],
);

/**
 * A Vault item (ADR 0144): a login, a key or a contact. Built-in ones (`connection_id` null) keep their value here:
 * the password, the key's value or the contact's fields as JSON, envelope-encrypted (ADR 0007) and bound to
 * (org, id, owner, `secret_version`), so a row moved to another workspace or owner doesn't open. An external one
 * keeps only metadata: its value is read from its source when it is used.
 * `ownerUserId` null = a team item; else only its owner sees it and agents use it only when they ask.
 */
export const vaultItems = pgTable(
  "vault_items",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /**
     * `login`, `key`, `contact`, or `account` (ADR 0276 §3B.1): a credential made for one outside service, with
     * several parts or a sign-in's grant, kept only for an extension's calls.
     */
    kind: text().notNull(),
    /** Null = built-in. */
    connectionId: uuid().references(() => vaultConnections.id, { onDelete: "cascade" }),
    /** The item's id in its source. */
    externalRef: text(),
    /** Null = the team's. */
    ownerUserId: text().references(() => users.id, { onDelete: "cascade" }),
    title: text().notNull(),
    description: text().notNull().default(""),
    /**
     * Login: `https://host[:port]`. For a key or an account bound to an extension's connection, also where it may be
     * sent (ADR 0276 §3B.2).
     */
    website: text(),
    /** Login: `exact` (that origin, the default) or `site` (its registrable domain). */
    match: text().notNull().default("exact"),
    username: text(),
    /** Key: the environment variable (`UPPER_SNAKE`). */
    keyName: text(),
    /** Key: the last 4 characters of its value, to tell keys apart. */
    keyHint: text(),
    /** Built-in only: the value, sealed. */
    secretCiphertext: text(),
    wrappedDataKey: text(),
    kekId: text(),
    /** Bumped on every new value: part of what the seal is bound to. */
    secretVersion: integer().notNull().default(0),
    /**
     * The values an agent's own `make password` replaced, oldest first, each still sealed as its version: a site that
     * turned the new one down leaves the old one in force, so it can come back. A person's new value clears them.
     */
    previousSecrets: jsonb()
      .$type<{ secretCiphertext: string; wrappedDataKey: string; kekId: string; secretVersion: number }[]>()
      .notNull()
      .default([]),
    /** External items follow their connection's access until someone sets theirs. */
    accessFromConnection: boolean().notNull().default(false),
    audienceEveryone: boolean().notNull().default(false),
    audienceRoleIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    audienceUserIds: text().array().notNull().default(sql`'{}'::text[]`),
    allAgents: boolean().notNull().default(false),
    agentIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    /** Gone from its source at the last sync: nobody uses it until it comes back. */
    missing: boolean().notNull().default(false),
    /**
     * Used only through its binding to an extension's connection (ADR 0276 §3B.3): never given to a command or a
     * local MCP server, never typed in the browser, not listed to agents. A built-in one is sealed with the binding
     * in its additional data.
     */
    boundOnly: boolean().notNull().default(false),
    createdByUserId: text().references(() => users.id, { onDelete: "set null" }),
    /** An agent's own contact: it may delete it. */
    createdByAgentId: uuid().references(() => agents.id, { onDelete: "set null" }),
    lastUsedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.orgId, t.kind), uniqueIndex().on(t.connectionId, t.externalRef)],
);

/**
 * Every time a Vault item was used (ADR 0144): typed (`fill`), given to a command (`key`), read by an agent
 * (`read`, contacts), shown or copied by a person, created or edited. Never the value.
 */
export const vaultUses = pgTable(
  "vault_uses",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    itemId: uuid()
      .notNull()
      .references(() => vaultItems.id, { onDelete: "cascade" }),
    /** `fill`, `key`, `read`, `show`, `copy`, `create`, `edit`, or `call` (an extension's call, ADR 0276). */
    action: text().notNull(),
    agentId: uuid().references(() => agents.id, { onDelete: "set null" }),
    /** The person who showed, copied, created or edited it. */
    userId: text().references(() => users.id, { onDelete: "set null" }),
    /** The person an agent worked for. */
    onBehalfOfUserId: text().references(() => users.id, { onDelete: "set null" }),
    runId: uuid().references(() => agentRuns.id, { onDelete: "set null" }),
    routineId: uuid().references(() => routines.id, { onDelete: "set null" }),
    /** Where a login was typed (`https://host`). */
    origin: text(),
    /** The extension whose call used the item (ADR 0276). */
    extensionId: uuid().references((): AnyPgColumn => extensions.id, { onDelete: "set null" }),
    /** What used it: `<connection>.<call>`. */
    detail: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.itemId, t.createdAt), index().on(t.orgId, t.createdAt)],
);

/**
 * An item used as the credential of an extension's connection (ADR 0276 §3B.2): where it may be sent (`host`, and
 * how, `sendTag`), and the health of that use. One binding per item; one team binding per connection and role, one
 * personal binding per person, connection and role. An update that changes the host or how it is sent removes it.
 */
export const vaultBindings = pgTable(
  "vault_bindings",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    itemId: uuid()
      .notNull()
      .references(() => vaultItems.id, { onDelete: "cascade" }),
    extensionId: uuid()
      .notNull()
      .references((): AnyPgColumn => extensions.id, { onDelete: "cascade" }),
    connection: text().notNull(),
    /** `credential`, or `client` (an OAuth client secret). */
    role: text().notNull().default("credential"),
    /** The item's owner, copied for the unique indexes: null = the team's. */
    ownerUserId: text().references(() => users.id, { onDelete: "cascade" }),
    host: text().notNull(),
    /** Canonical JSON of the credential's kind, its placements and an OAuth token endpoint's host (`sendTagOf`). */
    sendTag: text().notNull(),
    /** The item was made for this binding: removing the binding deletes it. */
    createdFor: boolean().notNull().default(false),
    /** `connected`, `needs_reconnect` or `expired`. */
    status: text().notNull().default("connected"),
    /** `refused`, `refresh_failed`, `expired`, `changed`, `account_changed`; never the service's own words. */
    lastError: text(),
    lastErrorAt: timestamp({ withTimezone: true }),
    /** "Connected as": what the check named. */
    account: text(),
    /**
     * Held for a person to confirm (ADR 0276 §3B.6): a value changed at its source now signs in as this account, and
     * nothing is sent until someone who manages it says "Use it".
     */
    pendingAccount: text(),
    /** A keyed fingerprint of the value it was last checked with (§3B.6). */
    fingerprint: text(),
    checkedAt: timestamp({ withTimezone: true }),
    expiresAt: timestamp({ withTimezone: true }),
    expiryNoticedAt: timestamp({ withTimezone: true }),
    /** OAuth: one refresher at a time across replicas. */
    refreshUntil: timestamp({ withTimezone: true }),
    createdByUserId: text().references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("vault_bindings_item_idx").on(t.itemId),
    uniqueIndex("vault_bindings_team_idx").on(t.extensionId, t.connection, t.role).where(sql`${t.ownerUserId} is null`),
    uniqueIndex("vault_bindings_person_idx")
      .on(t.extensionId, t.connection, t.role, t.ownerUserId)
      .where(sql`${t.ownerUserId} is not null`),
    index().on(t.orgId),
    index("vault_bindings_expiry_idx").on(t.expiresAt).where(sql`${t.expiresAt} is not null`),
  ],
);
