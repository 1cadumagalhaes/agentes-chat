import { type CSSProperties, type HTMLAttributes, type ReactNode, useEffect, useRef, useState } from "react";
import { WORK_RING, workRingColors, workRingStops } from "../agent/orbit-rings";
import { cx } from "../cx";
import { onScreenNow } from "../device";
import type { AgentAppearance } from "./AgentLook";

/** The light's sweep as a `conic-gradient`'s stops, each colour at its opacity. */
function sweep(dark: boolean, color: AgentAppearance["color"] | undefined): string {
  return workRingStops(workRingColors(color, dark))
    .map((s) => `color-mix(in srgb, ${s.color} ${Math.round(s.alpha * 100)}%, transparent) ${s.at * 360}deg`)
    .join(", ");
}

/**
 * An agent at work: its glyph with one ring around it that follows the tile's own outline, a gap away so it never
 * blends into the face, and a light running round it with a fading trail, in the agent's own colours. The track stays
 * drawn, so a face at work reads as one from across the screen and with reduced motion too; only the light moves (a
 * turning gradient under a ring-shaped mask, a transform on the compositor), paused off screen. Each glyph starts at
 * its own point of the turn, so faces side by side never move in step.
 */
export function OrbitGlyph({
  appearance,
  children,
  className,
  style,
  ...rest
}: HTMLAttributes<HTMLSpanElement> & {
  /** The agent's look: its colour paints the ring. */
  appearance?: AgentAppearance;
  /** The glyph (an agent's `Avatar`). */
  children: ReactNode;
}) {
  const host = useRef<HTMLSpanElement>(null);
  // Where in its turn the light starts, once per glyph.
  const [phase] = useState(() => Math.random() * WORK_RING.lap);
  useEffect(() => {
    const el = host.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => {
      const on = onScreenNow(entries);
      if (on !== undefined) el.dataset.paused = on ? "" : "true";
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const color = appearance?.color;
  return (
    <span
      ref={host}
      className={cx("ac-orbit", className)}
      style={
        {
          "--orbit-track-l": workRingColors(color).track,
          "--orbit-track-d": workRingColors(color, true).track,
          "--orbit-sweep-l": sweep(false, color),
          "--orbit-sweep-d": sweep(true, color),
          "--orbit-lap": `${WORK_RING.lap}s`,
          "--orbit-phase": `${-phase}s`,
          ...style,
        } as CSSProperties
      }
      {...rest}
    >
      {children}
      <span className="ac-orbit__ring" aria-hidden="true">
        <span className="ac-orbit__light" />
      </span>
    </span>
  );
}
