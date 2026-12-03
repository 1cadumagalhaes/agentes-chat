import { GlassView } from "expo-glass-effect";
import { Image } from "expo-image";
import type { ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { IconButton } from "@/ui";
import { BarButton } from "@/ui/BarButton";
import { useTheme } from "@/ui/theme";

/**
 * Measuring builds only: the kit's bar button beside glass drawn other ways (in SwiftUI's glass container, two glasses,
 * a light tint), under the system's back, to read the glass's tone against the bar's in the same place.
 */

const swift = Platform.OS === "ios" ? (require("@expo/ui/swift-ui") as typeof import("@expo/ui/swift-ui")) : null;
const mods =
  Platform.OS === "ios"
    ? (require("@expo/ui/swift-ui/modifiers") as typeof import("@expo/ui/swift-ui/modifiers"))
    : null;

const noop = () => {};

function Cell({ children }: { children?: ReactNode }) {
  return <View style={styles.cell}>{children}</View>;
}

function Row({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>;
}

/** SwiftUI's glass button at the bar's 44, in a glass container of its own. */
function Contained() {
  const { scheme } = useTheme();
  if (!swift || !mods) return <Cell />;
  return (
    <Cell>
      <swift.Host style={styles.host} alignment="center" colorScheme={scheme}>
        <swift.GlassEffectContainer>
          <swift.Button
            onPress={noop}
            modifiers={[mods.buttonStyle("glass"), mods.buttonBorderShape("circle"), mods.controlSize("regular")]}
          >
            <swift.Image
              systemName="xmark"
              modifiers={[
                mods.font({ size: 17, weight: "medium" }),
                mods.imageScale("large"),
                mods.frame({ width: 30, height: 30 }),
              ]}
            />
          </swift.Button>
        </swift.GlassEffectContainer>
      </swift.Host>
    </Cell>
  );
}

/** A glass circle around the symbol, `layers` glasses deep, tinted with `tint`. */
function Layered({ layers, tint }: { layers: number; tint?: string }) {
  const { scheme } = useTheme();
  if (!swift || !mods) return <Cell />;
  const glass = mods.glassEffect({
    glass: { variant: "regular", interactive: true, ...(tint ? { tint } : {}) },
    shape: "circle",
  });
  return (
    <Cell>
      <swift.Host style={styles.host} alignment="center" colorScheme={scheme}>
        <swift.Image
          systemName="xmark"
          modifiers={[
            mods.font({ size: 17, weight: "medium" }),
            mods.imageScale("large"),
            mods.frame({ width: 44, height: 44 }),
            ...Array.from({ length: layers }, () => glass),
            mods.onTapGesture(noop),
          ]}
        />
      </swift.Host>
    </Cell>
  );
}

/** expo-glass-effect's glass with a light tint, around the system's symbol. */
function TintedNative() {
  const { colors, scheme } = useTheme();
  return (
    <Cell>
      <GlassView
        glassEffectStyle="regular"
        isInteractive
        tintColor="rgba(255, 255, 255, 0.08)"
        colorScheme={scheme}
        style={styles.glass}
      >
        <Image
          source="sf:xmark"
          tintColor={colors.ink}
          contentFit="none"
          style={{ width: 40, height: 40, fontSize: 22, fontWeight: "500" } as never}
        />
      </GlassView>
    </Cell>
  );
}

export function CloseLab() {
  const { colors } = useTheme();
  return (
    <ScrollView
      style={[styles.fill, { backgroundColor: colors.bg }]}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.body}
    >
      <Row>
        <Cell>
          <BarButton icon="x" label="Fechar" onPress={noop} />
        </Cell>
        <Cell>
          <BarButton icon="back" label="Voltar" onPress={noop} />
        </Cell>
        <Contained />
        <Layered layers={2} />
      </Row>
      <Row>
        <Layered layers={1} tint="#ffffff10" />
        <Layered layers={1} tint="#ffffff20" />
        <TintedNative />
        <Cell>
          <IconButton icon="fullscreen" small plate label="Tela cheia" onPress={noop} />
        </Cell>
      </Row>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  body: { paddingTop: 8, paddingBottom: 40, alignItems: "center" },
  row: { flexDirection: "row" },
  cell: { width: 96, height: 80, alignItems: "center", justifyContent: "center" },
  host: { width: 88, height: 72 },
  glass: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
});
