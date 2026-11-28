import { makeMutable } from "react-native-reanimated";
import { readValueSync, STORED, writeValueSync } from "@/lib/storage";
import { BRAND_LOOK, type LaunchLook, lookFrom } from "./logic";

/**
 * Where the launch's dive lands: the right hand's face on Conversas (`LaunchSeat`), in window points (its tile's left,
 * top and side; a side of 0 is no face). Read on the UI thread as the agent glides down to it.
 */
export const seatX = makeMutable(0);
export const seatY = makeMutable(0);
export const seatSide = makeMutable(0);
/** The face itself: hidden while the agent flying in lands on it (that agent is it), then shown. */
export const seatShown = makeMutable(1);

let measure: (() => void) | null = null;

/** The face on Conversas says how to measure it while it is there (null: it is gone, nothing to land on). */
export function holdSeat(measureIt: (() => void) | null): void {
  measure = measureIt;
  if (!measureIt) seatSide.set(0);
}

/**
 * Measures the face again as the splash leaves (the home may have moved under it since it laid out): whether there is
 * one to land on. Its place arrives a frame later, before the agent starts down.
 */
export function measureSeat(): boolean {
  if (!measure) return false;
  try {
    measure();
  } catch {
    // The last place it reported still stands.
  }
  return true;
}

/** The agent the launch flies with: the right hand Conversas showed last on this phone, or the app's own. */
export function launchLook(): LaunchLook {
  try {
    return lookFrom(readValueSync(STORED.launchLook));
  } catch {
    return BRAND_LOOK;
  }
}

/** Keeps the right hand's look for the next launch (written only when it changed). */
export function rememberLaunchLook(look: LaunchLook): void {
  const value = JSON.stringify(look);
  try {
    if (readValueSync(STORED.launchLook) !== value) writeValueSync(STORED.launchLook, value);
  } catch {
    // Not kept: the next launch flies with the app's own agent.
  }
}
