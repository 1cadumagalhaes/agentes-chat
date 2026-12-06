import { LIMITS, LOCALE_TAG, PROBLEM_CODES, WHERE_OPS } from "@agenteschat/ato";
import {
  AGENT_RUN_CODES,
  bindCredential,
  type ConnectionDeps,
  type CoverFetch,
  confirmCredential,
  continueExtensionAgentRun,
  coverFetch,
  coverPicture,
  type ExtensionAgentRunDeps,
  extensionCover,
  getAgentExtensions,
  getExtension,
  getExtensionAgentRun,
  getExtensionAgents,
  installExtension,
  listExtensionConnections,
  listExtensions,
  MAX_BATCH,
  previewExtension,
  queryExtensionRecords,
  removeCredential,
  replaceCredential,
  rotateIdentityKey,
  runExtensionCalls,
  setAgentExtension,
  setExtensionStatus,
  startExtensionAgentRun,
  stopExtensionAgentRun,
  uninstallExtension,
  writeExtensionRecord,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { apiError, errorResponse } from "../../http/errors";
import { thumbnail } from "../../http/thumbnail";
import {
  type AppDeps,
  aiCheckOf,
  body,
  createAppRouter,
  errors,
  json,
  noContent,
  OrgParams,
  requireSession,
  security,
} from "./context";
import { VaultAccess } from "./vault";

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
const CredentialKind = z.enum(["paste", "oauth", "link", "statement"]);
const Needs = z.object({ workspace: CredentialKind.nullable(), person: CredentialKind.nullable() });
const ConnectionSummary = z
  .object({ name: z.string(), label: z.string(), host: z.string().nullable(), needs: Needs })
  .openapi("ExtensionConnectionSummary");
const Named = z.object({ name: z.string(), label: z.string() });
const ConnectionInfo = z
  .object({
    name: z.string(),
    label: z.string(),
    host: z.string().nullable(),
    hostSet: z.enum(["package", "workspace", "token"]),
    under: z.string().nullable(),
    asks: Needs,
    password: z.boolean(),
    queryKey: z.boolean(),
    identity: z.boolean(),
    shares: z.array(z.enum(["name", "email"])),
    link: z.object({ personPage: z.string().nullable() }).nullable(),
    fallback: z.boolean(),
    reads: z.array(Named),
    writes: z.array(Named.extend({ sensitive: z.boolean() })),
    sends: z.array(z.string()),
    agents: z.array(Named.extend({ write: z.boolean(), sensitive: z.boolean() })),
  })
  .openapi("ExtensionConnectionInfo", {
    description: "An outside service the package reaches, as the install review says it (ADR 0276).",
  });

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
    connections: z.array(ConnectionSummary).openapi({ description: "Its outside services (ADR 0276)." }),
    agentHosts: z
      .object({ read: z.array(z.string()), write: z.array(z.string()) })
      .openapi({ description: "The hosts an agent reaches at each level (ADR 0276)." }),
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
    agentRuns: z
      .boolean()
      .openapi({ description: "Its screens may ask the workspace's agents to work in place (ADR 0275)." }),
    sensitive: z.array(z.string()),
    connections: z.array(z.record(z.string(), z.unknown())).openapi({
      description: "The outside services it reaches, what each asks for, reads, changes and sends (ADR 0276).",
    }),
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
    connections: z.array(ConnectionInfo),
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

const ConnectionParams = ExtensionParams.extend({ name: z.string().regex(/^[a-z][a-z0-9]{0,15}$/) });

/** A credential's request: its parts, at most a few short values (ADR 0276 §6.9). */
const CREDENTIAL_BODY_BYTES = 32 * 1024;

/** A screen's calls to the extension's outside services (ADR 0276 §6.9). */
const CallParamValue = z.union([z.string().max(500), z.number(), z.boolean()]);
const CallInput = z
  .object({
    connection: z.string().regex(/^[a-z][a-z0-9]{0,15}$/),
    call: z.string().regex(/^[a-z][A-Za-z0-9]{0,23}$/),
    params: z.record(z.string().max(32), CallParamValue).default({}),
    confirmed: z
      .literal(true)
      .optional()
      .openapi({ description: "The person confirmed this sensitive write in the app's own dialog." }),
  })
  .openapi("ExtensionCallInput");
const CallProblem = z
  .object({
    code: z.enum(PROBLEM_CODES),
    status: z.number().nullable().openapi({ description: "The service's status, when it answered." }),
    retryAt: z.string().nullable().openapi({ description: "When to try again, for `rate_limited` and `busy`." }),
  })
  .openapi("ExtensionCallProblem");
const CallOutcome = z
  .union([
    z.object({ ok: z.literal(true), value: z.unknown() }),
    z.object({ ok: z.literal(false), problem: CallProblem }),
  ])
  .openapi("ExtensionCallOutcome");

const CredentialState = z
  .object({
    status: z.enum(["connected", "needs_reconnect", "expired"]),
    reason: z
      .string()
      .nullable()
      .openapi({ description: "Why it needs a person, coded (`refused`, `account_changed`)." }),
    account: z.string().nullable().openapi({ description: '"Connected as": what the service said the key is.' }),
    pendingAccount: z.string().nullable().openapi({
      description: "Changed at its password manager, it now signs in as this: held until someone confirms it.",
    }),
    hint: z.string().nullable().openapi({ description: "A key's last 4, for who manages it only." }),
    setBy: z.object({ id: z.string(), name: z.string() }).nullable(),
    setAt: z.string(),
    lastUsedAt: z.string().nullable(),
    itemId: z.uuid().nullable().openapi({ description: "Its Vault item, for who manages it only." }),
    source: z.string().nullable().openapi({ description: "The password manager it is read from, or null." }),
    boundOnly: z.boolean(),
    picked: z.boolean().openapi({ description: "Picked from the Vault: removing it unlinks it, and it stays there." }),
  })
  .openapi("ExtensionCredentialState");

/** The keys a service checks "who is asking" with (ADR 0276 §6.6): public keys only. */
const IdentityKey = z
  .object({
    issuer: z.string(),
    workspace: z.string().openapi({ description: "The workspace's pseudonym for this package." }),
    extension: z.string(),
    keys: z.array(
      z.object({
        kty: z.literal("OKP"),
        crv: z.literal("Ed25519"),
        x: z.string(),
        kid: z.string(),
        alg: z.literal("EdDSA"),
        use: z.literal("sig"),
      }),
    ),
    jwksUrl: z.string(),
  })
  .openapi("ExtensionIdentityKey");

/** How a key is got (ADR 0276 §3): v1 takes `paste` for the workspace only; the others are refused for now. */
const CredentialGetSchema = CredentialKind;

const ExtensionConnection = z
  .object({
    name: z.string(),
    label: z.string(),
    host: z.string().nullable(),
    hostSet: z.enum(["package", "workspace", "token"]),
    needs: z.object({
      workspace: CredentialGetSchema.nullable(),
      person: CredentialGetSchema.nullable(),
    }),
    parts: z.array(z.object({ name: z.string(), label: z.string(), secret: z.boolean(), help: z.string().nullable() })),
    checks: z.boolean().openapi({ description: "A key is tried with the service before it is kept." }),
    workspace: CredentialState.nullable(),
    you: CredentialState.nullable(),
    canManage: z.boolean().openapi({ description: "The caller manages credentials: adds, replaces, removes." }),
    identityKey: IdentityKey.nullable().openapi({
      description: "An identity host's published keys, for who manages credentials to give the service.",
    }),
    help: z.string().nullable(),
    url: z.string().nullable(),
  })
  .openapi("ExtensionConnection");

const CredentialParts = z
  .record(z.string().max(24), z.string().max(4096))
  .refine((parts) => Object.keys(parts).length <= 3, "At most 3 parts");

const BindInput = z
  .union([
    z.object({ create: z.object({ parts: CredentialParts, access: VaultAccess.optional() }) }),
    z.object({ itemId: z.uuid(), boundOnly: z.boolean() }),
  ])
  .openapi("ExtensionBindCredential");
const AgentParams = OrgParams.extend({ agentId: z.uuid() });

/** A screen's request to an agent (ADR 0275): the text, the answer's shape, the record, a try again. */
const AGENT_RUN_BODY_BYTES = 32 * 1024;
const TABLE_FIELD = /^[a-z][a-z0-9-]{0,39}\.[A-Za-z][A-Za-z0-9_]{0,39}$/;
const AnswerShapeInput = z
  .union([
    z.literal("text"),
    z.string().regex(TABLE_FIELD),
    z
      .record(
        z.string().max(40),
        z.union([
          z.string().regex(TABLE_FIELD),
          z.object({
            type: z.literal("text"),
            label: z.union([z.string().max(LIMITS.textChars), z.record(z.string(), z.unknown())]),
            max: z.number().optional(),
            multiline: z.boolean().optional(),
          }),
        ]),
      )
      .refine((r) => Object.keys(r).length >= 1 && Object.keys(r).length <= LIMITS.answerKeys, {
        message: `1 to ${LIMITS.answerKeys} named values`,
      }),
  ])
  .openapi("ExtensionAnswerShape", {
    description:
      'What the agent answers, as the screen declares it: `"text"`, one value typed like a table\'s field (`"tickets.priority"`), or named values, each a `"table.field"` or a text of its own. Checked again against the package.',
  });
const AgentRunInput = z
  .object({
    agentId: z.uuid(),
    request: z
      .string()
      .max(LIMITS.textChars * 2)
      .openapi({ description: `What the person asks, 1 to ${LIMITS.textChars} characters once trimmed.` }),
    returns: AnswerShapeInput,
    record: z
      .object({ table: z.string().max(40), id: z.string().max(64) })
      .nullable()
      .openapi({ description: "The record the screen shows, which the agent reads; null for none." }),
    previous: z
      .object({
        id: z.uuid(),
        note: z
          .string()
          .max(LIMITS.agentRunNoteChars * 2)
          .nullable()
          .optional()
          .openapi({ description: `What should change, at most ${LIMITS.agentRunNoteChars} characters once trimmed.` }),
      })
      .optional()
      .openapi({ description: "A try again: the person's earlier run of this extension." }),
  })
  .openapi("ExtensionAgentRunInput");
const AgentAnswerSchema = z.union([z.string(), z.number(), z.boolean(), z.record(z.string(), z.unknown())]);
const ExtensionAgentRun = z
  .object({
    id: z.uuid(),
    extensionId: z.uuid(),
    agentId: z.uuid(),
    runId: z.uuid(),
    roomId: z.uuid().openapi({
      description: "The hidden room its steps are published in: only the person who asked may subscribe to it.",
    }),
    status: z.enum(["running", "answered", "failed", "stopped"]),
    code: z.enum(AGENT_RUN_CODES).nullable().openapi({ description: "Why it failed or stopped." }),
    answer: AgentAnswerSchema.nullable().openapi({ description: "The checked answer, once answered." }),
    why: z.string().nullable(),
    failedText: z.string().nullable().openapi({ description: "The agent's own words when it said it couldn't." }),
    current: z.record(z.string(), z.unknown()).nullable().openapi({
      description:
        "What the record holds now for the answer's fields typed like its own, by answer key, read with the person's access.",
    }),
    continuedChannelId: z.uuid().nullable().openapi({ description: "The DM it went on in, once." }),
    createdAt: z.string(),
    endedAt: z.string().nullable(),
  })
  .openapi("ExtensionAgentRun");
const AgentRunParams = ExtensionParams.extend({ id: z.uuid() });

/**
 * Extensions (ADR 0275): `.agentes` packages of screens in the Ato language, their records and the tools agents get
 * from them. Installing, updating, turning off and removing is for who manages the workspace's connectors; every
 * member uses the screens of the installed ones; which agents get the tools is for who manages each agent. Outside
 * services are called by members from the screens (writes with post, sensitive ones confirmed); their credentials are
 * Vault items, the team's managed by who manages credentials, each person's by that person (ADR 0276).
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
  app.use("/organizations/:orgId/extensions/:extensionId/calls", dataLimit);
  const agentRunLimit = bodyLimit({
    maxSize: AGENT_RUN_BODY_BYTES,
    onError: (c) => apiError(c, 413, "extension.request_too_large", "The request is too large"),
  });
  app.use("/organizations/:orgId/extensions/:extensionId/agent-runs", agentRunLimit);
  app.use("/organizations/:orgId/extensions/:extensionId/agent-runs/*", agentRunLimit);
  app.use(
    "/organizations/:orgId/extensions/:extensionId/connections/*",
    bodyLimit({
      maxSize: CREDENTIAL_BODY_BYTES,
      onError: (c) => apiError(c, 413, "extension.request_too_large", "The request is too large"),
    }),
  );
  const keys = { keyWrapper: adapters.keyWrapper, keyWrappers: [adapters.keyWrapper, ...adapters.legacyKeyWrappers] };
  const ext = { pubsub: adapters.pubsub, vault: keys, issuer: deps.config.PUBLIC_URL };
  // Outside services (ADR 0276): the Vault's keys and sources, our own address, and the limits.
  const calls: ConnectionDeps = {
    ...keys,
    sources: adapters.vaultSources ?? {},
    pubsub: adapters.pubsub,
    secret: deps.config.AGENTES_SECRET,
    issuer: deps.config.PUBLIC_URL,
    rateLimiter: adapters.rateLimiter,
    log: deps.log,
    ...deps.extras?.extensionCalls,
  };
  const records = { pubsub: adapters.pubsub, rateLimiter: adapters.rateLimiter };
  const getCover: CoverFetch = deps.extras?.coverFetch ?? coverFetch();
  // Agents working in place (ADR 0275): whether the agent can think now comes from the gateway and the computers.
  const agentRuns: ExtensionAgentRunDeps = { db, pubsub: adapters.pubsub, ai: aiCheckOf(deps) };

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

  // ── Agents working in place ─────────────────────────────────────────────────
  // A screen's `agent.run` (ADR 0275): the request's words go in the body only, never in an address or a log line,
  // since they carry the record's text.

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/extensions/{extensionId}/agent-runs",
      tags,
      security,
      summary: "Ask an agent to work in place on one of the extension's screens, for you",
      description:
        "The agent works in the background and answers in the declared shape; nothing is written until you apply it. " +
        "403 `extension.agent_run.cant_talk`, `.not_offered` or `.hidden_field`; 400 `.bad_returns` or `.bad_request`; " +
        "409 `.agent_off`, `.budget`, `.plan`, `.agent_no_access` (with `agentId`) or `.busy`; 429 `.too_many`; 404 " +
        "`extension.record_not_found` or `.not_found` (a try again of a run that isn't yours).",
      request: { params: ExtensionParams, body: body(AgentRunInput) },
      responses: {
        201: json(ExtensionAgentRun, "Started"),
        413: errorResponse("Too large"),
        429: errorResponse("Too many requests to agents in an hour"),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, extensionId } = c.req.valid("param");
      const input = c.req.valid("json");
      const run = await startExtensionAgentRun(agentRuns, c.get("user").id, orgId, extensionId, {
        agentId: input.agentId,
        request: input.request,
        returns: input.returns,
        record: input.record,
        previous: input.previous ? { id: input.previous.id, note: input.previous.note ?? null } : null,
      });
      return c.json(run as z.infer<typeof ExtensionAgentRun>, 201);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/extensions/{extensionId}/agent-runs/{id}",
      tags,
      security,
      summary: "Your request to an agent on a screen: its state and answer (yours only)",
      request: { params: AgentRunParams },
      responses: { 200: json(ExtensionAgentRun), ...errors },
    }),
    async (c) => {
      const { orgId, extensionId, id } = c.req.valid("param");
      const run = await getExtensionAgentRun(agentRuns, c.get("user").id, orgId, extensionId, id);
      return c.json(run as z.infer<typeof ExtensionAgentRun>, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/extensions/{extensionId}/agent-runs/{id}/stop",
      tags,
      security,
      summary: "Stop your request to an agent on a screen (one that ended is answered as it is)",
      request: { params: AgentRunParams },
      responses: { 200: json(ExtensionAgentRun), ...errors },
    }),
    async (c) => {
      const { orgId, extensionId, id } = c.req.valid("param");
      const run = await stopExtensionAgentRun(agentRuns, c.get("user").id, orgId, extensionId, id);
      return c.json(run as z.infer<typeof ExtensionAgentRun>, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/extensions/{extensionId}/agent-runs/{id}/continue",
      tags,
      security,
      summary: "Go on in your DM with the agent, with what it answered on the screen (once per request)",
      description:
        "409 `extension.agent_run.nothing_to_continue` while it works, or when it ended with nothing to say.",
      request: { params: AgentRunParams },
      responses: { 200: json(z.object({ channelId: z.uuid() })), ...errors },
    }),
    async (c) => {
      const { orgId, extensionId, id } = c.req.valid("param");
      return c.json(await continueExtensionAgentRun(agentRuns, c.get("user").id, orgId, extensionId, id), 200);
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

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/extensions/{extensionId}/calls",
      tags,
      security,
      summary: "A screen's calls to the extension's outside services, one outcome per call, in order",
      description:
        "1 to 32 calls the package declares. What the service did is an outcome inside the 200 (`problem`); a write " +
        "goes alone, needs posting, and a sensitive one needs `confirmed`.",
      request: {
        params: ExtensionParams,
        body: body(z.object({ calls: z.array(CallInput).min(1).max(LIMITS.callBatch) })),
      },
      responses: {
        200: json(z.object({ results: z.array(CallOutcome) })),
        413: errorResponse("Too large"),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, extensionId } = c.req.valid("param");
      const results = await runExtensionCalls(
        db,
        calls,
        c.get("user").id,
        orgId,
        extensionId,
        c.req.valid("json").calls,
      );
      return c.json({ results }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/extensions/{extensionId}/connections",
      tags,
      security,
      summary: "The extension's outside services and their keys' state (never a value)",
      description: "Who manages credentials also gets each key's Vault item and last 4.",
      request: { params: ExtensionParams, query: Locale },
      responses: { 200: json(z.object({ connections: z.array(ExtensionConnection) })), ...errors },
    }),
    async (c) => {
      const { orgId, extensionId } = c.req.valid("param");
      const connections = await listExtensionConnections(
        db,
        calls,
        c.get("user").id,
        orgId,
        extensionId,
        c.req.valid("query").locale,
      );
      c.header("Cache-Control", "no-store");
      return c.json({ connections }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/extensions/{extensionId}/connections/{name}/workspace",
      tags,
      security,
      summary:
        "Add the workspace's key for an outside service: a new one, or one picked from the Vault (who manages credentials)",
      description:
        "The key is tried with the service first: 400 `extension.key_refused` keeps nothing; another problem keeps it with `checked: false`. 409 `extension.item_bound` when the picked key is another service's.",
      request: { params: ConnectionParams, body: body(BindInput) },
      responses: {
        200: json(z.object({ connection: ExtensionConnection, checked: z.boolean() })),
        413: errorResponse("Too large"),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, extensionId, name } = c.req.valid("param");
      const input = c.req.valid("json");
      const r = await bindCredential(db, calls, c.get("user").id, orgId, extensionId, name, "workspace", input);
      return c.json(r, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/extensions/{extensionId}/connections/{name}/workspace/value",
      tags,
      security,
      summary: "Replace the workspace's key with a new value (who manages credentials)",
      description:
        "Tried first, as when it was added. 400 `vault.external_read_only` for a key a password manager keeps.",
      request: { params: ConnectionParams, body: body(z.object({ parts: CredentialParts })) },
      responses: {
        200: json(z.object({ connection: ExtensionConnection, checked: z.boolean() })),
        413: errorResponse("Too large"),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, extensionId, name } = c.req.valid("param");
      const { parts } = c.req.valid("json");
      const r = await replaceCredential(db, calls, c.get("user").id, orgId, extensionId, name, "workspace", parts);
      return c.json(r, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/extensions/{extensionId}/connections/{name}/workspace/confirm",
      tags,
      security,
      summary: "Use the key as the account it now signs in as (who manages credentials)",
      description: "Send the account that was shown. 409 `extension.account_moved` when it changed again since.",
      request: { params: ConnectionParams, body: body(z.object({ account: z.string().min(1).max(200) })) },
      responses: { 200: json(z.object({ connection: ExtensionConnection })), ...errors },
    }),
    async (c) => {
      const { orgId, extensionId, name } = c.req.valid("param");
      const { account } = c.req.valid("json");
      const r = await confirmCredential(db, calls, c.get("user").id, orgId, extensionId, name, "workspace", account);
      return c.json(r, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/extensions/{extensionId}/connections/{name}/workspace",
      tags,
      security,
      summary: "Remove the workspace's key (a key made for it is deleted; a picked one stays in the Vault)",
      request: { params: ConnectionParams },
      responses: { ...noContent, ...errors },
    }),
    async (c) => {
      const { orgId, extensionId, name } = c.req.valid("param");
      await removeCredential(db, calls, c.get("user").id, orgId, extensionId, name, "workspace");
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/extensions/{extensionId}/identity/rotate",
      tags,
      security,
      summary: 'Make a new key for "who is asking" (the previous one stays published for 7 days)',
      request: { params: ExtensionParams },
      responses: { 200: json(z.object({ identityKey: IdentityKey })), ...errors },
    }),
    async (c) => {
      const { orgId, extensionId } = c.req.valid("param");
      const identityKey = await rotateIdentityKey(db, calls, c.get("user").id, orgId, extensionId);
      return c.json({ identityKey }, 200);
    },
  );

  return app;
}
