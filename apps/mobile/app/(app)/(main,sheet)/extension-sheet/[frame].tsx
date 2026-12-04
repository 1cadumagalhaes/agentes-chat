import { useLocalSearchParams } from "expo-router";
import { ExtensionSheetScreen } from "@/features/extensions/ExtensionScreens";

/**
 * A sheet an extension's page opened (ADR 0275 §8): a screen pushed over the page, its frame (`frame`) in the page's
 * session (`?s=`). A frame that is gone (the app opened again here) leaves at once.
 */
export default function ExtensionSheetRoute() {
  const { frame, s } = useLocalSearchParams<{ frame?: string; s?: string }>();
  return <ExtensionSheetScreen key={`${s ?? ""}:${frame ?? ""}`} sessionId={s ?? ""} frameId={frame ?? ""} />;
}
