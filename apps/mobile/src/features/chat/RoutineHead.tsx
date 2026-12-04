import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon, IconTile, Text, useFontScale } from "@/ui";
import { os } from "@/ui/Text";
import { variantMetrics } from "@/ui/type-scale";
import { useColors } from "../shared/hooks";
import { type LineMetrics, routineTileFit } from "./routine-head";

/** Its two lines: the routine's name as a card's title, "Routine" under it as what supports it. */
const NAME = "cardTitle";
const KIND = "footnote";
/** Taps on "Ver relatório" (an 18-point line) reach 44 points without spreading it. */
const REPORT_SLOP = { top: 13, bottom: 13, left: 6, right: 6 };

const scaled = ({ fontSize = 17, lineHeight = 22 }: { fontSize?: number; lineHeight?: number }, k: number) =>
  ({ fontSize: fontSize * k, lineHeight: lineHeight * k }) satisfies LineMetrics;

/**
 * The top of a message a routine's run left: the routine's tile (Rotinas' own), its name on one line and "Rotina"
 * under it ("Rotina · Ver relatório" when the run left a report), then a hairline over the words. The tile spans the
 * two lines (`routineTileFit`); the chevron sits on their middle. A tap opens the routine; "Ver relatório" unfolds
 * the report, also an action of the whole head for a screen reader.
 */
export function RoutineHead({
  name,
  onOpen,
  report,
}: {
  name: string;
  onOpen: () => void;
  /** The report the run left: whether it is unfolded, and the switch. */
  report: { open: boolean; onToggle: () => void } | null;
}) {
  const { t } = useTranslation();
  const c = useColors();
  const k = useFontScale();
  const tile = routineTileFit(scaled(variantMetrics(os, NAME), k), scaled(variantMetrics(os, KIND), k));
  // The word the task manager says before a routine's run, said here under its name.
  const kind = t("mobile.taskManager.routine");
  const reportWord = report ? t(report.open ? "channel.routineReportHide" : "channel.routineReport") : "";
  return (
    <View>
      <Pressable
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={`${name}, ${kind}`}
        accessibilityHint={t("channel.routineTagTip")}
        accessibilityActions={report ? [{ name: "report", label: reportWord }] : undefined}
        onAccessibilityAction={report ? () => report.onToggle() : undefined}
        style={({ pressed }) => [styles.head, pressed && styles.pressed]}
      >
        <View style={{ marginTop: tile.top }}>
          <IconTile icon="clock" size={tile.size} />
        </View>
        <View style={styles.words}>
          <Text variant={NAME} numberOfLines={1}>
            {name}
          </Text>
          <View style={styles.kindLine}>
            <Text variant={KIND} tone="faint" numberOfLines={1}>
              {report ? `${kind} · ` : kind}
            </Text>
            {report ? (
              <Pressable
                onPress={report.onToggle}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                hitSlop={REPORT_SLOP}
                style={({ pressed }) => [styles.shrink, pressed && styles.pressed]}
              >
                <Text variant={KIND} tone="muted" numberOfLines={1} style={styles.medium}>
                  {reportWord}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
        <View style={styles.chevron}>
          <Icon name="right" size={16} color={c.faint} />
        </View>
      </Pressable>
      <View style={[styles.line, { backgroundColor: c.line2 }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  // Both lines are one line each: the pair's height never changes, so the tile and the chevron stay on it.
  words: { flex: 1, minWidth: 0 },
  kindLine: { flexDirection: "row", alignItems: "center" },
  chevron: { alignSelf: "center" },
  line: { height: StyleSheet.hairlineWidth, marginVertical: 12 },
  medium: { fontWeight: "600" },
  shrink: { flexShrink: 1 },
  pressed: { opacity: 0.6 },
});
