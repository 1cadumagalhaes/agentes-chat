import { capsMiddle } from "@/ui/type-scale";

/** A line of text's size and height (points). */
export interface LineMetrics {
  fontSize: number;
  lineHeight: number;
}

/** The system fonts' capitals as a share of their size (SF Pro 0.705, Roboto 0.711). */
const CAPS = 0.705;

/**
 * The routine's tile at the top of the message it answers (`RoutineHead`), spanning its two lines as the eye reads
 * them: its top on the capitals of the routine's name, its bottom on the baseline of "Routine" under it. Each line
 * centres its capitals (`capsMiddle`), so both ends come from the lines' own metrics and grow with the text size.
 * `top`: from the name line's top, to the half point; `size`: the tile's side.
 */
export function routineTileFit(name: LineMetrics, kind: LineMetrics): { top: number; size: number } {
  const top = Math.round((capsMiddle(name.lineHeight) - (CAPS * name.fontSize) / 2) * 2) / 2;
  const bottom = name.lineHeight + capsMiddle(kind.lineHeight) + (CAPS * kind.fontSize) / 2;
  return { top, size: Math.round(bottom - top) };
}

/** A reminder's message (`meta.reminder`): the routine it comes from, which Routines opens, and whom it is for. */
export interface ReminderOf {
  routineId: string | null;
  /** `meta.reminderFor`: the person it reminds (a user id). */
  forUserId: string | null;
}

export function reminderOf(meta: Record<string, unknown> | undefined): ReminderOf {
  const text = (v: unknown) => (typeof v === "string" && v ? v : null);
  const routine = meta?.routine as { id?: unknown } | undefined;
  return { routineId: text(routine?.id) ?? text(meta?.routineId), forUserId: text(meta?.reminderFor) };
}

/**
 * A reminder's words under its head (`RoutineHead`): without the mentions the server opens them with ("@ana …"),
 * since the head says whom it is for. Words that are nothing but mentions stay as they are.
 */
export const reminderWords = (body: string) => body.replace(/^(?:@[\w.-]+\s+)+/, "") || body;

/** The person a reminder's words open with ("@ana"), named that way where the workspace no longer lists them. */
export const leadingMention = (body: string) => body.match(/^@[\w.-]+/)?.[0] ?? null;
