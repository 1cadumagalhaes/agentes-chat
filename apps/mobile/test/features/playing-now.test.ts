import { describe, expect, test } from "bun:test";
import { playingNow } from "../../src/features/files/playing-now";

/**
 * One thing plays at a time on the phone: a video in the app's player, an extension's video site (ADR 0275 §11) and a
 * voice message. What gives way, and when.
 */

/** A world of players: what each was asked to do, in order. */
function world() {
  const log: string[] = [];
  const video = (name: string) => ({ name, pause: () => log.push(`${name} paused`) });
  const now = playingNow<ReturnType<typeof video>>(() => log.push("voice stopped"));
  /** A video site's way to give way: a YouTube pauses, a Loom goes back to its cover (and so lets go). */
  const site = (name: string, onPause: () => void = () => {}) => {
    const pause = () => {
      log.push(`${name} gave way`);
      onPause();
    };
    return pause;
  };
  return { log, video, now, site };
}

describe("one thing plays at a time (ADR 0275 §11)", () => {
  test("a video starting pauses the video before and a video site, once, and stops a voice message", () => {
    const { log, video, now, site } = world();
    const first = video("first");
    const loom = site("loom");
    now.claimEmbedded(loom);
    log.length = 0;
    now.claim(first);
    expect(log).toEqual(["loom gave way", "voice stopped"]);
    log.length = 0;
    now.claim(video("second"));
    // The Loom gave way already: it isn't asked again.
    expect(log).toEqual(["first paused", "voice stopped"]);
  });

  test("a video site starting pauses the video and the site before, and stops a voice message", () => {
    const { log, video, now, site } = world();
    now.claim(video("file"));
    const a = site("a");
    log.length = 0;
    now.claimEmbedded(a);
    expect(log).toEqual(["file paused", "voice stopped"]);
    log.length = 0;
    now.claimEmbedded(site("b"));
    expect(log).toEqual(["a gave way", "file paused", "voice stopped"]);
    // The same site playing again doesn't pause itself.
    log.length = 0;
    const c = site("c");
    now.claimEmbedded(c);
    log.length = 0;
    now.claimEmbedded(c);
    expect(log).toEqual(["file paused", "voice stopped"]);
  });

  test("a site that lets go as it gives way never clears the claim made after it", () => {
    const { log, now, site } = world();
    // A Loom can't be paused: it goes back to its cover, and its going releases its claim.
    const loom: () => void = site("loom", () => now.releaseEmbedded(loom));
    now.claimEmbedded(loom);
    const youtube = site("youtube");
    now.claimEmbedded(youtube);
    log.length = 0;
    now.voiceStarts();
    expect(log).toEqual(["youtube gave way"]);
  });

  test("a site's release is its own: an older one's doesn't clear a newer claim", () => {
    const { log, now, site } = world();
    const a = site("a");
    const b = site("b");
    now.claimEmbedded(a);
    now.claimEmbedded(b);
    now.releaseEmbedded(a);
    log.length = 0;
    now.voiceStarts();
    expect(log).toEqual(["b gave way"]);
    // Released, nothing is left to give way.
    now.claimEmbedded(b);
    now.releaseEmbedded(b);
    log.length = 0;
    now.voiceStarts();
    expect(log).toEqual([]);
  });

  test("a voice message starting pauses the video and the site; a site's cover pressed stops everything", () => {
    const { log, video, now, site } = world();
    now.claim(video("file"));
    now.claimEmbedded(site("youtube"));
    log.length = 0;
    now.voiceStarts();
    expect(log).toEqual(["file paused", "youtube gave way"]);
    now.claimEmbedded(site("vimeo"));
    log.length = 0;
    now.stopAll();
    expect(log).toEqual(["file paused", "vimeo gave way", "voice stopped"]);
  });

  test("a video gone with its screen is never paused again, and a player already released doesn't throw", () => {
    const { log, video, now } = world();
    const gone = video("gone");
    now.claim(gone);
    now.forget(gone);
    log.length = 0;
    now.stopAll();
    expect(log).toEqual(["voice stopped"]);
    now.claim({
      name: "released",
      pause: () => {
        throw new Error("released");
      },
    });
    expect(() => now.stopAll()).not.toThrow();
  });
});
