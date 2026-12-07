import { namesText } from "@agenteschat/client/lib/format";
import { type TalkCardFoot, type TalkCardRow, talkSideParts } from "@agenteschat/client/lib/talk-line";
import { gradientOf } from "@agenteschat/ui/agent/engine";
import { WALLPAPER_LIFT } from "@agenteschat/ui/sky/wallpaper";
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Icon, MESSAGE_CARD_X, PressScale, Text, useTheme } from "@/ui";
import { os } from "@/ui/Text";
import { weightOn, weights } from "@/ui/type-scale";
import { BubblePartContext } from "../shared/bubble-part";
import { AgentFace } from "../shared/Face";
import { agentLook } from "../shared/logic";
import { liftedEdge, plateInset, RowPartContext, useMessageCardFrame, useQuietInset, useRowLook } from "./look";
import { useRowDirectory } from "./row-data";

/** The faces before the names, and the one beside each answer, in points. */
const NAME_FACE = 20;
const ROW_FACE = 18;
/** As wide as a file's card on a large screen; on a phone, the column. */
const MAX_WIDTH = 480;

/**
 * Agents asking one another, as a card in the conversation (ADR 0095 addendum): "[face] Theo › [face] Atlas", each
 * face right before its own name, the one at work in its aura, the names wrapping between one another and never
 * inside one; under them the question in the asker's words (quiet, two lines at most), then the start of each answer
 * beside the face of the agent that gave it ("Respondendo…" in its colour while one still answers beside others); last
 * its state in its colour ("Respondendo · 12 s", amber while it waits on the reader, red when it didn't finish, quiet
 * once it came back) and "Ver conversa ›". The whole card is the tap: the two agents' conversation, read only.
 * In a conversation of bubbles it is a bubble on the agents' column (its fill, its corners); in the other looks the
 * raised card with a hairline, on the words' column.
 */
export function AgentTalkCard({
  askers,
  asked,
  working = [],
  question = null,
  rows = [],
  foot,
  onOpen,
  hint,
  below,
}: {
  askers: readonly string[];
  asked: readonly string[];
  /** The agents at work on it now: in their aura, and the footer in the first one's colour. */
  working?: readonly string[];
  /** What was asked, in plain words; null when none was kept. */
  question?: string | null;
  rows?: readonly TalkCardRow[];
  foot: TalkCardFoot | null;
  onOpen?: (() => void) | undefined;
  /** What the card leaves out (why it failed), read to a screen reader. */
  hint?: string | null;
  /** Under the card: the rows a folded card lists once opened. */
  below?: ReactNode;
}) {
  const look = useRowLook();
  const quiet = useQuietInset();
  const { colors: c, scheme } = useTheme();
  const bubbled = look.style === "bubbles";
  const lifted = look.wallpaper === true;
  // In bubbles, a bubble of the agents' side (lifted off a background as theirs are); elsewhere a card in a message.
  const part = useMemo(
    () =>
      bubbled
        ? {
            fill: lifted ? WALLPAPER_LIFT[scheme === "dark" ? "dark" : "light"] : c.bubble,
            edge: lifted ? liftedEdge(scheme) : null,
          }
        : null,
    [bubbled, lifted, scheme, c.bubble],
  );
  return (
    <View style={[plateInset(look, quiet), styles.column]}>
      <BubblePartContext.Provider value={part}>
        <RowPartContext.Provider value={0}>
          <Card
            askers={askers}
            asked={asked}
            working={working}
            question={question}
            rows={rows}
            foot={foot}
            onOpen={onOpen}
            hint={hint}
          />
        </RowPartContext.Provider>
      </BubblePartContext.Provider>
      {below}
    </View>
  );
}

function Card({
  askers,
  asked,
  working,
  question,
  rows,
  foot,
  onOpen,
  hint,
}: {
  askers: readonly string[];
  asked: readonly string[];
  working: readonly string[];
  question: string | null;
  rows: readonly TalkCardRow[];
  foot: TalkCardFoot | null;
  onOpen?: (() => void) | undefined;
  hint?: string | null | undefined;
}) {
  const { t, i18n } = useTranslation();
  const dir = useRowDirectory();
  const { colors: c } = useTheme();
  const frame = useMessageCardFrame();
  const nameOf = (id: string) => dir.agentById.get(id)?.name ?? t("mobile.chat.someone");
  const colorOf = (id: string | undefined) => {
    const agent = id ? dir.agentById.get(id) : undefined;
    return agent ? gradientOf(agentLook(agent).color)[1] : c.agent;
  };
  const tone =
    foot?.tone === "live"
      ? colorOf(working[0] ?? asked[0])
      : foot?.tone === "you"
        ? c.amberInk
        : foot?.tone === "bad"
          ? c.danger
          : foot?.tone === "wait"
            ? c.muted
            : c.faint;
  const talking = t("agentTalk.talking", {
    from: namesText(t, askers.map(nameOf), 2),
    to: namesText(t, asked.map(nameOf), 2),
  });
  const see = t(asked.length > 1 ? "chat.talkCard.seeMany" : "chat.talkCard.see");
  // One side's names as people list them ("Atlas e Íris"), each after its own face; a name stays whole.
  const side = (ids: readonly string[]) =>
    talkSideParts(i18n.language, ids, (count) => t("notifications.namesMore", { count })).map((p, k) => {
      if (typeof p === "string") {
        const words = p.trim();
        return words ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: a list's words have no identity of their own
          <Text key={k} variant="small" tone="muted">
            {words}
          </Text>
        ) : null;
      }
      const live = working.includes(p.agentId);
      return (
        <View key={p.agentId} style={styles.who}>
          <View style={live ? styles.aura : undefined}>
            <AgentFace
              agentId={p.agentId}
              size={NAME_FACE}
              framed
              mode={live ? "think" : "idle"}
              auraSize={NAME_FACE}
            />
          </View>
          <Text variant="small" tone="ink" numberOfLines={1} style={[styles.name, styles.shrink]}>
            {nameOf(p.agentId)}
          </Text>
        </View>
      );
    });
  return (
    <PressScale
      haptic={false}
      fill={false}
      to={0.98}
      onPress={onOpen}
      disabled={!onOpen}
      accessibilityRole={onOpen ? "button" : "summary"}
      accessibilityLabel={[talking, question, foot?.text].filter(Boolean).join(". ")}
      accessibilityHint={hint || undefined}
      style={styles.wrap}
      contentStyle={[styles.card, frame.style]}
    >
      <View style={styles.names}>
        {side(askers)}
        <Icon name="right" size={14} color={c.faint} />
        {side(asked)}
      </View>
      {question ? (
        <Text variant="small" tone="muted" numberOfLines={2} style={styles.question}>
          {question}
        </Text>
      ) : null}
      {rows.length > 0 ? (
        <View style={styles.rows}>
          {rows.map((r) => (
            <View key={r.agentId} style={styles.row}>
              <View style={styles.rowFace}>
                <AgentFace agentId={r.agentId} size={ROW_FACE} framed mode="idle" />
              </View>
              <Text
                variant="small"
                numberOfLines={rows.length > 1 ? 1 : 2}
                style={[styles.shrink, { color: r.text === null ? colorOf(r.agentId) : c.ink2 }]}
              >
                {r.text ?? t("chat.talkCard.stillAnswering")}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {foot || onOpen ? (
        <View style={styles.foot}>
          <Text variant="footnote" numberOfLines={1} style={[styles.shrink, styles.state, { color: tone }]}>
            {foot?.text ?? ""}
          </Text>
          {onOpen ? (
            <View style={styles.see} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              <Text variant="footnote" tone="ink2" style={styles.name}>
                {see}
              </Text>
              <Icon name="right" size={12} color={c.muted} />
            </View>
          ) : null}
        </View>
      ) : null}
    </PressScale>
  );
}

const styles = StyleSheet.create({
  column: { gap: 8 },
  wrap: { alignSelf: "stretch", maxWidth: MAX_WIDTH },
  // A message card's sides, 12 above and under (the spacing scale).
  card: { paddingHorizontal: MESSAGE_CARD_X, paddingVertical: 12 },
  // The names wrap between one another, never inside one.
  names: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 4 },
  who: { flexDirection: "row", alignItems: "center", gap: 8, maxWidth: "100%" },
  // Room for the aura of the one at work, so it never touches the words beside it.
  aura: { marginHorizontal: 4 },
  name: { fontWeight: weightOn(os, weights.semibold) },
  shrink: { flexShrink: 1 },
  question: { marginTop: 4 },
  rows: { marginTop: 8, gap: 4 },
  row: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  // The face on the first line's middle, however many lines the answer takes.
  rowFace: { height: 20, justifyContent: "center" },
  foot: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 8 },
  state: { flex: 1, fontVariant: ["tabular-nums"] },
  see: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 0 },
});
