import { ActivityScreen } from "@/features/activity/ActivityScreen";
import { SectionRoot } from "@/features/dock/SectionBar";
import { useTabRootShown } from "@/features/launch/tab-root";

/**
 * Atividade (deep link `agenteschat://activity`).
 * Drawn once shown or once the app has launched (`useTabRootShown`).
 */
export default function ActivityTab() {
  const shown = useTabRootShown();
  return shown ? (
    <SectionRoot section="activity">
      <ActivityScreen />
    </SectionRoot>
  ) : null;
}
