import { NativeTabs } from "expo-router/native-tabs";
import { memo, useLayoutEffect, useMemo, useState } from "react";
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Dock } from "@/features/dock/Dock";
import { dockRoom } from "@/features/dock/logic";
import { useUnreadConversations, useWaitingCount } from "@/features/shared/queries";
import { useHasWorkAlong } from "@/features/work-along/WorkAlong";
import { TabFoot } from "@/ui/LargeTitleScreen";
import { useTheme } from "@/ui/theme";

/** The tabs, the same in a team's and a personal workspace: the screens the bar at their foot moves between. */
const TABS = ["(chats)", "drive", "agents", "activity", "search"] as const;

/**
 * What the bar shows besides its button and field: each section's count (Conversas' unread conversations, what waits
 * on you in Caixa), and whether a work line goes along. Threads with something new count on their row in You › Work.
 */
interface BarState {
  chats: number;
  waiting: number;
  along: boolean;
}

const QUIET_BAR: BarState = { chats: 0, waiting: 0, along: false };

/**
 * Reads what the bar shows, in a leaf of its own that draws nothing. The lists behind it (conversations, runs) refresh
 * at every message and step: each refresh redraws this leaf alone, and the layout (and the tabs it configures) only
 * when a count or the line itself changes. Handed over before the frame is shown, so a count never comes in a frame
 * late.
 */
const BarSources = memo(function BarSources({ onChange }: { onChange: (bar: BarState) => void }) {
  const chats = useUnreadConversations();
  const waiting = useWaitingCount();
  // Long work and what waits on you go with you across the tabs, the phone's Agora: a capsule over the bar.
  // "Esperando você" only where something really waits on me (the home's strip and Atividade read the same list). The
  // layout only knows whether there is a line: the line reads its own words and clock, so its ticks never redraw the
  // tabs.
  const along = useHasWorkAlong();
  useLayoutEffect(() => onChange({ chats, waiting, along }), [onChange, chats, waiting, along]);
  return null;
});

/**
 * Conversas (the home), Drive (the workspace's files), Agentes, Caixa (`activity`: the inbox, ADR 0218) and Buscar,
 * the same five in a team's and a personal workspace (ADR 0159), held by the system's tabs (UITabBarController on
 * iOS, the system's on Android) with their bar hidden: each keeps its stack and its place as the system's tabs do. In
 * the bar's place stands ours (`Dock`): a round button for the section last chosen, whose hold lists the others, and
 * the search field. Counts for unread conversations (Conversas) and what waits on you (Caixa) go on the button for
 * the sections out of sight, and beside their names in its menu. Threads and missions have no tab since the Drive
 * took theirs (ADR 0035, addendum of 2026-11-29): their list is pushed from You › Work. A tab change is the system's
 * own: no animation and no haptic of ours.
 */
export default function TabsLayout() {
  const { colors } = useTheme();
  const safe = useSafeAreaInsets();
  const [bar, setBar] = useState(QUIET_BAR);
  const { along } = bar;
  // The room every tab root's list keeps at its end for the bar (and the line over it), so no row rests under it.
  const foot = useMemo(
    () => ({ node: null, height: dockRoom(Platform.OS, safe.bottom, along) }),
    [safe.bottom, along],
  );
  const counts = useMemo(() => ({ chats: bar.chats, activity: bar.waiting }), [bar.chats, bar.waiting]);
  const content = useMemo(() => ({ backgroundColor: colors.bg }), [colors.bg]);
  return (
    <TabFoot.Provider value={foot}>
      <BarSources onChange={setBar} />
      <NativeTabs hidden backgroundColor={colors.bg}>
        {TABS.map((name) => (
          <NativeTabs.Trigger key={name} name={name} contentStyle={content} />
        ))}
      </NativeTabs>
      <Dock counts={counts} along={along} />
    </TabFoot.Provider>
  );
}
