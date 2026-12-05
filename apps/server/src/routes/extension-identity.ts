import { publishedJwks } from "@agenteschat/engine";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { requestLimitIp } from "../http/client-ip";
import { apiError, errorResponse } from "../http/errors";
import { type AppDeps, json } from "./app/context";

/** Per address: a vendor fetches the keys now and then and keeps them (they carry a cache header). */
const JWKS_LIMIT = { limit: 60, windowMs: 60_000 };

const Jwk = z
  .object({
    kty: z.literal("OKP"),
    crv: z.literal("Ed25519"),
    x: z.string(),
    kid: z.string(),
    alg: z.literal("EdDSA"),
    use: z.literal("sig"),
  })
  .openapi("ExtensionIdentityJwk");

/**
 * The public keys an extension's own service checks "who is asking" with (ADR 0276 §6.6), by the workspace's
 * pseudonym for that package: no session, public keys only, and a 404 unless an installed extension of that package
 * declares an identity host.
 */
export function registerExtensionIdentity(api: OpenAPIHono, deps: AppDeps) {
  const identity = { secret: deps.config.AGENTES_SECRET, issuer: deps.config.PUBLIC_URL };
  api.openapi(
    createRoute({
      method: "get",
      path: "/extension-identity/{workspace}/jwks.json",
      tags: ["Extensions"],
      summary: "The keys a service checks an extension's statements of who is asking with (public)",
      request: { params: z.object({ workspace: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/) }) },
      responses: {
        200: json(z.object({ keys: z.array(Jwk) })),
        404: errorResponse("No extension of this workspace sends statements"),
        429: errorResponse("Too many requests"),
      },
    }),
    async (c) => {
      const ip = requestLimitIp(c.req.raw.headers, deps.config.TRUSTED_PROXIES);
      const limit = await deps.adapters.rateLimiter.consume(`ip:${ip}:extension-identity`, JWKS_LIMIT);
      if (!limit.allowed) return apiError(c, 429, "rate_limited", "Too many requests. Try again in a minute.");
      const jwks = await publishedJwks(deps.db, identity, c.req.valid("param").workspace);
      if (!jwks) return apiError(c, 404, "extension.not_found", "No such extension");
      c.header("Cache-Control", "public, max-age=300");
      return c.json(jwks, 200);
    },
  );
}
