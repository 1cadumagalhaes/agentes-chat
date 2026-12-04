import { afterEach, describe, expect, test } from "bun:test";
import {
  COVER_IMAGE_HOSTS,
  COVER_MAX_BYTES,
  type CoverFetch,
  coverFetch,
  coverPicture,
  coverPlan,
  extensionCover,
  installExtension,
  oembedPicture,
  previewExtension,
  setExtensionStatus,
} from "../src";
import { exampleFiles, pack } from "./extension-fixtures";
import { addUser, type Fixture, setup } from "./fixtures";

/**
 * A video's cover picture (ADR 0275 §11): the server asks a site for its own thumbnail by the video's id alone, or for
 * a `Video`'s `poster`, through the guarded fetch. No test reaches the network: the fetch is injected.
 */

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const doc = (body: Buffer | string, contentType: string | undefined) => ({
  body: typeof body === "string" ? Buffer.from(body) : body,
  contentType,
});

/** A fake fetch answering by address; anything it doesn't know fails as a refused one would. */
function fakeFetch(answers: Record<string, () => ReturnType<CoverFetch>>) {
  const asked: { url: string; accept: string; maxBytes: number }[] = [];
  const get: CoverFetch = async (url, options) => {
    asked.push({ url: url.href, accept: options.accept, maxBytes: options.maxBytes });
    const answer = answers[url.href];
    if (!answer) throw new Error("fetch_failed");
    return answer();
  };
  return { get, asked };
}

describe("where a cover comes from", () => {
  test("a site's thumbnail is built from the video's id only, never from the address the package wrote", () => {
    expect(coverPlan("https://www.youtube.com/watch?v=WhWc3b3KhnY&t=90&list=x")).toEqual({
      key: "ext-cover:youtube:WhWc3b3KhnY",
      kind: "embed",
      images: [
        new URL("https://i.ytimg.com/vi/WhWc3b3KhnY/hqdefault.jpg"),
        new URL("https://i.ytimg.com/vi/WhWc3b3KhnY/mqdefault.jpg"),
      ],
    });
    expect(coverPlan("https://youtu.be/WhWc3b3KhnY")).toMatchObject({ key: "ext-cover:youtube:WhWc3b3KhnY" });
    expect(coverPlan("https://vimeo.com/1084537/abc123def0?share=copy")).toEqual({
      key: "ext-cover:vimeo:1084537:abc123def0",
      kind: "embed",
      site: "vimeo",
      oembed: new URL(
        `https://vimeo.com/api/oembed.json?url=${encodeURIComponent("https://vimeo.com/1084537/abc123def0")}&width=960`,
      ),
    });
    expect(coverPlan("https://www.loom.com/share/0123456789abcdef0123456789abcdef?sid=1")).toEqual({
      key: "ext-cover:loom:0123456789abcdef0123456789abcdef",
      kind: "embed",
      site: "loom",
      oembed: new URL(
        `https://www.loom.com/v1/oembed?url=${encodeURIComponent("https://www.loom.com/share/0123456789abcdef0123456789abcdef")}`,
      ),
    });
  });

  test("a poster is an https picture on a public host; anything else has no cover", () => {
    expect(coverPlan("https://media.example.com/covers/intro.webp#x")).toEqual({
      key: "ext-cover:poster:https://media.example.com/covers/intro.webp",
      kind: "poster",
      images: [new URL("https://media.example.com/covers/intro.webp")],
    });
    for (const source of [
      "http://media.example.com/intro.jpg",
      "https://media.example.com/intro.gif",
      "https://localhost/intro.jpg",
      "https://10.0.0.8/intro.jpg",
      "https://[::1]/intro.png",
      "https://www.youtube.com/playlist?list=PL1",
      "https://example.com/watch",
      "javascript:alert(1)",
    ])
      expect([source, coverPlan(source)]).toEqual([source, null]);
  });

  test("a site's answer may point its picture only at its own image servers", () => {
    expect(COVER_IMAGE_HOSTS).toEqual({ vimeo: ["i.vimeocdn.com"], loom: ["cdn.loom.com"] });
    expect(oembedPicture("vimeo", { thumbnail_url: "https://i.vimeocdn.com/video/1_640.jpg" })?.href).toBe(
      "https://i.vimeocdn.com/video/1_640.jpg",
    );
    expect(oembedPicture("loom", { thumbnail_url: "https://cdn.loom.com/sessions/thumbnails/a.gif" })?.host).toBe(
      "cdn.loom.com",
    );
    for (const raw of [
      "https://evil.example/a.jpg",
      "https://i.vimeocdn.com.evil.example/a.jpg",
      "http://i.vimeocdn.com/a.jpg",
      "https://i.vimeocdn.com:8443/a.jpg",
      "https://user:pass@i.vimeocdn.com/a.jpg",
      "https://cdn.loom.com/a.jpg",
      "not an address",
      42,
    ])
      expect([raw, oembedPicture("vimeo", { thumbnail_url: raw })]).toEqual([raw, null]);
    expect(oembedPicture("vimeo", null)).toBeNull();
  });
});

describe("fetching the picture", () => {
  test("a YouTube video's larger thumbnail, else its medium one: pictures only, within the cap", async () => {
    const plan = coverPlan("https://www.youtube.com/watch?v=WhWc3b3KhnY");
    if (!plan) throw new Error("no plan");
    const { get, asked } = fakeFetch({
      "https://i.ytimg.com/vi/WhWc3b3KhnY/mqdefault.jpg": async () => doc(JPEG, "image/jpeg"),
    });
    expect(await coverPicture(plan, get)).toEqual(new Uint8Array(JPEG));
    expect(asked.map((a) => a.url)).toEqual([
      "https://i.ytimg.com/vi/WhWc3b3KhnY/hqdefault.jpg",
      "https://i.ytimg.com/vi/WhWc3b3KhnY/mqdefault.jpg",
    ]);
    expect(asked.every((a) => a.accept === "image/webp, image/jpeg, image/png" && a.maxBytes === COVER_MAX_BYTES)).toBe(
      true,
    );
  });

  test("what isn't a JPEG, PNG or WebP, or is empty, or past the cap, is no picture", async () => {
    const plan = coverPlan("https://media.example.com/intro.jpg");
    if (!plan) throw new Error("no plan");
    for (const answer of [
      doc("<html>hi</html>", "text/html"),
      doc(JPEG, "image/svg+xml"),
      doc(JPEG, undefined),
      doc(Buffer.alloc(0), "image/jpeg"),
      doc(Buffer.alloc(COVER_MAX_BYTES + 1), "image/jpeg"),
    ]) {
      const { get } = fakeFetch({ "https://media.example.com/intro.jpg": async () => answer });
      expect(await coverPicture(plan, get)).toBeNull();
    }
    const { get } = fakeFetch({ "https://media.example.com/intro.jpg": async () => doc(JPEG, "image/png; q=1") });
    expect(await coverPicture(plan, get)).toEqual(new Uint8Array(JPEG));
  });

  test("Vimeo and Loom: the site's answer names the picture, fetched only from its own image servers", async () => {
    const vimeo = coverPlan("https://vimeo.com/1084537");
    if (!vimeo || !("oembed" in vimeo)) throw new Error("no plan");
    const good = fakeFetch({
      [vimeo.oembed.href]: async () =>
        doc(JSON.stringify({ thumbnail_url: "https://i.vimeocdn.com/video/9_960.jpg" }), "application/json"),
      "https://i.vimeocdn.com/video/9_960.jpg": async () => doc(JPEG, "image/jpeg"),
    });
    expect(await coverPicture(vimeo, good.get)).toEqual(new Uint8Array(JPEG));
    expect(good.asked.map((a) => [a.url, a.accept])).toEqual([
      [vimeo.oembed.href, "application/json"],
      ["https://i.vimeocdn.com/video/9_960.jpg", "image/webp, image/jpeg, image/png"],
    ]);
    expect(good.asked[0]?.maxBytes).toBeLessThan(COVER_MAX_BYTES);

    // Another host in the answer, an answer that isn't JSON, or broken JSON: nothing more is fetched.
    for (const answer of [
      doc(JSON.stringify({ thumbnail_url: "https://tracker.example/p.jpg" }), "application/json"),
      doc(JSON.stringify({ thumbnail_url: "https://i.vimeocdn.com/video/9_960.jpg" }), "text/html"),
      doc("{not json", "application/json"),
    ]) {
      const bad = fakeFetch({ [vimeo.oembed.href]: async () => answer });
      expect(await coverPicture(vimeo, bad.get)).toBeNull();
      expect(bad.asked).toHaveLength(1);
    }
  });

  test("the guarded fetch refuses private addresses before connecting (the resolver injected)", async () => {
    const plan = coverPlan("https://www.youtube.com/watch?v=WhWc3b3KhnY");
    if (!plan) throw new Error("no plan");
    for (const address of ["10.0.0.5", "127.0.0.1", "169.254.169.254", "192.168.1.20", "::1", "fd00::1"]) {
      const looked: string[] = [];
      const get = coverFetch(async (host) => {
        looked.push(host);
        return [{ address, family: address.includes(":") ? 6 : 4 }];
      });
      expect(await coverPicture(plan, get)).toBeNull();
      // Both sizes tried, each stopped at its address: nothing was asked of the network.
      expect(looked).toEqual(["i.ytimg.com", "i.ytimg.com"]);
      await expect(
        get(new URL("https://i.ytimg.com/vi/x/hqdefault.jpg"), { maxBytes: 10, timeoutMs: 10, accept: "image/jpeg" }),
      ).rejects.toThrow("address_forbidden");
    }
    // A name that is no public host is refused before it is even looked up.
    let lookups = 0;
    const get = coverFetch(async () => {
      lookups++;
      return [{ address: "93.184.216.34", family: 4 }];
    });
    for (const href of ["https://127.0.0.1/a.jpg", "https://printer.local/a.jpg", "http://i.ytimg.com/a.jpg"])
      await expect(get(new URL(href), { maxBytes: 10, timeoutMs: 10, accept: "image/jpeg" })).rejects.toThrow();
    expect(lookups).toBe(0);
  });
});

describe("who gets a cover", () => {
  let f: Fixture;
  afterEach(async () => {
    await f?.close();
    f = undefined as never;
  });

  async function install(name: string) {
    const p = pack(exampleFiles(name));
    const deps = { pubsub: f.pubsub };
    const preview = await previewExtension(f.db, deps, f.owner.id, f.org.id, { source: { file: p.base64 } });
    const installed = await installExtension(f.db, deps, f.owner.id, f.org.id, {
      source: { file: p.base64 },
      sha256: preview.sha256,
      accept: preview.changes,
    });
    return installed.id;
  }

  test("a member, for an extension that is on and plays that kind of video, as its review said", async () => {
    f = await setup();
    const courses = await install("courses");
    const crm = await install("crm");
    const youtube = "https://www.youtube.com/watch?v=WhWc3b3KhnY";
    const poster = "https://peach.blender.org/wp-content/uploads/title_anouncement.jpg";
    // The courses play both: a site's video (`embeds`) and a file with its poster (`videos`).
    expect((await extensionCover(f.db, f.owner.id, f.org.id, courses, youtube))?.kind).toBe("embed");
    expect((await extensionCover(f.db, f.owner.id, f.org.id, courses, poster))?.kind).toBe("poster");
    expect(await extensionCover(f.db, f.owner.id, f.org.id, courses, "https://example.com/page")).toBeNull();
    // The CRM plays no video: no cover, nothing fetched for it.
    expect(await extensionCover(f.db, f.owner.id, f.org.id, crm, youtube)).toBeNull();
    // Someone outside the workspace gets nothing.
    const stranger = await addUser(f.db, "stranger");
    await expect(extensionCover(f.db, stranger.id, f.org.id, courses, youtube)).rejects.toThrow();
    // Turned off, its screens rest and so do their covers.
    await setExtensionStatus(f.db, { pubsub: f.pubsub }, f.owner.id, f.org.id, courses, "disabled");
    await expect(extensionCover(f.db, f.owner.id, f.org.id, courses, youtube)).rejects.toThrow();
  });
});
