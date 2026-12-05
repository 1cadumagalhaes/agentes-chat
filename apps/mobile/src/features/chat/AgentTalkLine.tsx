import { namesText } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import type { AgentTalkState } from "@agenteschat/client/lib/talk-line";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "@/ui";
import { AgentFace } from "../shared/Face";
import { useColors } from "../shared/hooks";
import { useRowDirectory } from "./row-data";

/** The line's faces, the web's `xs`. */
const FACE = 18;
/** How many faces each side shows; the names say the rest. */
const FACES = 3;

/**
 * One agent asking another, as the web's `AgentTalkLine` (`talk-line.ts`): the faces, then "Theo asked Atlas", centred,
 * with no subject, place, time, preview or hairlines, and a state word only while it isn't done (the agent's colour at
 * work, amber when it waits on the reader, red when it failed). A tap opens the two agents' conversation (`onOpen`).
 */
export function AgentTalkLine({
  askers,
  asked,
  state,
  onOpen,
  hint,
  below,
}: {
  askers: readonly string[];
  asked: readonly string[];
  state: AgentTalkState | null;
  onOpen?: () => void;
  /** What the line leaves out (why it failed), read to a screen reader. */
  hint?: string | null;
  below?: ReactNode;
}) {
  const { t } = useTranslation();
  const dir = useRowDirectory();
  const c = useColors();
  const nameOf = (id: string) => dir.agentById.get(id)?.name ?? t("mobile.chat.someone");
  const from = askers.map(nameOf);
  const to = asked.map(nameOf);
  const only = to.length === 1 ? agentGrammar(to[0] ?? "") : null;
  const sentence = t(to.length > 1 ? "agentTalk.askedGroup" : "agentTalk.asked", {
    from: namesText(t, from, 2),
    to: namesText(t, to, 2),
    count: from.length,
    context: only?.context,
  });
  const word = state ? t(state.key as "chat.consultPair.asking", state.values) : null;
  const tone = state?.tone === "failed" ? c.danger : state?.tone === "waiting" ? c.amberInk : c.agent;
  const faces = (ids: readonly string[], live: boolean) => (
    <View style={styles.faces}>
      {ids.slice(0, FACES).map((id, i) => (
        <View key={id} style={i > 0 ? [styles.stacked, { borderColor: c.bg }] : undefined}>
          <AgentFace
            agentId={id}
            size={FACE}
            live={false}
            mode={live && state?.tone === "working" ? "think" : "idle"}
          />
        </View>
      ))}
    </View>
  );
  return (
    <View style={styles.line}>
      <Pressable
        onPress={onOpen}
        disabled={!onOpen}
        accessibilityRole="button"
        accessibilityLabel={[sentence, word].filter(Boolean).join(", ")}
        accessibilityHint={hint || undefined}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: c.plate }]}
      >
        {faces(askers, false)}
        {faces(asked, true)}
        <Text variant="footnote" tone="ink2" style={styles.words}>
          {sentence}
          {word ? (
            <Text variant="footnote" style={[styles.word, { color: tone }]}>
              {`  ${word}`}
            </Text>
          ) : null}
        </Text>
      </Pressable>
      {below}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { alignItems: "center", paddingHorizontal: 16, gap: 4 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    maxWidth: "100%",
    minHeight: 32,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  faces: { flexDirection: "row", alignItems: "center" },
  stacked: { marginLeft: -4, borderLeftWidth: 1.5, borderRadius: 5 },
  words: { flexShrink: 1, textAlign: "center" },
  word: { fontWeight: "600" },
});
