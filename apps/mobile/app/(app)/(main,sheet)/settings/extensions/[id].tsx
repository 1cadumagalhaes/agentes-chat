import { useLocalSearchParams } from "expo-router";
import { ExtensionAgentsScreen } from "@/features/extensions/ExtensionsSettings";
import { isSafeId } from "@/features/shared/logic";
import { LandOn } from "@/ui/navigation";

/** The agents that use an extension's tools (`id`, ADR 0275 §7), pushed over Settings › Extensions; none: that list. */
export default function SettingsExtensionAgentsRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  if (!isSafeId(id)) return <LandOn href="/settings/extensions" />;
  return <ExtensionAgentsScreen key={id} extensionId={id} />;
}
