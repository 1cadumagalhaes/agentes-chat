import type { CallInput, CallOutcome } from "@agenteschat/ato";
import { enc, type Requester } from "../api/http";
import type {
  AtoRecord,
  BindCredentialInput,
  ExtensionConnection,
  ExtensionDetail,
  ExtensionIdentityKey,
  ExtensionLevel,
  ExtensionPreview,
  ExtensionQuery,
  ExtensionQueryResult,
  ExtensionSource,
  ExtensionSummary,
  ExtensionWrite,
  InstallExtensionInput,
} from "./types";

/** A workspace's extensions (ADR 0275), `/api/app/organizations/{orgId}/extensions…`. */
export interface ExtensionsApi {
  /** Members get the ones that are on; who manages connectors, every one. Names in `locale`. */
  list(orgId: string, locale?: string): Promise<ExtensionSummary[]>;
  /** One install with the package its screens run. */
  get(orgId: string, extensionId: string, locale?: string): Promise<ExtensionDetail>;
  /** Reads a package and says what it would be allowed to do; stores nothing. */
  preview(orgId: string, source: ExtensionSource, locale?: string): Promise<ExtensionPreview>;
  /** Installs it, or updates the installed one, with the preview's `sha256` and `changes`. */
  install(orgId: string, input: InstallExtensionInput, locale?: string): Promise<ExtensionSummary>;
  /** "Turn off" (no screens, no tools, data kept) and "Turn on". */
  setStatus(
    orgId: string,
    extensionId: string,
    status: "active" | "disabled",
    locale?: string,
  ): Promise<ExtensionSummary>;
  /** "Remove": its records and every agent's access go too. */
  remove(orgId: string, extensionId: string): Promise<void>;
  /** A screen's queries in one request, each answered on its own; content's texts in `locale` (ADR 0275 §12). */
  query(
    orgId: string,
    extensionId: string,
    queries: ExtensionQuery[],
    locale?: string,
  ): Promise<ExtensionQueryResult[]>;
  /**
   * One write from a screen; field problems come back as an `ApiError` 422 with `params.problems`. `keepalive`: it
   * outlives the page (a video's save, ADR 0275 §11).
   */
  write(
    orgId: string,
    extensionId: string,
    write: ExtensionWrite,
    options?: { keepalive?: boolean },
  ): Promise<AtoRecord | null>;
  /**
   * A screen's calls of the package's outside services, made by our server (ADR 0276 §4): one outcome per input, in
   * order; 1 to 32 reads, or one write alone.
   */
  runCalls(orgId: string, extensionId: string, calls: CallInput[]): Promise<CallOutcome[]>;
  /** Its outside services and their keys' state, never a value (ADR 0276 §3B.9). */
  connections(orgId: string, extensionId: string, locale?: string): Promise<ExtensionConnection[]>;
  /**
   * Adds the workspace's key for a service (who manages credentials): a new one, tried with the service first, or one
   * picked from the Vault. `checked: false` when the service didn't answer the try.
   */
  bindCredential(
    orgId: string,
    extensionId: string,
    name: string,
    input: BindCredentialInput,
  ): Promise<{ connection: ExtensionConnection; checked: boolean }>;
  /** A new value for the workspace's key, tried first. */
  replaceCredential(
    orgId: string,
    extensionId: string,
    name: string,
    parts: Record<string, string>,
  ): Promise<{ connection: ExtensionConnection; checked: boolean }>;
  /** Keeps a key that now signs in as another account: the account that was shown. */
  confirmCredential(
    orgId: string,
    extensionId: string,
    name: string,
    account: string,
  ): Promise<{ connection: ExtensionConnection }>;
  /** Removes the workspace's key: one made for it is deleted, a picked one stays in the Vault. */
  removeCredential(orgId: string, extensionId: string, name: string): Promise<void>;
  /** "Make a new key" for who is asking; the previous one keeps working for 7 days. */
  rotateIdentityKey(orgId: string, extensionId: string): Promise<ExtensionIdentityKey>;
  agents(orgId: string, extensionId: string): Promise<{ agentId: string; level: ExtensionLevel }[]>;
  agentExtensions(orgId: string, agentId: string): Promise<{ extensionId: string; level: ExtensionLevel }[]>;
  setAgentLevel(
    orgId: string,
    agentId: string,
    extensionId: string,
    level: ExtensionLevel,
  ): Promise<{ extensionId: string; level: ExtensionLevel }>;
  /**
   * Where a video's cover picture loads from (ADR 0275 §11): this server, which fetches the site's thumbnail or the
   * poster in the person's place, so their device reaches no video site before play. 404 when there is none.
   */
  coverUrl(orgId: string, extensionId: string, source: string, width: 480 | 960): string;
}

const org = (orgId: string) => `/api/app/organizations/${enc(orgId)}`;

export function createExtensionsApi(request: Requester, base = ""): ExtensionsApi {
  const one = (orgId: string, extensionId: string) => `${org(orgId)}/extensions/${enc(extensionId)}`;
  const locale = (l?: string) => (l ? { locale: l } : undefined);
  return {
    list: async (orgId, l) =>
      (await request<{ extensions: ExtensionSummary[] }>(`${org(orgId)}/extensions`, { query: locale(l) })).extensions,
    get: async (orgId, extensionId, l) =>
      (await request<{ extension: ExtensionDetail }>(one(orgId, extensionId), { query: locale(l) })).extension,
    preview: async (orgId, source, l) =>
      (
        await request<{ preview: ExtensionPreview }>(`${org(orgId)}/extensions/preview`, {
          json: source,
          query: locale(l),
        })
      ).preview,
    install: async (orgId, input, l) =>
      (
        await request<{ extension: ExtensionSummary }>(`${org(orgId)}/extensions`, {
          json: { ...input.source, sha256: input.sha256, accept: input.accept },
          query: locale(l),
        })
      ).extension,
    setStatus: async (orgId, extensionId, status, l) =>
      (
        await request<{ extension: ExtensionSummary }>(one(orgId, extensionId), {
          method: "PATCH",
          json: { status },
          query: locale(l),
        })
      ).extension,
    remove: (orgId, extensionId) => request<void>(one(orgId, extensionId), { method: "DELETE" }),
    query: async (orgId, extensionId, queries, l) =>
      (
        await request<{ results: ExtensionQueryResult[] }>(`${one(orgId, extensionId)}/query`, {
          json: { queries },
          query: locale(l),
        })
      ).results,
    write: async (orgId, extensionId, write, options) =>
      (
        await request<{ record: AtoRecord | null }>(`${one(orgId, extensionId)}/records`, {
          json: write,
          ...(options?.keepalive ? { keepalive: true } : {}),
        })
      ).record,
    runCalls: async (orgId, extensionId, calls) =>
      (await request<{ results: CallOutcome[] }>(`${one(orgId, extensionId)}/calls`, { json: { calls } })).results,
    connections: async (orgId, extensionId, l) =>
      (
        await request<{ connections: ExtensionConnection[] }>(`${one(orgId, extensionId)}/connections`, {
          query: locale(l),
        })
      ).connections,
    bindCredential: (orgId, extensionId, name, input) =>
      request<{ connection: ExtensionConnection; checked: boolean }>(
        `${one(orgId, extensionId)}/connections/${enc(name)}/workspace`,
        { method: "PUT", json: input },
      ),
    replaceCredential: (orgId, extensionId, name, parts) =>
      request<{ connection: ExtensionConnection; checked: boolean }>(
        `${one(orgId, extensionId)}/connections/${enc(name)}/workspace/value`,
        { method: "PUT", json: { parts } },
      ),
    confirmCredential: (orgId, extensionId, name, account) =>
      request<{ connection: ExtensionConnection }>(
        `${one(orgId, extensionId)}/connections/${enc(name)}/workspace/confirm`,
        { json: { account } },
      ),
    removeCredential: (orgId, extensionId, name) =>
      request<void>(`${one(orgId, extensionId)}/connections/${enc(name)}/workspace`, { method: "DELETE" }),
    rotateIdentityKey: async (orgId, extensionId) =>
      (
        await request<{ identityKey: ExtensionIdentityKey }>(`${one(orgId, extensionId)}/identity/rotate`, {
          method: "POST",
        })
      ).identityKey,
    agents: async (orgId, extensionId) =>
      (await request<{ agents: { agentId: string; level: ExtensionLevel }[] }>(`${one(orgId, extensionId)}/agents`))
        .agents,
    agentExtensions: async (orgId, agentId) =>
      (
        await request<{ extensions: { extensionId: string; level: ExtensionLevel }[] }>(
          `${org(orgId)}/agents/${enc(agentId)}/extensions`,
        )
      ).extensions,
    setAgentLevel: (orgId, agentId, extensionId, level) =>
      request<{ extensionId: string; level: ExtensionLevel }>(
        `${org(orgId)}/agents/${enc(agentId)}/extensions/${enc(extensionId)}`,
        { method: "PUT", json: { level } },
      ),
    coverUrl: (orgId, extensionId, source, width) =>
      `${base}${one(orgId, extensionId)}/cover?${new URLSearchParams({ source, width: String(width) })}`,
  };
}
