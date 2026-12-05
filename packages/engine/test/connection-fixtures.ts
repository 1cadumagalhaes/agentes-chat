import { EventEmitter } from "node:events";
import type { request as httpsRequest } from "node:https";
import { createMemoryRateLimiter, type RateLimiter } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  type ConnectionDeps,
  type ExtensionSummary,
  forgetBlocked,
  forgetSourceValues,
  installExtension,
  previewExtension,
} from "../src";
import { activeExtension } from "../src/extensions/store";
import { editJson, exampleFiles, pack } from "./extension-fixtures";
import { SECRET } from "./fixtures";
import type { VaultFixture } from "./vault-fixtures";

/**
 * Outside services in tests (ADR 0276 §14): a package with one service on `api.example.com`, and a fake socket in
 * place of `node:https` that answers from a table and records exactly what it was sent. Nothing reaches a network.
 */

/** The token tests paste: long enough to be hidden when echoed, with `/`, `"` and `\` in it. */
export const TOKEN = 'tok/en"with\\odd-chars-0123456789';
export const OTHER_TOKEN = "second-token-abcdefghijklmnop";

export const SERVICE_HOST = "api.example.com";

/** The service's declaration: a check, two reads, a sensitive write and a plain one. */
export function serviceConnections(over: Record<string, unknown> = {}) {
  return {
    ato: "2026-12",
    connections: {
      svc: {
        label: "Service",
        host: SERVICE_HOST,
        headers: { "X-Api-Version": "7" },
        credentials: {
          workspace: {
            get: "paste",
            parts: { token: { label: "Token" } },
            send: [{ header: "Authorization", scheme: "Bearer", value: "{token}" }],
            help: "Make a token in the service's settings.",
            url: "https://example.com/tokens",
            check: { call: "me", account: "login" },
            expiry: { header: "x-token-expires" },
          },
        },
        calls: {
          me: { label: "Who am I", path: "/me", agents: false, result: { fields: { login: "login" } } },
          items: {
            label: "Items",
            path: "/repos/{owner}/items",
            query: { per_page: "20" },
            params: { owner: { type: "text", max: 100 }, q: { type: "text", in: "query" } },
            result: { list: "", key: "number", fields: { number: { path: "id", type: "number" }, name: "name" } },
          },
          item: {
            label: "Item",
            path: "/items/{id}",
            params: { id: { type: "text" } },
            result: { fields: { name: "name", note: "note" } },
          },
          rerun: {
            label: "Run again",
            method: "POST",
            path: "/items/{id}/rerun",
            params: { id: { type: "text" } },
          },
          note: {
            label: "Add a note",
            method: "POST",
            path: "/notes",
            sensitive: false,
            params: { text: { type: "text", in: "body", max: 200 } },
            result: { fields: { ref: "id" } },
          },
        },
        ...over,
      },
    },
  };
}

/** The support example with the service added (and `edit` applied to its declaration). */
export function servicePackage(edit?: (connections: Record<string, unknown>) => void, version?: string) {
  const files = exampleFiles("support");
  const decl = serviceConnections();
  edit?.(decl.connections.svc as Record<string, unknown>);
  files.set("connections.json", JSON.stringify(decl, null, 2));
  if (version)
    editJson(files, "extension.json", (m) => {
      m.version = version;
    });
  return files;
}

export interface Sent {
  hostname: string;
  method: string;
  path: string;
  headers: Record<string, string>;
  body: string | null;
}

export type Reply = { status: number; headers?: Record<string, string>; body?: string } | { error: Error } | "hang";

/**
 * `node:https`'s `request` as the guarded fetch uses it: every request recorded, answered by `answer` (by default a
 * 200 with `{}`). `hang` never answers, so a timeout or a deadline can be seen; a promise answers when it settles.
 */
export function fakeService(answer: (sent: Sent) => Reply | Promise<Reply> = () => ({ status: 200, body: "{}" })) {
  const sent: Sent[] = [];
  const request = ((options: Record<string, unknown>, callback: (res: unknown) => void) => {
    const req = new EventEmitter() as EventEmitter & { end(body?: unknown): void; destroy(error?: Error): void };
    let done = false;
    req.destroy = (error) => {
      if (done) return;
      done = true;
      if (error) req.emit("error", error);
      req.emit("close");
    };
    req.end = (body) => {
      const s: Sent = {
        hostname: String(options.hostname),
        method: String(options.method),
        path: String(options.path),
        headers: { ...(options.headers as Record<string, string>) },
        body: body === undefined || body === null ? null : Buffer.from(body as Uint8Array).toString("utf8"),
      };
      sent.push(s);
      void Promise.resolve(answer(s)).then((reply) => {
        if (reply === "hang" || done) return;
        if ("error" in reply) {
          req.destroy(reply.error);
          return;
        }
        const res = Object.assign(new EventEmitter(), {
          statusCode: reply.status,
          headers: { "content-type": "application/json", ...(reply.headers ?? {}) },
          pause: () => {},
          resume: () => {},
          destroy: () => {},
        });
        callback(res);
        if (reply.body) res.emit("data", Buffer.from(reply.body));
        res.emit("end");
        done = true;
        req.emit("close");
      });
    };
    return req;
  }) as unknown as typeof httpsRequest;
  return { request, sent };
}

/** The resolver tests give: the service's host is public, anything else a private address. */
export const publicResolve = async (host: string) =>
  host === SERVICE_HOST ? [{ address: "93.184.216.34", family: 4 }] : [{ address: "10.0.0.5", family: 4 }];

export interface ConnectionFixture {
  deps: ConnectionDeps;
  service: ReturnType<typeof fakeService>;
  /** Warnings logged, as given: tests search them for keys. */
  logs: { message: string; data?: Record<string, unknown> }[];
  /** Waits for the work done after answers (the trail, a binding's health). */
  settle: () => Promise<void>;
  rateLimiter: RateLimiter;
}

export function connectionDeps(
  v: VaultFixture,
  answer?: (sent: Sent) => Reply | Promise<Reply>,
  over: Partial<ConnectionDeps> = {},
): ConnectionFixture {
  forgetBlocked();
  forgetSourceValues();
  const service = fakeService(answer);
  const logs: ConnectionFixture["logs"] = [];
  const pending: Promise<unknown>[] = [];
  const rateLimiter = createMemoryRateLimiter();
  const deps: ConnectionDeps = {
    keyWrapper: v.deps.keyWrapper,
    keyWrappers: v.deps.keyWrappers,
    sources: v.deps.sources,
    pubsub: v.f.pubsub,
    secret: SECRET,
    issuer: "https://agentes.test",
    resolve: publicResolve,
    request: service.request,
    rateLimiter,
    log: { warn: (message, data) => logs.push({ message, data }) },
    later: (work) => pending.push(work),
    ...over,
  };
  return {
    deps,
    service,
    logs,
    rateLimiter,
    settle: async () => {
      while (pending.length) await Promise.all(pending.splice(0));
    },
  };
}

/** The extension deps an install needs to clean credentials up. */
export const installDeps = (v: VaultFixture) => ({
  pubsub: v.f.pubsub,
  vault: { keyWrapper: v.deps.keyWrapper, keyWrappers: v.deps.keyWrappers },
  issuer: "https://agentes.test",
});

/** Installs (or updates) a package as the workspace's owner, agreeing to everything it asks. */
export async function installPackage(v: VaultFixture, files: Map<string, string>): Promise<ExtensionSummary> {
  const p = pack(files);
  const preview = await previewExtension(v.f.db, installDeps(v), v.ana.id, v.f.org.id, { source: { file: p.base64 } });
  return installExtension(v.f.db, installDeps(v), v.ana.id, v.f.org.id, {
    source: { file: p.base64 },
    sha256: preview.sha256,
    accept: preview.changes,
  });
}

export const loaded = (v: VaultFixture, id: string) => activeExtension(v.f.db, v.f.org.id, id);

export async function bindingRow(v: VaultFixture, extensionId: string) {
  const rows = await v.f.db
    .select()
    .from(schema.vaultBindings)
    .where(eq(schema.vaultBindings.extensionId, extensionId));
  return rows[0] ?? null;
}
