import { useGlobalSearchParams } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { useMemo } from "react";
import { Text as RNText, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DockBase, DockCounts } from "@/features/dock/SectionBar";
import { stage } from "@/features/preview/stage";
import { type TourStep, useTour } from "@/features/preview/tour";
import { SystemTabBar } from "@/features/tabs/SystemTabBar";
import { PERF_BENCH } from "@/lib/perf-bench";
import { PreviewOrg } from "@/providers/org";
import { LandOn, router } from "@/ui/navigation";
import { useTheme } from "@/ui/theme";

/** The system's bar as iOS draws a search tab, to compare with: the tabs with the system's symbols. */
const SYSTEM = [
  { name: "(chats)", label: "Conversas", sf: "bubble.left", on: "bubble.left.fill" },
  { name: "drive", label: "Drive", sf: "folder", on: "folder.fill" },
  { name: "agents", label: "Agentes", sf: "person.2", on: "person.2.fill" },
  { name: "activity", label: "Caixa", sf: "tray", on: "tray.fill" },
  { name: "search", label: "Buscar", sf: "magnifyingglass", on: "magnifyingglass" },
] as const;

/** The counts the toolbar's menu and the tab bar's badges say, in the preview. */
const COUNTS = { chats: 3, waiting: 2 };

/**
 * The walks, by the link's `tour`. Each step is said in the device log once done (`[perf] previewStep "<name>"`): the
 * script that takes the pictures waits for it, lets the screen settle and takes one.
 */
const TOURS: Record<string, TourStep[]> = {
  // The tab bar: at rest, on another tab, at a list's end, and in its search.
  system: [
    { name: "tabs", ms: 3200 },
    { name: "tabs-drive", ms: 3200, run: () => router.navigate("/preview/drive" as never) },
    { name: "tabs-chats", ms: 3200, run: () => router.navigate("/preview" as never) },
    { name: "tabs-end", ms: 3200, run: () => stage.scroll?.current?.scrollToEnd({ animated: true }) },
    { name: "search", ms: 5000, run: () => router.navigate("/preview/search" as never) },
    { name: "done", ms: 0 },
  ],
  // The system's bottom toolbar (`v=toolbar`): each section, then the search open (the top bar its own: its title and
  // its close), typed in and left by that close; then a list's end, the search open over it, and the list back at its
  // end once the search is left.
  toolbar: [
    { name: "tb-chats", ms: 3600 },
    { name: "tb-drive", ms: 3600, run: () => router.navigate("/preview/drive" as never) },
    { name: "tb-agents", ms: 3600, run: () => router.navigate("/preview/agents" as never) },
    { name: "tb-chats-again", ms: 3600, run: () => router.navigate("/preview" as never) },
    { name: "tb-search", ms: 4200, run: () => stage.search?.focus() },
    { name: "tb-typed", ms: 4200, run: () => stage.search?.type("relatório de vendas") },
    { name: "tb-left", ms: 3600, run: () => stage.search?.cancel() },
    { name: "tb-chats-end", ms: 3600, run: () => stage.scroll?.current?.scrollToEnd({ animated: false }) },
    { name: "tb-search-end", ms: 4200, run: () => stage.search?.focus() },
    { name: "tb-left-end", ms: 3600, run: () => stage.search?.cancel() },
    { name: "tb-search-page", ms: 4200, run: () => router.navigate("/preview/search" as never) },
    { name: "done", ms: 0 },
  ],
};

/** The link's choices, kept from the first screen: moving between the preview's tabs drops them from the route. */
let asked: { tour: string; v: string } | null = null;

/**
 * Measuring builds only (the Simulator and emulator builds of CI: `PERF_BENCH`): tabs that stand for the app's, opened
 * with nobody at the screen (`agenteschat://preview?tour=toolbar&v=toolbar`) and walked by a script, so the bars are
 * looked at on a real system before a build reaches anyone: `v=toolbar` the system's bottom toolbar of the iPhone
 * (`SectionBar`), `v=app` the app's own system tab bar, `v=sys` / `v=sys27` the system's tab bar with its search tab
 * as iOS 26 and iOS 27 draw it. A store build has none of this: the route leaves for the app's start.
 */
export default function PreviewTabs() {
  return PERF_BENCH ? <Preview /> : <LandOn href="/" />;
}

function Preview() {
  const { colors } = useTheme();
  const safe = useSafeAreaInsets();
  const params = useGlobalSearchParams<{ tour?: string; v?: string }>();
  if (!asked && (params.tour || params.v)) {
    asked = { tour: params.tour ?? "system", v: params.v ?? "app" };
    stage.v = asked.v;
  }
  const step = useTour(TOURS[asked?.tour ?? "system"] ?? TOURS.system ?? []);
  const content = useMemo(() => ({ backgroundColor: colors.bg }), [colors.bg]);
  const v = asked?.v ?? "app";
  const note = (
    <View pointerEvents="none" style={[styles.note, { top: safe.top + 2 }]}>
      <RNText allowFontScaling={false} style={styles.words}>
        {v} · {step}
      </RNText>
    </View>
  );

  // The system's bottom toolbar at each root's foot, the system's tabs holding them with their bar hidden.
  if (v === "toolbar")
    return (
      <PreviewOrg>
        <DockCounts.Provider value={COUNTS}>
          <DockBase.Provider value="/preview">
            <SystemTabBar chats={COUNTS.chats} waiting={COUNTS.waiting} along={false} hidden />
            {note}
          </DockBase.Provider>
        </DockCounts.Provider>
      </PreviewOrg>
    );
  // The system's tab bar with its search tab, as iOS 26 (`sys`) and iOS 27 (`sys27`) draw it.
  if (v === "sys" || v === "sys27")
    return (
      <>
        <NativeTabs
          tintColor={colors.ink}
          backgroundColor={colors.bg}
          labelVisibilityMode="labeled"
          minimizeBehavior="onScrollDown"
        >
          {SYSTEM.map((tab) => (
            <NativeTabs.Trigger
              key={tab.name}
              name={tab.name}
              contentStyle={content}
              {...(tab.name === "search"
                ? {
                    role: "search" as const,
                    ...(v === "sys27"
                      ? {
                          unstable_nativeProps: {
                            ios: { role: "search", automaticallyActivatesSearch: true },
                          } as never,
                        }
                      : {}),
                  }
                : {})}
            >
              <NativeTabs.Trigger.Icon sf={{ default: tab.sf, selected: tab.on }} />
              <NativeTabs.Trigger.Label>{tab.label}</NativeTabs.Trigger.Label>
              {tab.name === "activity" ? <NativeTabs.Trigger.Badge>2</NativeTabs.Trigger.Badge> : null}
            </NativeTabs.Trigger>
          ))}
        </NativeTabs>
        {note}
      </>
    );
  // The app's own system tab bar (Material's navigation bar on Android).
  return (
    <>
      <SystemTabBar chats={COUNTS.chats} waiting={COUNTS.waiting} along={false} />
      {note}
    </>
  );
}

const styles = StyleSheet.create({
  note: { position: "absolute", left: 60, right: 60, alignItems: "center" },
  words: { fontSize: 9, color: "#000000", backgroundColor: "#ffe14d", paddingHorizontal: 4 },
});
