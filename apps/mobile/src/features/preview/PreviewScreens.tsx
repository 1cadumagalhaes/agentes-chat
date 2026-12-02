import { StyleSheet, View } from "react-native";
import { Greeting, GreetingSky } from "@/features/chats/Greeting";
import type { DockPlace } from "@/features/dock/logic";
import { SectionRoot } from "@/features/dock/SectionBar";
import { usePullRefresh } from "@/features/shared/hooks";
import { LargeTitleScreen, SCREEN_X, Text } from "@/ui";
import { useTheme } from "@/ui/theme";
import { stage } from "./stage";

/** The preview's rows have nothing to read again: a pull ends as soon as it starts. */
const NOTHING_TO_READ = () => Promise.resolve();

/**
 * Measuring builds only: a tab root of the preview, the real large-title screen over rows that stand for a list, so
 * the bar at the tabs' foot is seen over what it really stands over and the room the lists keep for it can be read
 * (the last row says it is the last). Its list is built as the app's roots' are: each hands it a pull, which on iOS puts
 * the refresh control in the scroll view beside the content, as the toolbar's search finds it there in the app.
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
  const pull = usePullRefresh(NOTHING_TO_READ);
  const screen = (
    <LargeTitleScreen
      title={title}
      pull={pull}
      {...(lead
        ? {
            // As Conversas with its rows: the title drawn in the content over the workspace's sky, the place under it
            // for the right hand's field (empty here, as before one is pinned), and its scroll view handed over.
            drawnTitle: true,
            backdrop: <GreetingSky />,
            below: <Greeting />,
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
