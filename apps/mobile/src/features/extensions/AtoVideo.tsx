import {
  EMBED_ANSWER_MS,
  type EmbedVideo,
  embedUrl,
  formatVideoTime,
  HELLO_EVERY_MS,
  HELLO_TRIES,
  type PlayerTalk,
  talkFor,
  VIDEO_PROVIDERS,
  type VideoFile,
} from "@agenteschat/ato";
import type { REmbed, RVideo } from "@agenteschat/ato/runtime";
import { useApi } from "@agenteschat/client";
import { coverSourceOf } from "@agenteschat/client/lib/extensions";
import { originOf } from "@agenteschat/client/lib/server";
import { randomUUID } from "expo-crypto";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useIsFocused } from "expo-router";
import type { VideoPlayer as Player } from "expo-video";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, PixelRatio, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { appHeaders, useSessionCookie } from "@/lib/auth";
import { useServer } from "@/lib/server";
import { useOrgId } from "@/providers/org";
import { GROUPED_ROW, GroupedList, PressScale, Text, useTheme } from "@/ui";
import { claimEmbedded, PLAY_KEY, PlayKey, releaseEmbedded, stopAllPlaying, ViewerVideo } from "../files/VideoPlayer";
import { coverImageSource } from "./logic";
import { embedNavigation, hearPlayer, postScript, relayFrom, startScript, videoPageUrl } from "./video";

/*
 * An extension's videos on the phone (ADR 0275 §11). Each is a cover until the person presses play, and nothing loads
 * before. A file then plays in the app's own player (`ViewerVideo`); a YouTube, Vimeo or Loom video in the server's
 * player page (`/embed/video`) in a web view, which frames the site's player and relays what it says (`video.ts`).
 * What a player says reaches the runtime through the latest node (`report`), and one thing plays at a time in the
 * whole app (`claimEmbedded`).
 */

/** The extension whose screen this is: a cover asks the server for its picture under it (ADR 0275 §11). */
export const CoverExtension = createContext<string | null>(null);

/** Under the words on a cover's picture: the picture darkens toward them, so they read in light and dark. */
const SCRIM = ["rgba(0,0,0,0)", "rgba(0,0,0,0.28)", "rgba(0,0,0,0.72)"] as const;
const ON_PICTURE = { color: "#fff" } as const;
const ON_PICTURE_MUTED = { color: "rgba(255,255,255,0.82)" } as const;

/**
 * A video before it plays: the play key on the box's gray and, at the bottom, its title and where it plays from (a
 * file's whole address, as a link's dialog shows it, or the site's name) with where it starts. 16:9 at least, taller
 * when its words need it: the address always shows whole, and never under the key. With a picture from the server
 * (`coverImageSource`: the site's thumbnail or the poster, fetched in the person's place), it fills the box under a
 * scrim once it loaded; the box doesn't change size for it.
 */
function VideoCover({
  title,
  where,
  start,
  picture,
  onPlay,
}: {
  title: string | null;
  where: string;
  start: number;
  /** The address the cover's picture is asked for with (`coverSourceOf`), or null. */
  picture: string | null;
  onPlay: () => void;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const api = useApi();
  const orgId = useOrgId();
  const extensionId = useContext(CoverExtension);
  // Asked for with the session, once its cookie is read: without it, the server refuses.
  const cookie = useSessionCookie();
  const [width, setWidth] = useState(0);
  const [words, setWords] = useState(0);
  const [shown, setShown] = useState(false);
  const [failed, setFailed] = useState(false);
  const startsAt = start > 0 ? t("extensions.screen.video.startsAt", { time: formatVideoTime(start) }) : null;
  const meta = startsAt ? `${where} · ${startsAt}` : where;
  const image =
    picture && extensionId && orgId && cookie !== undefined && !failed
      ? coverImageSource(
          (source, w) => api.extensions.coverUrl(orgId, extensionId, source, w),
          picture,
          PixelRatio.get() > 1 ? 960 : 480,
          appHeaders(cookie),
        )
      : null;
  const onPicture = Boolean(image && shown);
  // The key centered with the words' height free on both sides of it; 16:9 until the box is measured.
  const room = width > 0 ? { minHeight: Math.max((width * 9) / 16, words * 2 + PLAY_KEY) } : styles.wide;
  return (
    // The gray stays behind the press too: what is on the cover eases down on it, and the box keeps its edges.
    <View style={{ backgroundColor: colors.sunken }}>
      {image ? (
        <Image
          source={image}
          style={[StyleSheet.absoluteFill, onPicture ? null : styles.hidden]}
          contentFit="cover"
          transition={150}
          accessible={false}
          onLoad={() => setShown(true)}
          onError={() => setFailed(true)}
        />
      ) : null}
      {onPicture ? <LinearGradient colors={SCRIM} style={StyleSheet.absoluteFill} pointerEvents="none" /> : null}
      {/* The video starting is what the press shows: no haptic, as a video in a message. */}
      <PressScale
        haptic={false}
        accessibilityRole="button"
        accessibilityLabel={
          title ? t("extensions.screen.video.playNamed", { title }) : t("extensions.screen.video.play")
        }
        accessibilityHint={meta}
        onPress={onPlay}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        contentStyle={[styles.cover, room]}
      >
        <PlayKey />
        <View style={styles.caption} onLayout={(e) => setWords(e.nativeEvent.layout.height)}>
          {title ? (
            <Text variant="title" numberOfLines={1} style={onPicture ? ON_PICTURE : null}>
              {title}
            </Text>
          ) : null}
          <Text variant="footnote" tone="muted" style={onPicture ? ON_PICTURE_MUTED : null}>
            {meta}
          </Text>
        </View>
      </PressScale>
    </View>
  );
}

/** A video file (ADR 0275 §11): its cover, then the app's own player in the same box, playing at once. */
export function VideoBox({ node, file, onFailed }: { node: RVideo; file: VideoFile; onFailed: () => void }) {
  const [playing, setPlaying] = useState(false);
  return (
    <GroupedList>
      <View style={[styles.box, playing ? styles.screen : null]}>
        {playing ? (
          <FilePlayer node={node} file={file} onFailed={onFailed} />
        ) : (
          <VideoCover
            title={node.title}
            where={file.shown}
            start={node.start}
            picture={coverSourceOf(node)}
            onPlay={() => setPlaying(true)}
          />
        )}
      </View>
    </GroupedList>
  );
}

/**
 * The app's player in the box (`ViewerVideo`), from where the video started at the press, telling the runtime where it
 * is: its events go on as the player exists (`onPlayer`, stable, reading only refs, before the viewer plays it), so its
 * first `play` is heard.
 */
function FilePlayer({ node, file, onFailed }: { node: RVideo; file: VideoFile; onFailed: () => void }) {
  const { t } = useTranslation();
  const focused = useIsFocused();
  // Where it starts, frozen at the press.
  const from = useRef(node.start);
  const latest = useRef(node);
  latest.current = node;
  const held = useRef<Player | null>(null);
  const detach = useRef<(() => void) | null>(null);
  const onPlayer = useCallback((player: Player | null) => {
    try {
      detach.current?.();
    } catch {
      // Released with the box.
    }
    detach.current = null;
    held.current = player;
    if (!player) {
      latest.current.report({ type: "leave" });
      return;
    }
    player.timeUpdateEventInterval = 1;
    const start = from.current;
    const seek = (to: number) => {
      try {
        player.currentTime = to;
      } catch {
        // Released with the box.
      }
    };
    // Where it starts, as the viewer's `startAt` does it (now, and again once it loaded), but from the beginning when
    // that place is its very end (a place saved as it ended), as on the web: it would only end again.
    if (start > 0) seek(start);
    const duration = () => (player.duration > 0 ? player.duration : null);
    const at = () => ({ position: player.currentTime, duration: duration() });
    const subscriptions = [
      player.addListener("sourceLoad", ({ duration: length }) => {
        if (start > 0) seek(length > 0 && start >= length - 1 ? 0 : start);
      }),
      player.addListener("playingChange", ({ isPlaying }) => {
        // Stopping at its end is `playToEnd`'s, not a pause.
        const ended = player.duration > 0 && player.currentTime >= player.duration - 0.5;
        if (isPlaying) latest.current.report({ type: "play", ...at() });
        else if (!ended) latest.current.report({ type: "pause", ...at() });
      }),
      player.addListener("timeUpdate", () => {
        if (player.playing) latest.current.report({ type: "time", ...at() });
      }),
      player.addListener("playToEnd", () => latest.current.report({ type: "end", duration: duration() })),
    ];
    detach.current = () => {
      for (const s of subscriptions) s.remove();
    };
  }, []);
  // Leaving the screen pauses it; it never starts again by itself.
  useEffect(() => {
    if (focused) return;
    try {
      held.current?.pause();
    } catch {
      // Released with the box.
    }
  }, [focused]);
  return (
    <ViewerVideo
      source={{ uri: file.url }}
      name={node.title ?? t("extensions.screen.video.untitled")}
      active
      onFailed={onFailed}
      onPlayer={onPlayer}
    />
  );
}

/** A YouTube, Vimeo or Loom video (ADR 0275 §11): its cover, then the site's player in the same box. */
export function EmbedBox({ node, video, onFailed }: { node: REmbed; video: EmbedVideo; onFailed: () => void }) {
  const [playing, setPlaying] = useState(false);
  // The cover again: the web view's content process ended, or a Loom gave way to another video.
  const back = useCallback(() => setPlaying(false), []);
  return (
    <GroupedList>
      <View style={[styles.box, playing ? styles.screen : null]}>
        {playing ? (
          <EmbedPlayer node={node} video={video} onFailed={onFailed} back={back} />
        ) : (
          <VideoCover
            title={node.title}
            where={VIDEO_PROVIDERS[video.provider].name}
            // Loom's player starts at its beginning, whatever the start says.
            start={video.provider === "loom" ? 0 : node.start}
            picture={coverSourceOf(node)}
            onPlay={() => {
              // Whatever plays stops now: the site's player says it plays only once it has loaded.
              stopAllPlaying();
              setPlaying(true);
            }}
          />
        )}
      </View>
    </GroupedList>
  );
}

/**
 * The server's player page in a web view, framing the site's player. Once the page loaded the app starts it
 * (`startScript`: the player's address and this load's secret, no package text), shakes hands with the player through
 * it (`talkFor`) and reads what the player says, from the page's own origin and with the secret only (`relayFrom`).
 * The page and the players' frames load in the view; anything else the page opens goes through the app, shown first.
 */
function EmbedPlayer({
  node,
  video,
  onFailed,
  back,
}: {
  node: REmbed;
  video: EmbedVideo;
  onFailed: () => void;
  back: () => void;
}) {
  const { t } = useTranslation();
  const focused = useIsFocused();
  const server = useServer();
  const pageUrl = videoPageUrl(server);
  const web = useRef<WebView<object>>(null);
  // One secret per load of the page: a message without it isn't the page's.
  const [nonce] = useState(() => randomUUID());
  // Where it starts, frozen at the press.
  const [startAt] = useState(() => node.start);
  const latest = useRef(node);
  latest.current = node;
  const fail = useRef(onFailed);
  fail.current = onFailed;
  const started = useRef(false);
  // Until the site's player loaded the view is black: the player's waiting spinner says it is on its way.
  const [loaded, setLoaded] = useState(false);
  const talk = useRef<PlayerTalk | null>(null);
  const answer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hello = useRef<ReturnType<typeof setInterval> | null>(null);
  const post = (messages: readonly string[]) => web.current?.injectJavaScript(postScript(messages));
  // It gives way to another video or a voice message: paused, or back to its cover when it can't be (a Loom).
  const pause = useCallback(() => {
    const it = talk.current;
    if (it) web.current?.injectJavaScript(postScript([it.pause]));
    else back();
  }, [back]);
  // A Loom says nothing, not even that it plays: it takes the app's one at a time as it opens. Going, the player gives
  // it back and reports `leave`.
  useEffect(() => {
    if (video.provider === "loom") claimEmbedded(pause);
    return () => {
      if (answer.current) clearTimeout(answer.current);
      if (hello.current) clearInterval(hello.current);
      releaseEmbedded(pause);
      latest.current.report({ type: "leave" });
    };
  }, [video.provider, pause]);
  // Leaving the screen pauses it; it never starts again by itself.
  useEffect(() => {
    if (!focused) pause();
  }, [focused, pause]);
  // The page loaded: it gets the player's address (built from the video's id, hash and start only) and the secret.
  const start = () => {
    if (started.current) return;
    started.current = true;
    const origin = originOf(pageUrl);
    if (origin === null) {
      fail.current();
      return;
    }
    web.current?.injectJavaScript(startScript({ src: embedUrl(video, { origin, start: startAt }), nonce }));
    answer.current = setTimeout(() => fail.current(), EMBED_ANSWER_MS);
  };
  // The handshake: the hello at once, then every `HELLO_EVERY_MS` until the player answers, `HELLO_TRIES` at most.
  const greet = (it: PlayerTalk) => {
    if (hello.current) clearInterval(hello.current);
    let tries = 1;
    post(it.hello);
    const timer = setInterval(() => {
      if (it.heard || talk.current !== it || tries >= HELLO_TRIES) {
        clearInterval(timer);
        if (hello.current === timer) hello.current = null;
        return;
      }
      tries += 1;
      post(it.hello);
    }, HELLO_EVERY_MS);
    hello.current = timer;
  };
  // A message of the page: the player loaded (a fresh handshake: a player loaded again needs one), or what it said.
  const hear = (message: { url: string; data: string }) => {
    const m = relayFrom(pageUrl, message, nonce);
    if (!m) return;
    if (m.type === "load") {
      if (answer.current) clearTimeout(answer.current);
      answer.current = null;
      setLoaded(true);
      const it = talkFor(video, randomUUID());
      talk.current = it;
      if (it) greet(it);
      return;
    }
    const it = talk.current;
    if (!it) return;
    hearPlayer(it, m.data, {
      post,
      claim: () => claimEmbedded(pause),
      release: () => releaseEmbedded(pause),
      report: (r) => latest.current.report(r),
    });
  };
  return (
    <>
      <WebView
        ref={web}
        source={{ uri: pageUrl }}
        // Every request reaches `embedNavigation`: a frame's address not listed here would be handed to the system.
        originWhitelist={["*"]}
        onShouldStartLoadWithRequest={(request) => {
          const step = embedNavigation(pageUrl, request);
          if (step === "outside") latest.current.openLink(request.url);
          return step === "load";
        }}
        onOpenWindow={(e) => {
          const to = e.nativeEvent.targetUrl;
          if (/^https?:\/\//i.test(to)) latest.current.openLink(to);
        }}
        onLoad={start}
        onMessage={(e) => hear(e.nativeEvent)}
        onError={onFailed}
        onHttpError={onFailed}
        onContentProcessDidTerminate={back}
        onRenderProcessGone={back}
        javaScriptEnabled
        javaScriptCanOpenWindowsAutomatically={false}
        domStorageEnabled
        incognito
        thirdPartyCookiesEnabled={false}
        sharedCookiesEnabled={false}
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        allowsFullscreenVideo
        allowFileAccess={false}
        geolocationEnabled={false}
        mediaCapturePermissionGrantType="deny"
        scrollEnabled={false}
        bounces={false}
        setBuiltInZoomControls={false}
        textZoom={100}
        accessibilityLabel={node.title ?? t("extensions.screen.video.untitled")}
        style={[StyleSheet.absoluteFill, styles.black]}
      />
      {loaded ? null : (
        // The app's player waits the same way (`ViewerVideo`).
        <View style={[StyleSheet.absoluteFill, styles.waiting]} pointerEvents="none">
          <ActivityIndicator color="#fff" />
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  // The video's box, the column's width: its group rounds it.
  box: { width: "100%", overflow: "hidden" },
  // The cover's shape until it is measured.
  wide: { aspectRatio: 16 / 9 },
  // The player's: 16:9, on the black a player sits on.
  screen: { aspectRatio: 16 / 9, backgroundColor: "#000" },
  black: { backgroundColor: "#000" },
  waiting: { alignItems: "center", justifyContent: "center" },
  cover: { justifyContent: "flex-end" },
  // Loading under the plain cover: it shows once it is whole, never half drawn.
  hidden: { opacity: 0 },
  caption: { paddingHorizontal: GROUPED_ROW.padX, paddingVertical: 12, gap: 2 },
});
