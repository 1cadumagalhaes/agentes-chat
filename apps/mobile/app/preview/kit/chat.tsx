import { Text as RNText, StyleSheet, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PushedHeader } from "@/features/shared/parts";
import { Composer, SCREEN_X } from "@/ui";
import { useTheme } from "@/ui/theme";

/**
 * Measuring builds only: a conversation's page reduced to its bar and its foot: the system's bar with the name, a few
 * lines standing for messages, and the composer at the foot as a conversation docks it.
 */
export default function PreviewKitChat() {
  const { colors } = useTheme();
  const safe = useSafeAreaInsets();
  return (
    <View style={[styles.fill, { backgroundColor: colors.bg }]}>
      <PushedHeader title="Atlas" />
      <View style={styles.messages}>
        {["Bom dia! O relatório de vendas está no Drive.", "Quer que eu mande para o time?"].map((line) => (
          <View key={line} style={[styles.bubble, { backgroundColor: colors.plate }]}>
            <RNText style={{ color: colors.ink, fontSize: 16 }}>{line}</RNText>
          </View>
        ))}
      </View>
      <KeyboardStickyView>
        <View style={{ paddingBottom: safe.bottom }}>
          <Composer placeholder="Mensagem" onSend={() => {}} onPlus={() => {}} />
        </View>
      </KeyboardStickyView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  messages: { flex: 1, justifyContent: "flex-end", gap: 8, paddingHorizontal: SCREEN_X, paddingBottom: 12 },
  bubble: { alignSelf: "flex-start", borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, maxWidth: "80%" },
});
