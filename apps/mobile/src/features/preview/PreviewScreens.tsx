import { StyleSheet, View } from "react-native";
import type { DockPlace } from "@/features/dock/logic";
import { SectionRoot } from "@/features/dock/SectionBar";
import { LargeTitleScreen, SCREEN_X, Text } from "@/ui";
import { useTheme } from "@/ui/theme";
import { stage } from "./stage";

/**
 * Measuring builds only: a tab root of the preview, the real large-title screen over rows that stand for a list, so
 * the bar at the tabs' foot is seen over what it really stands over and the room the lists keep for it can be read
 * (the last row says it is the last).
 */
export function PreviewRows({
  title,
  count,
  lead = false,
  section,
}: {
  title: string;
  count: number;
  lead?: boolean;
  section: DockPlace;
}) {
  const { colors } = useTheme();
  const screen = (
    <LargeTitleScreen
      title={title}
      {...(lead
        ? {
            // As Conversas: the title drawn in the content, and its scroll view handed over.
            drawnTitle: true,
            pastEnd: (scroll) => {
              stage.scroll = scroll as never;
              return null;
            },
          }
        : {})}
    >
      {Array.from({ length: count }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows that stand for a list, in order
        <View key={i} style={styles.row}>
          <View style={[styles.face, { backgroundColor: colors.plate }]} />
          <View style={styles.words}>
            <Text variant="body">{i === count - 1 ? `${title}: a última linha` : `${title} ${i + 1}`}</Text>
            <Text variant="subhead" tone="muted">
              Linha {i + 1} de {count}
            </Text>
          </View>
        </View>
      ))}
    </LargeTitleScreen>
  );
  return stage.v === "toolbar" ? <SectionRoot section={section}>{screen}</SectionRoot> : screen;
}

/** Measuring builds only: the preview's search tab: its title, the toolbar's search in its list (`SectionRoot`). */
export function PreviewSearch() {
  const screen = <LargeTitleScreen title="Buscar" />;
  return stage.v === "toolbar" ? <SectionRoot section="search">{screen}</SectionRoot> : screen;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: SCREEN_X, paddingVertical: 10 },
  face: { width: 44, height: 44, borderRadius: 12 },
  words: { flex: 1, gap: 2 },
});
