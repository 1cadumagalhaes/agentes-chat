import { formatInt } from "@agenteschat/client/lib/format";
import type { MaterialColors, SnackbarHostRef } from "@expo/ui/jetpack-compose";
import { useLocalSearchParams } from "expo-router";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, ScrollView, type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTour } from "@/features/preview/tour";
import { PushedHeader } from "@/features/shared/parts";
import {
  Button,
  Chip,
  Count,
  Filters,
  GroupedList,
  GroupedRow,
  Icon,
  IconButton,
  type IconName,
  SCREEN_X,
  SearchField,
  SectionHeader,
  Segmented,
  Tag,
  TOOL_H,
  TOUCH,
  Toggle,
  useToast,
} from "@/ui";
import { FAB_MARGIN, FAB_SIZE, Fab } from "@/ui/Fab";
import { type AppColors, appColors, type Scheme, skyAccent, withAccent } from "@/ui/palette";
import { useToastAnchor } from "@/ui/Toast";
import { useTheme } from "@/ui/theme";

/** Which look the twin page draws its controls in (`?look=`). */
type Look = "rn" | "compose";

/**
 * Measuring builds only: the kit's page of controls (`KitControls`) or, on Android with `?look=rn` or
 * `?look=compose`, its twin (`ControlsTwin`): the same controls drawn twice, to be pictured side by side.
 */
export default function PreviewKitControls() {
  const { look } = useLocalSearchParams<{ look?: string }>();
  // Both looks are Android's: Compose has no iOS form, and the React Native one is its Material 3 restyle. Any other
  // link, and every link on iOS, shows the page as it was.
  const twin: Look | null = Platform.OS === "android" && (look === "rn" || look === "compose") ? look : null;
  if (!twin) return <KitControls />;
  return (
    <>
      <PushedHeader title="Ajustes" />
      <ControlsTwin look={twin} />
    </>
  );
}

/**
 * Measuring builds only: a page pushed over the kit's root, with the system's bar, its back and two buttons in it
 * ("+" and the more menu), on the grouped gray: rows of every kind, the buttons, chips, a switch, icon buttons and
 * counts, then a toast.
 */
function KitControls() {
  const toast = useToast();
  const [on, setOn] = useState(false);
  useTour([{ name: "controls-toast", ms: 2200, run: () => toast({ title: "Link copiado", icon: "check" }) }], 3000);
  return (
    <>
      <PushedHeader
        title="Conectores"
        grouped
        actions={[
          { icon: "plus", sf: "plus", label: "Adicionar", onPress: () => {} },
          { icon: "more", sf: "ellipsis", label: "Mais", onPress: () => {} },
        ]}
      />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.body}>
        <GroupedList>
          <GroupedRow icon="plug" label="GitHub" sub="3 ferramentas" chevron onPress={() => {}} />
          <GroupedRow
            icon="mail"
            label="E-mail da equipe"
            sub="Precisa reconectar"
            subTone="amber"
            chevron
            onPress={() => {}}
          />
          <GroupedRow icon="calendar" label="Agenda" value="Ligado" chevron onPress={() => {}} />
          <GroupedRow icon="key" label="Senhas" checked onPress={() => {}} />
          <GroupedRow icon="trash" label="Remover conector" danger onPress={() => {}} />
        </GroupedList>
        <SectionHeader title="Botões" />
        <View style={styles.stack}>
          <Button variant="primary" label="Conectar" onPress={() => {}} wide />
          <Button variant="secondary" label="Testar conexão" icon="bolt" onPress={() => {}} wide />
          <View style={styles.row}>
            <Button variant="ghost" size="sm" label="Cancelar" onPress={() => {}} />
            <Button variant="text" size="sm" label="Saiba mais" onPress={() => {}} />
            <Button variant="primary" size="sm" label="Salvar" onPress={() => {}} />
          </View>
        </View>
        <SectionHeader title="Marcas" />
        <View style={[styles.row, styles.pad]}>
          <Chip icon="agent" label="Atlas" />
          <Chip icon="clock" label="Esperando" tone="wait" />
          <Tag label="Beta" />
          <Count value={3} inverted />
          <Count value={128} max={99} inverted />
        </View>
        <View style={[styles.row, styles.pad]}>
          <IconButton icon="search" label="Buscar" onPress={() => {}} />
          <IconButton icon="plus" label="Novo" plate onPress={() => {}} />
          <IconButton icon="more" label="Mais" small onPress={() => {}} />
        </View>
        <View style={styles.pad}>
          <Toggle value={on} onChange={setOn} label="Avisar quando um agente terminar" />
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  body: { paddingBottom: 40, gap: 8 },
  stack: { paddingHorizontal: SCREEN_X, gap: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" },
  pad: { paddingHorizontal: SCREEN_X, paddingVertical: 6 },
});

/**
 * Jetpack Compose's Material 3 views through Expo UI, loaded only on Android (as the bar's menu loads them,
 * `BarMenu`).
 */
const compose =
  Platform.OS === "android" ? (require("@expo/ui/jetpack-compose") as typeof import("@expo/ui/jetpack-compose")) : null;
const mod =
  Platform.OS === "android"
    ? (require("@expo/ui/jetpack-compose/modifiers") as typeof import("@expo/ui/jetpack-compose/modifiers"))
    : null;

/**
 * Compose's palette seed. Fixed, so a role left unset is the same on every phone (without one, Android 12 and later
 * take the wallpaper's), and Expo UI keeps the palette per scheme and seed instead of asking the system on every mount.
 */
const M3_SEED = "#0063d1";

/** Material 3's color roles in the app's colors: every role the Compose controls on this page read. */
function m3Roles(colors: AppColors, scheme: Scheme): Record<string, string> {
  // The snackbar's action: the accent at the step that reads on the inverse surface, as the React Native snackbar's.
  const other: Scheme = scheme === "dark" ? "light" : "dark";
  const otherAgent = withAccent(appColors(other, "android"), other, skyAccent()).agent;
  return {
    primary: colors.ink,
    onPrimary: colors.bg,
    primaryContainer: colors.ink,
    onPrimaryContainer: colors.bg,
    secondary: colors.ink,
    onSecondary: colors.bg,
    secondaryContainer: colors.tonal,
    onSecondaryContainer: colors.ink,
    background: colors.bg,
    onBackground: colors.ink,
    surface: colors.bg,
    onSurface: colors.ink,
    surfaceVariant: colors.sunken,
    onSurfaceVariant: colors.muted,
    surfaceTint: "transparent",
    surfaceBright: colors.bg,
    surfaceDim: colors.sunken,
    surfaceContainerLowest: colors.bg,
    surfaceContainerLow: colors.bg,
    surfaceContainer: colors.chrome,
    surfaceContainerHigh: colors.tonal,
    surfaceContainerHighest: colors.tonal,
    outline: colors.lineStrong,
    outlineVariant: colors.separator,
    error: colors.danger,
    onError: colors.bg,
    inverseSurface: scheme === "dark" ? colors.ink : colors.ink2,
    inverseOnSurface: colors.bg,
    inversePrimary: scheme === "dark" ? otherAgent : colors.agent2,
    scrim: colors.scrim,
  };
}

/**
 * A Compose Host in the app's scheme and colors, the seed fixed: one per group of controls, never one per list row (each
 * is a view of Compose's own, with its own palette).
 */
function M3Host({
  children,
  style,
  matchContents,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  matchContents: boolean | { vertical?: boolean; horizontal?: boolean };
}) {
  const { colors, scheme } = useTheme();
  // Expo UI types the roles as "#RRGGBBAA"; the Host passes each through processColor, so rgba() works as well.
  const roles = useMemo(() => m3Roles(colors, scheme) as unknown as Partial<MaterialColors>, [colors, scheme]);
  if (!compose) return null;
  const { Host } = compose;
  return (
    <Host colorScheme={scheme} seedColor={M3_SEED} colorOverrides={roles} matchContents={matchContents} style={style}>
      {children}
    </Host>
  );
}

/** The kit's own stand-in words: the choice's segments, the filter chips and the switches' rows. */
const VIEWS = [
  { key: "all", label: "Todas", count: 12 },
  { key: "agents", label: "Com agentes", count: 4 },
  { key: "people", label: "Pessoas" },
];
const CHATS = [
  { key: "all", label: "Todas" },
  { key: "atlas", label: "Atlas" },
  { key: "marketing", label: "Marketing" },
  { key: "theo", label: "Theo" },
  { key: "ada", label: "Ada" },
];
const ROWS = [
  { key: "notify", label: "Avisar quando um agente terminar" },
  { key: "dark", label: "Tema escuro" },
] as const;
type RowKey = (typeof ROWS)[number]["key"];

/**
 * How far the chips' target reaches over and under their row, as `Filters` spaces it: the screens set the 32 chips
 * with 4 under them. Compose's chips hold their 48 target themselves, so their Host takes the same margins.
 */
const CHIP_SLOP = (TOUCH - TOOL_H) / 2;

/**
 * Measuring builds only (Android): one page of controls in one look, with the same words, places and tour in both, so
 * each picture pairs with the other look's. `rn`: the app's own, its Material 3 restyle (the connected choice, the
 * search field, the filter chips, the switch rows, the FAB and the snackbar). `compose`: Material 3's own through
 * Expo UI's Jetpack Compose views, in the app's colors (`M3Host`): a segmented button row, the docked search bar,
 * filter chips, list rows with a switch, the extended FAB and a snackbar host.
 */
function ControlsTwin({ look }: { look: Look }) {
  const { colors } = useTheme();
  const { i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const snackbar = useRef<SnackbarHostRef>(null);
  const [q, setQ] = useState("");
  const [view, setView] = useState("all");
  const [chat, setChat] = useState("atlas");
  const [on, setOn] = useState<Record<RowKey, boolean>>({ notify: true, dark: false });
  const [extended, setExtended] = useState(true);
  const setRow = (key: RowKey, value: boolean) => setOn((now) => ({ ...now, [key]: value }));
  // The FAB's bottom edge over the window's: 16 over the system's navigation.
  const foot = FAB_MARGIN + insets.bottom;
  // The React Native snackbar keeps 12 over the FAB, as Compose's Scaffold stacks its own over one.
  useToastAnchor(look === "rn" ? { height: foot + FAB_SIZE } : null);
  useTour(
    [
      { name: `${look}-rest`, ms: 3000 },
      {
        name: `${look}-snackbar`,
        ms: 3000,
        run: () => {
          // The long time, so it is still up for the next picture.
          if (look === "compose") {
            void snackbar.current?.showSnackbar({
              message: "Precisa reconectar",
              actionLabel: "Conectar",
              duration: "long",
            });
          } else {
            toast({ title: "Precisa reconectar", action: { label: "Conectar", onPress: () => {} } });
          }
        },
      },
      {
        name: `${look}-changed`,
        ms: 3000,
        run: () => {
          setView("agents");
          setChat("marketing");
          setOn({ notify: false, dark: true });
          setExtended(false);
        },
      },
      { name: "done", ms: 0 },
    ],
    // Late enough for the Hosts' sizes, which reach React Native after Compose has laid them out.
    2500,
  );
  // The list's end keeps clear of the FAB, as a tab root's list does (`FAB_ROOM`).
  const room = { paddingBottom: foot + FAB_SIZE + FAB_MARGIN };
  if (look === "rn") {
    return (
      <View style={[twinStyles.page, { backgroundColor: colors.bg }]}>
        <ScrollView contentContainerStyle={room}>
          <View style={twinStyles.top}>
            <Segmented wide items={VIEWS} value={view} onChange={setView} />
            <SearchField value={q} onChangeText={setQ} placeholder="Buscar" />
          </View>
          <SectionHeader title="Conversas" />
          <Filters items={CHATS} value={chat} onChange={setChat} />
          <SectionHeader title="Preferências" />
          {ROWS.map((r) => (
            <Toggle key={r.key} label={r.label} value={on[r.key]} onChange={(value) => setRow(r.key, value)} />
          ))}
        </ScrollView>
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { bottom: insets.bottom }]}>
          <Fab icon="plus" label="Novo" extended={extended} onPress={() => setExtended((e) => !e)} />
        </View>
      </View>
    );
  }
  if (!compose || !mod) return null;
  const {
    Column,
    DockedSearchBar,
    ExtendedFloatingActionButton,
    FilterChip,
    ListItem,
    RNHostView,
    Row,
    SegmentedButton,
    SingleChoiceSegmentedButtonRow,
    SnackbarHost,
    Switch,
    Text: Label,
  } = compose;
  // Our glyphs in Compose's slots, hosted as the bar's menu hosts them (`BarMenu`): React Native draws them, so each
  // takes its state's color by hand.
  const glyph = (name: IconName, color: string, size = 24) => (
    <RNHostView matchContents>
      <Icon name={name} size={size} color={color} />
    </RNHostView>
  );
  // Compose's text in a slot takes no type style from its control: each sets its own.
  return (
    <View style={[twinStyles.page, { backgroundColor: colors.bg }]}>
      <ScrollView contentContainerStyle={room}>
        <View style={twinStyles.top}>
          <M3Host matchContents={{ vertical: true }} style={twinStyles.choice}>
            <SingleChoiceSegmentedButtonRow modifiers={[mod.fillMaxWidth()]}>
              {VIEWS.map((v) => (
                <SegmentedButton key={v.key} selected={v.key === view} onClick={() => setView(v.key)}>
                  <SegmentedButton.Label>
                    {/* No line limit: the picture shows how a long label fits its third. */}
                    <Label style={{ typography: "labelLarge" }}>
                      {v.count === undefined ? v.label : `${v.label} ${formatInt(i18n.language, v.count)}`}
                    </Label>
                  </SegmentedButton.Label>
                </SegmentedButton>
              ))}
            </SingleChoiceSegmentedButtonRow>
          </M3Host>
          <M3Host matchContents={{ vertical: true }} style={twinStyles.stretch}>
            <DockedSearchBar modifiers={[mod.fillMaxWidth()]}>
              <DockedSearchBar.LeadingIcon>{glyph("search", colors.ink)}</DockedSearchBar.LeadingIcon>
              <DockedSearchBar.Placeholder>
                <Label style={{ typography: "bodyLarge" }}>Buscar</Label>
              </DockedSearchBar.Placeholder>
            </DockedSearchBar>
          </M3Host>
        </View>
        <SectionHeader title="Conversas" />
        <M3Host matchContents={{ vertical: true }} style={twinStyles.chips}>
          <Row
            horizontalArrangement={{ spacedBy: 8 }}
            modifiers={[mod.horizontalScroll(), mod.padding(SCREEN_X, 0, SCREEN_X, 0)]}
          >
            {CHATS.map((c) => (
              <FilterChip key={c.key} selected={c.key === chat} onClick={() => setChat(c.key)}>
                {/* Compose's filter chip has no check of its own: the chosen one gets ours. */}
                {c.key === chat ? (
                  <FilterChip.LeadingIcon>{glyph("check", colors.ink, 18)}</FilterChip.LeadingIcon>
                ) : null}
                <FilterChip.Label>
                  <Label style={{ typography: "labelLarge" }}>{c.label}</Label>
                </FilterChip.Label>
              </FilterChip>
            ))}
          </Row>
        </M3Host>
        <SectionHeader title="Preferências" />
        <M3Host matchContents={{ vertical: true }} style={twinStyles.stretch}>
          <Column>
            {ROWS.map((r) => (
              <ListItem
                key={r.key}
                modifiers={[mod.toggleable(on[r.key], () => setRow(r.key, !on[r.key]), { role: "switch" })]}
              >
                <ListItem.HeadlineContent>
                  <Label style={{ typography: "bodyLarge" }}>{r.label}</Label>
                </ListItem.HeadlineContent>
                <ListItem.TrailingContent>
                  {/* No onCheckedChange: the row is the switch, to a finger and to TalkBack. */}
                  <Switch value={on[r.key]}>
                    {on[r.key] ? <Switch.ThumbContent>{glyph("check", colors.ink, 16)}</Switch.ThumbContent> : null}
                  </Switch>
                </ListItem.TrailingContent>
              </ListItem>
            ))}
          </Column>
        </M3Host>
      </ScrollView>
      {/* Scaffold's order: the snackbar right over the FAB (Compose pads it 12 all round). */}
      <View
        pointerEvents="box-none"
        style={[StyleSheet.absoluteFill, twinStyles.foot, { paddingBottom: foot + FAB_SIZE }]}
      >
        <M3Host matchContents={{ vertical: true }} style={twinStyles.stretch}>
          <SnackbarHost ref={snackbar} />
        </M3Host>
      </View>
      <M3Host matchContents style={[twinStyles.fab, { bottom: foot }]}>
        {/* Compose takes the extended FAB's label away from TalkBack, so the button is named here. */}
        <ExtendedFloatingActionButton
          expanded={extended}
          onClick={() => setExtended((e) => !e)}
          modifiers={[mod.semantics({ contentDescription: "Novo" })]}
        >
          <ExtendedFloatingActionButton.Icon>{glyph("plus", colors.bg)}</ExtendedFloatingActionButton.Icon>
          <ExtendedFloatingActionButton.Text>
            <Label style={{ typography: "labelLarge" }}>Novo</Label>
          </ExtendedFloatingActionButton.Text>
        </ExtendedFloatingActionButton>
      </M3Host>
    </View>
  );
}

const twinStyles = StyleSheet.create({
  page: { flex: 1 },
  // The choice and the search field under the bar, as on the kit's root.
  top: { paddingHorizontal: SCREEN_X, paddingTop: 8, gap: 12 },
  stretch: { alignSelf: "stretch" },
  // Compose lays each 40dp segment out in a 48dp touch row: the extra room goes outside, as our group's slop does, so
  // everything under it lines up with the other look's picture.
  choice: { alignSelf: "stretch", marginVertical: -(TOUCH - 40) / 2 },
  chips: { alignSelf: "stretch", marginTop: -CHIP_SLOP, marginBottom: 4 - CHIP_SLOP },
  foot: { justifyContent: "flex-end" },
  fab: { position: "absolute", right: FAB_MARGIN },
});
