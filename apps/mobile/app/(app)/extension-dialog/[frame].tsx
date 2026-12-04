import { useLocalSearchParams } from "expo-router";
import { ExtensionDialogScreen } from "@/features/extensions/ExtensionScreens";

/**
 * A dialog an extension's page opened (ADR 0275 §8): the system's sheet, fitted to it (presentation set in `_layout`),
 * its frame (`frame`) in the page's session (`?s=`). A frame that is gone leaves at once.
 */
export default function ExtensionDialogRoute() {
  const { frame, s } = useLocalSearchParams<{ frame?: string; s?: string }>();
  return <ExtensionDialogScreen key={`${s ?? ""}:${frame ?? ""}`} sessionId={s ?? ""} frameId={frame ?? ""} />;
}
