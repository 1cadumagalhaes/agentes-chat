import { Button, Divider, Host, Image, Menu } from "@expo/ui/swift-ui";
import { accessibilityLabel, contentShape, frame, menuOrder, shapes } from "@expo/ui/swift-ui/modifiers";
import { Fragment } from "react";
import { StyleSheet } from "react-native";
import { Glass } from "@/ui/Glass";
import type { SFSymbolName } from "@/ui/icons.sf";
import { useTheme } from "@/ui/theme";
import { DOCK, type DockRow, type SectionButtonProps } from "./logic";

/** The system's symbols, as its own bars draw them: outline. Agentes has no drawing there; a face stands for it. */
const SF: Record<DockRow["key"], SFSymbolName> = {
  chats: "bubble.left.and.bubble.right",
  drive: "folder",
  agents: "face.smiling",
  activity: "tray",
  connectors: "puzzlepiece.extension",
};

/**
 * iOS: the system's own menu button (SwiftUI's `Menu` with a primary action) on our glass. A tap is the primary
 * action; a hold opens the system's menu, where a finger can slide to a row and let go. The rows keep the order they
 * are given whichever way the menu opens (`menuOrder`): over the bar the system would list them bottom-up.
 */
export function SectionButton({ shown, label, rows, onPress }: SectionButtonProps) {
  const { colors, scheme } = useTheme();
  return (
    <Glass liquid interactive={false} style={styles.circle}>
      <Host style={StyleSheet.absoluteFill} colorScheme={scheme}>
        <Menu
          onPrimaryAction={onPress}
          modifiers={[menuOrder("fixed"), accessibilityLabel(label)]}
          label={
            <Image
              systemName={SF[shown]}
              size={20}
              color={colors.ink}
              // The whole circle takes the touch, not the symbol's own outline.
              modifiers={[frame({ width: DOCK.height, height: DOCK.height }), contentShape(shapes.circle())]}
            />
          }
        >
          {rows.map((row) => (
            <Fragment key={row.key}>
              {row.apart ? <Divider /> : null}
              <Button label={row.label} systemImage={SF[row.key]} onPress={row.onPress} />
            </Fragment>
          ))}
        </Menu>
      </Host>
    </Glass>
  );
}

const styles = StyleSheet.create({
  circle: { width: DOCK.height, height: DOCK.height, borderRadius: DOCK.height / 2 },
});
