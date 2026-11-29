import type { Pose } from "@agenteschat/ui/agent/engine";

/**
 * The launch splash: pure pieces the screen and the tests share. No React Native imports. Times in seconds.
 *
 * The app's own agent (the icon's) stands still in the middle, exactly where the native launch image draws it, until
 * the app is ready; then the splash fades out over the app, already drawn under it.
 */
export const LAUNCH = {
  /** How long it waits before one line says why it is still here. */
  lineAfter: 2.5,
  /** Leaving: a short fade over the app. */
  exit: 0.2,
  /** Waiting on something the person can act on (a server that doesn't answer): the agent's height, as a share. */
  waitingAgent: 0.3,
} as const;

/** The native launch image (assets/images/splash-icon.png, 512 px with the body at 56–456) is 120 pt wide. */
export const NATIVE_IMAGE = 120;
/** So the agent's body there is this wide, centered on the screen: the splash starts exactly on it. */
export const LOGO = (NATIVE_IMAGE * 400) / 512;
/** The agent in the logo (the same as the app icon). */
export const LOGO_LOOK = { color: "sky", eyes: "round" } as const;

/** Its two faces: as the launch image draws it, and eyes closed while nothing is happening. */
export const LOGO_POSES: Record<"still" | "closed", Pose> = {
  still: {},
  closed: { expression: "closed" },
};

/** Whether one line says why it waits: only once it's late, then why (no network, or just slow). */
export function waitLine(late: boolean, offline: boolean): "offline" | "slow" | null {
  if (!late) return null;
  return offline ? "offline" : "slow";
}
