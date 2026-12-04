import { type EmbedVideo, embedOf, posterOf } from "@agenteschat/ato";
import type { Database } from "@agenteschat/db";
import { fetchPublicDocument, type PublicDocument, type ResolveAddresses } from "../net-guard";
import { requirePermission } from "../organizations";
import { activeExtension, capabilitiesOfRow } from "./store";

/**
 * A video's cover picture (ADR 0275 §11). The apps never reach a video site before the person presses play, so the
 * server fetches the picture in their place: a site's own thumbnail built from the video's id alone (never from an
 * address a package wrote), or a `Video`'s `poster`. Nothing of the person goes with it (no cookie, no address of
 * theirs, no referrer), every fetch goes through the guarded one (`fetchPublicDocument`: public addresses only, the
 * socket pinned to the one checked, no redirect, time and size capped), and the server makes the picture small again
 * (`thumbnail`), so the site's bytes never reach the app as they came.
 */

/** Fetches one document for a cover (tests inject a fake; nothing in a test reaches the network). */
export type CoverFetch = (
  url: URL,
  options: { maxBytes: number; timeoutMs: number; accept: string },
) => Promise<PublicDocument>;

/** The guarded fetch, with the DNS a test may inject. */
export const coverFetch =
  (resolve?: ResolveAddresses): CoverFetch =>
  (url, options) =>
    fetchPublicDocument(url, { ...options, ...(resolve ? { resolve } : {}) });

/** A picture past this isn't a cover's. */
export const COVER_MAX_BYTES = 4 * 1024 * 1024;
/** A site's answer about its video (oEmbed) is a few hundred bytes. */
const OEMBED_MAX_BYTES = 64 * 1024;
const COVER_TIMEOUT_MS = 5_000;
const IMAGE_TYPES = /^image\/(?:jpeg|png|webp)\s*(?:;|$)/i;
const JSON_TYPE = /^application\/json\s*(?:;|$)/i;

/** The only hosts a site's oEmbed answer may point its picture at: its own image servers. */
export const COVER_IMAGE_HOSTS: Readonly<Record<"vimeo" | "loom", readonly string[]>> = {
  vimeo: ["i.vimeocdn.com"],
  loom: ["cdn.loom.com"],
};

/**
 * Where a cover's picture comes from: `key` names it in the small pictures' cache (the same video is the same picture
 * for every workspace), `images` are tried in turn, or `oembed` is asked first for the picture's address.
 */
export type CoverPlan =
  | { key: string; kind: "embed" | "poster"; images: URL[] }
  | { key: string; kind: "embed"; oembed: URL; site: "vimeo" | "loom" };

/** A site's thumbnail, from the video's id (and an unlisted Vimeo's hash) only. */
function embedPlan(video: EmbedVideo): CoverPlan {
  const id = encodeURIComponent(video.id);
  switch (video.provider) {
    case "youtube":
      return {
        key: `ext-cover:youtube:${video.id}`,
        kind: "embed",
        images: ["hqdefault", "mqdefault"].map((size) => new URL(`https://i.ytimg.com/vi/${id}/${size}.jpg`)),
      };
    case "vimeo": {
      const page = `https://vimeo.com/${id}${video.hash ? `/${encodeURIComponent(video.hash)}` : ""}`;
      return {
        key: `ext-cover:vimeo:${video.id}:${video.hash ?? ""}`,
        kind: "embed",
        site: "vimeo",
        oembed: new URL(`https://vimeo.com/api/oembed.json?url=${encodeURIComponent(page)}&width=960`),
      };
    }
    case "loom":
      return {
        key: `ext-cover:loom:${video.id}`,
        kind: "embed",
        site: "loom",
        oembed: new URL(`https://www.loom.com/v1/oembed?url=${encodeURIComponent(`https://www.loom.com/share/${id}`)}`),
      };
  }
}

/**
 * Where the cover of `source` comes from: a YouTube, Vimeo or Loom video's address (`embedOf`), or a poster's
 * (`posterOf`); null for anything else.
 */
export function coverPlan(source: string): CoverPlan | null {
  const video = embedOf(source);
  if (video) return embedPlan(video);
  const poster = posterOf(source);
  return poster ? { key: `ext-cover:poster:${poster}`, kind: "poster", images: [new URL(poster)] } : null;
}

/** A picture's bytes, or null for anything that isn't a JPEG, PNG or WebP within the cap. */
async function image(get: CoverFetch, url: URL): Promise<Uint8Array | null> {
  const doc = await get(url, {
    maxBytes: COVER_MAX_BYTES,
    timeoutMs: COVER_TIMEOUT_MS,
    accept: "image/webp, image/jpeg, image/png",
  });
  if (!IMAGE_TYPES.test(doc.contentType ?? "") || doc.body.byteLength === 0) return null;
  if (doc.body.byteLength > COVER_MAX_BYTES) return null;
  return new Uint8Array(doc.body.buffer, doc.body.byteOffset, doc.body.byteLength);
}

/** The picture an oEmbed answer names, only on the site's own image servers (`COVER_IMAGE_HOSTS`). */
export function oembedPicture(site: "vimeo" | "loom", body: unknown): URL | null {
  const raw = body && typeof body === "object" ? (body as { thumbnail_url?: unknown }).thumbnail_url : null;
  if (typeof raw !== "string" || raw.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  return COVER_IMAGE_HOSTS[site].includes(url.hostname.toLowerCase()) ? url : null;
}

/**
 * The cover's picture as the site or the poster's host sent it, for `thumbnail` to make small; null when there is none
 * (a refused address, a failure, a site's answer naming another host, anything but a picture).
 */
export async function coverPicture(plan: CoverPlan, get: CoverFetch): Promise<Uint8Array | null> {
  try {
    let images: URL[];
    if ("oembed" in plan) {
      const doc = await get(plan.oembed, {
        maxBytes: OEMBED_MAX_BYTES,
        timeoutMs: COVER_TIMEOUT_MS,
        accept: "application/json",
      });
      if (!JSON_TYPE.test(doc.contentType ?? "")) return null;
      const picture = oembedPicture(plan.site, JSON.parse(doc.body.toString("utf8")));
      if (!picture) return null;
      images = [picture];
    } else images = plan.images;
    for (const url of images) {
      try {
        const bytes = await image(get, url);
        if (bytes) return bytes;
      } catch {
        // The next size, or none.
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * What a member asking for a cover of the install's screens may get: they can read the workspace and the install is
 * on, and the package plays that kind of video (`embeds` for a site's, `videos` for a poster), as its review said.
 * Null when there is no such cover; a `NotFoundError` or `ForbiddenError` as the screens' own routes throw them.
 */
export async function extensionCover(
  db: Database,
  actorId: string,
  orgId: string,
  extensionId: string,
  source: string,
): Promise<CoverPlan | null> {
  await requirePermission(db, actorId, orgId, "read");
  const { row } = await activeExtension(db, orgId, extensionId);
  const plan = coverPlan(source);
  if (!plan) return null;
  const capabilities = capabilitiesOfRow(row);
  return (plan.kind === "embed" ? capabilities.embeds : capabilities.videos) ? plan : null;
}
