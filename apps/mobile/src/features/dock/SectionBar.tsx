import { type ImageSource, useImage } from "expo-image";
import { Stack, useFocusEffect } from "expo-router";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SearchBarCommands } from "react-native-screens";
import { PERF_BENCH } from "@/lib/perf-bench";
import { readValueSync, STORED, writeValue } from "@/lib/storage";
import type { SFSymbolName } from "@/ui/icons.sf";
import { router } from "@/ui/navigation";
import { SearchSlot, type SearchSlotBar } from "@/ui/searchSlot";
import { tabGlyphSvg } from "@/ui/tabGlyphs";
import { rasterize } from "@/ui/tabIcons";
import { useTheme } from "@/ui/theme";
import { CONNECTORS_SHEET } from "../connectors/nav";
import { stage } from "../preview/stage";
import { type SearchWords, useSearchModel, useSearchPull } from "../search/model";
import { SearchBody } from "../search/SearchBody";
import { useLatest } from "../shared/parts";
import { useDocked } from "./here";
import { DOCK_HREF, DOCK_LABEL, DOCK_SECTIONS, type DockPlace, type DockSection, sectionOf } from "./logic";

/** What the bar shows besides the sections: unread conversations and what waits on you (its menu says them). */
export const DockCounts = createContext<{ chats: number; waiting: number }>({ chats: 0, waiting: 0 });

/** Where the tabs it moves between stand: the app's, or a measuring build's preview under `/preview`. */
export const DockBase = createContext("");

/**
 * Each section's symbol, outline, as the system's tab bar draws it. Conversas is the app's chat bubble: the bar draws
 * its symbols at one size, and the two bubbles came out 31 points wide in the 48-point circle, against 24 for the
 * others. Agentes is ours (`agentGlyph`).
 */
const SF: Record<Exclude<DockSection, "agents">, SFSymbolName> = {
  chats: "bubble.left",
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
 * A tab root, and on the iPhone where the system has Liquid Glass (`useDocked`, compact width) the system's own bottom
 * toolbar at its foot (expo-router's `Stack.Toolbar`): a button for the section in view whose menu lists the sections
 * (the one in view checked, the counts under their names) and Conectores, and the system's search field beside it
 * (`Stack.SearchBar` in the toolbar's slot). The search answers in the root's own list (`SearchSlot`): while it is on,
 * the root's content gives way to the search's (`SearchBody`) under the folded title, and leaving it gives the root
 * back. Elsewhere (a wide window, Android, iOS before 26) the system's tab bar holds the tabs and the root is as it is.
 * The toolbar comes after the root's screen: the list stays the screen's first view (the large title folds with it).
 */
export function SectionRoot({ section, children }: { section: DockPlace; children: ReactNode }) {
  return useDocked() ? <Docked section={section}>{children}</Docked> : children;
}

function Docked({ section, children }: { section: DockPlace; children: ReactNode }) {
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
  // The bar's close ends the search as the X beside the field does: the field's words cleared, its cancel reported,
  // the keyboard down (`cancelSearch` deactivates the system's search), and the search over at once rather than when
  // the field's events arrive.
  const end = useLatest(() => {
    bar.current?.cancelSearch();
    model.cancel();
  });
  // A measuring build's preview types and leaves the search with nobody at the screen: it leaves by the bar's close.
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
        cancel: end,
      };
    }, [model, end]),
  );

  const go = (to: DockSection) => {
    if (to === section) return;
    // Another section: the search left here is over.
    if (model.active) model.cancel();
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

  // The field's handlers keep one identity: expo-router registers the search bar's options anew whenever one changes.
  const onFocus = useCallback(() => setSearching(true), []);
  // Closed by the system with nothing typed (iOS 27's close can skip the cancel the field reports): the search is over.
  // With words it stays: the keyboard went down, the results stay in view.
  const onBlur = useLatest(() => {
    if (!model.hasWords) model.cancel();
  });
  const onChangeText = useLatest((e: { nativeEvent: { text: string } }) => {
    typed.current = e.nativeEvent.text;
    model.change(e.nativeEvent.text);
  });
  const onSearchButtonPress = useLatest(() => model.remember());
  const onCancelButtonPress = useLatest(() => model.cancel());
  // The search's own page always shows it; a root, while it is on.
  const body = useMemo(() => <SearchBody model={model} />, [model]);
  // While it is in view a pull asks for its results again, in place of the root's (the list keeps its refresh control).
  const pull = useSearchPull(model);
  // While the search is on, the top bar is the search's (`LargeTitleScreen`): the tab's own name as its title and one
  // close at its leading side, where iOS puts a mode's close, none of the root's items. Kept as long as the search is
  // on, so the bar is set once as it comes and once as it goes, never while typing.
  const searchTitle = t("mobile.tabs.search");
  const closeLabel = t("mobile.common.close");
  const searchBar = useMemo<SearchSlotBar | null>(
    () =>
      model.active ? { title: searchTitle, close: { icon: "x", sf: "xmark", label: closeLabel, onPress: end } } : null,
    [model.active, searchTitle, closeLabel, end],
  );
  const slot = useMemo(
    () => ({ active: model.active || section === "search", body, bar: searchBar, pull }),
    [model.active, section, body, searchBar, pull],
  );
  return (
    <SearchSlot.Provider value={slot}>
      {children}
      <Stack.SearchBar
        ref={bar}
        placeholder={t("mobile.tabs.search")}
        // The toolbar's slot holds the field where the placement is integrated (UIKit's searchBarPlacementBarButtonItem).
        placement="integrated"
        // The top bar stays while the field is active (UISearchController hides it by default): it carries the
        // search's title and its close.
        hideNavigationBar={false}
        hideWhenScrolling={false}
        obscureBackground={false}
        autoCapitalize="none"
        onFocus={onFocus}
        onBlur={onBlur}
        onChangeText={onChangeText}
        onSearchButtonPress={onSearchButtonPress}
        onCancelButtonPress={onCancelButtonPress}
      />
      <Stack.Toolbar placement="bottom">
        <Stack.Toolbar.Menu
          // Its own glass beside the field's.
          separateBackground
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
    </SearchSlot.Provider>
  );
}
