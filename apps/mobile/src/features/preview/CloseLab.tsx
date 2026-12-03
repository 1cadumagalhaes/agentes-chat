import { GlassView } from "expo-glass-effect";
import { Image } from "expo-image";
import type { ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { IconButton } from "@/ui";
import { useTheme } from "@/ui/theme";

/**
 * Measuring builds only: round close and back buttons drawn several ways, in cells of one size, so a picture can be
 * measured against the system's own bar buttons (the sheet's close, the pushed screen's back): the system's SwiftUI
 * glass button at each control size, a glass circle around the system's symbol at a bar's sizes and weights, and the
 * kit's plate as it is. Each candidate sits in the middle of its cell.
 */

const swift = Platform.OS === "ios" ? (require("@expo/ui/swift-ui") as typeof import("@expo/ui/swift-ui")) : null;
const mods =
  Platform.OS === "ios"
    ? (require("@expo/ui/swift-ui/modifiers") as typeof import("@expo/ui/swift-ui/modifiers"))
    : null;

const CELL_W = 96;
const CELL_H = 80;
const noop = () => {};
/** SwiftUI's close role (its own xmark), passed as a prop of the native button, not a screen reader's role. */
const CLOSE_ROLE = { role: "close" } as const;

type Size = "mini" | "small" | "regular" | "large" | "extraLarge";
type Weight = "regular" | "medium" | "semibold";
const FONT_WEIGHT = { regular: "400", medium: "500", semibold: "600" } as const;

function Cell({ children }: { children?: ReactNode }) {
  return <View style={styles.cell}>{children}</View>;
}

function Row({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>;
}

/** The system's SwiftUI button, glass, round: `role="close"` draws its own xmark. */
function SwiftClose({ size }: { size: Size }) {
  const { colors, scheme } = useTheme();
  if (!swift || !mods) return <Cell />;
  return (
    <Cell>
      <swift.Host style={styles.host} alignment="center" colorScheme={scheme}>
        <swift.Button
          {...CLOSE_ROLE}
          onPress={noop}
          modifiers={[
            mods.buttonStyle("glass"),
            mods.buttonBorderShape("circle"),
            mods.controlSize(size),
            mods.foregroundStyle(colors.ink),
          ]}
        />
      </swift.Host>
    </Cell>
  );
}

/** The same with our words and the symbol named, icon only. */
function SwiftLabeled({ size, sf, large = false }: { size: Size; sf: "xmark" | "chevron.left"; large?: boolean }) {
  const { colors, scheme } = useTheme();
  if (!swift || !mods) return <Cell />;
  return (
    <Cell>
      <swift.Host style={styles.host} alignment="center" colorScheme={scheme}>
        <swift.Button
          label="Fechar"
          systemImage={sf}
          onPress={noop}
          modifiers={[
            mods.labelStyle("iconOnly"),
            mods.buttonStyle("glass"),
            mods.buttonBorderShape("circle"),
            mods.controlSize(size),
            ...(large ? [mods.imageScale("large")] : []),
            mods.foregroundStyle(colors.ink),
          ]}
        />
      </swift.Host>
    </Cell>
  );
}

/** A glass button around a label of a known size (24): what the style adds around it, per control size. */
function SwiftFramed({ size }: { size: Size }) {
  const { colors, scheme } = useTheme();
  if (!swift || !mods) return <Cell />;
  return (
    <Cell>
      <swift.Host style={styles.host} alignment="center" colorScheme={scheme}>
        <swift.Button
          onPress={noop}
          modifiers={[mods.buttonStyle("glass"), mods.buttonBorderShape("circle"), mods.controlSize(size)]}
        >
          <swift.Image
            systemName="xmark"
            modifiers={[
              mods.font({ size: 17 }),
              mods.imageScale("large"),
              mods.foregroundStyle(colors.ink),
              mods.frame({ width: 24, height: 24 }),
            ]}
          />
        </swift.Button>
      </swift.Host>
    </Cell>
  );
}

/** The system's symbol at a bar's size, in a 44 circle of the system's interactive glass (SwiftUI). */
function SwiftGlass({
  sf,
  weight,
  scale = "large",
  pt = 17,
}: {
  sf: "xmark" | "chevron.left";
  weight: Weight;
  scale?: "medium" | "large";
  pt?: number;
}) {
  const { colors, scheme } = useTheme();
  if (!swift || !mods) return <Cell />;
  return (
    <Cell>
      <swift.Host style={styles.host} alignment="center" colorScheme={scheme}>
        <swift.Image
          systemName={sf}
          onPress={noop}
          modifiers={[
            mods.font({ size: pt, weight }),
            mods.imageScale(scale),
            mods.foregroundStyle(colors.ink),
            mods.frame({ width: 44, height: 44 }),
            mods.glassEffect({ glass: { variant: "regular", interactive: true }, shape: "circle" }),
          ]}
        />
      </swift.Host>
    </Cell>
  );
}

/** The system's symbol drawn by expo-image (its medium scale) in a 44 circle of expo-glass-effect's glass. */
function NativeGlass({ sf, pt, weight = "regular" }: { sf: "xmark" | "chevron.left"; pt: number; weight?: Weight }) {
  const { colors, scheme } = useTheme();
  return (
    <Cell>
      <GlassView glassEffectStyle="regular" isInteractive colorScheme={scheme} style={styles.glass}>
        <Image
          source={`sf:${sf}`}
          tintColor={colors.ink}
          contentFit="none"
          style={{ width: 40, height: 40, fontSize: pt, fontWeight: FONT_WEIGHT[weight] } as never}
        />
      </GlassView>
    </Cell>
  );
}

/** The candidates, row by row, four to a row. */
export function CloseLab() {
  const { colors } = useTheme();
  return (
    <ScrollView
      style={[styles.fill, { backgroundColor: colors.grouped }]}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.body}
    >
      <Row>
        <SwiftClose size="small" />
        <SwiftClose size="regular" />
        <SwiftClose size="large" />
        <SwiftClose size="extraLarge" />
      </Row>
      <Row>
        <SwiftLabeled size="regular" sf="xmark" />
        <SwiftLabeled size="large" sf="xmark" />
        <SwiftLabeled size="extraLarge" sf="xmark" />
        <SwiftLabeled size="large" sf="xmark" large />
      </Row>
      <Row>
        <SwiftFramed size="mini" />
        <SwiftFramed size="small" />
        <SwiftFramed size="regular" />
        <SwiftFramed size="large" />
      </Row>
      <Row>
        <SwiftGlass sf="xmark" weight="regular" />
        <SwiftGlass sf="xmark" weight="medium" />
        <SwiftGlass sf="xmark" weight="semibold" />
        <SwiftGlass sf="xmark" weight="medium" scale="medium" pt={22} />
      </Row>
      <Row>
        <NativeGlass sf="xmark" pt={20} />
        <NativeGlass sf="xmark" pt={21} />
        <NativeGlass sf="xmark" pt={22} />
        <NativeGlass sf="xmark" pt={23} />
      </Row>
      <Row>
        <NativeGlass sf="xmark" pt={22} weight="medium" />
        <NativeGlass sf="xmark" pt={22} weight="semibold" />
        <Cell>
          <IconButton icon="x" plate label="Fechar" onPress={noop} />
        </Cell>
        <Cell>
          <IconButton icon="back" plate label="Voltar" onPress={noop} />
        </Cell>
      </Row>
      <Row>
        <SwiftGlass sf="chevron.left" weight="regular" />
        <SwiftGlass sf="chevron.left" weight="medium" />
        <SwiftGlass sf="chevron.left" weight="semibold" />
        <NativeGlass sf="chevron.left" pt={22} />
      </Row>
      <Row>
        <SwiftLabeled size="regular" sf="chevron.left" />
        <SwiftLabeled size="large" sf="chevron.left" />
        <SwiftLabeled size="extraLarge" sf="chevron.left" />
        <NativeGlass sf="chevron.left" pt={22} weight="medium" />
      </Row>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  body: { paddingTop: 8, paddingBottom: 40, alignItems: "center" },
  row: { flexDirection: "row" },
  cell: { width: CELL_W, height: CELL_H, alignItems: "center", justifyContent: "center" },
  host: { width: CELL_W - 8, height: CELL_H - 8 },
  glass: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
});
