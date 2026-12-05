import { useLocalSearchParams } from "expo-router";
import { ExtensionAgentsScreen } from "@/features/extensions/ExtensionsSettings";
import { isSafeId } from "@/features/shared/logic";
import { LandOn } from "@/ui/navigation";

/**
 * The agents that use an extension's tools (`id`, ADR 0275 §7), pushed over Settings › Extensions; none: that list.
 * `agent`: the one an extension's screen asked about ("Give access"), on the list at the level that reads until Save.
 * `run`: an agent's work in place waiting on it (its key in memory, never its words), which goes on once it goes.
 */
export default function SettingsExtensionAgentsRoute() {
  const { id, agent, run } = useLocalSearchParams<{ id?: string; agent?: string; run?: string }>();
  if (!isSafeId(id)) return <LandOn href="/settings/extensions" />;
  return (
    <ExtensionAgentsScreen
      key={id}
      extensionId={id}
      suggest={isSafeId(agent) ? agent : undefined}
      run={isSafeId(run) ? run : undefined}
    />
  );
}
