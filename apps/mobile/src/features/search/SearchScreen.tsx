import { useQueryClient } from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BackHandler, Platform, StyleSheet, type TextInputInstance, View } from "react-native";
import Animated, { LinearTransition } from "react-native-reanimated";
import { LargeTitleScreen, SCREEN_X, SearchField, useReducedMotion } from "@/ui";
import { useDocked } from "../dock/here";
import { useOrgId, usePullRefresh } from "../shared/hooks";
import { searchQueryRoot } from "./logic";
import { type SearchWords, useSearchModel } from "./model";
import { SearchBody } from "./SearchBody";

/** The screen's own field, under its large title: the words and the focus are the screen's. */
function useOwnWords() {
  const [q, setQ] = useState("");
  const [searching, setSearching] = useState(false);
  const field = useRef<TextInputInstance>(null);
  const words = useMemo<SearchWords>(
    () => ({
      q,
      setQ,
      searching,
      setSearching,
      focus: () => field.current?.focus(),
      blur: () => field.current?.blur(),
    }),
    [q, searching],
  );
  return { words, field };
}

/**
 * Buscar, its own tab: the large title with the search field under it; when the field takes the focus the title folds
 * away and the field rises into the navigation with "Cancelar", as the system's search bar does. The tab opens with
 * the keyboard down (the field takes the focus when the person taps it), so the recent searches and conversations
 * under it are in sight. What it shows is `SearchBody`'s: the recent searches, the filters in words and the recent
 * conversations; with words, the results in place. A pull asks for the conversations and the results again.
 *
 * On the iPhone where the system's bottom toolbar holds the tabs (`useDocked`) the field is the toolbar's, at the
 * foot of every root (`features/dock/SectionBar`), which shows the search over this page: here only the title.
 */
export function SearchScreen() {
  const { t } = useTranslation();
  const docked = useDocked();
  if (docked) return <LargeTitleScreen title={t("mobile.find.title")} />;
  return <OwnSearch />;
}

function OwnSearch() {
  const { t } = useTranslation();
  const focused = useIsFocused();
  const reduced = useReducedMotion();
  const qc = useQueryClient();
  const orgId = useOrgId();
  const { words, field } = useOwnWords();
  const model = useSearchModel(words);
  const pull = usePullRefresh(() =>
    Promise.all([model.list.refetch(), qc.refetchQueries({ queryKey: searchQueryRoot(orgId), type: "active" })]),
  );

  // Android's back clears the words first (like Cancelar), not the app.
  useEffect(() => {
    if (!model.active || !focused) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      model.cancel();
      return true;
    });
    return () => sub.remove();
  });

  // Android draws its large title in the content: the field and what follows slide up as it folds away (and back
  // down when it returns). iOS's is the system's, which moves the content itself; there nothing animates here.
  const layout = reduced || Platform.OS === "ios" ? undefined : LinearTransition.duration(220);
  return (
    <LargeTitleScreen title={t("mobile.find.title")} collapsed={model.active} pull={pull}>
      <Animated.View layout={layout}>
        <View style={styles.search}>
          <SearchField
            ref={field}
            value={model.q}
            onChangeText={model.change}
            onSubmitEditing={model.remember}
            placeholder={t("mobile.find.placeholder")}
            onFocus={() => model.setSearching(true)}
            onCancel={model.cancel}
            showCancel={model.active}
            autoCapitalize="none"
          />
        </View>
        <SearchBody model={model} />
      </Animated.View>
    </LargeTitleScreen>
  );
}

const styles = StyleSheet.create({
  search: { paddingHorizontal: SCREEN_X, paddingBottom: 8 },
});
