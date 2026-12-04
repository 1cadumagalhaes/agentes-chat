/**
 * One thing plays at a time on the phone: a video in the app's player, an extension's video site (ADR 0275 §11) and a
 * voice message. Only the bookkeeping, with the voice message's stop given, so its order is unit-tested; the app's one
 * lives in `VideoPlayer.tsx`.
 */

/** What can be paused from outside: the app's video player. */
export interface Pausable {
  pause(): void;
}

export interface PlayingNow<P extends Pausable> {
  /** A video is about to play: the one before pauses, a video site gives way and a voice message stops. */
  claim(player: P): void;
  /** That video went with its screen: nothing to pause for it anymore. */
  forget(player: P): void;
  /** A video site is about to play: the video pauses, a voice message stops and the site before gives way. */
  claimEmbedded(pause: () => void): void;
  /** A video site paused, ended or went: it no longer plays (a newer one's claim stays). */
  releaseEmbedded(pause: () => void): void;
  /** A voice message started: the video and the video site give way. */
  voiceStarts(): void;
  /** Whatever plays stops now (a video site's cover was pressed): the video, a video site and a voice message. */
  stopAll(): void;
}

export function playingNow<P extends Pausable>(stopVoice: () => void): PlayingNow<P> {
  let current: P | null = null;
  /** The video site playing: what makes it give way (paused, or a Loom back on its cover, since it can't pause). */
  let embedded: (() => void) | null = null;
  const pauseVideo = () => {
    try {
      current?.pause();
    } catch {
      // That player was already released with its screen.
    }
  };
  // Taken off before it gives way: a site that goes as it does (a Loom back on its cover releases itself) can't clear
  // the claim made after it. It claims again when it plays again.
  const pauseEmbedded = () => {
    const other = embedded;
    embedded = null;
    other?.();
  };
  return {
    claim(player) {
      if (current && current !== player) pauseVideo();
      pauseEmbedded();
      current = player;
      stopVoice();
    },
    forget(player) {
      if (current === player) current = null;
    },
    claimEmbedded(pause) {
      const other = embedded;
      embedded = pause;
      if (other && other !== pause) other();
      pauseVideo();
      stopVoice();
    },
    releaseEmbedded(pause) {
      if (embedded === pause) embedded = null;
    },
    voiceStarts() {
      pauseVideo();
      pauseEmbedded();
    },
    stopAll() {
      pauseVideo();
      pauseEmbedded();
      stopVoice();
    },
  };
}
