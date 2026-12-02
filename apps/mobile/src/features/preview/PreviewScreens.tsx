import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { type DockPlace, SECTION_TITLE, type SheetSection } from "@/features/dock/logic";
import { SectionRoot } from "@/features/dock/SectionBar";
import { SheetRoot } from "@/features/dock/SectionSheet";
import { PushedLargeTitle } from "@/features/shared/PushedLargeTitle";
import { GroupedList, GroupedRow, LargeTitleScreen, SCREEN_X, Text } from "@/ui";
import { useTheme } from "@/ui/theme";
import { stage } from "./stage";

/** Measuring builds only: a screen pushed inside the preview's section sheet (`app/preview/(dock)/(sheet)/agent`). */
export const PREVIEW_PUSHED = "/preview/agent";

/** Rows that stand for a list, the last saying it is the last. */
function StandInRows({ title, count }: { title: string; count: number }) {
  const { colors } = useTheme();
  return (
    <>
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
    </>
  );
}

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
      <StandInRows title={title} count={count} />
    </LargeTitleScreen>
  );
  return stage.v === "toolbar" ? <SectionRoot section={section}>{screen}</SectionRoot> : screen;
}

/** Measuring builds only: the preview's search tab: its title, the toolbar's search in its list (`SectionRoot`). */
export function PreviewSearch() {
  const screen = <LargeTitleScreen title="Buscar" />;
  return stage.v === "toolbar" ? <SectionRoot section="search">{screen}</SectionRoot> : screen;
}

/** How many stand-in rows each section's sheet lists, as its tab root does. */
const SECTION_ROWS: Record<SheetSection, number> = { drive: 6, agents: 30, activity: 12, connectors: 14 };

/**
 * Measuring builds only: a section's first screen in its sheet, as the app's (`section/[name]`): its tab root's
 * large-title screen (Conectores' grouped one) over stand-in rows, with no toolbar, the sheet's close leading its bar
 * (`SheetRoot`).
 */
export function PreviewSection({ name }: { name: SheetSection }) {
  const { t } = useTranslation();
  const title = t(SECTION_TITLE[name]);
  return (
    <SheetRoot>
      {name === "connectors" ? (
        <PushedLargeTitle
          title={title}
          grouped
          actions={[{ icon: "plus", sf: "plus", label: "Adicionar", onPress: () => {} }]}
        >
          <GroupedList>
            {Array.from({ length: SECTION_ROWS.connectors }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows that stand for a list, in order
              <GroupedRow key={i} icon="plug" label={`Serviço ${i + 1}`} chevron onPress={() => {}} />
            ))}
          </GroupedList>
        </PushedLargeTitle>
      ) : (
        <LargeTitleScreen title={title}>
          <StandInRows title={title} count={SECTION_ROWS[name]} />
        </LargeTitleScreen>
      )}
    </SheetRoot>
  );
}

/** Measuring builds only: a screen pushed inside a section sheet (an agent's page): the system's back in its bar. */
export function PreviewPushed() {
  return (
    <PushedLargeTitle title="Agente 1">
      <StandInRows title="Agente 1" count={8} />
    </PushedLargeTitle>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: SCREEN_X, paddingVertical: 10 },
  face: { width: 44, height: 44, borderRadius: 12 },
  words: { flex: 1, gap: 2 },
});
