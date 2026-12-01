import { Redirect, useGlobalSearchParams } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { useEffect, useMemo, useRef, useState } from "react";
import { Text as RNText, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Dock, type DockRemote } from "@/features/dock/Dock";
import { Dock208 } from "@/features/dock/Dock208";
import { dockRoom } from "@/features/dock/logic";
import { DockBase, DockCounts } from "@/features/dock/SectionBar";
import { stage } from "@/features/preview/stage";
import { searchField } from "@/features/search/field";
import { SystemTabBar } from "@/features/tabs/SystemTabBar";
import { logPerf, PERF_BENCH } from "@/lib/perf-bench";
import { TabFoot } from "@/ui/LargeTitleScreen";
import { router } from "@/ui/navigation";
import { useTheme } from "@/ui/theme";

const TABS = ["(chats)", "drive", "agents", "activity", "search"] as const;

/** The system's bar, to compare ours with: the tabs as the app's own bar has them. */
const SYSTEM = [
  { name: "(chats)", label: "Conversas", sf: "bubble.left.and.bubble.right", on: "bubble.left.and.bubble.right.fill" },
  { name: "drive", label: "Drive", sf: "folder", on: "folder.fill" },
  { name: "agents", label: "Agentes", sf: "person.2", on: "person.2.fill" },
  { name: "activity", label: "Caixa", sf: "tray", on: "tray.fill" },
  { name: "search", label: "Buscar", sf: "magnifyingglass", on: "magnifyingglass" },
] as const;

/** The counts the toolbar's menu says, in the preview. */
const TOOLBAR_COUNTS = { chats: 3, waiting: 2 };

/** One moment of a scripted walk: what is done to the bar, and how long it is left to rest before the next. */
interface Step {
  name: string;
  ms: number;
  run?: (bar: DockRemote | null, stir: () => void) => void;
}

/** A slow change, looked at in frames: `count` moments `every` ms apart. */
const frames = (prefix: string, count: number, every: number): Step[] =>
  Array.from({ length: count }, (_, i) => ({ name: `f-${prefix}-${String(i + 1).padStart(2, "0")}`, ms: every }));

/**
 * The walks, by the link's `tour`. Each step is said in the device log once done (`[perf] previewStep "<name>"`): the
 * script that takes the pictures waits for it, lets the screen settle and takes one. Steps named `f-…` are frames of
 * a slowed change, taken at once.
 */
const TOURS: Record<string, { slow?: number; steps: Step[] }> = {
  // Every resting state of the bar, over each kind of screen.
  bar: {
    steps: [
      { name: "closed", ms: 3200 },
      { name: "open", ms: 3200, run: (bar) => bar?.press() },
      { name: "closed-once", ms: 2800, run: (bar) => bar?.dismiss() },
      // Opened again while React draws the bar once more mid-way (a count changing), as happens in the app.
      {
        name: "open-stirred",
        ms: 3200,
        run: (bar, stir) => {
          bar?.press();
          for (const ms of [60, 140, 220, 320]) setTimeout(stir, ms);
        },
      },
      { name: "hold-drive", ms: 2800, run: (bar) => bar?.hold(1) },
      { name: "hold-connectors", ms: 2800, run: (bar) => bar?.hold(4) },
      {
        name: "closed-again",
        ms: 2800,
        run: (bar) => {
          bar?.hold(null);
          bar?.dismiss();
        },
      },
      { name: "drive", ms: 3600, run: (bar) => bar?.pick("drive") },
      { name: "drive-open", ms: 3200, run: (bar) => bar?.press() },
      { name: "activity", ms: 3600, run: (bar) => bar?.pick("activity") },
      { name: "activity-open", ms: 3200, run: (bar) => bar?.press() },
      { name: "agents", ms: 3600, run: (bar) => bar?.pick("agents") },
      { name: "agents-end", ms: 3200, run: () => undefined },
      { name: "chats", ms: 3600, run: (bar) => bar?.pick("chats") },
      { name: "chats-end", ms: 3200, run: () => stage.scroll?.current?.scrollToEnd({ animated: false }) },
      { name: "search-focus", ms: 4200, run: () => searchField.focus() },
      { name: "search-typed", ms: 3200, run: () => searchField.type("relatório de vendas") },
      { name: "search-left", ms: 3600, run: (bar) => bar?.press() },
      { name: "done", ms: 0 },
    ],
  },
  // The bar as build 208 had it (`v=208`): at rest and open.
  lab: {
    steps: [
      { name: "closed", ms: 3200 },
      { name: "open", ms: 3600, run: (bar) => bar?.press() },
      { name: "closed-again", ms: 3000, run: (bar) => bar?.dismiss() },
      // Opened again while React draws the bar once more mid-way (a count changing), as happens in the app.
      {
        name: "open-stirred",
        ms: 3600,
        run: (bar, stir) => {
          bar?.press();
          for (const ms of [60, 140, 220, 320]) setTimeout(stir, ms);
        },
      },
      { name: "done", ms: 0 },
    ],
  },
  // The system's own tab bar (`v=sys`, `v=sys27`): at rest, on another tab, at a list's end, and in its search.
  system: {
    steps: [
      { name: "tabs", ms: 3200 },
      { name: "tabs-drive", ms: 3200, run: () => router.navigate("/preview/drive" as never) },
      { name: "tabs-chats", ms: 3200, run: () => router.navigate("/preview" as never) },
      { name: "tabs-end", ms: 3200, run: () => stage.scroll?.current?.scrollToEnd({ animated: true }) },
      { name: "search", ms: 5000, run: () => router.navigate("/preview/search" as never) },
      { name: "done", ms: 0 },
    ],
  },
  // The bar on the system's toolbar (`v=toolbar`): each section, then the search typed in and left.
  toolbar: {
    steps: [
      { name: "tb-chats", ms: 3600 },
      { name: "tb-drive", ms: 3600, run: () => router.navigate("/preview/drive" as never) },
      { name: "tb-agents", ms: 3600, run: () => router.navigate("/preview/agents" as never) },
      { name: "tb-end", ms: 3200, run: () => undefined },
      { name: "tb-chats-again", ms: 3600, run: () => router.navigate("/preview" as never) },
      { name: "tb-search", ms: 4200, run: () => stage.search?.focus() },
      { name: "tb-typed", ms: 4200, run: () => stage.search?.type("relatório de vendas") },
      { name: "tb-left", ms: 3600, run: () => stage.search?.cancel() },
      { name: "tb-chats-end", ms: 3600, run: () => stage.scroll?.current?.scrollToEnd({ animated: false }) },
      { name: "done", ms: 0 },
    ],
  },
  // The strip opening and closing, ten times slower, in frames.
  morph: {
    slow: 10,
    steps: [
      { name: "closed", ms: 2500 },
      { name: "f-open-00", ms: 500, run: (bar) => bar?.press() },
      ...frames("open", 9, 600),
      { name: "open", ms: 2500 },
      { name: "f-close-00", ms: 500, run: (bar) => bar?.dismiss() },
      ...frames("close", 9, 600),
      { name: "done", ms: 0 },
    ],
  },
};

/** The link's choices, kept from the first screen: moving between the preview's tabs drops them from the route. */
let asked: { tour: string; v: string } | null = null;

/**
 * Measuring builds only (the iOS Simulator build of CI: `PERF_BENCH`): tabs that stand for the app's, with the real
 * bar at their foot, opened with nobody at the screen (`-perfOpen agenteschat://preview?tour=bar`) and walked by a
 * script, so the bar is looked at on a real system before a build reaches anyone. `v=208` shows the bar as build 208
 * had it, to compare. A store build has none of this: the route leaves for the app's start.
 */
export default function PreviewTabs() {
  return PERF_BENCH ? <Preview /> : <Redirect href="/" />;
}

function Preview() {
  const { colors } = useTheme();
  const safe = useSafeAreaInsets();
  const params = useGlobalSearchParams<{ tour?: string; v?: string }>();
  if (!asked && (params.tour || params.v)) {
    asked = { tour: params.tour ?? "bar", v: params.v ?? "" };
    stage.v = asked.v;
  }
  const tour = TOURS[asked?.tour ?? "bar"] ?? TOURS.bar;
  const old = asked?.v === "208";
  const remote = useRef<DockRemote>(null);
  const [step, setStep] = useState("start");
  const [laid, setLaid] = useState("");
  const foot = useMemo(() => ({ node: null, height: dockRoom(safe.bottom, false), own: true }), [safe.bottom]);
  const content = useMemo(() => ({ backgroundColor: colors.bg }), [colors.bg]);
  const [stirred, setStirred] = useState(0);
  const counts = useMemo(() => ({ chats: 3 + stirred, activity: 2 }), [stirred]);

  useEffect(() => {
    if (!tour) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let at = 1800;
    for (const next of tour.steps) {
      timers.push(
        setTimeout(() => {
          next.run?.(remote.current, () => setStirred((n) => n + 1));
          setStep(next.name);
          logPerf("previewStep", next.name);
        }, at),
      );
      at += next.ms;
    }
    const look = setInterval(
      () => setLaid((remote.current?.frames() ?? []).map((n) => Math.round(n * 10) / 10).join(" ")),
      300,
    );
    return () => {
      for (const timer of timers) clearTimeout(timer);
      clearInterval(look);
    };
  }, [tour]);

  // The bar on the system's bottom toolbar at each root's foot, the system's tabs holding them with their bar hidden.
  if (asked?.v === "toolbar")
    return (
      <DockCounts.Provider value={TOOLBAR_COUNTS}>
        <DockBase.Provider value="/preview">
          <NativeTabs hidden backgroundColor={colors.bg}>
            {TABS.map((name) => (
              <NativeTabs.Trigger key={name} name={name} contentStyle={content} />
            ))}
          </NativeTabs>
          <View pointerEvents="none" style={[styles.note, { top: safe.top + 2 }]}>
            <RNText allowFontScaling={false} style={styles.words}>
              toolbar · {step}
            </RNText>
          </View>
        </DockBase.Provider>
      </DockCounts.Provider>
    );
  // The app's own system tab bar (Material's navigation bar on Android), with counts of its own.
  if (asked?.v === "app")
    return (
      <>
        <SystemTabBar chats={3} waiting={2} along={false} />
        <View pointerEvents="none" style={[styles.note, { top: safe.top + 2 }]}>
          <RNText allowFontScaling={false} style={styles.words}>
            app · {step}
          </RNText>
        </View>
      </>
    );
  const system = asked?.v === "sys" || asked?.v === "sys27";
  if (system)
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
                    // The system's search tab as iOS 27 has it: its own field, on as the tab is chosen.
                    ...(asked?.v === "sys27"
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
        <View pointerEvents="none" style={[styles.note, { top: safe.top + 2 }]}>
          <RNText allowFontScaling={false} style={styles.words}>
            {asked?.v} · {step}
          </RNText>
        </View>
      </>
    );
  return (
    <TabFoot.Provider value={foot}>
      <NativeTabs hidden backgroundColor={colors.bg}>
        {TABS.map((name) => (
          <NativeTabs.Trigger key={name} name={name} contentStyle={content} />
        ))}
      </NativeTabs>
      {old ? (
        <Dock208 counts={counts} along={false} remote={remote} />
      ) : (
        <Dock counts={counts} along={false} base="/preview" remote={remote} slow={tour?.slow ?? 1} />
      )}
      <View pointerEvents="none" style={[styles.note, { top: safe.top + 2 }]}>
        <RNText allowFontScaling={false} style={styles.words}>
          {old ? "208" : "new"} · {step} · {laid}
        </RNText>
      </View>
    </TabFoot.Provider>
  );
}

const styles = StyleSheet.create({
  note: { position: "absolute", left: 60, right: 60, alignItems: "center" },
  words: { fontSize: 9, color: "#000000", backgroundColor: "#ffe14d", paddingHorizontal: 4 },
});
