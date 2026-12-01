import { memo, useLayoutEffect, useMemo, useState } from "react";
import { DOCK_HERE } from "@/features/dock/here";
import { DockCounts } from "@/features/dock/SectionBar";
import { useUnreadConversations, useWaitingCount } from "@/features/shared/queries";
import { ACCESSORY, SystemTabBar } from "@/features/tabs/SystemTabBar";
import { ALONG_OVER_TOOLBAR, ALONG_STRIP } from "@/features/work-along/logic";
import { AlongOverToolbar, AlongStrip, useHasWorkAlong } from "@/features/work-along/WorkAlong";
import { TabFoot } from "@/ui/LargeTitleScreen";
import { useWide } from "@/ui/TwoPane";

/**
 * What the bar shows besides its tabs: each badge's count (Conversas' unread conversations, what waits on you in
 * Caixa), and whether a work line goes along. Threads with something new count on their row in You › Work.
 */
interface BarState {
  chats: number;
  waiting: number;
  along: boolean;
}

const QUIET_BAR: BarState = { chats: 0, waiting: 0, along: false };

/**
 * Reads what the bar shows, in a leaf of its own that draws nothing. The lists behind it (conversations, runs) refresh
 * at every message and step: each refresh redraws this leaf alone, and the layout (and the system bar it configures)
 * only when a count or the line itself changes. Handed over before the frame is shown, so a badge never comes in a
 * frame late.
 */
const BarSources = memo(function BarSources({ onChange }: { onChange: (bar: BarState) => void }) {
  const chats = useUnreadConversations();
  const waiting = useWaitingCount();
  // Long work and what waits on you go with you across the tabs, the phone's Agora (iOS 26: the bar's accessory, the
  // system's glass; Android and older iOS: a strip over the bar, on the tab roots). "Esperando você" only where
  // something really waits on me (the home's strip and Atividade read the same list). The layout only knows whether
  // there is a line: the line reads its own words and clock, so its ticks never redraw the tab bar.
  const along = useHasWorkAlong();
  useLayoutEffect(() => onChange({ chats, waiting, along }), [onChange, chats, waiting, along]);
  return null;
});

/**
 * Conversas (the home), Drive (the workspace's files), Agentes, Caixa (`activity`: the inbox, ADR 0218) and Buscar,
 * the same five in a team's and a personal workspace (ADR 0159), each a stack with a native header, held by the
 * system's tabs (UITabBarController on iOS, Material's navigation bar on Android). Threads and missions have no tab
 * since the Drive took theirs (ADR 0035, addendum of 2026-11-29): their list is pushed from You › Work, whose row
 * carries the count of those with something new. A tab change is the system's own: no animation and no haptic of
 * ours.
 *
 * - The system's tab bar on Android, on iOS before 26 and on a wide window (an iPad, an unfolded iPhone Duo): the
 *   system's symbols on iOS and Google's on Android (Agentes: our agent), badges for unread conversations
 *   (Conversas) and what waits on you (Caixa).
 * - On the iPhone where the system has Liquid Glass the tab bar is hidden and each root has the system's bottom
 *   toolbar instead (`SectionBar`): a button for the section in view whose menu lists the others (with those counts)
 *   and Conectores, and the system's search field.
 *
 * The work line goes along: the tab bar's accessory on iOS 26, a strip over the bar elsewhere, a capsule over the
 * toolbar on the iPhone.
 */
export default function TabsLayout() {
  const wide = useWide();
  const docked = DOCK_HERE && !wide;
  const [bar, setBar] = useState(QUIET_BAR);
  const { along } = bar;
  const foot = useMemo(
    () =>
      !along
        ? null
        : docked
          ? { node: <AlongOverToolbar />, height: ALONG_OVER_TOOLBAR }
          : ACCESSORY
            ? null
            : { node: <AlongStrip />, height: ALONG_STRIP },
    [along, docked],
  );
  const counts = useMemo(() => ({ chats: bar.chats, waiting: bar.waiting }), [bar.chats, bar.waiting]);
  return (
    <DockCounts.Provider value={counts}>
      <TabFoot.Provider value={foot}>
        <BarSources onChange={setBar} />
        <SystemTabBar chats={bar.chats} waiting={bar.waiting} along={along && !docked} hidden={docked} />
      </TabFoot.Provider>
    </DockCounts.Provider>
  );
}
