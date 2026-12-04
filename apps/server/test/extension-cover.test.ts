import { afterEach, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { deflateSync } from "node:zlib";
import { type CoverFetch, zip } from "@agenteschat/engine";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp, type TestServer } from "./harness";

/**
 * A video's cover picture through the server (ADR 0275 §11): the app asks this route, never the video's site, so
 * nothing of the person reaches the site before they press play. The site's fetch is injected: no network here.
 */

let t: TestServer;
afterEach(async () => {
  await t?.close();
  t = undefined as never;
});

function examplePackage(name: string) {
  const root = join(import.meta.dir, "../../../examples/extensions", name);
  const files: [string, string][] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir).sort()) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else files.push([relative(root, full), readFileSync(full, "utf8")]);
    }
  };
  walk(root);
  return Buffer.from(zip(files)).toString("base64");
}

/** A real PNG of `width`×`height` grey pixels (RGB, no filter), for the decoder. */
function png(width: number, height: number) {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, Bun.hash.crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, width);
  new DataView(header.buffer).setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = new Uint8Array(height * (1 + width * 3)).fill(180);
  for (let y = 0; y < height; y++) rows[y * (1 + width * 3)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", new Uint8Array()),
  ]);
}

test("a cover: the site's picture by the video's id, made small, kept a day; 404 when there is none", async () => {
  // Each test's ids are its own: the small pictures and the misses are kept per process.
  const asked: string[] = [];
  const picture = png(640, 360);
  const answers: Record<string, () => Promise<{ body: Buffer; contentType: string }>> = {
    "https://i.ytimg.com/vi/CoverTest01/hqdefault.jpg": async () => ({ body: picture, contentType: "image/png" }),
    // Its larger thumbnail is gone: the medium one stands in.
    "https://i.ytimg.com/vi/CoverTest02/mqdefault.jpg": async () => ({ body: picture, contentType: "image/png" }),
    // Not a picture at all.
    "https://i.ytimg.com/vi/CoverTest03/hqdefault.jpg": async () => ({
      body: Buffer.from("<html>"),
      contentType: "text/html",
    }),
  };
  const coverFetch: CoverFetch = async (url) => {
    asked.push(url.href);
    const answer = answers[url.href];
    if (!answer) throw new Error("fetch_failed");
    return answer();
  };
  t = await createTestServer({ coverFetch, env: { ALLOW_SIGNUP: "true" } });
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  const api = (path: string, init?: Parameters<typeof owner>[1]) =>
    owner(`/api/app/organizations/${orgId}${path}`, init);
  const install = async (name: string) => {
    const file = examplePackage(name);
    const { preview } = (await (await api("/extensions/preview", { json: { file } })).json()) as {
      preview: { sha256: string; changes: string[] };
    };
    const installed = await api("/extensions", { json: { file, sha256: preview.sha256, accept: preview.changes } });
    return ((await installed.json()) as { extension: { id: string } }).extension.id;
  };
  const courses = await install("courses");
  const cover = (id: string, source: string, width = "480", who = api) =>
    who(`/extensions/${id}/cover?${new URLSearchParams({ source, width })}`);

  const first = await cover(courses, "https://www.youtube.com/watch?v=CoverTest01&t=42");
  expect(first.status).toBe(200);
  expect(first.headers.get("content-type")).toBe("image/webp");
  expect(first.headers.get("cache-control")).toBe("private, max-age=86400");
  expect(first.headers.get("x-content-type-options")).toBe("nosniff");
  const small = new Bun.Image(new Uint8Array(await first.arrayBuffer()));
  const meta = await small.metadata();
  expect([meta.format, meta.width, meta.height]).toEqual(["webp", 480, 270]);
  // Only the site's own thumbnail by the id: none of the address's other parts.
  expect(asked).toEqual(["https://i.ytimg.com/vi/CoverTest01/hqdefault.jpg"]);
  // Asked again (the same video at another address of it): the small picture kept, the site not asked again.
  expect((await cover(courses, "https://youtu.be/CoverTest01")).status).toBe(200);
  expect(asked).toHaveLength(1);

  // The larger thumbnail missing, the medium one.
  expect((await cover(courses, "https://www.youtube.com/watch?v=CoverTest02", "960")).status).toBe(200);
  expect(asked.slice(1)).toEqual([
    "https://i.ytimg.com/vi/CoverTest02/hqdefault.jpg",
    "https://i.ytimg.com/vi/CoverTest02/mqdefault.jpg",
  ]);

  // No picture: 404, and the site isn't asked again for a while.
  const none = await cover(courses, "https://www.youtube.com/watch?v=CoverTest03");
  expect(none.status).toBe(404);
  expect(((await none.json()) as { error: { code: string } }).error.code).toBe("extension.no_cover");
  const before = asked.length;
  expect((await cover(courses, "https://www.youtube.com/watch?v=CoverTest03")).status).toBe(404);
  expect(asked).toHaveLength(before);

  // An address that is no video, or a package that plays none: 404 with nothing fetched.
  expect((await cover(courses, "https://example.com/page")).status).toBe(404);
  const crm = await install("crm");
  expect((await cover(crm, "https://www.youtube.com/watch?v=CoverTest01")).status).toBe(404);
  expect(asked).toHaveLength(before);

  // A bad width or no source: the request's own mistake.
  expect((await cover(courses, "https://youtu.be/CoverTest01", "4000")).status).toBe(400);
  expect((await api(`/extensions/${courses}/cover`)).status).toBe(400);

  // Every member sees the screens, so their covers; someone of another workspace doesn't.
  const member = await joinByInvitation(t, owner, orgId, "member@example.com");
  const memberApi = (path: string) => member(`/api/app/organizations/${orgId}${path}`);
  expect((await cover(courses, "https://youtu.be/CoverTest01", "480", memberApi)).status).toBe(200);
  const stranger = browser(t);
  await signUp(stranger, "stranger@example.com");
  const strangerApi = (path: string) => stranger(`/api/app/organizations/${orgId}${path}`);
  expect([403, 404]).toContain((await cover(courses, "https://youtu.be/CoverTest01", "480", strangerApi)).status);

  // Documented with its picture.
  const doc = (await (await t.app.request("/api/openapi.json")).json()) as {
    paths: Record<string, { get?: { responses: Record<string, { content?: Record<string, unknown> }> } }>;
  };
  const route = doc.paths["/app/organizations/{orgId}/extensions/{extensionId}/cover"]?.get;
  expect(Object.keys(route?.responses["200"]?.content ?? {})).toEqual(["image/webp"]);
});
