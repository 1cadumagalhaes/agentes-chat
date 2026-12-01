import { NativeTabs } from "expo-router/native-tabs";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Platform } from "react-native";
import { alongInAccessory } from "@/features/work-along/logic";
import { AccessoryLine } from "@/features/work-along/WorkAlong";
import { TAB_BADGE, tabBadge } from "@/lib/nav";
import type { SFSymbolName } from "@/ui/icons.sf";
import { type TabGlyph, tabGlyphKey } from "@/ui/tabGlyphs";
import { tabGlyphFamily } from "@/ui/tabIcons";
import { useTheme } from "@/ui/theme";

/**
 * The tabs, the same in a team's and a personal workspace. `sf`: the system's symbols on iOS, outline and filled when
 * selected (as the system's own apps); Agentes keeps our agent, which the system has no drawing of. Android draws our
 * glyphs (Google's symbols where it has one).
 */
export const TABS: {
  name: string;
  glyph: TabGlyph;
  label: string;
  sf?: { default: SFSymbolName; selected: SFSymbolName };
  role?: "search";
}[] = [
  {
    name: "(chats)",
    glyph: "chats",
    label: "mobile.tabs.chats",
    sf: { default: "bubble.left.and.bubble.right", selected: "bubble.left.and.bubble.right.fill" },
  },
  // The workspace's files, named as the Drive is everywhere, in the folder the system's Files app draws. Threads gave
  // it this place: their list is pushed from You › Work (ADR 0035, addendum of 2026-11-29).
  { name: "drive", glyph: "drive", label: "mobile.drive.title", sf: { default: "folder", selected: "folder.fill" } },
  { name: "agents", glyph: "agents", label: "mobile.tabs.agents" },
  {
    name: "activity",
    glyph: "activity",
    label: "mobile.tabs.activity",
    sf: { default: "tray", selected: "tray.fill" },
  },
  // The search role: on iOS 26 the round button apart at the bar's end (like Music); a plain tab on Android. The
  // magnifier never fills, as the system's search tab.
  {
    name: "search",
    glyph: "search",
    label: "mobile.tabs.search",
    sf: { default: "magnifyingglass", selected: "magnifyingglass" },
    role: "search",
  },
];

/** Each tab's glyph, outline and filled when selected, made once: the bar is not handed new icons on every draw. */
const ICONS = Object.fromEntries(
  TABS.map((tab) => [
    tab.name,
    {
      default: <NativeTabs.Trigger.VectorIcon family={tabGlyphFamily} name={tabGlyphKey(tab.glyph, false)} />,
      selected: <NativeTabs.Trigger.VectorIcon family={tabGlyphFamily} name={tabGlyphKey(tab.glyph, true)} />,
    },
  ]),
);

/** Android draws Material's navigation bar (`look`). */
const ANDROID = Platform.OS === "android";

/** iOS 26 holds the work-along line in the bar's own accessory; elsewhere it is a strip on the tab roots. */
const ACCESSORY = alongInAccessory(Platform.OS, Platform.Version);

/** Android draws Material's navigation bar (`look`). */
const ANDROID = Platform.OS === "android";

/** iOS 26 holds the work-along line in the bar's own accessory; elsewhere it is a strip on the tab roots. */
export const ACCESSORY = alongInAccessory(Platform.OS, Platform.Version);

export interface SystemTabBarProps {
  /** Unread conversations (Conversas' badge) and what waits on you (Caixa's). */
  chats: number;
  waiting: number;
  /** A work line goes along: iOS 26 holds it in the bar's accessory. */
  along: boolean;
}

/**
 * The tabs in the system tab bar: UITabBarController on iOS (Liquid Glass on iOS 26), Material's navigation bar on
 * Android, each tab's glyph outline and filled when selected, badges for unread conversations and what waits on you.
 * It draws only the bar and its tabs; the tabs' layout reads what it shows (and a preview of a measuring build hands
 * it numbers of its own).
 */
export function SystemTabBar({ chats, waiting, along }: SystemTabBarProps) {
  const { t } = useTranslation();
  const { colors, scheme } = useTheme();
  const counts: Record<string, number> = { "(chats)": chats, activity: waiting };
  // The bar's colors, built once per theme (the system bar is configured again whenever these change). Android's is
  // Material's navigation bar: its own surface a step off the page's (the raised surface in dark, the sunken one in
  // light), the chosen tab's pill a tone of the ink you can see (on the page's own color it vanished), the others' icons
  // and labels in muted, labels 12 medium. iOS keeps the system's bar on the page's color.
  const look = useMemo(
    () =>
      ANDROID
        ? {
            iconColor: { default: colors.muted, selected: colors.ink },
            labelStyle: {
              default: { color: colors.muted, fontSize: 12, fontWeight: "500" as const },
              selected: { color: colors.ink, fontSize: 12, fontWeight: "500" as const },
            },
            surface: scheme === "dark" ? colors.raised : colors.sunken,
            indicator: colors.tonal,
            content: { backgroundColor: colors.bg },
          }
        : {
            iconColor: { default: colors.faint, selected: colors.ink },
            labelStyle: { default: { color: colors.faint }, selected: { color: colors.ink } },
            surface: colors.bg,
            indicator: colors.sunken,
            content: { backgroundColor: colors.bg },
          },
    [colors, scheme],
  );
  return (
    <NativeTabs
        tintColor={colors.ink}
        iconColor={look.iconColor}
        labelStyle={look.labelStyle}
        backgroundColor={look.surface}
        // iOS draws badge text in white whatever we ask: a red dark enough for it, in both themes.
        badgeBackgroundColor={TAB_BADGE.background}
        badgeTextColor={TAB_BADGE.text}
        indicatorColor={look.indicator}
        rippleColor={colors.plate}
        labelVisibilityMode="labeled"
        // iOS 26: reading down a list, the bar folds to the current tab and comes back on the way up (the system's own).
        minimizeBehavior="onScrollDown"
      >
        {along && ACCESSORY ? (
          <NativeTabs.BottomAccessory>
            <AccessoryLine />
          </NativeTabs.BottomAccessory>
        ) : null}
        {TABS.map((tab) => {
          const label = t(tab.label);
          const count = counts[tab.name] ?? 0;
          const badge = tabBadge(count);
          return (
            <NativeTabs.Trigger
              key={tab.name}
              name={tab.name}
              {...(tab.role ? { role: tab.role } : {})}
              accessibilityLabel={badge ? t("mobile.tabs.withCount", { label, count }) : label}
              contentStyle={look.content}
            >
              {/* `sf` wins on iOS; `src` is Android's (and Agentes' on iOS). */}
              <NativeTabs.Trigger.Icon
                renderingMode="template"
                src={ICONS[tab.name]}
                {...(tab.sf ? { sf: tab.sf } : {})}
              />
              <NativeTabs.Trigger.Label>{label}</NativeTabs.Trigger.Label>
              {badge ? <NativeTabs.Trigger.Badge>{badge}</NativeTabs.Trigger.Badge> : null}
            </NativeTabs.Trigger>
          );
        })}
    </NativeTabs>
  );
}
