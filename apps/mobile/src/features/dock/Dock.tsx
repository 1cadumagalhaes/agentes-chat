import { useSegments } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BackHandler,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  type TextInputInstance,
  View,
} from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TAB_BADGE, tabBadge } from "@/lib/nav";
import { readValueSync, STORED, writeValue } from "@/lib/storage";
import { Count } from "@/ui/Count";
import { Glass } from "@/ui/Glass";
import { Icon } from "@/ui/Icon";
import { router } from "@/ui/navigation";
import { systemText } from "@/ui/Text";
import { useTheme } from "@/ui/theme";
import { searchField, useSearchField } from "../search/field";
import { AlongCapsule } from "../work-along/WorkAlong";
import {
  DOCK,
  DOCK_HREF,
  DOCK_LABEL,
  DOCK_SECTIONS,
  type DockPlace,
  type DockRow,
  type DockSection,
  dockBottom,
  dockCount,
  dockPlace,
  dockRowCount,
  SEARCH_HREF,
  sectionOf,
} from "./logic";
import { SectionButton } from "./SectionButton";
import { dockSurface } from "./surface";

const IOS = Platform.OS === "ios";

/** On a wide screen the bar keeps a phone's width, centered. */
const MAX_WIDTH = 560;

export interface DockProps {
  /** What is new in each section (Conversas' unread conversations, what waits on you in Caixa). */
  counts: Partial<Record<DockSection, number>>;
  /** Long work or something waiting goes along: its line stands over the bar. */
  along: boolean;
}

/**
 * The bar at the foot of the tab roots, in place of the system's tab bar (hidden; its tabs still hold the screens):
 * a round button for the section last chosen and the search field beside it. A tap on the button goes back to that
 * section, a hold opens the system's menu with the others and what opens over the tabs (Conectores). The
 * field is the search's own: a tap opens the search with the keyboard up, the bar rides the keyboard, and the screen
 * above answers what is typed (`features/search/field`). iOS draws both shapes in the system's glass; Android in
 * Material's raised surface with its ripple and menu. A tab change is the system's own: no animation and no haptic.
 */
export function Dock({ counts, along }: DockProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const safe = useSafeAreaInsets();
  const segments = useSegments();
  const { q } = useSearchField();
  const input = useRef<TextInputInstance | null>(null);

  // The place in view; a screen pushed over the tabs covers the bar, which keeps the place it had.
  const seen = dockPlace(segments);
  const [place, setPlace] = useState<DockPlace>(seen ?? "chats");
  if (seen && seen !== place) setPlace(seen);
  const searching = place === "search";

  // The section the button shows: the last one in view, kept on this phone.
  const [section, setSection] = useState<DockSection>(() => sectionOf(readValueSync(STORED.dockSection)));
  if (!searching && place !== section) setSection(place);
  useEffect(() => {
    void writeValue(STORED.dockSection, section === "chats" ? null : section);
  }, [section]);

  const go = (to: DockSection) => {
    if (searching) searchField.cancel();
    router.navigate(DOCK_HREF[to] as never);
  };

  // A tap on the field from another tab: the search opens, and the field takes the focus once it is the one in view.
  const wantsFocus = useRef(false);
  useEffect(() => {
    if (!searching || !wantsFocus.current) return;
    wantsFocus.current = false;
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [searching]);
  const openSearch = () => {
    wantsFocus.current = true;
    router.navigate(SEARCH_HREF as never);
  };

  // Android's back, in the search with nothing typed: back to the section the button shows. (With words, the search
  // screen's own handler clears them first: it is registered after this one.)
  useEffect(() => {
    if (!searching) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      searchField.cancel();
      router.navigate(DOCK_HREF[section] as never);
      return true;
    });
    return () => sub.remove();
  }, [searching, section]);

  useEffect(() => {
    searchField.attach({ focus: () => input.current?.focus(), blur: () => input.current?.blur() });
    return () => searchField.attach(null);
  }, []);

  const rows = useMemo<DockRow[]>(() => {
    const sections = DOCK_SECTIONS.map((key): DockRow => {
      const label = t(DOCK_LABEL[key]);
      const count = dockRowCount(counts[key]);
      return {
        key,
        label: count > 0 ? t("mobile.tabs.withCount", { label, count: tabBadge(count) }) : label,
        onPress: () => {
          if (searching) searchField.cancel();
          router.navigate(DOCK_HREF[key] as never);
        },
      };
    });
    return [
      ...sections,
      {
        key: "connectors",
        label: t("mobile.connectors.title"),
        apart: true,
        onPress: () => router.push("/connectors" as never),
      },
    ];
  }, [t, counts, searching]);

  const count = dockCount(counts, place);
  const badge = tabBadge(count);
  const sectionLabel = t(DOCK_LABEL[section]);
  const bottom = dockBottom(Platform.OS, safe.bottom);
  const surface = IOS ? null : dockSurface(colors);
  return (
    <KeyboardStickyView
      enabled={searching}
      offset={{ opened: bottom - DOCK.overKeyboard }}
      pointerEvents="box-none"
      style={[styles.room, { bottom }]}
    >
      <View pointerEvents="box-none" style={styles.column}>
        {along ? <AlongCapsule /> : null}
        <View pointerEvents="box-none" style={styles.row}>
          <View>
            <SectionButton
              shown={section}
              label={badge ? t("mobile.tabs.withCount", { label: sectionLabel, count: badge }) : sectionLabel}
              rows={rows}
              onPress={() => go(section)}
            />
            {count > 0 ? (
              <View pointerEvents="none" style={styles.badge}>
                <Count value={count} max={99} inverted fill={TAB_BADGE.background} color={TAB_BADGE.text} />
              </View>
            ) : null}
          </View>
          <Glass liquid interactive={false} style={[styles.field, surface]}>
            <Icon name="search" size={20} color={colors.ink} />
            <TextInput
              ref={input}
              value={q}
              onChangeText={searchField.type}
              onSubmitEditing={searchField.submit}
              onFocus={() => searchField.setFocused(true)}
              onBlur={() => searchField.setFocused(false)}
              placeholder={t("mobile.tabs.search")}
              placeholderTextColor={colors.faint}
              accessibilityLabel={t("mobile.find.placeholder")}
              returnKeyType="search"
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.input, { fontSize: systemText("body").fontSize, color: colors.ink }]}
            />
            {q ? (
              <Pressable
                onPress={() => searchField.type("")}
                accessibilityRole="button"
                accessibilityLabel={t("mobile.a11y.clearSearch")}
                // A 16-point glyph: 14 of slop around it gives the 44-point target.
                hitSlop={14}
                style={({ pressed }) => (pressed ? styles.pressed : null)}
              >
                <Icon name="x" size={16} color={colors.faint} />
              </Pressable>
            ) : null}
            {/* Out of the search the whole field is a button into it: the input under it takes no touch. */}
            {searching ? null : (
              <Pressable
                onPress={openSearch}
                accessibilityRole="search"
                accessibilityLabel={t("mobile.tabs.search")}
                android_ripple={{ color: colors.plate }}
                style={({ pressed }) => [StyleSheet.absoluteFill, IOS && pressed ? styles.pressed : null]}
              />
            )}
          </Glass>
        </View>
      </View>
    </KeyboardStickyView>
  );
}

const styles = StyleSheet.create({
  room: { position: "absolute", left: 0, right: 0, paddingHorizontal: DOCK.side, alignItems: "center" },
  column: { width: "100%", maxWidth: MAX_WIDTH, gap: DOCK.gap },
  row: { flexDirection: "row", alignItems: "center", gap: DOCK.gap },
  field: {
    flex: 1,
    height: DOCK.height,
    borderRadius: DOCK.height / 2,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    overflow: "hidden",
  },
  input: { flex: 1, height: DOCK.height, paddingVertical: 0 },
  pressed: { opacity: 0.5 },
  badge: { position: "absolute", top: -4, right: -4 },
});
