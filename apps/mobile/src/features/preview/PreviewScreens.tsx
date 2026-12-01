import { Stack } from "expo-router";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import type { DockPlace } from "@/features/dock/logic";
import { SectionBar } from "@/features/dock/SectionBar";
import { searchField, useSearchField } from "@/features/search/field";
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
  return (
    <>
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
      {stage.v === "toolbar" ? <SectionBar section={section} /> : null}
    </>
  );
}

/** Measuring builds only: the preview's search, answering the bar's field as the real one does. */
export function PreviewSearch() {
  const { q, focused } = useSearchField();
  useEffect(() => {
    searchField.handle({
      type: (text) => searchField.setText(text),
      submit: () => {},
      cancel: () => searchField.setText(""),
    });
    return () => searchField.handle(null);
  }, []);
  return (
    <LargeTitleScreen title="Buscar" collapsed={focused || q.length > 0}>
      {/* The system's own search field, where the preview shows the system's bar as iOS 27 has it. */}
      {stage.v === "sys27" ? <Stack.Screen options={{ headerSearchBarOptions: { placeholder: "Buscar" } }} /> : null}
      <View style={styles.row}>
        <Text variant="body">{q ? `Resultados para "${q}"` : focused ? "Digite para buscar" : "Buscas recentes"}</Text>
      </View>
      {Array.from({ length: 16 }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows that stand for a list, in order
        <View key={i} style={styles.row}>
          <Text variant="subhead" tone="muted">
            Resultado {i + 1} de 16
          </Text>
        </View>
      ))}
    </LargeTitleScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: SCREEN_X, paddingVertical: 10 },
  face: { width: 44, height: 44, borderRadius: 12 },
  words: { flex: 1, gap: 2 },
});
