import { NativeTabs } from "expo-router/native-tabs";
import { memo, useLayoutEffect, useMemo, useState } from "react";
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Dock } from "@/features/dock/Dock";
import { DOCK_HERE } from "@/features/dock/here";
import { dockRoom } from "@/features/dock/logic";
import { useUnreadConversations, useWaitingCount } from "@/features/shared/queries";
import { ACCESSORY, SystemTabBar, TABS } from "@/features/tabs/SystemTabBar";
import { ALONG_STRIP } from "@/features/work-along/logic";
import { AlongStrip, useHasWorkAlong } from "@/features/work-along/WorkAlong";
import { TabFoot } from "@/ui/LargeTitleScreen";
import { useTheme } from "@/ui/theme";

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
 * Conversas (the home), Drive (the workspace's files), Agentes, Caixa (`activity`: the inbox, ADR 0218) and Buscar in
 * the system tab bar (UITabBarController on iOS, Liquid Glass on iOS 26; Material bottom navigation on Android), the
 * same five in a team's and a personal workspace (ADR 0159). The system's symbols on iOS (Agentes: our agent) and
 * Google's on Android (Agentes: ours), outline, filled when selected, as template images the bar tints. Badges for
 * unread conversations (Conversas: channels and DMs) and what waits on you (Caixa). Threads and missions have no tab
 * since the Drive took theirs (ADR 0035, addendum of 2026-11-29): their list is pushed from You › Work, whose row
 * carries the count of those with something new. Every tab holds a stack with a native header. A tab change is the
 * system's own: no animation and no haptic of ours (the system tab bars give none).
 */
export default function TabsLayout() {
  return DOCK_HERE ? <DockTabs /> : <SystemTabs />;
}

function SystemTabs() {
  const [bar, setBar] = useState(QUIET_BAR);
  const { along } = bar;
  const foot = useMemo(() => (along && !ACCESSORY ? { node: <AlongStrip />, height: ALONG_STRIP } : null), [along]);
  return (
    <TabFoot.Provider value={foot}>
      <BarSources onChange={setBar} />
      <SystemTabBar chats={bar.chats} waiting={bar.waiting} along={along} />
    </TabFoot.Provider>
  );
}

/**
 * Where the system has Liquid Glass (`DOCK_HERE`): the same five tabs held by the system's tabs with their bar
 * hidden, each keeping its stack and its place as ever, and in the bar's place ours (`Dock`): a round button for the
 * section last chosen, which opens into a strip of the sections, and the search's field beside it. Counts for unread
 * conversations (Conversas) and what waits on you (Caixa) go on the button for the sections out of sight, and on
 * their glyphs in the strip. The work line stands in a capsule over the bar. A tab change is still the system's own.
 */
function DockTabs() {
  const { colors } = useTheme();
  const safe = useSafeAreaInsets();
  const [bar, setBar] = useState(QUIET_BAR);
  const { along } = bar;
  // The room every tab root's list keeps at its end for the bar (and the line over it), so no row rests under it.
  const foot = useMemo(() => ({ node: null, height: dockRoom(safe.bottom, along), own: true }), [safe.bottom, along]);
  const sections = useMemo(() => ({ chats: bar.chats, activity: bar.waiting }), [bar.chats, bar.waiting]);
  const content = useMemo(() => ({ backgroundColor: colors.bg }), [colors.bg]);
  return (
    <TabFoot.Provider value={foot}>
      <BarSources onChange={setBar} />
      <NativeTabs hidden backgroundColor={colors.bg}>
        {TABS.map((tab) => (
          <NativeTabs.Trigger key={tab.name} name={tab.name} contentStyle={content} />
        ))}
      </NativeTabs>
      <Dock counts={sections} along={along} />
    </TabFoot.Provider>
  );
}
