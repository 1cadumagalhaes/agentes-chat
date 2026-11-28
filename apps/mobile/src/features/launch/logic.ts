import type { Pose } from "@agenteschat/ui/agent/engine";

/**
 * The launch splash's dive: pure pieces the screen and the tests share. No React Native imports. Times in seconds,
 * sizes in points.
 *
 * The person flies into the team's sky behind the workspace's own agent (the right hand, with its look), pixel clouds
 * coming at the camera. Once the app is ready, a last cloud closes over the screen and opens on the app, and the agent
 * glides down to its face on Conversas ("Mensagem para…"), or, with no face to land on, flies on through the cloud.
 */
export const LAUNCH = {
  /** How long it waits before one line says why it is still here. */
  lineAfter: 2.5,
  /** Leaving with reduced motion (or with no shader): a short fade. */
  reducedExit: 0.25,
  /** The sky's pixels coming in over the native image's flat color, in the dither's order. */
  skyIn: 0.18,
  /** The agent flying up into view from under the screen (the native image has no agent: it doesn't know which). */
  enter: 0.45,
  /** The shortest it shows before it may leave: the agent has arrived. */
  min: 0.35,
  /** Waiting on something the person can act on (a server that doesn't answer): the agent's height, as a share. */
  waitingAgent: 0.3,
} as const;

/**
 * The native launch image: only the sky's color (light, dark), no agent, so the dive's first frame starts on it
 * whoever the workspace's agent is. app.config.ts repeats these (a test keeps them in step).
 */
export const NATIVE_SKY = { light: "#5a9dff", dark: "#174496" } as const;

/** The agent's box while it flies: the face's framed layout at this side, so it lands on the face's own body. */
export const FLYER = 132;

/** How the agent looks: its color, eyes and accessory, as Conversas last showed its right hand. */
export interface LaunchLook {
  color: string;
  eyes: string;
  accessory?: string;
}

/** The app's own agent (the icon's): before any workspace's right hand was seen on this phone. */
export const BRAND_LOOK: LaunchLook = { color: "sky", eyes: "round" };

/** A remembered look (JSON), or the brand's when there is none or it can't be read. */
export function lookFrom(raw: string | null | undefined): LaunchLook {
  if (!raw) return BRAND_LOOK;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    if (typeof o.color !== "string" || typeof o.eyes !== "string") return BRAND_LOOK;
    return {
      color: o.color,
      eyes: o.eyes,
      ...(typeof o.accessory === "string" && o.accessory !== "none" ? { accessory: o.accessory } : {}),
    };
  } catch {
    return BRAND_LOOK;
  }
}

/** The agent's faces in the dive: looking ahead into the sky, smiling as it lands, eyes closed while nothing happens. */
export const FLYER_POSES: Record<"ahead" | "happy" | "closed", Pose> = {
  ahead: { turn: [0, -0.2] },
  happy: { turn: [0, 0], expression: "happy" },
  closed: { turn: [0, 0.1], expression: "closed" },
};

/** Whether one line says why it waits: only once it's late, then why (no network, or just slow). */
export function waitLine(late: boolean, offline: boolean): "offline" | "slow" | null {
  if (!late) return null;
  return offline ? "offline" : "slow";
}

const clamp01 = (x: number) => {
  "worklet";
  return x < 0 ? 0 : x > 1 ? 1 : x;
};
/** Fast start, long settle. */
const outCubic = (x: number) => {
  "worklet";
  return 1 - (1 - clamp01(x)) ** 3;
};
/** Starts and arrives gently: movement on screen. */
const inOutCubic = (x: number) => {
  "worklet";
  const k = clamp01(x);
  return k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
};

/** How far the agent has come up into view `t` seconds after the splash's first frame (0 → 1). */
export function enterOf(t: number): number {
  "worklet";
  return outCubic(t / LAUNCH.enter);
}

/** Where the agent flies (its center) at `t`: a little below the middle, swaying and bobbing as it goes. */
export function flightAt(t: number, width: number, height: number): { x: number; y: number } {
  "worklet";
  return { x: width / 2 + Math.sin(t * 1.3) * 7, y: height * 0.6 + Math.sin(t * 2.1) * 5 };
}

// ── The clouds ──

const hash = (a: number, b: number) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** How many clouds fly at once (the shader's `cl[9]`). */
export const CLOUD_COUNT = 9;
/** Each cloud's place across the view (in units of its spread) and where in its trip it starts: every launch alike. */
export const CLOUDS: readonly { x: number; y: number; phase: number }[] = Array.from(
  { length: CLOUD_COUNT },
  (_, i) => ({ x: (hash(i, 1) - 0.5) * 2.4, y: (hash(i, 2) - 0.55) * 2.2, phase: (i + 0.5) / CLOUD_COUNT }),
);
/** How fast they come at the camera: depth a second (from the horizon to past the camera in about 1.8 s). */
export const CLOUD_SPEED = 0.55;
/** The nearest a cloud comes (its depth as it passes the camera) before it starts again far away. */
const NEAR = 0.08;

/**
 * The clouds at `t` as the shader's `cl` (x, y, cell, alpha for each, farthest first so the nearer cover them): a
 * cloud's place and its pixels grow as it nears (1 / depth), it shows in as it leaves the horizon and is gone as it
 * passes the camera. The view's center is a little above the middle, ahead of the agent.
 */
export function cloudsAt(t: number, width: number, height: number): number[] {
  "worklet";
  const spread = width * 0.24;
  const list: number[][] = [];
  for (let i = 0; i < CLOUDS.length; i++) {
    const c = CLOUDS[i] as { x: number; y: number; phase: number };
    let z = (c.phase - t * CLOUD_SPEED) % 1;
    if (z < 0) z += 1;
    z = NEAR + z * (1 - NEAR);
    const scale = 1 / z;
    const alpha = Math.min(1, clamp01((1 - z) / 0.25) * clamp01((z - NEAR) / NEAR + 0.2));
    list.push([
      width / 2 + c.x * spread * scale,
      height * 0.42 + c.y * spread * scale,
      width * 0.0093 * scale,
      alpha,
      z,
    ]);
  }
  list.sort((a, b) => (b[4] ?? 0) - (a[4] ?? 0));
  const out: number[] = [];
  for (const c of list) out.push(c[0] ?? 0, c[1] ?? 0, c[2] ?? 1, c[3] ?? 0);
  return out;
}

/** The puffs a cloud is made of, on its own pixel grid: x, y, radius. The shader repeats them. */
export const PUFFS = [
  [0, 0, 3.2],
  [4.2, 0.6, 2.4],
  [-4, 0.8, 2.2],
  [1.6, -1.8, 2.4],
  [7.4, 1.4, 1.5],
  [-6.8, 1.5, 1.4],
] as const;

/** A cloud's pixel (gx, gy on its own grid): 0 none, 1 its body, 2 its underside (drawn every other pixel). */
export function cloudCell(gx: number, gy: number): 0 | 1 | 2 {
  for (const [px, py, r] of PUFFS) if ((gx - px) ** 2 + (gy - py) ** 2 <= r * r) return gy > 1 ? 2 : 1;
  return 0;
}

// ── Leaving: the last cloud, and the agent landing ──

/**
 * Leaving into the app (motion on), seconds from the moment it leaves: the last cloud closes over the screen from its
 * edges, then opens on the app from the middle; the agent glides to its face on Conversas and gives way to it there.
 * The app, already drawn under the splash, grows into place from a little smaller as the cloud opens.
 */
export const EXIT = {
  close: 0.16,
  openAt: 0.18,
  open: 0.44,
  landAt: 0.1,
  land: 0.48,
  fade: 0.07,
  appFrom: 0.97,
} as const;

/** From leaving until the app alone shows. */
export const EXIT_TOTAL = EXIT.openAt + EXIT.open;

/** How closed the last cloud is `e` seconds after leaving (0 → 1). */
export function exitClose(e: number): number {
  "worklet";
  return clamp01(e / EXIT.close);
}

/** How open it is on the app (0 → 1, fast at first). */
export function exitOpen(e: number): number {
  "worklet";
  return outCubic((e - EXIT.openAt) / EXIT.open);
}

/** How far the agent is on its way down to its face (0 → 1). */
export function landing(e: number): number {
  "worklet";
  return inOutCubic((e - EXIT.landAt) / EXIT.land);
}

/** The agent's own opacity as it lands: it gives way to the face over the last `EXIT.fade`. */
export function flyerFade(e: number): number {
  "worklet";
  const end = EXIT.landAt + EXIT.land;
  return 1 - clamp01((e - (end - EXIT.fade)) / EXIT.fade);
}

/**
 * What the last cloud shows at a cell `d` from the screen's middle (0 there, 1 at a corner) with its Bayer threshold
 * `b`, as the shader decides (./dive-shader.ts): "sky" (not closed there yet), "cloud", or "app" (opened on it).
 */
export function exitCell(d: number, b: number, close: number, open: number): "sky" | "cloud" | "app" {
  if (open > 0 && d < open * 1.25 - b * 0.25) return "app";
  if (open > 0 || d * 0.5 + 0.5 > 1 - close + b * 0.35) return "cloud";
  return "sky";
}
