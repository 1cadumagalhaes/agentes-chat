import {
  dedupe,
  formatSearch,
  parseSearch,
  rememberSearch,
  type SearchChip,
  type SearchOp,
  type SearchSort,
  searchChipKey,
  searchSortFor,
  searchWords,
  typingOperator,
} from "@agenteschat/client/lib/search-filters";
import { useQueryClient } from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BackHandler, Keyboard, Platform, StyleSheet, type TextInputInstance, View } from "react-native";
import Animated, { LinearTransition } from "react-native-reanimated";
import { STORED } from "@/lib/storage";
import { LargeTitleScreen, SCREEN_X, SearchField, SectionHeader, useReducedMotion } from "@/ui";
import { ConversationRowView } from "../chats/ConversationRowView";
import { kindOf } from "../chats/logic";
import { DOCK_HERE } from "../dock/here";
import { useOrgId, usePullRefresh } from "../shared/hooks";
import { useConversations } from "../shared/queries";
import { searchField, useSearchField } from "./field";
import { useRecentSearches, useSearchDirectory } from "./hooks";
import { searchQueryRoot, typeSearch } from "./logic";
import { FilterChips, FilteredResults, FilterWords, OperatorPicker, RecentSearches } from "./SearchFilters";
import { SearchResults } from "./SearchResults";

/** Conversations the empty search lists ("Recentes"). */
const RECENT = 6;

/** The search's words, whether it is on, and its field. */
interface Words {
  q: string;
  setQ: (q: string) => void;
  searching: boolean;
  setSearching: (on: boolean) => void;
  field: RefObject<TextInputInstance | null>;
}

/** The screen's own field, under its large title: the words and the focus are the screen's. */
function useOwnWords(): Words {
  const [q, setQ] = useState("");
  const [searching, setSearching] = useState(false);
  const field = useRef<TextInputInstance>(null);
  return { q, setQ, searching, setSearching, field };
}

/** The bar's field asked for the focus or to let go of it, as the screen asks its own. */
const BAR_FIELD = {
  current: { focus: searchField.focus, blur: searchField.blur },
} as unknown as RefObject<TextInputInstance | null>;

/** The field in the bar at the tabs' foot (`features/dock`): the words and the focus are its own (`searchField`). */
function useBarWords(): Words {
  const { q, focused } = useSearchField();
  return { q, setQ: searchField.setText, searching: focused, setSearching: searchField.setFocused, field: BAR_FIELD };
}

/** Where the bar stands in the system tab bar's place the field is the bar's; elsewhere the screen draws its own. */
const useWords = DOCK_HERE ? useBarWords : useOwnWords;

/**
 * Buscar, its own tab (on iOS 26 the round button apart in the tab bar,
 * like Music's): the large title with the search field under it; when the field takes the focus the title folds
 * away and the field rises into the navigation with "Cancelar", as the system's search bar does. The tab opens with
 * the keyboard down (the field takes the focus when the person taps it), so the recent searches and conversations
 * under it are in sight. Empty: the recent searches first, then the filters in words (De, Em, Com arquivo, Data:
 * each starts its operator, ADR 0123), then the recent conversations. With words: the results in place, grouped with
 * their counts. Typed operators become chips under the field, with a picker while one is typed; with chips it finds
 * messages only, by channel, with a sort. A pull asks for the conversations and the results again. Recent searches
 * are kept per workspace on this phone.
 *
 * Where the bar at the tabs' foot stands in the system tab bar's place (`DOCK_HERE`) the field is the bar's, under
 * the thumb: a tap there opens this screen with the keyboard up, and what is typed there is read here.
 */
export function SearchScreen() {
  const { t } = useTranslation();
  const focused = useIsFocused();
  const reduced = useReducedMotion();
  const list = useConversations();
  const qc = useQueryClient();
  const { q, setQ, searching, setSearching, field } = useWords();
  const [chips, setChips] = useState<SearchChip[]>([]);
  // Null until picked: by relevance with words, newest first without (as on the web).
  const [sort, setSort] = useState<SearchSort | null>(null);
  const orgId = useOrgId();
  const pull = usePullRefresh(() =>
    Promise.all([list.refetch(), qc.refetchQueries({ queryKey: searchQueryRoot(orgId), type: "active" })]),
  );
  const directory = useSearchDirectory();
  const searchingWords = useMemo(() => searchWords(t), [t]);
  const text = parseSearch(q, directory, searchingWords).text;
  const words = q.trim().length > 0 || chips.length > 0;

  // Recent searches: this phone's, per workspace.
  const [recent, saveRecent] = useRecentSearches(STORED.searchRecent, orgId);
  const remember = () => {
    const s = formatSearch(chips, text);
    if (s) saveRecent(rememberSearch(recent, s));
  };
  const pickRecent = (s: string) => {
    const parsed = parseSearch(s, directory, searchingWords);
    setChips(parsed.chips);
    setQ(parsed.text);
    saveRecent(rememberSearch(recent, s));
  };
  const change = (value: string) => {
    const next = typeSearch(value, chips, directory, searchingWords);
    setChips(next.chips);
    setQ(next.q);
  };
  // A filter word starts its operator in the field ("de:"), and the picker under it takes over.
  const startOp = (op: SearchOp) => {
    setQ(`${searchingWords.ops[op]}:`);
    field.current?.focus();
  };

  const cancel = () => {
    setQ("");
    setChips([]);
    setSearching(false);
    field.current?.blur();
    Keyboard.dismiss();
  };

  // The bar's field calls these as the person types, submits or leaves the search: always this render's.
  useEffect(() => {
    if (!DOCK_HERE) return;
    searchField.handle({ type: change, submit: remember, cancel });
    return () => searchField.handle(null);
  });

  // Android's back clears the words first (like Cancelar), not the app.
  useEffect(() => {
    if (!(words || searching) || !focused) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      cancel();
      return true;
    });
    return () => sub.remove();
  });

  // Android draws its large title in the content: the field and what follows slide up as it folds away (and back
  // down when it returns). iOS's is the system's, which moves the content itself; there nothing animates here.
  const layout = reduced || Platform.OS === "ios" ? undefined : LinearTransition.duration(220);
  const collapsed = searching || words;
  return (
    <LargeTitleScreen title={t("mobile.find.title")} collapsed={collapsed} pull={pull}>
      <Animated.View layout={layout}>
        {DOCK_HERE ? null : (
          <View style={styles.search}>
            <SearchField
              ref={field}
              value={q}
              onChangeText={change}
              onSubmitEditing={remember}
              placeholder={t("mobile.find.placeholder")}
              onFocus={() => setSearching(true)}
              onCancel={cancel}
              showCancel={collapsed}
              autoCapitalize="none"
            />
          </View>
        )}
        {chips.length > 0 ? (
          <FilterChips
            chips={chips}
            onRemove={(c) => setChips(chips.filter((x) => searchChipKey(x) !== searchChipKey(c)))}
          />
        ) : null}
        {typingOperator(q, searchingWords) ? (
          <OperatorPicker
            text={q}
            directory={directory}
            words={searchingWords}
            onPick={(chip, rest) => {
              setChips(dedupe([...chips, chip]));
              setQ(rest);
            }}
          />
        ) : chips.length > 0 ? (
          <FilteredResults
            chips={chips}
            text={text}
            directory={directory}
            sort={searchSortFor(sort, text)}
            onSort={setSort}
            onClear={() => setChips([])}
            onOpen={remember}
          />
        ) : words ? (
          <SearchResults q={text} />
        ) : (
          <View>
            <RecentSearches recent={recent} onPick={pickRecent} onClear={() => saveRecent([])} />
            <FilterWords onPick={startOp} />
            {list.rows.length > 0 ? (
              <View>
                <SectionHeader title={t("mobile.find.conversations")} />
                {list.rows
                  .filter((r) => kindOf(r) !== "threads")
                  .slice(0, RECENT)
                  .map((r, i) => (
                    <ConversationRowView key={r.key} row={r} divider={i > 0} live={false} />
                  ))}
              </View>
            ) : null}
          </View>
        )}
      </Animated.View>
    </LargeTitleScreen>
  );
}

const styles = StyleSheet.create({
  search: { paddingHorizontal: SCREEN_X, paddingBottom: 8 },
});
