import { Redirect, useGlobalSearchParams } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Text as RNText, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Dock, type DockRemote } from "@/features/dock/Dock";
import { Dock208 } from "@/features/dock/Dock208";
import { dockRoom } from "@/features/dock/logic";
import { stage } from "@/features/preview/stage";
import { searchField } from "@/features/search/field";
import { logPerf, PERF_BENCH } from "@/lib/perf-bench";
import { TabFoot } from "@/ui/LargeTitleScreen";
import { useTheme } from "@/ui/theme";

const TABS = ["(chats)", "drive", "agents", "activity", "search"] as const;

/** One moment of a scripted walk: what is done to the bar, and how long it is left to rest before the next. */
interface Step {
  name: string;
  ms: number;
  run?: (bar: DockRemote) => void;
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
      { name: "open", ms: 3200, run: (bar) => bar.press() },
      { name: "hold-drive", ms: 2800, run: (bar) => bar.hold(1) },
      { name: "hold-connectors", ms: 2800, run: (bar) => bar.hold(4) },
      {
        name: "closed-again",
        ms: 2800,
        run: (bar) => {
          bar.hold(null);
          bar.dismiss();
        },
      },
      { name: "drive", ms: 3600, run: (bar) => bar.pick("drive") },
      { name: "drive-open", ms: 3200, run: (bar) => bar.press() },
      { name: "activity", ms: 3600, run: (bar) => bar.pick("activity") },
      { name: "activity-open", ms: 3200, run: (bar) => bar.press() },
      { name: "agents", ms: 3600, run: (bar) => bar.pick("agents") },
      { name: "agents-end", ms: 3200, run: () => undefined },
      { name: "chats", ms: 3600, run: (bar) => bar.pick("chats") },
      { name: "chats-end", ms: 3200, run: () => stage.scroll?.current?.scrollToEnd({ animated: false }) },
      { name: "search-focus", ms: 4200, run: () => searchField.focus() },
      { name: "search-typed", ms: 3200, run: () => searchField.type("relatório de vendas") },
      { name: "search-left", ms: 3600, run: (bar) => bar.press() },
      { name: "done", ms: 0 },
    ],
  },
  // The strip opening and closing, ten times slower, in frames.
  morph: {
    slow: 10,
    steps: [
      { name: "closed", ms: 2500 },
      { name: "f-open-00", ms: 500, run: (bar) => bar.press() },
      ...frames("open", 9, 600),
      { name: "open", ms: 2500 },
      { name: "f-close-00", ms: 500, run: (bar) => bar.dismiss() },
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
  if (!asked && (params.tour || params.v)) asked = { tour: params.tour ?? "bar", v: params.v ?? "" };
  const tour = TOURS[asked?.tour ?? "bar"] ?? TOURS.bar;
  const old = asked?.v === "208";
  const remote = useRef<DockRemote>(null);
  const [step, setStep] = useState("start");
  const [laid, setLaid] = useState("");
  const foot = useMemo(() => ({ node: null, height: dockRoom(Platform.OS, safe.bottom, false) }), [safe.bottom]);
  const content = useMemo(() => ({ backgroundColor: colors.bg }), [colors.bg]);
  const counts = useMemo(() => ({ chats: 3, activity: 2 }), []);

  useEffect(() => {
    if (!tour) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let at = 1800;
    for (const next of tour.steps) {
      timers.push(
        setTimeout(() => {
          if (remote.current) next.run?.(remote.current);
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
