import {
  Box,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuPopup,
  Host,
  Text as MaterialText,
} from "@expo/ui/jetpack-compose";
import { useMemo, useState } from "react";
import { Image, type ImageSourcePropType, Pressable, StyleSheet, View } from "react-native";
import { haptics } from "@/ui/haptics";
import { tabGlyphSvg } from "@/ui/tabGlyphs";
import { rasterize } from "@/ui/tabIcons";
import { useTheme } from "@/ui/theme";
import { DOCK, type DockSection, type SectionButtonProps } from "./logic";
import { dockSurface } from "./surface";

/** Material's icon size in a 48dp button. */
const GLYPH = 24;

/** Each section's glyph (Google's symbol where it has one, as the tabs drew), made once. */
const glyphs = new Map<DockSection, ImageSourcePropType | null>();
function glyphOf(section: DockSection): ImageSourcePropType | null {
  if (!glyphs.has(section)) {
    let image: ImageSourcePropType | null = null;
    try {
      image = rasterize(tabGlyphSvg(section, false, "#000000", true), GLYPH);
    } catch {
      image = null;
    }
    glyphs.set(section, image);
  }
  return glyphs.get(section) ?? null;
}

/**
 * Android: a Material button on the bar's surface with the system's ripple. A tap goes to the section shown; a hold
 * opens Material's own menu (Compose's, anchored to the button and opening over it), felt as it opens.
 */
export function SectionButton({ shown, label, rows, onPress }: SectionButtonProps) {
  const { colors, scheme } = useTheme();
  const [open, setOpen] = useState(false);
  const glyph = glyphOf(shown);
  const ripple = useMemo(() => ({ color: colors.plate, borderless: false }), [colors.plate]);
  const pick = (go: () => void) => {
    setOpen(false);
    go();
  };
  return (
    <View style={[styles.circle, dockSurface(colors)]}>
      {/* The menu's anchor: Compose places the popup against this box, the button's own size. */}
      <Host style={StyleSheet.absoluteFill} colorScheme={scheme} pointerEvents="none">
        <Box>
          <DropdownMenuPopup expanded={open} onDismissRequest={() => setOpen(false)} anchorPosition="above">
            <DropdownMenuGroup>
              {rows.map((row) => (
                <DropdownMenuItem key={row.key} onClick={() => pick(row.onPress)}>
                  <DropdownMenuItem.Text>
                    <MaterialText>{row.label}</MaterialText>
                  </DropdownMenuItem.Text>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuPopup>
        </Box>
      </Host>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        android_ripple={ripple}
        onPress={onPress}
        onLongPress={() => {
          haptics.medium();
          setOpen(true);
        }}
        style={styles.press}
      >
        {glyph ? <Image source={glyph} tintColor={colors.ink} style={styles.glyph} /> : null}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { width: DOCK.height, height: DOCK.height, borderRadius: DOCK.height / 2, overflow: "hidden" },
  press: { flex: 1, alignItems: "center", justifyContent: "center" },
  glyph: { width: GLYPH, height: GLYPH },
});
