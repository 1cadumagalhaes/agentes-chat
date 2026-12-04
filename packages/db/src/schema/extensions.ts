import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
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
    bundle: jsonb().$type<Record<string, unknown>>().notNull(),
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
