import { LIMITS, LOCALE_TAG, WHERE_OPS } from "@agenteschat/ato";
import {
  type CoverFetch,
  coverFetch,
  coverPicture,
  extensionCover,
  getAgentExtensions,
  getExtension,
  getExtensionAgents,
  installExtension,
  listExtensions,
  MAX_BATCH,
  previewExtension,
  queryExtensionRecords,
  setAgentExtension,
  setExtensionStatus,
  uninstallExtension,
  writeExtensionRecord,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { apiError, errorResponse } from "../../http/errors";
import { thumbnail } from "../../http/thumbnail";
import {
  type AppDeps,
  body,
  createAppRouter,
  errors,
  json,
  noContent,
  OrgParams,
  requireSession,
  security,
} from "./context";

const tags = ["Extensions"];

/** The base64 text of the largest package, with room for the rest of the request. */
const PACKAGE_BODY_BYTES = Math.ceil(LIMITS.packageBytes / 3) * 4 + 64 * 1024;
/** A screen's queries or one write. */
const DATA_BODY_BYTES = 256 * 1024;

const Locale = z.object({
  locale: z
    .string()
    .max(35)
    .regex(LOCALE_TAG)
    .optional()
    .openapi({ description: "The language the extension's names come in (its own fallbacks apply)." }),
});

const Page = z.object({ view: z.string(), label: z.string(), icon: z.string().nullable() });
const Fingerprint = z
  .object({ fingerprint: z.string() })
  .nullable()
  .openapi({ description: "The publisher key it is signed with, as people compare it; null when unsigned." });
const AgentAccessShape = z.object({ read: z.boolean(), write: z.boolean(), delete: z.boolean() });

const ExtensionSummary = z
  .object({
    id: z.uuid(),
    key: z.string().openapi({ example: "acme.crm" }),
    version: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    publisher: z.object({ name: z.string(), url: z.string().nullable() }),
    icon: z.string().nullable(),
    status: z.enum(["active", "disabled"]),
    signed: Fingerprint,
    source: z.enum(["file", "url"]),
    sourceUrl: z.string().nullable(),
    pages: z.array(Page),
    agentLevels: z
      .array(z.enum(["read", "write"]))
      .openapi({ description: "The levels its tools come in for agents; empty when it gives agents nothing." }),
    agentDeletes: z
      .boolean()
      .openapi({ description: "Some table lets agents delete records: its write level deletes too." }),
    installedAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi("Extension");

const TableInfo = z.object({
  name: z.string(),
  label: z.string(),
  item: z.string(),
  fields: z.number(),
  agents: AgentAccessShape,
  content: z.number().nullable().openapi({
    description:
      "How many records come with the package in a content table (read only); null for a table people write.",
  }),
});

const Capabilities = z
  .object({
    tables: z.array(z.object({ name: z.string(), agents: AgentAccessShape })),
    writes: z.array(z.string()),
    pages: z.array(z.string()),
    links: z.boolean(),
    ask: z.boolean(),
    videos: z.boolean(),
    embeds: z.boolean(),
    sensitive: z.array(z.string()),
  })
  .openapi("ExtensionCapabilities");

const ExtensionDetail = ExtensionSummary.extend({
  bundle: z.record(z.string(), z.unknown()).openapi({
    description: "The checked package its screens run (Ato language, ADR 0275), without the agents' guide.",
  }),
  tables: z.array(TableInfo),
  capabilities: Capabilities,
  currency: z.string().openapi({
    description:
      "ISO 4217: what a money field that names no currency is in, the workspace's (its time zone's country's), the same for every member.",
  }),
  readme: z.string().nullable().openapi({
    description: "Its README in the language asked for when the package has one (README.<tag>.md), else README.md.",
  }),
}).openapi("ExtensionDetail");

const ExtensionPreview = z
  .object({
    sha256: z.string(),
    key: z.string(),
    version: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    publisher: z.object({ name: z.string(), url: z.string().nullable(), email: z.string().nullable() }),
    icon: z.string().nullable(),
    homepage: z.string().nullable(),
    license: z.string().nullable(),
    signed: Fingerprint,
    pages: z.array(Page),
    tables: z.array(TableInfo),
    capabilities: Capabilities,
    current: z.object({ id: z.uuid(), version: z.string(), signed: Fingerprint }).nullable(),
    changes: z.array(z.string()).openapi({
      description:
        "What it may do that the installed one can't (everything, on a first install): installing sends them back as `accept`.",
    }),
    blocked: z.object({ code: z.string(), message: z.string() }).nullable(),
    readme: z.string().nullable().openapi({
      description: "Its README in the language asked for when the package has one (README.<tag>.md), else README.md.",
    }),
  })
  .openapi("ExtensionPreview");

const PackageSource = {
  file: z.string().max(PACKAGE_BODY_BYTES).optional().openapi({ description: "The .agentes file, base64." }),
  url: z.string().max(2000).optional().openapi({ description: "A public https address of the .agentes file." }),
};
const oneSource = (v: { file?: string; url?: string }) => (v.file === undefined) !== (v.url === undefined);
const sourceOf = (v: { file?: string; url?: string }) =>
  v.url !== undefined ? { url: v.url } : { file: v.file ?? "" };

const Level = z.enum(["none", "read", "write"]).openapi("ExtensionLevel");

const Condition = z.object({
  field: z.string().max(40),
  op: z.enum(WHERE_OPS),
  value: z.unknown(),
});
const RecordQuery = z
  .object({
    table: z.string().max(40),
    id: z.string().max(64).optional(),
    where: z.array(Condition).max(20).optional(),
    search: z.string().max(200).optional(),
    order: z.string().max(40).optional(),
    desc: z.boolean().optional(),
    limit: z.number().int().min(1).max(LIMITS.queryRows).optional(),
    count: z.boolean().optional(),
    sum: z.string().max(40).optional(),
  })
  .openapi("ExtensionQuery");
const AtoRecord = z.record(z.string(), z.unknown()).openapi("ExtensionRecord", {
  description: "id, createdAt, updatedAt, createdBy, updatedBy and the table's fields.",
});
const QueryResult = z.union([
  z.object({ rows: z.array(AtoRecord) }),
  z.object({ record: AtoRecord.nullable() }),
  z.object({ value: z.number() }),
]);
const BatchResult = z
  .union([
    z.object({ ok: z.literal(true), result: QueryResult }),
    z.object({ ok: z.literal(false), error: z.object({ code: z.string(), message: z.string() }) }),
  ])
  .openapi("ExtensionQueryResult");
const RecordWrite = z
  .object({
    op: z.enum(["insert", "update", "delete"]),
    table: z.string().max(40),
    id: z.string().max(64).optional(),
    values: z.record(z.string().max(40), z.unknown()).optional(),
    confirmed: z
      .boolean()
      .optional()
      .openapi({ description: "The person confirmed an operation the extension marked sensitive." }),
  })
  .openapi("ExtensionWrite");

const ExtensionParams = OrgParams.extend({ extensionId: z.uuid() });

const CoverQuery = z.object({
  source: z.string().min(1).max(2048).openapi({
    description: "The video's address as the screen has it (a YouTube, Vimeo or Loom video), or a `Video`'s `poster`.",
  }),
  width: z.enum(["480", "960"]).default("960").openapi({ description: "How wide, at most." }),
});
const Picture = z.any().openapi({ type: "string", format: "binary" });

/** Covers asked for per person and minute: a screen of lessons asks for a few, a browser keeps them for a day. */
const COVER_RATE = { limit: 240, windowMs: 60_000 };
/** A cover with no picture isn't asked of its site again for this long (per process, the oldest dropped first). */
const MISS_MS = 15 * 60_000;
const MAX_MISSES = 1000;
const misses = new Map<string, number>();
const missed = (key: string) => {
  const until = misses.get(key);
  if (until === undefined) return false;
  if (until > Date.now()) return true;
  misses.delete(key);
  return false;
};
const remember = (key: string) => {
  misses.set(key, Date.now() + MISS_MS);
  if (misses.size > MAX_MISSES) misses.delete(misses.keys().next().value as string);
};
const AgentParams = OrgParams.extend({ agentId: z.uuid() });

/**
 * Extensions (ADR 0275): `.agentes` packages of screens in the Ato language, their records and the tools agents get
 * from them. Installing, updating, turning off and removing is for who manages the workspace's connectors; every
 * member uses the screens of the installed ones; which agents get the tools is for who manages each agent.
 */
export function extensionRoutes(deps: AppDeps) {
  const { db, adapters } = deps;
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const tooLarge = (c: Parameters<typeof apiError>[0]) =>
    apiError(c, 413, "extension.too_large", `A package has at most ${LIMITS.packageBytes} bytes`, {
      max: LIMITS.packageBytes,
    });
  app.use("/organizations/:orgId/extensions", bodyLimit({ maxSize: PACKAGE_BODY_BYTES, onError: tooLarge }));
  app.use("/organizations/:orgId/extensions/preview", bodyLimit({ maxSize: PACKAGE_BODY_BYTES, onError: tooLarge }));
  const dataLimit = bodyLimit({
    maxSize: DATA_BODY_BYTES,
    onError: (c) => apiError(c, 413, "extension.request_too_large", "The request is too large"),
  });
  app.use("/organizations/:orgId/extensions/:extensionId/query", dataLimit);
  app.use("/organizations/:orgId/extensions/:extensionId/records", dataLimit);
  const ext = { pubsub: adapters.pubsub };
  const records = { pubsub: adapters.pubsub, rateLimiter: adapters.rateLimiter };
  const getCover: CoverFetch = deps.extras?.coverFetch ?? coverFetch();

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/extensions",
      tags,
      security,
      summary: "Installed extensions (members see those that are on; who manages connectors, every one)",
      request: { params: OrgParams, query: Locale },
      responses: { 200: json(z.object({ extensions: z.array(ExtensionSummary) })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const extensions = await listExtensions(db, c.get("user").id, orgId, c.req.valid("query").locale);
      return c.json({ extensions }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/extensions/preview",
      tags,
      security,
      summary: "Read a package and say what it would be allowed to do; stores nothing (who manages connectors)",
      description: "Give `file` (the .agentes file, base64) or `url` (https). 400 names the package's problems.",
      request: {
        params: OrgParams,
        query: Locale,
        body: body(z.object(PackageSource).refine(oneSource, { message: "Give file or url" })),
      },
      responses: { 200: json(z.object({ preview: ExtensionPreview })), 413: errorResponse("Too large"), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const preview = await previewExtension(db, ext, c.get("user").id, orgId, {
        source: sourceOf(c.req.valid("json")),
        locale: c.req.valid("query").locale,
      });
      return c.json({ preview }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/extensions",
      tags,
      security,
      summary: "Install a package, or update the installed one (who manages connectors)",
      description:
        "Send the same `file` or `url` as the preview, its `sha256` and its `changes` as `accept`. 409 `extension.package_changed` or `extension.consent_needed` when either moved: preview again.",
      request: {
        params: OrgParams,
        query: Locale,
        body: body(
          z
            .object({
              ...PackageSource,
              sha256: z.string().regex(/^[0-9a-fA-F]{64}$/),
              accept: z.array(z.string().max(120)).max(500),
            })
            .refine(oneSource, { message: "Give file or url" }),
        ),
      },
      responses: {
        201: json(z.object({ extension: ExtensionSummary }), "Installed or updated"),
        413: errorResponse("Too large"),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const input = c.req.valid("json");
      const extension = await installExtension(db, ext, c.get("user").id, orgId, {
        source: sourceOf(input),
        sha256: input.sha256,
        accept: input.accept,
        locale: c.req.valid("query").locale,
      });
      return c.json({ extension }, 201);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/extensions/{extensionId}",
      tags,
      security,
      summary: "An installed extension with the package its screens run",
      request: { params: ExtensionParams, query: Locale },
      responses: { 200: json(z.object({ extension: ExtensionDetail })), ...errors },
    }),
    async (c) => {
      const { orgId, extensionId } = c.req.valid("param");
      const extension = await getExtension(db, c.get("user").id, orgId, extensionId, c.req.valid("query").locale);
      return c.json({ extension: extension as unknown as z.infer<typeof ExtensionDetail> }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/extensions/{extensionId}",
      tags,
      security,
      summary: "Turn an extension off (no screens, no tools, data kept) or on again (who manages connectors)",
      request: {
        params: ExtensionParams,
        query: Locale,
        body: body(z.object({ status: z.enum(["active", "disabled"]) })),
      },
      responses: { 200: json(z.object({ extension: ExtensionSummary })), ...errors },
    }),
    async (c) => {
      const { orgId, extensionId } = c.req.valid("param");
      const extension = await setExtensionStatus(
        db,
        ext,
        c.get("user").id,
        orgId,
        extensionId,
        c.req.valid("json").status,
        c.req.valid("query").locale,
      );
      return c.json({ extension }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/extensions/{extensionId}",
      tags,
      security,
      summary: "Remove an extension, its records and every agent's access to it (who manages connectors)",
      request: { params: ExtensionParams },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, extensionId } = c.req.valid("param");
      await uninstallExtension(db, ext, c.get("user").id, orgId, extensionId);
      return c.body(null, 204);
    },
  );

  // ── Records ─────────────────────────────────────────────────────────────────

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/extensions/{extensionId}/query",
      tags,
      security,
      summary: "A screen's queries, each answered on its own",
      description: "`locale` is the language a content table's texts come in (ADR 0275 §12).",
      request: {
        params: ExtensionParams,
        query: Locale,
        body: body(z.object({ queries: z.array(RecordQuery).min(1).max(MAX_BATCH) })),
      },
      responses: { 200: json(z.object({ results: z.array(BatchResult) })), 413: errorResponse("Too large"), ...errors },
    }),
    async (c) => {
      const { orgId, extensionId } = c.req.valid("param");
      const results = await queryExtensionRecords(
        db,
        c.get("user").id,
        orgId,
        extensionId,
        c.req.valid("json").queries,
        c.req.valid("query").locale,
      );
      return c.json({ results: results as z.infer<typeof BatchResult>[] }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/extensions/{extensionId}/records",
      tags,
      security,
      summary: "Write one record from one of the extension's screens",
      description:
        "Only what the extension's screens write. 422 `extension.invalid_record` lists what to fix per field (`params.problems`); 409 `extension.confirm_needed` for a sensitive operation sent without `confirmed`.",
      request: { params: ExtensionParams, body: body(RecordWrite) },
      responses: {
        200: json(z.object({ record: AtoRecord.nullable() })),
        413: errorResponse("Too large"),
        422: errorResponse("Some fields need a fix"),
        429: errorResponse("Too many changes in a minute"),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, extensionId } = c.req.valid("param");
      const result = await writeExtensionRecord(db, records, c.get("user").id, orgId, extensionId, c.req.valid("json"));
      if (!result.ok) {
        return apiError(c, 422, "extension.invalid_record", "Some fields need a fix", { problems: result.problems });
      }
      return c.json({ record: result.record }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/extensions/{extensionId}/cover",
      tags,
      security,
      summary: "A video's cover picture, fetched by this server (ADR 0275 §11)",
      description:
        "A YouTube, Vimeo or Loom video's own thumbnail (asked for with the video's id only) or a `Video`'s `poster`, " +
        "made small as WebP, so the app shows a picture without the person's device reaching the site before play. " +
        "404 when there is none: the app keeps its plain cover.",
      request: { params: ExtensionParams, query: CoverQuery },
      responses: {
        200: { description: "The picture", content: { "image/webp": { schema: Picture } } },
        429: errorResponse("Too many covers in a minute"),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, extensionId } = c.req.valid("param");
      const { source, width } = c.req.valid("query");
      const userId = c.get("user").id;
      const limit = await adapters.rateLimiter.consume(`extension-cover:${userId}`, COVER_RATE);
      if (!limit.allowed) return apiError(c, 429, "rate_limited", "Too many covers. Try again in a minute.");
      const plan = await extensionCover(db, userId, orgId, extensionId, source);
      const none = () => apiError(c, 404, "extension.no_cover", "This video has no cover picture");
      if (!plan || missed(plan.key)) return none();
      const small = await thumbnail(plan.key, Number(width) as 480 | 960, async () => {
        const bytes = await coverPicture(plan, getCover);
        if (!bytes) throw new Error("no picture");
        return bytes;
      });
      if (!small) {
        remember(plan.key);
        return none();
      }
      return c.body(small as Uint8Array<ArrayBuffer>, 200, {
        "content-type": "image/webp",
        "cache-control": "private, max-age=86400",
        "x-content-type-options": "nosniff",
        "content-security-policy": "sandbox",
      });
    },
  );

  // ── Agents' access ──────────────────────────────────────────────────────────

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/extensions/{extensionId}/agents",
      tags,
      security,
      summary: "The agents that may use an extension's tools",
      request: { params: ExtensionParams },
      responses: {
        200: json(z.object({ agents: z.array(z.object({ agentId: z.uuid(), level: Level })) })),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, extensionId } = c.req.valid("param");
      const agents = await getExtensionAgents(db, c.get("user").id, orgId, extensionId);
      return c.json({ agents }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agents/{agentId}/extensions",
      tags,
      security,
      summary: "What an agent may do in each installed extension",
      request: { params: AgentParams },
      responses: {
        200: json(z.object({ extensions: z.array(z.object({ extensionId: z.uuid(), level: Level })) })),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      const extensions = await getAgentExtensions(db, c.get("user").id, orgId, agentId);
      return c.json({ extensions }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/agents/{agentId}/extensions/{extensionId}",
      tags,
      security,
      summary: "Let an agent find (read), also write (write), or not use (none) an extension's records",
      request: {
        params: AgentParams.extend({ extensionId: z.uuid() }),
        body: body(z.object({ level: Level })),
      },
      responses: { 200: json(z.object({ extensionId: z.uuid(), level: Level })), ...errors },
    }),
    async (c) => {
      const { orgId, agentId, extensionId } = c.req.valid("param");
      const r = await setAgentExtension(
        db,
        ext,
        c.get("user").id,
        orgId,
        agentId,
        extensionId,
        c.req.valid("json").level,
      );
      return c.json(r, 200);
    },
  );

  return app;
}
