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
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { BackHandler, Keyboard, Platform, View } from "react-native";
import Animated, { LinearTransition } from "react-native-reanimated";
import { STORED } from "@/lib/storage";
import { LargeTitleScreen, SectionHeader, useReducedMotion } from "@/ui";
import { ConversationRowView } from "../chats/ConversationRowView";
import { kindOf } from "../chats/logic";
import { useOrgId, usePullRefresh } from "../shared/hooks";
import { useConversations } from "../shared/queries";
import { searchField, useSearchField } from "./field";
import { useRecentSearches, useSearchDirectory } from "./hooks";
import { searchQueryRoot, typeSearch } from "./logic";
import { FilterChips, FilteredResults, FilterWords, OperatorPicker, RecentSearches } from "./SearchFilters";
import { SearchResults } from "./SearchResults";

/** Conversations the empty search lists ("Recentes"). */
const RECENT = 6;

/**
 * Buscar, its own tab. Its field is the one in the bar at the foot of the tabs (`features/dock`), under the thumb: a
 * tap there opens this screen with the keyboard up, and what is typed is read here (`searchField`). While the field
 * has the focus or words the large title folds away, so the answers have the screen. Empty: the recent searches
 * first, then the filters in words (De, Em, Com arquivo, Data: each starts its operator, ADR 0123), then the recent
 * conversations. With words: the results in place, grouped with their counts. Typed operators become chips at the
 * top, with a picker while one is typed; with chips it finds messages only, by channel, with a sort. A pull asks for
 * the conversations and the results again. Recent searches are kept per workspace on this phone.
 */
export function SearchScreen() {
  const { t } = useTranslation();
  const focused = useIsFocused();
  const reduced = useReducedMotion();
  const list = useConversations();
  const qc = useQueryClient();
  // The words and the focus are the bar's field's; what typing means is read here (`searchField.handle`).
  const { q, focused: searching } = useSearchField();
  const setQ = searchField.setText;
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
    searchField.focus();
  };

  const cancel = () => {
    setQ("");
    setChips([]);
    searchField.blur();
    Keyboard.dismiss();
  };

  // The bar's field calls these as the person types, submits or leaves the search: always this render's.
  useEffect(() => {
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

  // Android draws its large title in the content: what follows it slides up as it folds away (and back
  // down when it returns). iOS's is the system's, which moves the content itself; there nothing animates here.
  const layout = reduced || Platform.OS === "ios" ? undefined : LinearTransition.duration(220);
  const collapsed = searching || words;
  return (
    <LargeTitleScreen title={t("mobile.find.title")} collapsed={collapsed} pull={pull}>
      <Animated.View layout={layout}>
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
