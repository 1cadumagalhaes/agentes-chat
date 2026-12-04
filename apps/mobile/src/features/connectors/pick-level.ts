import { LEVELS, type Level } from "@agenteschat/client/lib/access-levels";
import type { TFunction } from "i18next";
import type { IconName } from "@/ui";
import { pickOne } from "../shared/PickerSheet";

/** Each level's mark in the picker: nothing, reading, writing. */
const LEVEL_ICON: Record<Level, IconName> = { none: "eyeoff", read: "eye", write: "pen" };

/**
 * An agent's level on a service, a mailbox or an extension, in the app's picker: the levels in the web's words (all
 * three, or those `levels` offers: an extension's tables may allow only reading), each with its mark, the one in use
 * checked. Resolves with the level, or null when cancelled.
 */
export async function pickLevel(
  t: TFunction,
  title: string,
  current: string | null,
  levels: readonly Level[] = LEVELS,
): Promise<Level | null> {
  const key = await pickOne({
    title,
    value: current,
    options: levels.map((l) => ({
      key: l,
      label: t(`access.level.${l}`),
      leading: { kind: "icon" as const, name: LEVEL_ICON[l] },
    })),
  });
  return levels.find((l) => l === key) ?? null;
}
