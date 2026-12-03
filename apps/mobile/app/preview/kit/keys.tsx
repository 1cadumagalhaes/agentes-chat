import { useState } from "react";
import { Keyboard, StyleSheet, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScreenKeys } from "@/features/computer/AgentScreen";
import { useTour } from "@/features/preview/tour";
import { SCREEN_X, Text } from "@/ui";

/**
 * Lab: the agent screen's typing row (`ScreenKeys`) as the screen lays it out, at the foot of a keyboard-avoiding
 * view, its × the floating close; the script touches the × (`tap-keys`) and the page says what the touch did. The
 * password row: the keys' row also closes when the keyboard goes down, which the Simulator's keyboard did by itself.
 */
export default function PreviewKitKeys() {
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(true);
  const [closes, setCloses] = useState(0);
  useTour(
    [
      { name: "tap-keys", ms: 40000 },
      { name: "done", ms: 0 },
    ],
    4000,
  );
  return (
    <KeyboardAvoidingView behavior="padding" style={styles.fill} automaticOffset>
      <View style={styles.fill}>
        <Text variant="title" style={styles.words}>
          {open ? "Fileira aberta" : `O × fechou a fileira (${closes})`}
        </Text>
      </View>
      {open ? (
        <ScreenKeys
          password
          label="Teclado da tela"
          bottom={insets.bottom}
          sides={0}
          onText={() => {}}
          onKey={() => {}}
          onPassword={() => {}}
          onClose={() => {
            setOpen(false);
            setCloses((n) => n + 1);
            Keyboard.dismiss();
          }}
        />
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  words: { paddingHorizontal: SCREEN_X, paddingTop: 24 },
});
