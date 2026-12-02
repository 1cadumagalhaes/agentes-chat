import { AgentsScreen } from "@/features/agents/AgentsScreen";
import { SectionRoot } from "@/features/dock/SectionBar";
import { useTabRootShown } from "@/features/launch/tab-root";

/** Agentes. Drawn once shown or once the app has launched (`useTabRootShown`). */
export default function AgentsTab() {
  const shown = useTabRootShown();
  return shown ? (
    <SectionRoot section="agents">
      <AgentsScreen />
    </SectionRoot>
  ) : null;
}
