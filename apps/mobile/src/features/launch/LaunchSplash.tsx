import { drawAgent, type Pose } from "@agenteschat/ui/agent/engine";
import { Canvas, createPicture, Picture, type SkPicture } from "@shopify/react-native-skia";
import { useNetworkState } from "expo-network";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { asCtx, compile, RecordingContext } from "@/agent/recorder";
import { replay } from "@/agent/skia-ctx";
import { markFirstFrame } from "@/lib/perf";
import { Text } from "@/ui/Text";
import { useReducedMotion, useTheme } from "@/ui/theme";
import { markRevealed } from "./launched";
import { LAUNCH, LOGO, LOGO_LOOK, LOGO_POSES, waitLine } from "./logic";

/** The agent's canvas: room around the body, as the native image has. */
const BOX = Math.ceil(LOGO * 1.5);
const PAD = (BOX - LOGO) / 2;
const EASE_IN_OUT = Easing.bezier(0.77, 0, 0.175, 1);

/** The logo agent in `pose`, drawn once by the shared engine. */
function logoPicture(pose: Pose): SkPicture {
  const rec = new RecordingContext();
  drawAgent(asCtx(rec), PAD, PAD, LOGO, { color: LOGO_LOOK.color, eyes: LOGO_LOOK.eyes, pose });
  const ops = compile(rec.commands);
  return createPicture((canvas) => replay(canvas, ops), { width: BOX, height: BOX });
}

export interface LaunchSplashProps {
  /** The session and the organization are known: it leaves. */
  ready: boolean;
  /** Its first frame is up: the native launch image can go (they look the same). */
  onShown: () => void;
  /** It is gone. */
  onDone: () => void;
  /**
   * What it waits on when the person can act on it (a server that doesn't answer: the reason and its buttons). The
   * agent goes up and this comes in at the bottom; the splash still leaves once ready.
   */
  waiting?: ReactNode;
  /** The agent's eyes closed (nothing is happening; open while it checks again). */
  eyesClosed?: boolean;
}

/**
 * Opening the app: the native launch image's twin (the app's agent, still, in the middle of the screen's own
 * background), up until the app is ready, then a short fade over the app already drawn under it. Slow: one line says
 * it's connecting; no network: one line says so and the agent closes its eyes. Waiting on the person (`waiting`: a
 * server that doesn't answer) the agent goes up and the panel comes in at the bottom.
 */
export function LaunchSplash({ ready, onShown, onDone, waiting, eyesClosed }: LaunchSplashProps) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const reduced = useReducedMotion();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const network = useNetworkState();
  const offline = network.isConnected === false || network.isInternetReachable === false;

  const [late, setLate] = useState(false);
  useEffect(() => {
    const why = setTimeout(() => setLate(true), LAUNCH.lineAfter * 1000);
    return () => clearTimeout(why);
  }, []);
  // Once it starts leaving it goes, whatever happens next.
  const [leaving, setLeaving] = useState(false);
  if (ready && !leaving) setLeaving(true);
  const asking = Boolean(waiting) && !leaving;
  const line = leaving || asking ? null : waitLine(late, offline);

  const faces = useMemo(() => ({ still: logoPicture(LOGO_POSES.still), closed: logoPicture(LOGO_POSES.closed) }), []);
  const face = eyesClosed || (late && offline) ? faces.closed : faces.still;

  const shown = useSharedValue(1);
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
  useEffect(() => {
    if (!leaving) return;
    const end = (finished?: boolean) => {
      "worklet";
      if (finished) scheduleOnRN(finish);
    };
    // The app is in view from the fade's first frame.
    markRevealed();
    shown.set(withTiming(0, { duration: LAUNCH.exit * 1000 }, end));
  }, [leaving, shown, finish]);

  // The native image goes once this first frame is laid out (it looks the same).
  const shownOnce = useRef(false);
  const onLayout = () => {
    if (shownOnce.current) return;
    shownOnce.current = true;
    requestAnimationFrame(() => {
      markFirstFrame();
      onShown();
    });
  };

  const raise = height * (0.5 - LAUNCH.waitingAgent);
  const overlay = useAnimatedStyle(() => ({ opacity: shown.value }));
  const mark = useAnimatedStyle(() => ({ transform: [{ translateY: -raise * up.value }] }));
  const lineStyle = useAnimatedStyle(() => ({ opacity: lineIn.value }));
  const panelStyle = useAnimatedStyle(() => ({ opacity: up.value }));
  const lineText = line ? t(`mobile.splash.${line}`) : "";

  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }, overlay]}
      pointerEvents={leaving ? "none" : "auto"}
      onLayout={onLayout}
      // One element for screen readers, except while it waits on the person: then its buttons are reachable.
      accessible={!asking}
      accessibilityLabel={lineText ? `agentes.chat. ${lineText}` : "agentes.chat"}
      accessibilityLiveRegion="polite"
    >
      <Animated.View
        style={[styles.mark, { left: width / 2 - BOX / 2, top: height / 2 - BOX / 2 }, mark]}
        pointerEvents="none"
      >
        <Canvas style={styles.agent}>
          <Picture picture={face} />
        </Canvas>
        <Animated.View style={[styles.line, lineStyle]}>
          <Text variant="callout" tone="muted" style={styles.center}>
            {lineText}
          </Text>
        </Animated.View>
      </Animated.View>
      {waiting ? (
        <Animated.View
          style={[styles.panel, { paddingBottom: insets.bottom + 24 }, panelStyle]}
          pointerEvents={asking ? "auto" : "none"}
        >
          <View>{waiting}</View>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  mark: { position: "absolute", width: BOX, height: BOX },
  agent: { width: BOX, height: BOX },
  // Under the body (the canvas has room around it), centered on the agent.
  line: { position: "absolute", top: PAD + LOGO + 18, left: BOX / 2 - 160, width: 320, alignItems: "center" },
  center: { textAlign: "center" },
  panel: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 24 },
});
