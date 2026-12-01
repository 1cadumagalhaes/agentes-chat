import { AgentsScreen } from "@/features/agents/AgentsScreen";
import { SectionBar } from "@/features/dock/SectionBar";
import { useTabRootShown } from "@/features/launch/tab-root";

/** Agentes. Drawn once shown or once the app has launched (`useTabRootShown`). */
export default function AgentsTab() {
  const shown = useTabRootShown();
  return (
    <>
      {shown ? <AgentsScreen /> : null}
      <SectionBar section="agents" />
    </>
  );
}
