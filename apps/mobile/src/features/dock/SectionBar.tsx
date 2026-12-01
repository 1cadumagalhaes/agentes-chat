import { type ImageSource, useImage } from "expo-image";
import { Stack, useFocusEffect } from "expo-router";
import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, StyleSheet, View } from "react-native";
import type { SearchBarCommands } from "react-native-screens";
import { PERF_BENCH } from "@/lib/perf-bench";
import { readValueSync, STORED, writeValue } from "@/lib/storage";
import type { SFSymbolName } from "@/ui/icons.sf";
import { router } from "@/ui/navigation";
import { useWide } from "@/ui/TwoPane";
import { tabGlyphSvg } from "@/ui/tabGlyphs";
import { rasterize } from "@/ui/tabIcons";
import { useTheme } from "@/ui/theme";
import { CONNECTORS_SHEET } from "../connectors/nav";
import { stage } from "../preview/stage";
import { type SearchWords, useSearchModel } from "../search/model";
import { SearchBody } from "../search/SearchBody";
import { DOCK_HERE } from "./here";
import { DOCK_HREF, DOCK_LABEL, DOCK_SECTIONS, type DockPlace, type DockSection, sectionOf } from "./logic";

/** What the bar shows besides the sections: unread conversations and what waits on you (its menu says them). */
export const DockCounts = createContext<{ chats: number; waiting: number }>({ chats: 0, waiting: 0 });

/** Where the tabs it moves between stand: the app's, or a measuring build's preview under `/preview`. */
export const DockBase = createContext("");

/** Each section's symbol, outline: the ones the system's own tab bar drew here. Agentes is ours (`agentGlyph`). */
const SF: Record<Exclude<DockSection, "agents">, SFSymbolName> = {
  chats: "bubble.left.and.bubble.right",
  drive: "folder",
  activity: "tray",
};

/** Our agent, the one glyph the system has no drawing of, as an image the bar tints (drawn at the screen's scale). */
function useAgentGlyph() {
  const source = useMemo(() => {
    try {
      return rasterize(tabGlyphSvg("agents", false, "#000000", false), AGENT_GLYPH_PT);
    } catch {
      return null;
    }
  }, []);
  return useImage((source ?? { uri: "" }) as ImageSource);
}

/** The agent's glyph beside the system's symbols in the bar and its menu (they draw at about this size). */
const AGENT_GLYPH_PT = 24;

/**
 * The bar at the foot of a tab root on the iPhone where the system has Liquid Glass (`DOCK_HERE`, compact width): the
 * system's own bottom toolbar (expo-router's `Stack.Toolbar`), with a button for the section in view whose menu lists
 * the sections (the one in view checked, the counts under their names) and Conectores, and the system's search field
 * beside it (`Stack.SearchBar` in the toolbar's slot). The search answers in place: while it is on, its results cover
 * the root (`SearchBody`), and leaving it gives the root back. Elsewhere (a wide window, Android, iOS before 26) the
 * system's tab bar holds the tabs and this draws nothing.
 */
export function SectionBar({ section }: { section: DockPlace }) {
  const wide = useWide();
  if (!DOCK_HERE || wide) return null;
  return <Bar section={section} />;
}

function Bar({ section }: { section: DockPlace }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const counts = useContext(DockCounts);
  const base = useContext(DockBase);
  const agent = useAgentGlyph();

  // The section the button shows: this root's; on the search's own page, the last one in view.
  const shown: DockSection = section === "search" ? sectionOf(readValueSync(STORED.dockSection)) : section;
  useFocusEffect(
    useCallback(() => {
      if (section !== "search") void writeValue(STORED.dockSection, section === "chats" ? null : section);
    }, [section]),
  );

  // The words are the system field's: it says what is typed, and is told when the search rewrites them (a chip
  // taken out of them, a recent search picked).
  const bar = useRef<SearchBarCommands>(null);
  const typed = useRef("");
  const [q, setQ] = useState("");
  const [searching, setSearching] = useState(false);
  const words = useMemo<SearchWords>(
    () => ({
      q,
      searching,
      setSearching,
      setQ: (next) => {
        setQ(next);
        if (next !== typed.current) {
          typed.current = next;
          bar.current?.setText(next);
        }
      },
      focus: () => bar.current?.focus(),
      blur: () => bar.current?.blur(),
    }),
    [q, searching],
  );
  const model = useSearchModel(words);
  // A measuring build's preview types and leaves the search with nobody at the screen.
  useFocusEffect(
    useCallback(() => {
      if (!PERF_BENCH) return;
      stage.search = {
        focus: () => bar.current?.focus(),
        type: (text: string) => {
          typed.current = text;
          bar.current?.setText(text);
          model.change(text);
        },
        cancel: () => {
          bar.current?.cancelSearch();
          model.cancel();
        },
      };
    }, [model]),
  );

  const go = (to: DockSection) => {
    if (to === section) return;
    const href = DOCK_HREF[to] === "/" ? base || "/" : `${base}${DOCK_HREF[to]}`;
    router.navigate(href as never);
  };
  const subtitle = (to: DockSection) =>
    to === "chats" && counts.chats > 0
      ? t("mobile.chats.unreadLabel", { count: counts.chats })
      : to === "activity" && counts.waiting > 0
        ? t("mobile.mission.waitingYou", { count: counts.waiting })
        : undefined;
  const glyph = (of: DockSection) => (of === "agents" ? { image: agent } : { icon: SF[of] });

  return (
    <>
      <Stack.SearchBar
        ref={bar}
        placeholder={t("mobile.tabs.search")}
        hideWhenScrolling={false}
        obscureBackground={false}
        autoCapitalize="none"
        onFocus={() => setSearching(true)}
        onChangeText={(e) => {
          typed.current = e.nativeEvent.text;
          model.change(e.nativeEvent.text);
        }}
        onSearchButtonPress={() => model.remember()}
        onCancelButtonPress={() => model.cancel()}
      />
      <Stack.Toolbar placement="bottom">
        <Stack.Toolbar.Menu
          {...glyph(shown)}
          {...(shown === "agents" ? { iconRenderingMode: "template" as const, tintColor: colors.ink } : {})}
          accessibilityLabel={t(DOCK_LABEL[shown])}
        >
          {DOCK_SECTIONS.map((to) => {
            const sub = subtitle(to);
            return (
              <Stack.Toolbar.MenuAction
                key={to}
                {...glyph(to)}
                {...(to === "agents" ? { iconRenderingMode: "template" as const } : {})}
                isOn={to === shown}
                {...(sub ? { subtitle: sub } : {})}
                onPress={() => go(to)}
              >
                {t(DOCK_LABEL[to])}
              </Stack.Toolbar.MenuAction>
            );
          })}
          <Stack.Toolbar.Menu inline>
            <Stack.Toolbar.MenuAction icon="powerplug" onPress={() => router.push(CONNECTORS_SHEET as never)}>
              {t("mobile.connectors.title")}
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.SearchBarSlot />
      </Stack.Toolbar>
      {model.active && section !== "search" ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }]}>
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.results}
          >
            <SearchBody model={model} />
          </ScrollView>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  results: { paddingBottom: 24 },
});
