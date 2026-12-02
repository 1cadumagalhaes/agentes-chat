import { type ImageSource, useImage } from "expo-image";
import { Stack, useFocusEffect } from "expo-router";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SearchBarCommands } from "react-native-screens";
import { PERF_BENCH } from "@/lib/perf-bench";
import type { SFSymbolName } from "@/ui/icons.sf";
import { SearchSlot } from "@/ui/searchSlot";
import { tabGlyphSvg } from "@/ui/tabGlyphs";
import { rasterize } from "@/ui/tabIcons";
import { stage } from "../preview/stage";
import { type SearchWords, useSearchModel } from "../search/model";
import { SearchBody } from "../search/SearchBody";
import { useLatest } from "../shared/parts";
import { useDocked } from "./here";
import { DOCK_LABEL, type DockPlace, MENU_SECTIONS, type MenuSection, PLACES_SYMBOL, type SheetSection } from "./logic";
import { openSectionSheet, useDockedRoot } from "./SectionSheet";

/** What the bar says besides the places: what waits on you (under Caixa's name in its menu, and with its button). */
export const DockCounts = createContext<{ waiting: number }>({ waiting: 0 });

/** Where the tabs and their sheets stand: the app's, or a measuring build's preview under `/preview`. */
export const DockBase = createContext("");

/**
 * Each menu row's symbol, outline, as the system's tab bar draws it. Agentes is ours (`agentGlyph`).
 */
const SF: Record<Exclude<MenuSection, "agents">, SFSymbolName> = {
  drive: "folder",
  activity: "tray",
};

/** Our agent, the one glyph the system has no drawing of, as an image the menu tints (drawn at the screen's scale). */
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

/** The agent's glyph beside the system's symbols in the menu (they draw at about this size). */
const AGENT_GLYPH_PT = 24;

/**
 * A tab root, and on the iPhone where the system has Liquid Glass (`useDocked`, compact width) the system's own bottom
 * toolbar at its foot (expo-router's `Stack.Toolbar`): a button for the places whose menu lists the sections (what
 * waits on you under Caixa's name) and Conectores, each opening in a sheet over Conversas, and the system's search
 * field beside it (`Stack.SearchBar` in the toolbar's slot). The search answers in the root's own list (`SearchSlot`):
 * while it is on, the root's content gives way to the search's (`SearchBody`) under the folded title, and leaving it
 * gives the root back. Elsewhere (a wide window, Android, iOS before 26) the system's tab bar holds the tabs and the
 * root is as it is. The toolbar comes after the root's screen: the list stays the screen's first view (the large title
 * folds with it).
 */
export function SectionRoot({ section, children }: { section: DockPlace; children: ReactNode }) {
  return useDocked() ? <Docked section={section}>{children}</Docked> : children;
}

function Docked({ section, children }: { section: DockPlace; children: ReactNode }) {
  const { t } = useTranslation();
  const counts = useContext(DockCounts);
  const base = useContext(DockBase);
  const agent = useAgentGlyph();
  // The sections' tabs are hidden here: one of their roots in focus lands on Conversas with its sheet up.
  useDockedRoot(section, base);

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

  // Each place opens in a sheet over Conversas; the search left on this root is over.
  const open = (to: SheetSection) => {
    if (model.active) model.cancel();
    openSectionSheet(to, base);
  };
  const waiting = counts.waiting > 0 ? t("mobile.mission.waitingYou", { count: counts.waiting }) : undefined;
  const glyph = (of: MenuSection) => (of === "agents" ? { image: agent } : { icon: SF[of] });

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
  const slot = useMemo(() => ({ active: model.active || section === "search", body }), [model.active, section, body]);
  return (
    <SearchSlot.Provider value={slot}>
      {children}
      <Stack.SearchBar
        ref={bar}
        placeholder={t("mobile.tabs.search")}
        // The toolbar's slot holds the field where the placement is integrated (UIKit's searchBarPlacementBarButtonItem).
        placement="integrated"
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
          // The places, not one of them: every section opens over Conversas.
          icon={PLACES_SYMBOL}
          // What waits on you is said with it: the bottom toolbar's menu has no badge (expo-router 58 builds its item
          // with none), and Caixa's row says it too.
          accessibilityLabel={waiting ? `${t("mobile.dock.goTo")}, ${waiting}` : t("mobile.dock.goTo")}
        >
          {MENU_SECTIONS.map((to) => (
            <Stack.Toolbar.MenuAction
              key={to}
              {...glyph(to)}
              {...(to === "agents" ? { iconRenderingMode: "template" as const } : {})}
              {...(to === "activity" && waiting ? { subtitle: waiting } : {})}
              onPress={() => open(to)}
            >
              {t(DOCK_LABEL[to])}
            </Stack.Toolbar.MenuAction>
          ))}
          <Stack.Toolbar.Menu inline>
            <Stack.Toolbar.MenuAction icon="powerplug" onPress={() => open("connectors")}>
              {t("mobile.connectors.title")}
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.SearchBarSlot />
      </Stack.Toolbar>
    </SearchSlot.Provider>
  );
}
