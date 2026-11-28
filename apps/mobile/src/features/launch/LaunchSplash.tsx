import { type AgentColorName, drawAccessory, drawAgent, type EyeStyle, type Pose } from "@agenteschat/ui/agent/engine";
import { teamTones } from "@agenteschat/ui/sky/team";
import {
  Canvas,
  createPicture,
  Fill,
  Group,
  Picture,
  Shader,
  type SkPicture,
  useClock,
} from "@shopify/react-native-skia";
import { useNetworkState } from "expo-network";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PixelRatio, StyleSheet, useWindowDimensions } from "react-native";
import Animated, {
  Easing,
  makeMutable,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { framedLayout } from "@/agent/poses";
import { asCtx, compile, RecordingContext } from "@/agent/recorder";
import { replay } from "@/agent/skia-ctx";
import { markFirstFrame } from "@/lib/perf";
import { paletteUniform } from "@/sky/math";
import { Text } from "@/ui/Text";
import { useReducedMotion, useTheme } from "@/ui/theme";
import { diveEffect } from "./dive-shader";
import { markRevealed } from "./launched";
import {
  cloudsAt,
  EXIT,
  EXIT_TOTAL,
  enterOf,
  exitClose,
  exitOpen,
  FLYER,
  FLYER_POSES,
  flightAt,
  flyerFade,
  LAUNCH,
  type LaunchLook,
  landing,
  NATIVE_SKY,
  waitLine,
} from "./logic";
import { launchLook, measureSeat, seatShown, seatSide, seatX, seatY } from "./seat";

/** Points per sky cell. */
const PX = 4;
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const EASE_IN_OUT = Easing.bezier(0.77, 0, 0.175, 1);
/** Where the line saying why it waits sits under the flying agent. */
const LINE_GAP = 8;

/**
 * The app under the splash grows into place from a little smaller as the last cloud opens on it (`EXIT.appFrom`): the
 * root's scale, read by `useLaunchSettle` around the navigator.
 */
const settle = makeMutable(1);

/** The style the app's root takes for that (`settle`): a scale of 1 except while the splash leaves. */
export function useLaunchSettle() {
  return useAnimatedStyle(() => ({ transform: [{ scale: settle.value }] }));
}

/**
 * The agent in `pose` with its look and accessory, drawn once by the shared engine in the face's framed layout (no
 * tile): scaled down to the face's side it stands exactly on the face's own body. Drawn in the screen's pixels, as the
 * faces are (`agentFrame`).
 */
function flyerPicture(look: LaunchLook, pose: Pose): SkPicture {
  const px = PixelRatio.get();
  const accessory = look.accessory;
  const box = framedLayout(FLYER, Boolean(accessory));
  const rec = new RecordingContext();
  rec.save();
  rec.scale(1 / px, 1 / px);
  drawAgent(asCtx(rec), box.x * px, box.y * px, box.inner * px, {
    // A remembered value the engine doesn't know draws as its default (the sky's color, round eyes).
    color: look.color as AgentColorName,
    eyes: look.eyes as EyeStyle,
    pose,
    after: (ctx, side, body) => {
      if (accessory) drawAccessory(ctx, side, accessory, body, 0);
    },
  });
  rec.restore();
  const ops = compile(rec.commands);
  return createPicture((canvas) => replay(canvas, ops), { width: FLYER, height: FLYER });
}

export interface LaunchSplashProps {
  /** The session and the organization are known: it may leave (once the agent has arrived, `LAUNCH.min`). */
  ready: boolean;
  /** Its first frame is up: the native launch image can go (they share the sky's color). */
  onShown: () => void;
  /** It is gone. */
  onDone: () => void;
  /**
   * What it waits on when the person can act on it (a server that doesn't answer: the reason and its buttons). The
   * agent goes up and this comes in at the bottom on the screen's own ground; the splash still leaves once ready.
   */
  waiting?: ReactNode;
  /** The agent's eyes closed (nothing is happening; open while it checks again). */
  eyesClosed?: boolean;
  /** The sky at dusk: the app waits on a team's own server, not the Cloud (its sky says which fell silent). */
  dusk?: boolean;
}

/**
 * Opening the app: a dive into the team's sky. It starts on the native launch image (the sky's color alone), the
 * sky's pixels come in over it, and the workspace's own agent (the right hand, as Conversas last showed it on this
 * phone, `launchLook`) flies up into view, pixel clouds coming at the camera around it (all on the UI thread: the app
 * loads under it). Once the app is ready (and the agent has arrived, `LAUNCH.min`) it leaves (`EXIT`): a last cloud
 * closes over the screen and opens on the app from the middle, the app growing into place under it, and the agent
 * glides down to its face on Conversas ("Mensagem para…", `LaunchSeat`) and gives way to it there; with no face to land
 * on (a link opened another screen), it flies on through the cloud. Slow: one line says it's connecting; no network:
 * one line says so. Waiting on the person (`waiting`: a server that doesn't answer) the agent goes up and closes its
 * eyes and the panel comes in at the bottom. Reduced motion: the sky and the agent still, a short fade.
 */
export function LaunchSplash({ ready, onShown, onDone, waiting, eyesClosed, dusk = false }: LaunchSplashProps) {
  const { t } = useTranslation();
  const { colors: c, scheme } = useTheme();
  const dark = scheme === "dark";
  const reduced = useReducedMotion();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const network = useNetworkState();
  const offline = network.isConnected === false || network.isInternetReachable === false;
  const effect = diveEffect();

  // Its own timers: the agent's arrival (the shortest it shows) and when to say why it waits.
  const [arrived, setArrived] = useState(reduced);
  const [late, setLate] = useState(false);
  useEffect(() => {
    const min = setTimeout(() => setArrived(true), LAUNCH.min * 1000);
    const why = setTimeout(() => setLate(true), LAUNCH.lineAfter * 1000);
    return () => {
      clearTimeout(min);
      clearTimeout(why);
    };
  }, []);
  // Once it starts leaving it goes, whatever happens next.
  const [leaving, setLeaving] = useState(false);
  if (ready && arrived && !leaving) setLeaving(true);
  const asking = Boolean(waiting) && !leaving;
  const line = leaving || asking ? null : waitLine(late, offline);

  // The agent: the look it flies with, read once, and its three faces drawn once.
  const [look] = useState(launchLook);
  const faces = useMemo(
    () => ({
      ahead: flyerPicture(look, FLYER_POSES.ahead),
      happy: flyerPicture(look, FLYER_POSES.happy),
      closed: flyerPicture(look, FLYER_POSES.closed),
    }),
    [look],
  );
  const face = leaving ? faces.happy : eyesClosed || (late && offline) ? faces.closed : faces.ahead;

  const clock = useClock();
  const shown = useSharedValue(1);
  const exit = useSharedValue(0);
  const exiting = useSharedValue(0);
  // Waiting on the person: the agent up (0 → 1) and the panel in.
  const up = useSharedValue(0);
  const lineIn = useSharedValue(0);

  useEffect(() => {
    lineIn.set(withTiming(line ? 1 : 0, { duration: 300 }));
  }, [line, lineIn]);
  useEffect(() => {
    up.set(withTiming(asking ? 1 : 0, { duration: reduced ? 0 : 450, easing: EASE_IN_OUT }));
  }, [asking, reduced, up]);

  const done = useRef(onDone);
  done.current = onDone;
  const finish = useCallback(() => done.current(), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: it leaves once
  useEffect(() => {
    if (!leaving) return;
    const end = (finished?: boolean) => {
      "worklet";
      if (finished) scheduleOnRN(finish);
    };
    // The app is in view from the exit's first frame.
    markRevealed();
    if (reduced || !effect) {
      shown.set(withTiming(0, { duration: LAUNCH.reducedExit * 1000 }, end));
      return;
    }
    // Its face on Conversas waits hidden while the agent lands on it, then takes over as the agent fades.
    if (measureSeat()) {
      const landed = (EXIT.landAt + EXIT.land - EXIT.fade) * 1000;
      seatShown.set(
        withSequence(withTiming(0, { duration: 0 }), withDelay(landed, withTiming(1, { duration: EXIT.fade * 1000 }))),
      );
    }
    settle.set(
      withSequence(
        withTiming(EXIT.appFrom, { duration: 0 }),
        withDelay(EXIT.openAt * 1000, withTiming(1, { duration: EXIT.open * 1000, easing: EASE_OUT })),
      ),
    );
    exiting.set(1);
    exit.set(withTiming(EXIT_TOTAL, { duration: EXIT_TOTAL * 1000, easing: Easing.linear }, end));
    // Settled and shown at the end whatever happens to the splash after.
    return () => {
      settle.set(1);
      seatShown.set(1);
    };
  }, [leaving]);

  // The native image goes once this first frame is laid out (they share the sky's color).
  const shownOnce = useRef(false);
  const onLayout = () => {
    if (shownOnce.current) return;
    shownOnce.current = true;
    requestAnimationFrame(() => {
      markFirstFrame();
      onShown();
    });
  };

  const flat = dark ? NATIVE_SKY.dark : NATIVE_SKY.light;
  const uniformsBase = useMemo(() => {
    const tones = teamTones(dusk ? 0.45 : 1, c.bg);
    return { pal: paletteUniform(tones).pal, ground: paletteUniform([flat]).pal.slice(0, 4) };
  }, [dusk, c.bg, flat]);
  const uniforms = useDerivedValue(() => {
    const time = reduced ? 0 : clock.value / 1000;
    const e = exiting.value ? exit.value : 0;
    return {
      size: [width, height],
      px: PX,
      t: time,
      pal: uniformsBase.pal,
      cl: cloudsAt(reduced ? 0.6 : time, width, height),
      ground: uniformsBase.ground,
      sky: reduced ? 1 : Math.min(1, time / LAUNCH.skyIn),
      close: exiting.value ? exitClose(e) : 0,
      open: exiting.value ? exitOpen(e) : 0,
    };
  });

  // The agent: up into view, flying (raised while it waits on the person), then down to its face or on through.
  const raise = height * (0.6 - LAUNCH.waitingAgent);
  const flyer = useDerivedValue(() => {
    const time = clock.value / 1000;
    const home = flightAt(reduced ? 0 : time, width, height);
    const enter = reduced ? 1 : enterOf(time);
    let x = home.x;
    let y = home.y + (1 - enter) * (height * 0.5 + FLYER) - raise * up.value;
    let scale = 1;
    let opacity = 1;
    if (exiting.value) {
      const k = landing(exit.value);
      const side = seatSide.value;
      if (side > 0) {
        x = x + (seatX.value + side / 2 - x) * k;
        y = y + (seatY.value + side / 2 - y) * k;
        scale = 1 + (side / FLYER - 1) * k;
        opacity = flyerFade(exit.value);
      } else {
        y -= height * 0.55 * k;
        scale = 1 + 0.8 * k;
        opacity = 1 - k;
      }
    }
    return { x, y, scale, opacity };
  });
  const flyerTransform = useDerivedValue(() => [
    { translateX: flyer.value.x },
    { translateY: flyer.value.y },
    { scale: flyer.value.scale },
    { translateX: -FLYER / 2 },
    { translateY: -FLYER / 2 },
  ]);
  const flyerOpacity = useDerivedValue(() => flyer.value.opacity);

  const overlay = useAnimatedStyle(() => ({ opacity: shown.value }));
  const lineStyle = useAnimatedStyle(() => ({
    opacity: lineIn.value,
    transform: [{ translateY: flyer.value.y + FLYER / 2 + LINE_GAP }],
  }));
  const panelStyle = useAnimatedStyle(() => ({
    opacity: up.value * (exiting.value ? 1 - Math.min(1, exit.value / 0.12) : 1),
    transform: [{ translateY: (1 - up.value) * 24 }],
  }));
  const lineText = line ? t(`mobile.splash.${line}`) : "";

  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, overlay]}
      pointerEvents={leaving ? "none" : "auto"}
      onLayout={onLayout}
      // One element for screen readers, except while it waits on the person: then its buttons are reachable.
      accessible={!asking}
      accessibilityLabel={lineText ? `agentes.chat. ${lineText}` : "agentes.chat"}
      accessibilityLiveRegion="polite"
    >
      <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
        {effect ? (
          <Fill>
            <Shader source={effect} uniforms={uniforms} />
          </Fill>
        ) : (
          <Fill color={flat} />
        )}
        <Group transform={flyerTransform} opacity={flyerOpacity}>
          <Picture picture={face} />
        </Group>
      </Canvas>
      <Animated.View style={[styles.line, lineStyle]} pointerEvents="none">
        <Text variant="callout" style={styles.lineText}>
          {lineText}
        </Text>
      </Animated.View>
      {waiting ? (
        <Animated.View
          style={[styles.panel, { paddingBottom: insets.bottom + 24, backgroundColor: c.bg }, panelStyle]}
          pointerEvents={asking ? "auto" : "none"}
        >
          {waiting}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  line: { position: "absolute", top: 0, left: 24, right: 24, alignItems: "center" },
  // On the sky: white, as the sky's own pixels are light under it.
  lineText: { textAlign: "center", color: "#ffffff" },
  panel: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 24,
    paddingHorizontal: 24,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
  },
});
