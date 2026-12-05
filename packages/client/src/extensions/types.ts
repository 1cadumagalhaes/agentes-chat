import type { AtoRecord, Bundle, Capabilities, CredentialGet, IdentityShare } from "@agenteschat/ato";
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
  /** Its outside services (ADR 0276); their keys' state is `connections(…)`. */
  connections: ExtensionConnectionSummary[];
  /** The hosts an agent reaches at each level (ADR 0276 §7.5), sorted. */
  agentHosts: { read: string[]; write: string[] };
  installedAt: string;
  updatedAt: string;
}

/** What a service asks for, by whom: a workspace key pasted once (v1), a person's own account later. */
export interface CredentialNeeds {
  workspace: CredentialGet | null;
  person: CredentialGet | null;
}

/** An outside service on an install's row and agent page (ADR 0276 §6.8). */
export interface ExtensionConnectionSummary {
  name: string;
  label: string;
  /** Null when the workspace sets it. */
  host: string | null;
  needs: CredentialNeeds;
}

/** An outside service a package reaches, as the install review says it (ADR 0276 §7.3). */
export interface ExtensionConnectionInfo {
  name: string;
  label: string;
  host: string | null;
  hostSet: "package" | "workspace" | "token";
  /** The parent a workspace-set host must be under. */
  under: string | null;
  asks: CredentialNeeds;
  /** A username and password: less safe than a key. */
  password: boolean;
  /** The key goes in the address. */
  queryKey: boolean;
  /** Tells the service who is asking (§6.6), with these of the person. */
  identity: boolean;
  shares: IdentityShare[];
  link: { personPage: string | null } | null;
  /** Some call uses the person's own account, else the workspace's key. */
  fallback: boolean;
  reads: { name: string; label: string }[];
  writes: { name: string; label: string; sensitive: boolean }[];
  /** What its calls send: the params' labels, without repeats. */
  sends: string[];
  agents: { name: string; label: string; write: boolean; sensitive: boolean }[];
}

/** A key's state for a service (never its value). */
export interface ExtensionCredentialState {
  status: "connected" | "needs_reconnect" | "expired";
  reason: string | null;
  /** "Connected as": what the service's check named. */
  account: string | null;
  /** It changed at its password manager and now signs in as this one: nothing is sent until someone confirms. */
  pendingAccount: string | null;
  /** Its last 4, for who manages it only. */
  hint: string | null;
  setBy: { id: string; name: string } | null;
  setAt: string;
  lastUsedAt: string | null;
  /** Its Vault item, for who manages it only. */
  itemId: string | null;
  /** The password manager it is read from; null when the Vault keeps it. */
  source: string | null;
  boundOnly: boolean;
  /** Picked from the Vault: removing it unlinks it, and it stays there. */
  picked: boolean;
}

/** One field the add form shows for a key. */
export interface ExtensionCredentialPart {
  name: string;
  label: string;
  secret: boolean;
  help: string | null;
}

/** What `IdentityKeyInfo` gives a service's admin (ADR 0276 §6.6). */
export interface ExtensionIdentityKey {
  issuer: string;
  workspace: string;
  extension: string;
  keys: Record<string, unknown>[];
  jwksUrl: string;
}

/** An outside service in the extension's settings (ADR 0276 §3B.9). */
export interface ExtensionConnection {
  name: string;
  label: string;
  host: string | null;
  hostSet: "package" | "workspace" | "token";
  needs: CredentialNeeds;
  parts: ExtensionCredentialPart[];
  /** A key is tried with the service when it is saved. */
  checks: boolean;
  workspace: ExtensionCredentialState | null;
  you: ExtensionCredentialState | null;
  /** The caller manages credentials: they add, replace and remove the workspace's key. */
  canManage: boolean;
  identityKey: ExtensionIdentityKey | null;
  help: string | null;
  url: string | null;
}

/** A new key (its parts, and who may use it), or one picked from the Vault. */
export type BindCredentialInput =
  | {
      create: {
        parts: Record<string, string>;
        access?: { everyone: boolean; roleIds: string[]; userIds: string[]; allAgents: boolean; agentIds: string[] };
      };
    }
  | { itemId: string; boundOnly: boolean };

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
  /** Its outside services, as the review says them (ADR 0276). */
  connections: ExtensionConnectionInfo[];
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
