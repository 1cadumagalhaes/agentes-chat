import { GlassContainer } from "expo-glass-effect";
import { useSegments } from "expo-router";
import { type Ref, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BackHandler,
  type LayoutChangeEvent,
  Platform,
  Pressable,
  Text as RNText,
  StyleSheet,
  TextInput,
  type TextInputInstance,
  useWindowDimensions,
  View,
} from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { TAB_BADGE, tabBadge } from "@/lib/nav";
import { readValueSync, STORED, writeValue } from "@/lib/storage";
import { Count } from "@/ui/Count";
import { activeWindowFold } from "@/ui/fold-room";
import { Glass, liquidHere } from "@/ui/Glass";
import { haptics } from "@/ui/haptics";
import { Icon } from "@/ui/Icon";
import { router } from "@/ui/navigation";
import { systemText } from "@/ui/Text";
import { useWide, useWindowFold } from "@/ui/TwoPane";
import { motion, useReducedMotion, useTheme } from "@/ui/theme";
import { paneFrames } from "@/ui/two-pane";
import { CONNECTORS_SHEET } from "../connectors/nav";
import { searchField, useSearchField } from "../search/field";
import { useLatest } from "../shared/parts";
import { AlongCapsule } from "../work-along/WorkAlong";
import { DockGlyph } from "./Glyph";
import {
  cellAt,
  DOCK,
  DOCK_HREF,
  DOCK_LABEL,
  type DockPlace,
  type DockSection,
  dockBottom,
  dockCount,
  dockPlace,
  dockRowCount,
  HOLD_MS,
  SEARCH_HREF,
  SLIDE_SLOP,
  STRIP,
  STRIP_CELLS,
  type StripCell,
  sectionOf,
  stripCells,
  stripWidth,
} from "./logic";
import { dockSurface } from "./surface";

const IOS = Platform.OS === "ios";
const H = DOCK.height;
const R = H / 2;

/** The bar never grows past a phone's width. */
const MAX_WIDTH = 560;

/** The two shapes trade widths on one spring: it settles where it goes, with the least of an overshoot. */
const SNAP = motion.snap;
/** The mark under a sliding finger follows it this fast (ms): quick enough to feel held, slow enough to be seen. */
const FOLLOW_MS = 120;

/** A step under a sliding finger, felt once per cell. Module-level: handed to the UI thread as it is. */
const tick = () => haptics.selection();

const labelOf = (cell: StripCell) => (cell === "connectors" ? "mobile.connectors.title" : DOCK_LABEL[cell]);

/**
 * What a measuring build's scripted preview does to the bar, with nobody at the screen (`app/preview`): the same
 * ways in a finger has.
 */
export interface DockRemote {
  /** A tap on the round button. */
  press(): void;
  /** A tap on the folded field's magnifier, or outside an open strip. */
  dismiss(): void;
  /** A held finger over a cell of the open strip, or none. */
  hold(index: number | null): void;
  /** A cell chosen. */
  pick(cell: StripCell): void;
  /** Each cell's left and width in the strip, as laid out. */
  frames(): number[];
}

export interface DockProps {
  /** What is new in each section (Conversas' unread conversations, what waits on you in Caixa). */
  counts: Partial<Record<DockSection, number>>;
  /** Long work or something waiting goes along: its line stands over the bar. */
  along: boolean;
  /** Where the tabs it moves between stand (a measuring build's preview has its own under `/preview`). */
  base?: string;
  /** A measuring build's preview drives it through this, and may slow its spring to look at it. */
  remote?: Ref<DockRemote>;
  slow?: number;
}

/**
 * The bar at the foot of the tab roots, in place of the system's tab bar (hidden; its tabs still hold the screens).
 *
 * At rest: a round button with the section in view and the search field beside it. A tap on the button opens it into
 * a strip of the sections (and Conectores) while the field folds to its magnifier. In the strip the section in view
 * shows its name beside its glyph and the others only their glyph, so five fit a phone without crowding; the two shapes trade widths on one
 * spring, their contents crossing over as they pass. Holding the button opens the strip under the finger, which can
 * slide to a section and let go: one gesture, a step felt at each cell. A tap outside, the magnifier or Android's
 * back closes it.
 *
 * The field is the search's own: a tap puts the keyboard up and opens the search, the bar rides the keyboard, and the
 * screen above answers what is typed (`features/search/field`). In the search the button goes back to the section.
 *
 * iOS draws both shapes in the system's glass, inside one glass container, and the glass answers the touch itself;
 * Android in Material's raised surface with its ripple. Everything that moves runs on the UI thread from one shared
 * value; with Reduce Motion the shapes change places at once. A tab change is the system's own: no animation of ours.
 *
 * Where two panes show (a large screen, an unfolded phone: ADR 0212) it stands at the foot of the list's pane, so it
 * never lies over the detail beside it nor across a fold.
 */
export function Dock({ counts, along, base = "", remote, slow = 1 }: DockProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const safe = useSafeAreaInsets();
  const segments = useSegments();
  const { q } = useSearchField();
  const input = useRef<TextInputInstance | null>(null);
  const MORPH = useMemo(() => (slow > 1 ? { ...SNAP, duration: SNAP.duration * slow } : SNAP), [slow]);
  const hrefOf = useCallback(
    (to: DockSection) => (DOCK_HREF[to] === "/" ? base || "/" : `${base}${DOCK_HREF[to]}`),
    [base],
  );
  const searchHref = `${base}${SEARCH_HREF}`;

  // The place in view; a screen pushed over the tabs covers the bar, which keeps the place it had.
  const seen = dockPlace(segments);
  const [place, setPlace] = useState<DockPlace>(seen ?? "chats");
  if (seen && seen !== place) setPlace(seen);
  const searching = place === "search";

  // The section the button shows: the last one in view, kept on this phone.
  const [section, setSection] = useState<DockSection>(() => sectionOf(readValueSync(STORED.dockSection)));
  if (!searching && place !== section) setSection(place);
  useEffect(() => {
    void writeValue(STORED.dockSection, section === "chats" ? null : section);
  }, [section]);

  // The row's width, as laid out: the shapes' frames are worked out from it on the UI thread.
  const [row, setRow] = useState(0);
  const rowWidth = useSharedValue(0);
  const onRowLayout = (e: LayoutChangeEvent) => {
    const width = Math.round(e.nativeEvent.layout.width);
    if (width === row) return;
    rowWidth.set(width);
    setRow(width);
  };
  const strip = stripWidth(row);
  // Each cell's left and width in the strip, as laid out: the finger and the mark under it read them.
  const laid = useRef<number[]>(STRIP_CELLS.flatMap(() => [0, 0]));
  const frames = useSharedValue<number[]>([]);
  const onCellLayout = (index: number, e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    if (laid.current[index * 2] === x && laid.current[index * 2 + 1] === width) return;
    laid.current[index * 2] = x;
    laid.current[index * 2 + 1] = width;
    frames.set([...laid.current]);
  };

  // The cells' widths, set outright: the section in view as wide as its name needs, the others sharing the rest.
  const [label, setLabel] = useState<{ of: DockPlace; width: number } | null>(null);
  const sizes = stripCells(strip, STRIP_CELLS.length, searching ? null : label?.of === place ? label.width : 72);

  // Two panes: the bar keeps to the list's.
  const wide = useWide();
  const win = useWindowDimensions();
  const fold = activeWindowFold(useWindowFold());
  const pane = wide ? paneFrames(win.width, fold).list.width : null;

  // 0: the button and the field; 1: the strip and the magnifier.
  const [open, setOpen] = useState(false);
  const p = useSharedValue(0);
  useEffect(() => {
    p.set(reduced ? (open ? 1 : 0) : withSpring(open ? 1 : 0, MORPH));
  }, [open, reduced, p, MORPH]);
  // A new place closes it (a section chosen, a link followed, the search opened).
  const [openAt, setOpenAt] = useState(place);
  if (openAt !== place) {
    setOpenAt(place);
    if (open) setOpen(false);
  }

  const go = useLatest((to: StripCell) => {
    setOpen(false);
    if (to === "connectors") {
      router.push(CONNECTORS_SHEET as never);
      return;
    }
    if (searching) searchField.cancel();
    if (to !== place) router.navigate(hrefOf(to) as never);
  });

  // A tap on the button: out of the search, back to the section; else the strip opens (or closes).
  const pressButton = () => {
    if (searching) {
      searchField.cancel();
      router.navigate(hrefOf(section) as never);
      return;
    }
    setOpen((was) => !was);
  };

  // Held: the strip opens under the finger, which slides to a cell and lets go there. All of it on the UI thread; React
  // hears of the opening and of the cell chosen.
  const held = useSharedValue(false);
  const sliding = useSharedValue(false);
  const from = useSharedValue(0);
  const hot = useSharedValue(-1);
  const holdOpen = useLatest(() => {
    haptics.medium();
    setOpen(true);
  });
  const pickAt = useLatest((index: number) => {
    const to = STRIP_CELLS[index];
    if (to) go(to);
  });
  const hold = usePanGesture({
    enabled: !searching && row > 0,
    activateAfterLongPress: HOLD_MS,
    onActivate: (e) => {
      "worklet";
      held.set(true);
      sliding.set(false);
      from.set(e.x);
      hot.set(-1);
      scheduleOnRN(holdOpen);
    },
    onUpdate: (e) => {
      "worklet";
      if (!held.get()) return;
      if (!sliding.get()) {
        if (Math.abs(e.x - from.get()) < SLIDE_SLOP) return;
        sliding.set(true);
      }
      hot.set(cellAt(e.x, e.y, frames.get()));
    },
    onFinalize: () => {
      "worklet";
      if (!held.get()) return;
      held.set(false);
      const at = hot.get();
      hot.set(-1);
      if (sliding.get() && at >= 0) scheduleOnRN(pickAt, at);
    },
  });
  const press = useLatest(pressButton);
  useImperativeHandle(
    remote,
    () => ({
      press,
      dismiss: () => setOpen(false),
      hold: (index) => hot.set(index ?? -1),
      pick: (to) => go(to),
      frames: () => [...laid.current],
    }),
    [press, go, hot],
  );
  useAnimatedReaction(
    () => hot.get(),
    (now, was) => {
      if (now >= 0 && was !== null && now !== was) scheduleOnRN(tick);
    },
  );

  // The search: the field takes the touch itself (the keyboard rises with the tap), and the search opens with it. If
  // the tab change took the focus away, it is given back once the search is the place in view.
  const wantsFocus = useRef(false);
  const onFieldFocus = () => {
    searchField.setFocused(true);
    if (searching) return;
    wantsFocus.current = true;
    router.navigate(searchHref as never);
  };
  useEffect(() => {
    if (!searching || !wantsFocus.current) return;
    wantsFocus.current = false;
    const frame = requestAnimationFrame(() => {
      if (!input.current?.isFocused()) input.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [searching]);
  // The magnifier of an open strip: the strip closes and the search opens, the keyboard with it.
  const openSearch = () => {
    setOpen(false);
    wantsFocus.current = true;
    router.navigate(searchHref as never);
  };

  useEffect(() => {
    searchField.attach({ focus: () => input.current?.focus(), blur: () => input.current?.blur() });
    return () => searchField.attach(null);
  }, []);

  // Android's back: an open strip closes; in the search with nothing typed, back to the section. (With words, the
  // search screen's own handler clears them first: it is registered after this one.)
  useEffect(() => {
    if (!open && !searching) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (open) {
        setOpen(false);
        return true;
      }
      searchField.cancel();
      router.navigate(hrefOf(section) as never);
      return true;
    });
    return () => sub.remove();
  }, [open, searching, section, hrefOf]);

  // The frames, from the one value. Left and width, not a scale: a scaled capsule's ends would stretch. Both shapes
  // are out of the flow, so nothing else is laid out again as they move.
  const segStyle = useAnimatedStyle(() => ({
    width: interpolate(p.get(), [0, 1], [H, stripWidth(rowWidth.get())]),
  }));
  const fieldStyle = useAnimatedStyle(() => {
    const w = rowWidth.get();
    const k = p.get();
    return {
      left: interpolate(k, [0, 1], [H + DOCK.gap, w - H]),
      width: interpolate(k, [0, 1], [stripWidth(w), H]),
    };
  });
  // What is inside crosses over as the shapes pass: the one leaving is gone by halfway, the one arriving grows in
  // from the button's side. Never from nothing (0.6 and up).
  const oneStyle = useAnimatedStyle(() => {
    const k = p.get();
    return {
      opacity: interpolate(k, [0, 0.45], [1, 0], Extrapolation.CLAMP),
      transform: [{ scale: interpolate(k, [0, 1], [1, 0.6], Extrapolation.CLAMP) }],
    };
  });
  const stripStyle = useAnimatedStyle(() => {
    const k = p.get();
    return {
      opacity: interpolate(k, [0.35, 1], [0, 1], Extrapolation.CLAMP),
      transform: [{ scale: interpolate(k, [0, 1], [0.6, 1], Extrapolation.CLAMP) }],
    };
  });
  const wordsStyle = useAnimatedStyle(() => ({
    opacity: interpolate(p.get(), [0, 0.4], [1, 0], Extrapolation.CLAMP),
  }));
  const badgeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(p.get(), [0, 0.3], [1, 0], Extrapolation.CLAMP),
  }));
  // The mark under a sliding finger.
  const hotStyle = useAnimatedStyle(() => {
    const at = hot.get();
    const all = frames.get();
    const first = Math.max(at, 0) * 2;
    return {
      opacity: withTiming(at >= 0 ? 1 : 0, { duration: FOLLOW_MS }),
      width: all[first + 1] ?? STRIP.cell,
      transform: [{ translateX: withTiming(all[first] ?? STRIP.inset, { duration: FOLLOW_MS }) }],
    };
  });

  const count = dockCount(counts, place);
  const badge = tabBadge(count);
  const sectionLabel = t(DOCK_LABEL[section]);
  const bottom = dockBottom(Platform.OS, safe.bottom);
  const surface = IOS ? null : dockSurface(colors);
  const ripple = useMemo(() => ({ color: colors.plate }), [colors.plate]);
  const pressed = useCallback(({ pressed: down }: { pressed: boolean }) => (IOS && down ? styles.pressed : null), []);
  // One glass container for both shapes where the system has Liquid Glass: they are sampled together, and blend
  // should they ever come within its spacing of each other.
  const Row = liquidHere ? GlassContainer : View;
  return (
    <>
      {open ? (
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => setOpen(false)}
          accessibilityRole="button"
          accessibilityLabel={t("mobile.common.close")}
        />
      ) : null}
      <KeyboardStickyView
        enabled={searching}
        offset={{ opened: bottom - DOCK.overKeyboard }}
        pointerEvents="box-none"
        style={[styles.room, { bottom }, pane === null ? styles.across : { width: pane }]}
      >
        <View pointerEvents="box-none" style={styles.column}>
          {along ? <AlongCapsule /> : null}
          <View onLayout={onRowLayout} pointerEvents="box-none" style={styles.rowBox}>
            {row > 0 ? (
              <Row {...(liquidHere ? { spacing: DOCK.gap - 2 } : {})} pointerEvents="box-none" style={styles.row}>
                <GestureDetector gesture={hold}>
                  <Animated.View style={[styles.seg, segStyle]}>
                    <Glass liquid style={[styles.fill, surface]}>
                      <View style={styles.clip}>
                        <Animated.View
                          pointerEvents={open ? "auto" : "none"}
                          style={[styles.strip, { width: strip }, stripStyle]}
                        >
                          <Animated.View
                            pointerEvents="none"
                            style={[styles.hot, { backgroundColor: colors.chip }, hotStyle]}
                          />
                          {/* The name of the section in view, measured out of the row at its full width. */}
                          {searching ? null : (
                            <RNText
                              key={place}
                              numberOfLines={1}
                              allowFontScaling={false}
                              accessible={false}
                              importantForAccessibility="no"
                              onLayout={(e) => {
                                const width = Math.ceil(e.nativeEvent.layout.width);
                                if (label?.of !== place || label.width !== width) setLabel({ of: place, width });
                              }}
                              style={[styles.name, styles.measure]}
                            >
                              {t(DOCK_LABEL[place])}
                            </RNText>
                          )}
                          {STRIP_CELLS.map((key, index) => {
                            const chosen = key === place;
                            // The place in view shows its own rows: a count is for what is out of sight.
                            const n = key === "connectors" || chosen ? 0 : dockRowCount(counts[key]);
                            const name = t(labelOf(key));
                            return (
                              <Pressable
                                key={key}
                                onPress={() => go(key)}
                                onLayout={(e) => onCellLayout(index, e)}
                                android_ripple={ripple}
                                accessibilityRole={key === "connectors" ? "button" : "tab"}
                                accessibilityState={{ selected: chosen }}
                                accessibilityLabel={
                                  n > 0 ? t("mobile.tabs.withCount", { label: name, count: tabBadge(n) }) : name
                                }
                                // The names don't grow with the text size, as a tab bar's: a hold shows them large.
                                accessibilityShowsLargeContentViewer
                                accessibilityLargeContentTitle={name}
                                style={(state) => [
                                  styles.cell,
                                  chosen
                                    ? [styles.cellOn, { width: sizes.chosen, backgroundColor: colors.plate }]
                                    : { width: sizes.other },
                                  pressed(state),
                                ]}
                              >
                                <DockGlyph
                                  cell={key}
                                  size={STRIP.glyph}
                                  color={chosen ? colors.ink : colors.muted}
                                  weight={chosen ? "semibold" : "medium"}
                                />
                                {chosen ? (
                                  <RNText
                                    numberOfLines={1}
                                    allowFontScaling={false}
                                    style={[styles.name, { color: colors.ink }]}
                                  >
                                    {name}
                                  </RNText>
                                ) : null}
                                {n > 0 ? (
                                  <View pointerEvents="none" style={styles.cellCount}>
                                    <Count
                                      value={n}
                                      max={99}
                                      size={11}
                                      inverted
                                      fill={TAB_BADGE.background}
                                      color={TAB_BADGE.text}
                                    />
                                  </View>
                                ) : null}
                              </Pressable>
                            );
                          })}
                        </Animated.View>
                        <Animated.View pointerEvents={open ? "none" : "auto"} style={[styles.one, oneStyle]}>
                          <Pressable
                            onPress={pressButton}
                            android_ripple={ripple}
                            accessibilityRole="button"
                            accessibilityState={{ expanded: open }}
                            accessibilityLabel={
                              badge ? t("mobile.tabs.withCount", { label: sectionLabel, count: badge }) : sectionLabel
                            }
                            style={(state) => [styles.oneHit, pressed(state)]}
                          >
                            <DockGlyph cell={section} size={24} color={colors.ink} weight="semibold" />
                          </Pressable>
                        </Animated.View>
                      </View>
                    </Glass>
                  </Animated.View>
                </GestureDetector>
                {count > 0 ? (
                  <Animated.View pointerEvents="none" style={[styles.badge, badgeStyle]}>
                    <Count value={count} max={99} inverted fill={TAB_BADGE.background} color={TAB_BADGE.text} />
                  </Animated.View>
                ) : null}
                <Animated.View style={[styles.field, fieldStyle]}>
                  <Glass liquid interactive={false} style={[styles.fill, surface]}>
                    <View style={styles.clip}>
                      <View pointerEvents="none" style={styles.lens}>
                        <Icon name="search" size={24} color={colors.ink} weight="semibold" />
                      </View>
                      <Animated.View pointerEvents={open ? "none" : "auto"} style={[styles.words, wordsStyle]}>
                        <TextInput
                          ref={input}
                          value={q}
                          onChangeText={searchField.type}
                          onSubmitEditing={searchField.submit}
                          onFocus={onFieldFocus}
                          onBlur={() => searchField.setFocused(false)}
                          placeholder={t("mobile.tabs.search")}
                          placeholderTextColor={colors.faint}
                          accessibilityLabel={t("mobile.find.placeholder")}
                          returnKeyType="search"
                          autoCapitalize="none"
                          autoCorrect={false}
                          style={[styles.input, { fontSize: systemText("body").fontSize, color: colors.ink }]}
                        />
                        {q ? (
                          <Pressable
                            onPress={() => searchField.type("")}
                            accessibilityRole="button"
                            accessibilityLabel={t("mobile.a11y.clearSearch")}
                            // A 16-point glyph: 14 of slop around it gives the 44-point target.
                            hitSlop={14}
                            style={({ pressed: down }) => [styles.clear, down ? styles.pressed : null]}
                          >
                            <Icon name="x" size={16} color={colors.faint} />
                          </Pressable>
                        ) : null}
                      </Animated.View>
                      {/* Folded to its magnifier: the whole circle is the way into the search. */}
                      {open ? (
                        <Pressable
                          onPress={openSearch}
                          android_ripple={ripple}
                          accessibilityRole="search"
                          accessibilityLabel={t("mobile.tabs.search")}
                          style={(state) => [StyleSheet.absoluteFill, pressed(state)]}
                        />
                      ) : null}
                    </View>
                  </Glass>
                </Animated.View>
              </Row>
            ) : null}
          </View>
        </View>
      </KeyboardStickyView>
    </>
  );
}

const styles = StyleSheet.create({
  room: { position: "absolute", left: 0, paddingHorizontal: DOCK.side, alignItems: "center" },
  across: { right: 0 },
  column: { width: "100%", maxWidth: MAX_WIDTH, gap: DOCK.gap },
  rowBox: { height: H },
  row: { height: H },
  seg: { position: "absolute", left: 0, top: 0, height: H },
  field: { position: "absolute", top: 0, height: H },
  fill: { flex: 1, borderRadius: R },
  clip: { flex: 1, borderRadius: R, overflow: "hidden" },
  strip: {
    position: "absolute",
    left: 0,
    top: 0,
    height: H,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: STRIP.inset,
    // Grows in from the button it opens from.
    transformOrigin: "left center",
  },
  hot: { position: "absolute", left: 0, top: STRIP.inset, height: STRIP.cell, borderRadius: STRIP.cell / 2 },
  cell: {
    height: STRIP.cell,
    borderRadius: STRIP.cell / 2,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  // The section in view: its glyph and its name side by side, in the width worked out for it (`stripCells`).
  cellOn: { flexDirection: "row", gap: STRIP.gap, paddingLeft: STRIP.lead, paddingRight: STRIP.trail },
  measure: { position: "absolute", left: 0, top: 0, flexShrink: 0, opacity: 0 },
  name: { flexShrink: 1, fontSize: 15, fontWeight: "600", letterSpacing: -0.15 },
  // At the glyph's upper corner, clear of its drawing.
  cellCount: { position: "absolute", top: 3, left: "50%", marginLeft: 4 },
  one: { position: "absolute", left: 0, top: 0, width: H, height: H },
  oneHit: { flex: 1, alignItems: "center", justifyContent: "center" },
  badge: { position: "absolute", left: H - 14, top: -4 },
  lens: { position: "absolute", left: 0, top: 0, width: H, height: H, alignItems: "center", justifyContent: "center" },
  words: { flex: 1, flexDirection: "row", alignItems: "center", paddingLeft: H - 4, paddingRight: 14 },
  input: { flex: 1, height: H, paddingVertical: 0, fontWeight: "500" },
  clear: { marginLeft: 8 },
  pressed: { opacity: 0.5 },
});
