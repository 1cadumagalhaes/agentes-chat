import type { AtoRecord, Bundle, Capabilities } from "@agenteschat/ato";
import type { QueryInput, QueryResult, WriteInput } from "@agenteschat/ato/runtime";

/**
 * Extensions (ADR 0275) as the apps see them: `.agentes` packages of screens in the Ato language, installed per
 * workspace. Shapes of `/api/app/organizations/{orgId}/extensions…`.
 */

export interface ExtensionPage {
  view: string;
  label: string;
  icon: string | null;
}

/** The publisher key a package is signed with, as people compare it with what its publisher shows. */
export interface ExtensionSignature {
  fingerprint: string;
}

export interface ExtensionSummary {
  id: string;
  /** The package's id: `acme.crm`. */
  key: string;
  version: string;
  name: string;
  description: string | null;
  publisher: { name: string; url: string | null };
  icon: string | null;
  status: "active" | "disabled";
  signed: ExtensionSignature | null;
  source: "file" | "url";
  sourceUrl: string | null;
  pages: ExtensionPage[];
  /** The levels its tools come in for agents: empty when it gives agents nothing. */
  agentLevels: Exclude<ExtensionLevel, "none">[];
  /** Some table lets agents delete records: its write level deletes too, and the level's words say so. */
  agentDeletes: boolean;
  installedAt: string;
  updatedAt: string;
}

export interface ExtensionTableInfo {
  name: string;
  label: string;
  item: string;
  fields: number;
  agents: { read: boolean; write: boolean; delete: boolean };
  /** A content table's records that come with the package (read only, ADR 0275 §12); null for a table people write. */
  content: number | null;
}

/** An install with the package its screens run (without the agents' guide). */
export interface ExtensionDetail extends ExtensionSummary {
  bundle: Bundle;
  tables: ExtensionTableInfo[];
  capabilities: Capabilities;
  /** ISO 4217: the workspace's money, for a money field that names none; the same for every member. */
  currency: string;
  /** Its README in the language asked for when it has one (`README.<tag>.md`), else `README.md`. */
  readme: string | null;
}

/** What a package is and what it would be allowed to do, before installing it. */
export interface ExtensionPreview {
  sha256: string;
  key: string;
  version: string;
  name: string;
  description: string | null;
  publisher: { name: string; url: string | null; email: string | null };
  icon: string | null;
  homepage: string | null;
  license: string | null;
  signed: ExtensionSignature | null;
  pages: ExtensionPage[];
  tables: ExtensionTableInfo[];
  capabilities: Capabilities;
  /** The install it would update. */
  current: { id: string; version: string; signed: ExtensionSignature | null } | null;
  /** What it may do that the installed one can't (all of it, on a first install): `table:deals`, `links`… */
  changes: string[];
  /** Why it can't be installed as it is (`extension.not_newer`, `extension.key_changed`…). */
  blocked: { code: string; message: string } | null;
  /** Its README in the language asked for when it has one (`README.<tag>.md`), else `README.md`. */
  readme: string | null;
}

/** A package to read: the file picked (base64) or a public https address. */
export type ExtensionSource = { file: string } | { url: string };

export interface InstallExtensionInput {
  source: ExtensionSource;
  /** The preview's: a file that changed since is refused. */
  sha256: string;
  /** The preview's `changes`, which the person agreed to. */
  accept: string[];
}

export type ExtensionLevel = "none" | "read" | "write";

export type ExtensionQueryResult =
  | { ok: true; result: QueryResult }
  | { ok: false; error: { code: string; message: string } };

export type { AtoRecord, QueryInput as ExtensionQuery, WriteInput as ExtensionWrite };
