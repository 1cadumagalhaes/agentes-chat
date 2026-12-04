import {
  EMBED_ANSWER_MS,
  embedUrl,
  formatVideoTime,
  HELLO_EVERY_MS,
  HELLO_TRIES,
  type MediaReport,
  type PageCommand,
  type PlayerTalk,
  readRelay,
  talkFor,
  VIDEO_PAGE_PATH,
  VIDEO_PROVIDERS,
} from "@agenteschat/ato";
import type { REmbed, RVideo } from "@agenteschat/ato/runtime";
import { newClientId } from "@agenteschat/client";
import { coverSourceOf } from "@agenteschat/client/lib/extensions";
import { claimPlayback, Icon, PixelSpinner, releasePlayback, stopPlayback, VideoPlayer } from "@agenteschat/ui";
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { useVideoLabels } from "@/components/artifacts/FileView";

/**
 * An extension's videos on the web (ADR 0275 §11). Until the person presses play, a cover the app draws: the title,
 * where the video comes from (a file's whole address, or the site's name) and where it starts, with nothing fetched
 * from anyone. Then a file plays in the kit's own player, and a YouTube, Vimeo or Loom video in the server's player
 * page (`/embed/video`, framed from our own origin), which frames the site's player and relays its messages. What a
 * player does reaches the runtime as reports (`play`, `time`, `pause`, `end`, `leave`), and the runtime decides when
 * the view's `progress` and `end` run. One thing plays at a time, voice messages included.
 */

/** A length in seconds, or null while it isn't known (`NaN` before the metadata, `Infinity` for a live stream). */
const finite = (d: number) => (Number.isFinite(d) && d > 0 ? d : null);

/**
 * What a video element does, as reports, read from the element when each event comes. A place saved at its very end
 * starts it over instead (it would end as it starts). Returns the listeners' removal.
 */
function listen(v: HTMLVideoElement, report: (r: MediaReport) => void, start: () => number): () => void {
  const play = () => report({ type: "play", position: v.currentTime, duration: finite(v.duration) });
  const time = () => {
    if (!v.paused) report({ type: "time", position: v.currentTime, duration: finite(v.duration) });
  };
  // At its end the browser pauses it first: that pause is the end's.
  const pause = () => {
    if (!v.ended) report({ type: "pause", position: v.currentTime, duration: finite(v.duration) });
  };
  const end = () => report({ type: "end", duration: finite(v.duration) });
  const loaded = () => {
    if (start() >= v.duration - 1) v.currentTime = 0;
  };
  const listeners: [string, () => void][] = [
    ["play", play],
    ["timeupdate", time],
    ["pause", pause],
    ["ended", end],
    ["loadedmetadata", loaded],
  ];
  for (const [type, fn] of listeners) v.addEventListener(type, fn);
  return () => {
    for (const [type, fn] of listeners) v.removeEventListener(type, fn);
  };
}

/** To the player page in our frame, only while it is our own origin's. */
function post(frame: HTMLIFrameElement | null, command: PageCommand) {
  frame?.contentWindow?.postMessage(command, window.location.origin);
}

/**
 * Where a cover's picture loads from: this server's cover route for the screen's extension (ADR 0275 §11), which
 * fetches a site's thumbnail or a poster in the person's place. Null outside an extension's screen: no picture.
 */
export const CoverUrl = createContext<((source: string, width: 480 | 960) => string) | null>(null);

/**
 * A video before the press: the kit's play key, its title, where it comes from and where it starts, over its picture
 * when the server has one (`CoverUrl`). The picture comes in under a scrim that keeps the words readable, in a box
 * that is already its size; until it does, and when there is none, the plain cover. Nothing here points at the video's
 * site: the picture is this server's.
 */
function VideoCover({
  title,
  where,
  start,
  picture,
  onPlay,
}: {
  title: string | null;
  /** A file's whole address (a formula may have put data in it: it's seen before it plays), or the site's name. */
  where: string;
  start: number;
  /** The address the cover's picture is asked for with (`coverSourceOf`), or null. */
  picture: string | null;
  onPlay: () => void;
}) {
  const { t } = useTranslation();
  const metaId = useId();
  const coverUrl = useContext(CoverUrl);
  // Shown once it loaded; one that fails (none on the server, a refusal) leaves the plain cover.
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // 960 wide on a high-density screen, 480 otherwise: a cover is at most a page's main column wide.
  const src =
    coverUrl && picture && failed !== picture
      ? coverUrl(picture, (window.devicePixelRatio || 1) > 1 ? 960 : 480)
      : null;
  const label = title ? t("extensions.screen.video.playNamed", { title }) : t("extensions.screen.video.play");
  const starts = start > 0 ? t("extensions.screen.video.startsAt", { time: formatVideoTime(start) }) : null;
  return (
    // 16:9 at least, and taller when the words need it: the address shows whole (`.ext-video[data-cover]`).
    <div className="ext-video" data-cover="" data-picture={(src && loaded === src) || undefined}>
      {src && (
        <img
          className="ext-video__picture"
          src={src}
          alt=""
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(src)}
          onError={() => setFailed(picture)}
        />
      )}
      <button type="button" className="ext-video__cover" aria-label={label} aria-describedby={metaId} onClick={onPlay}>
        <span className="ac-video__big" aria-hidden="true">
          <Icon name="play" />
        </span>
        <span className="ext-video__caption">
          {title && <span className="ext-video__title">{title}</span>}
          <span className="ext-video__meta" id={metaId}>
            {starts ? `${where} · ${starts}` : where}
          </span>
        </span>
      </button>
    </div>
  );
}

/** A video file (ADR 0275 §11): its cover, then the kit's player from where the view starts it. */
export function VideoBox({ node, onFailed }: { node: RVideo; onFailed: () => void }) {
  const { t } = useTranslation();
  // Up here: the cover draws no player, so a hook beside it would run only sometimes.
  const labels = useVideoLabels();
  const latest = useRef(node);
  useLayoutEffect(() => {
    latest.current = node;
  });
  const [src, setSrc] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const detach = useRef<(() => void) | null>(null);
  /** The start as it was at the press: a place saved at the very end plays from the beginning. */
  const startRef = useRef(0);
  // The player's ref callback, during the commit: the listeners are on before the press calls `play()`, whenever the
  // effects run. Stable, as the player's own ref callback depends on it.
  const onVideo = useCallback((v: HTMLVideoElement | null) => {
    detach.current?.();
    detach.current = v
      ? listen(
          v,
          (r) => latest.current.report(r),
          () => startRef.current,
        )
      : null;
    video.current = v;
  }, []);
  // Gone (the screen closed, another address): the runtime saves where it was.
  useEffect(
    () => () => {
      latest.current.report({ type: "leave" });
    },
    [],
  );
  const file = node.file;
  if (!file) return null;
  if (!src) {
    const play = () => {
      startRef.current = node.start;
      // The player now, inside the press, so its `play()` still counts as the person's.
      flushSync(() => setSrc(node.start > 0 ? `${file.url}#t=${node.start}` : file.url));
      const v = video.current;
      try {
        // Quietly: a play the browser refuses leaves the player's own play key to press.
        void v?.play()?.catch(() => undefined);
      } catch {
        // An older engine throws instead of refusing: the same.
      }
      v?.closest<HTMLElement>(".ac-video")?.focus({ preventScroll: true });
    };
    return (
      <VideoCover
        title={node.title}
        where={file.shown}
        start={node.start}
        picture={coverSourceOf(node)}
        onPlay={play}
      />
    );
  }
  return (
    <div className="ext-video">
      <VideoPlayer
        variant="viewer"
        src={src}
        name={node.title ?? t("extensions.screen.video.untitled")}
        labels={labels}
        onFailed={onFailed}
        onVideo={onVideo}
      />
    </div>
  );
}

/** A YouTube, Vimeo or Loom video (ADR 0275 §11): its cover, then the site's player in the server's player page. */
export function EmbedBox({ node, onFailed }: { node: REmbed; onFailed: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const back = useCallback(() => setSrc(null), []);
  const video = node.video;
  if (!video) return null;
  if (!src) {
    const play = () => {
      // Whatever plays stops now: the site's player says it started only once it has loaded.
      stopPlayback();
      setSrc(embedUrl(video, { origin: window.location.origin, start: node.start }));
    };
    return (
      <VideoCover
        title={node.title}
        where={VIDEO_PROVIDERS[video.provider].name}
        start={video.provider === "loom" ? 0 : node.start}
        picture={coverSourceOf(node)}
        onPlay={play}
      />
    );
  }
  return <EmbedPlayer src={src} node={node} onFailed={onFailed} back={back} />;
}

/**
 * A site's player, playing (ADR 0275 §11). The server's player page frames it; only that page is heard, from that
 * exact frame and our own origin. The page says when the player loaded, and each load starts the handshake again;
 * what the player then says becomes reports. No word from the page within `EMBED_ANSWER_MS` of its load: the video
 * didn't load.
 */
function EmbedPlayer({
  src,
  node,
  onFailed,
  back,
}: {
  src: string;
  node: REmbed;
  onFailed: () => void;
  back: () => void;
}) {
  const { t } = useTranslation();
  const frame = useRef<HTMLIFrameElement>(null);
  const latest = useRef({ node, onFailed, back });
  useLayoutEffect(() => {
    latest.current = { node, onFailed, back };
  });
  /** The player's messages, made again at each load (a player that loaded again knows nobody). */
  const talk = useRef<PlayerTalk | null>(null);
  const started = useRef(false);
  // Until the site's player loaded, the frame is black: the kit's waiting mark says it is on its way.
  const [loaded, setLoaded] = useState(false);
  const answer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hello = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  // One per mount: what stops it when something else starts. A Loom can't be paused, so its cover comes back.
  const pause = useCallback(() => {
    const said = talk.current;
    if (said) post(frame.current, { agentes: "video", type: "post", messages: [said.pause] });
    else if (latest.current.node.video?.provider === "loom") latest.current.back();
  }, []);
  // On with the frame, before its page can say anything.
  useLayoutEffect(() => {
    const greet = (said: PlayerTalk) => {
      let tries = 0;
      const once = () => {
        if (talk.current !== said || said.heard || tries >= HELLO_TRIES) {
          clearInterval(hello.current);
          return;
        }
        tries++;
        post(frame.current, { agentes: "video", type: "post", messages: [...said.hello] });
      };
      clearInterval(hello.current);
      once();
      hello.current = setInterval(once, HELLO_EVERY_MS);
    };
    const heard = (e: MessageEvent) => {
      const page = frame.current?.contentWindow;
      if (!page || e.source !== page || e.origin !== window.location.origin) return;
      const m = readRelay(e.data, null);
      if (!m) return;
      if (m.type === "load") {
        clearTimeout(answer.current);
        setLoaded(true);
        const video = latest.current.node.video;
        talk.current = video ? talkFor(video, newClientId()) : null;
        if (talk.current) greet(talk.current);
        return;
      }
      const said = talk.current;
      if (!said) return;
      const { reports, reply } = said.hear(m.data);
      if (reply.length > 0) post(frame.current, { agentes: "video", type: "post", messages: reply });
      for (const r of reports) {
        if (r.type === "play") claimPlayback(pause);
        else if (r.type === "pause" || r.type === "end") releasePlayback(pause);
        latest.current.node.report(r);
      }
    };
    window.addEventListener("message", heard);
    return () => {
      window.removeEventListener("message", heard);
      clearInterval(hello.current);
      clearTimeout(answer.current);
      releasePlayback(pause);
      latest.current.node.report({ type: "leave" });
    };
  }, [pause]);
  // A Loom says nothing, not even that it started: pressed, it plays, so it holds playback from the start.
  useEffect(() => {
    if (latest.current.node.video?.provider === "loom") claimPlayback(pause);
  }, [pause]);
  const title = node.title ?? t("extensions.screen.video.untitled");
  // The page loaded (once: the player's own loads come as its messages): what to play, and a time to answer.
  const start = () => {
    if (started.current) return;
    started.current = true;
    post(frame.current, { agentes: "video", type: "start", src, title });
    answer.current = setTimeout(() => latest.current.onFailed(), EMBED_ANSWER_MS);
    frame.current?.focus({ preventScroll: true });
  };
  return (
    <div className="ext-video">
      <iframe
        ref={frame}
        className="ext-video__frame"
        src={VIDEO_PAGE_PATH}
        title={title}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        onLoad={start}
      />
      {!loaded && (
        <span className="ac-video__waiting" aria-hidden="true">
          <PixelSpinner size={16} />
        </span>
      )}
    </div>
  );
}
