import { useLocalSearchParams } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { StyleSheet, View } from "react-native";
import Animated, { useAnimatedRef } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTour } from "@/features/preview/tour";
import { PushedHeader } from "@/features/shared/parts";
import { WorkspaceSky } from "@/sky/Sky";
import { GroupedHeader, GroupedList, GroupedRow, SCREEN_X } from "@/ui";
import { useTheme } from "@/ui/theme";

const noop = () => {};
const ROWS = ["Notificações", "Aprovações", "Ao abrir o app", "Atividade", "Conversas", "Sons", "Aparência", "Idioma"];
const GROUPS = ["Status", "Espaço de trabalho", "Preferências"];

/**
 * Measuring builds only: what iOS draws under a cover's clear bar as the page scrolls under it, for each way of setting
 * the page's scroll view up (`?v=`): `never`, the content from the screen's top with no inset (the covers today);
 * `auto`, the system's own inset; `inset`, the bar's height as the scroll view's inset (the drawn-title tab roots);
 * `hard`, as `never` with the top edge's hard style asked of the system. The sky reaches the screen's top in each.
 */
export default function PreviewKitEdge() {
  const { v = "never" } = useLocalSearchParams<{ v?: string }>();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const list = useAnimatedRef<Animated.ScrollView>();
  // Where the content starts under the screen's top at rest: the bar's height where the scroll view is inset by it.
  const lift = v === "auto" || v === "inset" ? headerHeight : 0;
  const band = insets.top + 110;
  useTour([
    { name: `edge-${v}-rest`, ms: 3000 },
    {
      name: `edge-${v}-under`,
      ms: 3000,
      run: () => list.current?.scrollTo({ y: band + 120 - lift, animated: false }),
    },
    { name: "done", ms: 0 },
  ]);
  const scroll =
    v === "auto"
      ? { contentInsetAdjustmentBehavior: "automatic" as const }
      : v === "inset"
        ? {
            contentInsetAdjustmentBehavior: "never" as const,
            contentInset: { top: headerHeight },
            scrollIndicatorInsets: { top: headerHeight },
            contentOffset: { x: 0, y: -headerHeight },
          }
        : { contentInsetAdjustmentBehavior: "never" as const };
  return (
    <View style={[styles.fill, { backgroundColor: colors.grouped }]}>
      <PushedHeader
        title="Você"
        plate
        solid={false}
        grouped
        action={{ label: "Editar", onPress: noop, opens: true }}
        actions={[{ icon: "search", sf: "magnifyingglass", label: "Buscar", onPress: noop }]}
      />
      <Animated.ScrollView
        ref={list}
        style={styles.fill}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        {...scroll}
      >
        <View style={{ height: band, marginTop: -lift }}>
          <WorkspaceSky fade={0.4} style={StyleSheet.absoluteFill} />
        </View>
        <View style={styles.groups}>
          {GROUPS.map((group) => (
            <View key={group}>
              <GroupedHeader>{group}</GroupedHeader>
              <GroupedList>
                {ROWS.map((label) => (
                  <GroupedRow key={label} icon="home" label={label} chevron onPress={noop} />
                ))}
              </GroupedList>
            </View>
          ))}
        </View>
      </Animated.ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  groups: { paddingHorizontal: SCREEN_X, paddingTop: 12, paddingBottom: 40 },
});
