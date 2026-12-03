import { WORK_RING, workRingColors, workRingReach, workRingSize, workRingStops } from "@agenteschat/ui/agent/orbit";
import {
  Canvas,
  createPicture,
  PaintStyle,
  Picture,
  type SkCanvas,
  Skia,
  type SkPaint,
  type SkPicture,
  type SkRRect,
  TileMode,
} from "@shopify/react-native-skia";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  type FrameInfo,
  type SharedValue,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
} from "react-native-reanimated";
import { useReducedMotion, useTheme } from "@/ui/theme";
import { livingStill, useLivePaused } from "./live";

/**
 * The ring's steps a second. Its light moves under a point a step at this rate on a face's size, so the display's own
 * rate (up to 120 a second) drew nearly the same thing again and again, each time on the UI thread.
 */
const ORBIT_FPS = 30;
const ORBIT_STEP_MS = 1000 / ORBIT_FPS;
/** A late frame moves the light on by this much at most: a hitch (or a return from the background) never jumps it. */
const MAX_STEP_MS = 100;

/** What the ring is drawn with, made once on the JS thread. */
interface Ring {
  /** The ring's outline: the face's tile grown by the gap and half the width, its corners grown with it. */
  rrect: SkRRect;
  /** The track, always drawn. */
  track: SkPaint;
  /** The light's sweep, as Skia's colours and positions. */
  colors: number[][];
  positions: number[];
  width: number;
  /** The canvas's centre. */
  c: number;
}

/**
 * The ring at `ms`, drawn into `canvas`: the track, then the light as a sweep turned round the centre (a turn every
 * `lap` seconds from where this face's starts), stroked along the same outline. `still` draws the track alone.
 */
function drawRing(canvas: SkCanvas, r: Ring, phase: number, still: boolean, ms: number) {
  "worklet";
  canvas.drawRRect(r.rrect, r.track);
  if (still) return;
  const turn = ((ms / 1000 + phase) / WORK_RING.lap) % 1;
  const m = Skia.Matrix();
  m.translate(r.c, r.c);
  m.rotate(turn * 2 * Math.PI);
  m.translate(-r.c, -r.c);
  const light = Skia.Paint();
  light.setAntiAlias(true);
  light.setStyle(PaintStyle.Stroke);
  light.setStrokeWidth(r.width);
  light.setShader(
    Skia.Shader.MakeSweepGradient(
      r.c,
      r.c,
      r.colors.map((c) => Float32Array.from(c)),
      r.positions,
      TileMode.Clamp,
      m,
    ),
  );
  canvas.drawRRect(r.rrect, light);
}

/**
 * The ring's time in ms on the UI thread, in steps of `ORBIT_FPS`, that runs only while `moving`: a still ring has no
 * frame callback at all. While living things hold still (`livingStill`: a list moving, a screen sliding in, the app in
 * the background) it stays where it is, read on the UI thread itself, and carries on from there, never jumping.
 */
function useOrbitClock(moving: boolean): SharedValue<number> {
  const clock = useSharedValue(0);
  const exact = useSharedValue(0);
  const tick = useCallback(
    (frame: FrameInfo) => {
      "worklet";
      if (livingStill.value) return;
      exact.value += Math.min(frame.timeSincePreviousFrame ?? 0, MAX_STEP_MS);
      const next = Math.floor(exact.value / ORBIT_STEP_MS) * ORBIT_STEP_MS;
      // Written only when it moves: every write draws the ring again.
      if (next > clock.value) clock.value = next;
    },
    [clock, exact],
  );
  const frames = useFrameCallback(tick, false);
  useEffect(() => {
    frames.setActive(moving);
  }, [frames, moving]);
  return clock;
}

/**
 * An agent at work (the web's `OrbitGlyph`): its face with one ring around it that follows the tile's outline, a gap
 * away so it never blends into the face, and a light with a fading trail running round it, in its own colours. The
 * track stays drawn, so the sign reads at a glance and with Reduce Motion (stronger then, the light gone). Drawn by Skia
 * on the UI thread from a clock that runs only while it moves: still on a screen or a part of one that isn't showing
 * (`LivePause`), held while a list moves. Each face starts at its own point of the turn. The ring takes no room.
 */
/**
 * An agent at work (the web's `OrbitGlyph`): its face with one ring around it that follows the tile's outline, a gap
 * away so it never blends into the face, and a light with a fading trail running round it, in its own colours. The
 * track stays drawn, so the sign reads at a glance and with Reduce Motion (stronger then, the light gone). Drawn by Skia
 * on the UI thread from a clock that runs only while it moves: still on a screen or a part of one that isn't showing
 * (`LivePause`), held while a list moves. Each face starts at its own point of the turn. The ring takes no room: it
 * reaches past the face. `rings`: the side it is drawn for, the face's own unless it must stay inside something round
 * that clips it (`ringsWithin`). `on` false: the face stands in the same frame with no ring drawn and no clock running,
 * so a face whose ring comes and goes (the conversation's pill) keeps its parent and is never made anew; the light
 * carries on where it was.
 */
export function OrbitFace({
  color,
  size,
  rings = size,
  on = true,
  children,
}: {
  color: string;
  size: number;
  rings?: number | undefined;
  on?: boolean | undefined;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const paused = useLivePaused();
  const dark = useTheme().scheme === "dark";
  const [phase] = useState(() => Math.random() * WORK_RING.lap);
  const clock = useOrbitClock(on && !reduced && !paused);
  const { gap, width } = workRingSize(rings);
  const reach = gap + width;
  const box = rings + reach * 2;
  const ring = useMemo((): Ring => {
    const tones = workRingColors(color, dark);
    const stops = workRingStops(tones);
    const out = gap + width / 2;
    const side = rings + out * 2;
    const track = Skia.Paint();
    track.setAntiAlias(true);
    track.setStyle(PaintStyle.Stroke);
    track.setStrokeWidth(width);
    track.setColor(Skia.Color(tones.track));
    track.setAlphaf(reduced ? WORK_RING.stillTrack : WORK_RING.track);
    return {
      rrect: Skia.RRectXY(Skia.XYWHRect(reach - out, reach - out, side, side), side * 0.3, side * 0.3),
      track,
      colors: stops.map((s) => {
        const c = Skia.Color(s.color);
        return [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0, (c[3] ?? 1) * s.alpha];
      }),
      positions: stops.map((s) => s.at),
      width,
      c: box / 2,
    };
  }, [color, dark, rings, gap, width, reach, box, reduced]);
  const bounds = useMemo(() => Skia.XYWHRect(0, 0, box, box), [box]);
  // Nothing at all, for a step whose recording failed: nothing on the UI thread may throw.
  const [blank] = useState<SkPicture>(() => createPicture(() => undefined, { width: 1, height: 1 }));
  const picture = useDerivedValue(() => {
    const ms = clock.value;
    try {
      return createPicture((canvas) => drawRing(canvas, ring, phase, reduced, ms), bounds);
    } catch {
      return blank;
    }
  });
  // The ring keeps its place among the children whether it is drawn or not, so the face's never changes.
  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden={on}
      importantForAccessibility={on ? "no-hide-descendants" : "auto"}
    >
      {children}
      {on ? (
        <Canvas
          pointerEvents="none"
          style={[styles.ring, { width: box, height: box, left: (size - box) / 2, top: (size - box) / 2 }]}
        >
          <Picture picture={picture} />
        </Canvas>
      ) : null}
    </View>
  );
}

/**
 * The largest side to draw the ring for (`OrbitFace`'s `rings`) that keeps it within `radius` of the face's centre
 * (`workRingReach`): a face inside something round that clips (the conversation's pill, its circle when closed) wears
 * it a little closer rather than cut at the curve.
 */
export function ringsWithin(radius: number): number {
  let side = Math.floor(radius * 2);
  while (side > 1 && workRingReach(side) > radius) side -= 1;
  return side;
}

const styles = StyleSheet.create({
  ring: { position: "absolute" },
});
