import type { ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { IconButton } from "@/ui";
import { BarButton } from "@/ui/BarButton";
import { useTheme } from "@/ui/theme";

/**
 * Measuring builds only: round close and back buttons drawn several ways, in cells of one size, so a picture can be
 * measured against the system's own bar buttons (the sheet's close, the pushed screen's back): the kit's bar button,
 * SwiftUI's glass button around a label of the bar's size (its color from the tint or the style), and the glass circle
 * with the symbol's color from a hierarchical style. Each candidate sits in the middle of its cell.
 */

const swift = Platform.OS === "ios" ? (require("@expo/ui/swift-ui") as typeof import("@expo/ui/swift-ui")) : null;
const mods =
  Platform.OS === "ios"
    ? (require("@expo/ui/swift-ui/modifiers") as typeof import("@expo/ui/swift-ui/modifiers"))
    : null;

const CELL_W = 96;
const CELL_H = 80;
const noop = () => {};

type Paint = "tint" | "style" | "none" | "primary";

function Cell({ children }: { children?: ReactNode }) {
  return <View style={styles.cell}>{children}</View>;
}

function Row({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>;
}

/** SwiftUI's glass button (round) around the symbol at the bar's size in a frame of `frame`: 44 with the style's room. */
function GlassButton({
  sf,
  weight,
  paint,
  size = "regular",
  frame = 30,
}: {
  sf: "xmark" | "chevron.left";
  weight: "medium" | "semibold";
  paint: Paint;
  size?: "small" | "regular";
  frame?: number;
}) {
  const { colors, scheme } = useTheme();
  if (!swift || !mods) return <Cell />;
  const color =
    paint === "tint"
      ? [mods.tint(colors.ink)]
      : paint === "style"
        ? [mods.foregroundStyle(colors.ink)]
        : paint === "primary"
          ? [mods.foregroundStyle({ type: "hierarchical", style: "primary" })]
          : [];
  return (
    <Cell>
      <swift.Host style={styles.host} alignment="center" colorScheme={scheme}>
        <swift.Button
          onPress={noop}
          modifiers={[
            mods.buttonStyle("glass"),
            mods.buttonBorderShape("circle"),
            mods.controlSize(size),
            ...(paint === "tint" ? color : []),
          ]}
        >
          <swift.Image
            systemName={sf}
            modifiers={[
              mods.font({ size: 17, weight }),
              mods.imageScale("large"),
              ...(paint === "tint" ? [] : color),
              mods.frame({ width: frame, height: frame }),
            ]}
          />
        </swift.Button>
      </swift.Host>
    </Cell>
  );
}

/** The glass circle around the symbol (the kit's bar button's drawing), its color from a hierarchical style. */
function GlassPrimary({ sf, weight }: { sf: "xmark" | "chevron.left"; weight: "medium" | "semibold" }) {
  const { scheme } = useTheme();
  if (!swift || !mods) return <Cell />;
  return (
    <Cell>
      <swift.Host style={styles.host} alignment="center" colorScheme={scheme}>
        <swift.Image
          systemName={sf}
          modifiers={[
            mods.font({ size: 17, weight }),
            mods.imageScale("large"),
            mods.foregroundStyle({ type: "hierarchical", style: "primary" }),
            mods.frame({ width: 44, height: 44 }),
            mods.glassEffect({ glass: { variant: "regular", interactive: true }, shape: "circle" }),
            mods.onTapGesture(noop),
          ]}
        />
      </swift.Host>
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
        <Cell>
          <BarButton icon="x" label="Fechar" onPress={noop} />
        </Cell>
        <Cell>
          <BarButton icon="back" label="Voltar" onPress={noop} />
        </Cell>
        <Cell>
          <BarButton icon="plus" label="Novo" onPress={noop} />
        </Cell>
        <Cell>
          <IconButton icon="x" plate label="Fechar" onPress={noop} />
        </Cell>
      </Row>
      <Row>
        <GlassButton sf="xmark" weight="medium" paint="tint" />
        <GlassButton sf="xmark" weight="medium" paint="style" />
        <GlassButton sf="xmark" weight="medium" paint="none" />
        <GlassButton sf="xmark" weight="medium" paint="tint" size="small" frame={34} />
      </Row>
      <Row>
        <GlassPrimary sf="xmark" weight="medium" />
        <GlassButton sf="xmark" weight="medium" paint="primary" />
        <GlassPrimary sf="chevron.left" weight="semibold" />
        <GlassButton sf="chevron.left" weight="semibold" paint="tint" />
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
});
