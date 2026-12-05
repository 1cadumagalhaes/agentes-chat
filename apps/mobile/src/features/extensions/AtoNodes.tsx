import type { Tone } from "@agenteschat/ato";
import type {
  RButton,
  RCard,
  RChart,
  RComposer,
  RDetail,
  REmbed,
  REmpty,
  RKanban,
  RLeading,
  RList,
  RMenu,
  RNode,
  RNotice,
  RSearchField,
  RSection,
  RSegmented,
  RSelect,
  RStack,
  RStats,
  RTable,
  RTabs,
  RText,
  RThread,
  RValue,
  RVideo,
} from "@agenteschat/ato/runtime";
import { chartIsEmpty, chartSpecOf, hostOf, threadTime, videoNote } from "@agenteschat/client/lib/extensions";
import { formatInt } from "@agenteschat/client/lib/format";
import { createContext, useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import {
  Button,
  type ButtonVariant,
  EmptyState,
  GROUPED_ROW,
  GroupedField,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  type GroupedRowProps,
  Icon,
  IconButton,
  type IconName,
  PersonAvatar,
  SearchField,
  Segmented,
  Text,
  type TextTone,
  type TextVariant,
  useTheme,
  weights,
} from "@/ui";
import { FieldComposer } from "@/ui/Composer";
import { toneColor } from "@/ui/palette";
import { SpecView } from "../dashboards/WidgetView";
import { chooseAction } from "../settings/parts";
import { Face } from "../shared/Face";
import { pickOne } from "../shared/PickerSheet";
import { MONO } from "../shared/parts";
import { AtoForm, useTyped } from "./AtoForm";
import { EmbedBox, VideoBox } from "./AtoVideo";
import {
  atoIcon,
  type BarItem,
  barOf,
  isToolbar,
  menuItems,
  optionKey,
  rowTone,
  staysRow,
  tableRows,
  type ValueWords,
} from "./logic";

/**
 * An extension's screen on the phone (ADR 0275 §8): each node the Ato runtime resolved, drawn with the app's own parts
 * as a settings page is. Words and small things stand on the column of the groups' headers; collections are grouped
 * lists; a table is a list of its records (a phone holds no columns), a board a group per column, a form a group of
 * fields, a toolbar's controls one under the other. Nothing here reads the package: every text is in the person's
 * language and every action is a function the runtime keeps. A package's text is shown as text, never as markup; its
 * links open only through the host, which shows where they go first.
 */

/** Room between the blocks of a column, by the gap a stack names. */
const GAPS: Record<RStack["gap"], number> = { none: 0, small: 8, medium: 12, large: 20 };

/** Parts that stand on the headers' column (words and small things), not at a group's full width. */
const LOOSE = new Set<RNode["type"]>(["Text", "Field", "Status", "Person", "Notice", "Divider"]);
/** Of those, the ones as wide as their words: a button keeps its own size. */
const OWN_WIDTH = new Set<RNode["type"]>(["Button", "Menu"]);

/** Up to this many choices stay a segmented control; more go to a row that opens the list of them. */
const SEGMENTS_MAX = 4;

/** Parts a phone draws as a row of a group: a run of them shares one group. */
const isControlRow = (n: RNode) =>
  n.type === "Select" || n.type === "Toggle" || (n.type === "Segmented" && n.options.length > SEGMENTS_MAX);

/** A part whose first line is a group's header, which brings its own room over it. */
function opensWithHeader(n: RNode): boolean {
  if (n.type === "Section") return Boolean(n.title || n.description || n.actions.some(isBarNode));
  if (n.type === "Chart") return Boolean(n.title);
  if (n.type === "Kanban") return !(n.empty && n.columns.every((c) => c.cards.length === 0));
  return false;
}

const isBarNode = (n: RNode) => n.type === "Button" || n.type === "Menu";

/** An extension's charts in the product's blue: they belong to no agent, whose color a widget would wear. */
const CHART_COLOR = "sky";

/** A face beside a name in a line of words, and beside a value at a row's end. */
const LINE_FACE = 24;
const VALUE_FACE = 20;

/** The parts of a column, one under the other: a run of choices and switches shares one group. */
export function AtoBlocks({ nodes, gap = "medium" }: { nodes: readonly RNode[]; gap?: RStack["gap"] }) {
  const runs: RNode[][] = [];
  for (const n of nodes) {
    const last = runs.at(-1);
    if (last?.[0] && isControlRow(n) && isControlRow(last[0])) last.push(n);
    else runs.push([n]);
  }
  return (
    <View>
      {runs.map((run, i) => {
        const first = run[0] as RNode;
        const space = i > 0 && !opensWithHeader(first) ? GAPS[gap] : 0;
        return (
          <View key={first.key} style={space > 0 ? { marginTop: space } : null}>
            {isControlRow(first) ? <ControlRows nodes={run} /> : <Block node={first} />}
          </View>
        );
      })}
    </View>
  );
}

function Block({ node }: { node: RNode }) {
  if (OWN_WIDTH.has(node.type))
    return (
      <View style={[styles.loose, styles.ownWidth]}>
        <AtoNode node={node} />
      </View>
    );
  if (LOOSE.has(node.type) || (node.type === "Stack" && staysRow(node)))
    return (
      <View style={styles.loose}>
        <AtoNode node={node} />
      </View>
    );
  return <AtoNode node={node} />;
}

export function AtoNode({ node }: { node: RNode }) {
  switch (node.type) {
    case "Page":
      // A page inside another view (a template's root): its parts; the screen draws its title.
      return <AtoBlocks nodes={node.children} gap="large" />;
    case "Section":
      return <SectionNode node={node} />;
    case "Stack":
      if (staysRow(node)) return <RowStack node={node} />;
      // A row of wide parts, or a toolbar's controls: one under the other on a phone.
      return (
        <AtoBlocks
          nodes={node.children}
          gap={node.direction === "vertical" ? node.gap : isToolbar(node) ? "small" : "medium"}
        />
      );
    case "Columns":
      return <AtoBlocks nodes={node.children} />;
    case "Split":
      return <AtoBlocks nodes={[node.main, node.side].filter((n): n is RNode => n !== null)} gap="large" />;
    case "Divider":
      return <DividerNode />;
    case "Tabs":
      return <TabsNode node={node} />;
    case "Text":
      return <TextNode node={node} />;
    case "Field":
      return <ValueLine value={node.value} />;
    case "Status":
      return <ToneWords tone={node.tone} text={node.text} />;
    case "Person":
      return <PersonLine id={node.id} agent={node.agent} name={node.name} caption={node.caption} />;
    case "Notice":
      return <NoticeNode node={node} />;
    case "Empty":
      return <EmptyNode node={node} />;
    case "Stats":
      return <StatsNode node={node} />;
    case "Chart":
      return <ChartNode node={node} />;
    case "Detail":
      return <DetailNode node={node} />;
    case "Video":
    case "Embed":
      return <MediaNode node={node} />;
    case "List":
      return <ListNode node={node} />;
    case "Table":
      return <TableNode node={node} />;
    case "Kanban":
      return <KanbanNode node={node} />;
    case "Thread":
      return <ThreadNode node={node} />;
    case "Button":
      return <ButtonNode node={node} />;
    case "Menu":
      return <MenuNode node={node} />;
    case "SearchField":
      return <SearchNode node={node} />;
    case "Segmented":
      return node.options.length > SEGMENTS_MAX ? <ControlRows nodes={[node]} /> : <SegmentedNode node={node} />;
    case "Select":
    case "Toggle":
      return <ControlRows nodes={[node]} />;
    case "Form":
      return <AtoForm node={node} />;
    case "Composer":
      return <ComposerNode node={node} />;
  }
}

/** The app's words a value needs that no package gives. */
function useValueWords(): ValueWords {
  const { t } = useTranslation();
  return {
    yes: t("extensions.screen.yes"),
    no: t("extensions.screen.no"),
    unknownPerson: t("channel.unknownPerson"),
    unknownAgent: t("channel.unknownAgent"),
  };
}

// ── Layout ────────────────────────────────────────────────────────────────────────────────────────────────────────

const JUSTIFY = { start: "flex-start", center: "center", end: "flex-end", between: "space-between" } as const;
const ALIGN = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch" } as const;

/** Small things side by side (words, a status, buttons), on to the next line when the phone is too narrow for them. */
function RowStack({ node }: { node: RStack }) {
  return (
    <View
      style={[
        styles.row,
        { gap: GAPS[node.gap], justifyContent: JUSTIFY[node.justify], alignItems: ALIGN[node.align] },
      ]}
    >
      {node.children.map((c) => (
        <AtoNode key={c.key} node={c} />
      ))}
    </View>
  );
}

function DividerNode() {
  const { colors } = useTheme();
  return <View style={[styles.divider, { backgroundColor: colors.separator }]} />;
}

/** A section is a group's header (its buttons at the end of it) and what the group holds. */
function SectionNode({ node }: { node: RSection }) {
  const { t } = useTranslation();
  const bar = barOf(node.actions);
  const more = bar.more.filter((i) => !i.disabled);
  const aside =
    bar.main || more.length > 0 ? (
      <View style={styles.sectionActions}>
        {bar.main ? (
          <Button
            size="sm"
            variant="text"
            label={bar.main.label}
            onPress={bar.main.press}
            disabled={bar.main.disabled}
            danger={bar.main.danger}
          />
        ) : null}
        {more.length > 0 ? (
          <IconButton
            icon="more"
            small
            label={t("extensions.screen.more")}
            onPress={() => openMenu(node.title ?? t("extensions.screen.more"), more, t("common.cancel"))}
          />
        ) : null}
      </View>
    ) : undefined;
  return (
    <View>
      {node.title || aside ? <GroupedHeader {...(aside ? { aside } : {})}>{node.title ?? ""}</GroupedHeader> : null}
      {node.description ? (
        <Text
          variant="footnote"
          tone="muted"
          style={[styles.sectionNote, node.title || aside ? null : styles.sectionNoteFirst]}
        >
          {node.description}
        </Text>
      ) : null}
      <AtoBlocks nodes={[...bar.inline, ...node.children]} />
    </View>
  );
}

function TabsNode({ node }: { node: RTabs }) {
  const { t } = useTranslation();
  const items = node.tabs.map((tab) => ({ key: tab.id, label: tab.label }));
  return (
    <View>
      {items.length > SEGMENTS_MAX ? (
        <GroupedList>
          <ChoiceRow label={t("extensions.screen.show")} options={items} value={node.active} onPick={node.select} />
        </GroupedList>
      ) : (
        <Segmented items={items} value={node.active} onChange={node.select} wide />
      )}
      <View style={styles.tabBody}>
        <AtoBlocks nodes={node.children} />
      </View>
    </View>
  );
}

// ── Values ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A text's style as the app's type: a heading a list section's title, a title a row's, a caption the small line. */
const TEXT_LOOK: Record<RText["style"], { variant: TextVariant; tone?: TextTone }> = {
  body: { variant: "body" },
  strong: { variant: "title" },
  muted: { variant: "body", tone: "muted" },
  caption: { variant: "footnote", tone: "muted" },
  title: { variant: "title" },
  heading: { variant: "title3" },
  code: { variant: "callout" },
};

function TextNode({ node }: { node: RText }) {
  const { colors } = useTheme();
  const look = TEXT_LOOK[node.style];
  const header = node.style === "heading" || node.style === "title";
  return (
    <Text
      variant={look.variant}
      {...(look.tone ? { tone: look.tone } : {})}
      {...(node.lines ? { numberOfLines: node.lines } : {})}
      {...(header ? { accessibilityRole: "header" as const } : {})}
      selectable={!header}
      style={[node.style === "code" ? styles.code : null, node.tone ? { color: toneColor(colors, node.tone) } : null]}
    >
      {node.value}
    </Text>
  );
}

/** A status: its words in its tone's color, never on a pill. */
function ToneWords({ tone, text, variant = "body" }: { tone: Tone; text: string; variant?: TextVariant }) {
  const { colors } = useTheme();
  return (
    <Text variant={variant} style={[styles.status, { color: toneColor(colors, tone) }]}>
      {text}
    </Text>
  );
}

/**
 * A field's value as words: a status in its tone, a person with their face, a link through the host. `lines`: at most
 * that many lines of text (what a record holds now, under the value an agent suggests: ADR 0275).
 */
export function ValueLine({
  value,
  variant = "body",
  lines,
}: {
  value: RValue;
  variant?: TextVariant;
  lines?: number;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const fit = lines ? { numberOfLines: lines } : {};
  switch (value.kind) {
    case "empty":
      return (
        <Text variant={variant} tone="faint" accessibilityLabel={t("extensions.screen.noValue")}>
          —
        </Text>
      );
    case "text":
      return (
        <Text variant={variant} selectable {...fit}>
          {value.text}
        </Text>
      );
    case "status":
      // A choice at the other values' weight, colored only by a tone of its own (a stage's): never semibold.
      return (
        <Text
          variant={variant}
          style={value.tone === "neutral" ? null : { color: toneColor(colors, value.tone) }}
          {...fit}
        >
          {value.text}
        </Text>
      );
    case "person":
      return <PersonLine id={value.id} agent={value.agent} name={value.name} caption={null} variant={variant} />;
    case "link":
      return (
        <Text
          variant={variant}
          accessibilityRole="link"
          accessibilityHint={hostOf(value.href)}
          onPress={value.open}
          style={{ color: colors.agent }}
          {...fit}
        >
          {value.text}
        </Text>
      );
    case "boolean":
      return (
        <Text variant={variant} {...(value.value ? {} : { tone: "muted" as const })}>
          {value.value ? t("extensions.screen.yes") : t("extensions.screen.no")}
        </Text>
      );
  }
}

function PersonLine({
  id,
  agent,
  name,
  caption,
  variant = "body",
}: {
  id: string | null;
  agent: boolean;
  name: string | null;
  caption: string | null;
  variant?: TextVariant;
}) {
  const { t } = useTranslation();
  const shown = name ?? t(agent ? "channel.unknownAgent" : "channel.unknownPerson");
  return (
    <View style={styles.person}>
      {id ? (
        <Face who={{ type: agent ? "agent" : "person", id }} size={LINE_FACE} live={false} />
      ) : (
        <PersonAvatar name={shown} size={LINE_FACE} />
      )}
      <View style={styles.shrink}>
        <Text variant={variant} numberOfLines={1}>
          {shown}
        </Text>
        {caption ? (
          <Text variant="footnote" tone="muted" numberOfLines={1}>
            {caption}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const NOTICE_ICONS: Record<Tone, IconName> = {
  neutral: "info",
  info: "info",
  success: "check",
  warning: "alert",
  danger: "alert",
};

/** A notice is its words beside a mark in its tone: no tinted box, as every note of the app. */
function NoticeNode({ node }: { node: RNotice }) {
  const { colors } = useTheme();
  return (
    <View
      style={styles.notice}
      accessible
      {...(node.tone === "danger" ? { accessibilityRole: "alert" as const } : {})}
      accessibilityLabel={node.title ? `${node.title}. ${node.text}` : node.text}
    >
      <Icon name={NOTICE_ICONS[node.tone]} size={18} color={toneColor(colors, node.tone)} />
      <View style={styles.shrink}>
        {node.title ? <Text variant="title">{node.title}</Text> : null}
        <Text variant="callout" tone="ink2">
          {node.text}
        </Text>
      </View>
    </View>
  );
}

/**
 * The Empty that is a whole screen's only content (`pageEmptyKey`, ADR 0275): that one is the screen's empty state.
 * Every other Empty stands inside something (a section, a side, a tab, a list's `empty`), so it is a line there.
 */
export const PageEmpty = createContext<string | null>(null);

/**
 * Nothing here, by where it stands: alone on the screen the app's whole-screen empty state, without an icon; inside
 * something the app's empty line (a faint row in a group, as an empty list's), its text under it and its button as a
 * row in the accent, as a list's "add" row. The package's icon isn't drawn: the words carry it.
 */
function EmptyNode({ node }: { node: REmpty }) {
  const whole = useContext(PageEmpty) === node.key;
  if (whole) {
    return (
      <EmptyState
        size="page"
        title={node.title}
        {...(node.text ? { subtitle: node.text } : {})}
        {...(node.action ? { action: <AtoNode node={node.action} /> } : {})}
      />
    );
  }
  // An Empty's action is a Button (the catalog allows nothing else).
  const button = node.action?.type === "Button" ? node.action : null;
  return (
    <GroupedList>
      <GroupedRow faint label={node.title} labelLines={3} {...(node.text ? { sub: node.text, subLines: 0 } : {})} />
      {button ? (
        <GroupedRow accent label={button.label} onPress={button.press} disabled={button.disabled || button.busy} />
      ) : null}
    </GroupedList>
  );
}

// ── Collections ───────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Figures two to a line in one group, each its label over its value, and a note in its tone under it. Rows of two
 * halves, not wrapped 50% widths: those could round past the line and stack one a line. One figure takes the line.
 */
function StatsNode({ node }: { node: RStats }) {
  const { colors } = useTheme();
  const pairs: RStats["items"][] = [];
  for (let i = 0; i < node.items.length; i += 2) pairs.push(node.items.slice(i, i + 2));
  return (
    <GroupedList>
      <View style={styles.stats}>
        {pairs.map((pair, i) => (
          <View key={pair[0]?.key ?? i} style={styles.statRow}>
            {pair.map((item) => (
              <View
                key={item.key}
                style={styles.stat}
                accessible
                accessibilityLabel={[item.label, item.value, item.note].filter(Boolean).join(", ")}
              >
                <Text variant="footnote" tone="muted" numberOfLines={1}>
                  {item.label}
                </Text>
                <Text variant="title2" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
                  {item.value}
                </Text>
                {item.note ? (
                  <Text
                    variant="footnote"
                    tone="muted"
                    numberOfLines={2}
                    style={item.tone ? { color: toneColor(colors, item.tone) } : null}
                  >
                    {item.note}
                  </Text>
                ) : null}
              </View>
            ))}
            {/* The last of an odd count keeps its half, under the one above it. */}
            {pair.length === 1 && node.items.length > 1 ? <View style={styles.stat} /> : null}
          </View>
        ))}
      </View>
    </GroupedList>
  );
}

/** A chart is a widget's chart in a group, its title the group's header and its note the footer. */
function ChartNode({ node }: { node: RChart }) {
  const { t } = useTranslation();
  const empty = chartIsEmpty(node);
  return (
    <View>
      {node.title ? <GroupedHeader>{node.title}</GroupedHeader> : null}
      <GroupedList>
        {empty ? (
          // Nothing to draw (no items, or every value 0): the app's empty line in our words, as an empty Empty's.
          <GroupedRow faint label={t("extensions.screen.chartEmpty")} labelLines={2} />
        ) : (
          <View style={styles.chart}>
            {/* A page's line carries its numbers over its points, as the web's: there is no scale beside it. */}
            <SpecView spec={chartSpecOf(node)} color={CHART_COLOR} pointValues />
          </View>
        )}
      </GroupedList>
      {/* The package's note describes a chart, so it waits for one. */}
      {node.note && !empty ? <GroupedFooter>{node.note}</GroupedFooter> : null}
    </View>
  );
}

/** Past these, a record's rows put the label over the value: a long label or value has the row's whole width. */
const LABEL_FITS = 12;
const VALUE_FITS = 40;

const longValue = (v: RValue) => v.kind === "text" && (v.multiline === true || v.text.length > VALUE_FITS);

/** A record: its fields' labels and values in one group, all side by side or, when one is long, all stacked. */
function DetailNode({ node }: { node: RDetail }) {
  const { t } = useTranslation();
  if (node.missing) return <EmptyState size="inline" title={t("extensions.screen.recordGone")} />;
  const stacked = node.rows.some((r) => r.label.length > LABEL_FITS || longValue(r.value));
  return (
    <GroupedList>
      {node.rows.map((row) => (
        <GroupedField key={row.key} label={row.label} stacked={stacked}>
          <ValueLine value={row.value} variant="callout" />
        </GroupedField>
      ))}
    </GroupedList>
  );
}

/** What leads a row: a face (a person's or an agent's) or one of our icons on its tile. */
function leadOf(lead: RLeading | null): Pick<GroupedRowProps, "icon" | "leading"> {
  if (!lead) return {};
  if (lead.kind === "icon") return { icon: atoIcon(lead.icon, "file") };
  if (!lead.id) return { leading: <PersonAvatar name={lead.name ?? ""} size={GROUPED_ROW.lead} /> };
  return { leading: <Face who={{ type: lead.kind, id: lead.id }} size={GROUPED_ROW.lead} live={false} /> };
}

/** Below this width a row's meta joins its small line: at the row's end it left the title a third of a phone's row. */
const META_AT_END = 600;

function ListNode({ node }: { node: RList }) {
  const metaBelow = useWindowDimensions().width < META_AT_END;
  if (node.rows.length === 0) return node.empty ? <AtoNode node={node.empty} /> : null;
  return (
    <GroupedList>
      {node.rows.map((row) => {
        // One thing at the row's end: its status, in its tone, or on a wide screen its meta; else the meta joins the
        // small line. A status with no words is none, as on the web.
        const status = row.status?.text ? row.status : null;
        const below = Boolean(status) || metaBelow;
        const sub = below ? [row.subtitle, row.meta].filter(Boolean).join(" · ") : row.subtitle;
        const value = status?.text ?? (below ? null : row.meta);
        const tone = status ? rowTone(status.tone) : undefined;
        return (
          <GroupedRow
            key={row.key}
            label={row.title}
            {...(sub ? { sub } : {})}
            {...(value ? { value } : {})}
            {...(tone ? { valueTone: tone } : {})}
            {...leadOf(row.leading)}
            {...(row.press ? { onPress: row.press, chevron: true } : {})}
          />
        );
      })}
    </GroupedList>
  );
}

/** A table on a phone is a list of its records (`tableRows`): the first column the title, a stage or amount at the end. */
function TableNode({ node }: { node: RTable }) {
  const words = useValueWords();
  if (node.rows.length === 0) return node.empty ? <AtoNode node={node.empty} /> : null;
  return (
    <GroupedList>
      {tableRows(node, words).map((row) => (
        <GroupedRow
          key={row.key}
          label={row.title}
          {...(row.sub ? { sub: row.sub } : {})}
          {...(row.end ? { value: row.end.text } : {})}
          {...(row.end?.tone ? { valueTone: row.end.tone } : {})}
          {...(row.press ? { onPress: row.press, chevron: true } : {})}
        />
      ))}
    </GroupedList>
  );
}

/**
 * A board on a phone is a group per column, its name, count and total in the header. A card moves from the system's
 * list of the other columns: a long press on it, or a tap when it opens nothing.
 */
function KanbanNode({ node }: { node: RKanban }) {
  const { t, i18n } = useTranslation();
  const metaBelow = useWindowDimensions().width < META_AT_END;
  const total = node.columns.reduce((n, c) => n + c.cards.length, 0);
  if (total === 0 && node.empty) return <AtoNode node={node.empty} />;
  const move = node.move;
  const movesOf = (card: RCard, from: string) => {
    const others = node.columns.filter((c) => c.id !== from);
    if (!move || others.length === 0) return null;
    return () =>
      chooseAction(
        t("extensions.screen.moveCard", { name: card.title }),
        others.map((c) => ({
          label: t("extensions.screen.moveTo", { column: c.label }),
          onPress: () => move(card, c.id),
        })),
        t("common.cancel"),
      );
  };
  return (
    <View>
      {node.columns.map((column) => (
        <View key={column.id}>
          <GroupedHeader>
            {[column.label, formatInt(i18n.language, column.count), column.total].filter(Boolean).join(" · ")}
          </GroupedHeader>
          <GroupedList>
            {column.cards.map((card) => {
              const moves = movesOf(card, column.id);
              const open = card.press ?? moves;
              const person = card.person
                ? (card.person.name ?? t(card.person.agent ? "channel.unknownAgent" : "channel.unknownPerson"))
                : null;
              // On a phone the meta joins the small line and the end keeps only whose card it is.
              const sub = metaBelow ? [card.subtitle, card.meta].filter(Boolean).join(" · ") : card.subtitle;
              const value = metaBelow ? person : (card.meta ?? person);
              return (
                <GroupedRow
                  key={card.key}
                  label={card.title}
                  {...(sub ? { sub } : {})}
                  {...(value ? { value } : {})}
                  {...(card.person
                    ? {
                        valueLeading: (
                          // An agent's card shows the agent's face, as everywhere a person or an agent is drawn.
                          <Face
                            who={{ type: card.person.agent ? "agent" : "person", id: card.person.id }}
                            size={VALUE_FACE}
                            live={false}
                          />
                        ),
                      }
                    : {})}
                  {...(open ? { onPress: open } : {})}
                  {...(card.press ? { chevron: true } : moves ? { more: true } : {})}
                  {...(card.press && moves ? { onLongPress: moves } : {})}
                />
              );
            })}
          </GroupedList>
        </View>
      ))}
    </View>
  );
}

/**
 * A conversation: each message a row with its author's face, name and time over its words at the row's width. The
 * face is always the author's own (a view's `name` changes only the words), so the same person looks the same in
 * every message; its `tag` ("Call") follows the name on its line in faint, as on the web ("Ana Souza · Call"), and
 * the time is the chat's ("10:54", "Dec 4, 10:54").
 */
function ThreadNode({ node }: { node: RThread }) {
  const { t, i18n } = useTranslation();
  if (node.messages.length === 0) return node.empty ? <AtoNode node={node.empty} /> : null;
  return (
    <GroupedList>
      {node.messages.map((m) => {
        const when = m.at ? threadTime(i18n.language, m.at) : "";
        const face =
          m.author.id && m.author.kind !== "contact" ? (
            <Face who={{ type: m.author.kind, id: m.author.id }} size={GROUPED_ROW.lead} live={false} />
          ) : (
            <PersonAvatar name={m.author.name ?? m.label ?? ""} size={GROUPED_ROW.lead} />
          );
        return (
          <GroupedRow
            key={m.key}
            media
            label={m.label ?? t("channel.unknownPerson")}
            leading={face}
            {...(m.tag ? { labelSuffix: m.tag } : {})}
            {...(when ? { value: when } : {})}
            below={
              <Text variant="body" selectable style={styles.message}>
                {m.text}
              </Text>
            }
          />
        );
      })}
    </GroupedList>
  );
}

// ── Media ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A video (ADR 0275 §11): its cover and player, or why it can't play here, with its address to open instead (the
 * platform's `openLink` shows it whole first).
 */
function MediaNode({ node }: { node: RVideo | REmbed }) {
  const { t } = useTranslation();
  // The source that didn't play: another source gets its own try.
  const [failedFor, setFailedFor] = useState<string | null>(null);
  if (!node.source) return null;
  const failed = failedFor === node.source;
  const onFailed = () => setFailedFor(node.source);
  // A box per video and source: a new source is another video, from its cover.
  const box = `${node.key}\n${node.source}`;
  if (!failed && node.type === "Video" && node.file)
    return <VideoBox key={box} node={node} file={node.file} onFailed={onFailed} />;
  if (!failed && node.type === "Embed" && node.video)
    return <EmbedBox key={box} node={node} video={node.video} onFailed={onFailed} />;
  const note = videoNote(node, failed);
  const title = t(`extensions.screen.video.${note.title}`);
  const text = t(`extensions.screen.video.${note.text}`);
  const { address } = node;
  return (
    <View style={[styles.loose, styles.mediaNote]}>
      <NoticeNode node={{ type: "Notice", key: node.key, tone: "neutral", title, text }} />
      {failed || address ? (
        <View style={styles.mediaActions}>
          {/* It didn't play (the connection dropped, say): its cover again, for another try. */}
          {failed ? (
            <Button size="sm" variant="secondary" label={t("common.retry")} onPress={() => setFailedFor(null)} />
          ) : null}
          {address ? (
            <Button
              size="sm"
              variant="secondary"
              label={t("extensions.screen.video.open")}
              onPress={() => node.openLink(address)}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

// ── Inputs ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A package's button as ours: `secondary` our plain one, `danger` a plain one in the danger color. */
const VARIANTS: Record<RButton["variant"], ButtonVariant> = {
  primary: "primary",
  secondary: "secondary",
  ghost: "ghost",
  danger: "secondary",
};

function ButtonNode({ node }: { node: RButton }) {
  return (
    <Button
      size="sm"
      variant={VARIANTS[node.variant]}
      danger={node.variant === "danger"}
      label={node.label}
      onPress={node.press}
      disabled={node.disabled || node.busy}
      loading={node.busy}
      wrap
    />
  );
}

/**
 * A menu's choices in the app's own list of actions, the danger ones in red. Each choice shows its icon only when
 * every one has one, as every menu of the app; one that can't be pressed now isn't listed.
 */
export function openMenu(title: string, items: readonly BarItem[], cancel: string) {
  const live = items.filter((i) => !i.disabled);
  const icons = live.every((i) => i.icon !== null);
  chooseAction(
    title,
    live.map((i) => ({
      label: i.label,
      ...(icons && i.icon ? { icon: i.icon } : {}),
      ...(i.danger ? { destructive: true } : {}),
      onPress: i.press,
    })),
    cancel,
  );
}

function MenuNode({ node }: { node: RMenu }) {
  const { t } = useTranslation();
  const title = node.label ?? t("extensions.screen.more");
  const open = () => openMenu(title, menuItems(node), t("common.cancel"));
  return node.label ? (
    <Button size="sm" variant="secondary" label={node.label} onPress={open} wrap />
  ) : (
    <IconButton icon={atoIcon(node.icon, "more")} small label={title} onPress={open} />
  );
}

function SearchNode({ node }: { node: RSearchField }) {
  const { t } = useTranslation();
  const [text, setText] = useTyped(node.value, node.change);
  const words = node.placeholder ?? t("extensions.screen.search");
  return (
    <SearchField
      raised
      value={text}
      onChangeText={setText}
      placeholder={words}
      accessibilityLabel={words}
      returnKeyType="search"
    />
  );
}

function SegmentedNode({ node }: { node: RSegmented }) {
  return (
    <Segmented
      items={node.options.map((o) => ({ key: o.key, label: o.label }))}
      value={optionKey(node.options, node.value) ?? ""}
      onChange={(key) => node.change(node.options.find((o) => o.key === key)?.value ?? null)}
      wide
    />
  );
}

/** A choice as a row: its name, the one chosen at its end, the app's list of them on a tap. */
function ChoiceRow({
  label,
  options,
  value,
  placeholder,
  onPick,
}: {
  label: string;
  options: readonly { key: string; label: string }[];
  value: string | null;
  placeholder?: string | undefined;
  onPick: (key: string) => void;
}) {
  const chosen = options.find((o) => o.key === value)?.label ?? placeholder;
  const pick = async () => {
    const picked = await pickOne({
      title: label,
      options: options.map((o) => ({ key: o.key, label: o.label })),
      value,
    });
    if (picked !== null) onPick(picked);
  };
  return <GroupedRow label={label} {...(chosen ? { value: chosen } : {})} menu onPress={() => void pick()} />;
}

/** Choices and switches in one group, each a row of it. */
function ControlRows({ nodes }: { nodes: readonly RNode[] }) {
  return (
    <GroupedList>
      {nodes.map((n) => (
        <ControlRow key={n.key} node={n} />
      ))}
    </GroupedList>
  );
}

function ControlRow({ node }: { node: RNode }) {
  const { t } = useTranslation();
  if (node.type === "Toggle")
    return (
      <GroupedRow label={node.label} labelLines={2} toggle={node.value} onPress={() => node.change(!node.value)} />
    );
  if (node.type === "Select") return <SelectRow node={node} />;
  if (node.type === "Segmented")
    return (
      <ChoiceRow
        label={t("extensions.screen.show")}
        options={node.options}
        value={optionKey(node.options, node.value)}
        onPick={(key) => node.change(node.options.find((o) => o.key === key)?.value ?? null)}
      />
    );
  return null;
}

function SelectRow({ node }: { node: RSelect }) {
  const { t } = useTranslation();
  const label = node.label ?? node.placeholder ?? t("extensions.screen.choose");
  return (
    <ChoiceRow
      label={label}
      options={node.options}
      value={optionKey(node.options, node.value)}
      placeholder={node.label ? (node.placeholder ?? undefined) : undefined}
      onPick={(key) => node.change(node.options.find((o) => o.key === key)?.value ?? null)}
    />
  );
}

/**
 * A screen's text box (a note, a reply): the chat's capsule (`FieldComposer`) on the cards' edges, send in it at the
 * end. While the screen saves, the key shows it and the words stay, gone only once the save succeeds. Bound to the
 * screen's state (`bind`, ADR 0275), it types here and hands each change to that state, taking the state's text only
 * when it changes from outside (an agent's draft put there by `set`), never the echo of its own typing (`useTyped`);
 * the screen clears it after a send. Unbound, it keeps its own text and clears it itself.
 */
function ComposerNode({ node }: { node: RComposer }) {
  const { t } = useTranslation();
  const [own, setOwn] = useState("");
  const bound = node.value !== null && node.change !== null;
  const [typed, setTyped] = useTyped(node.value ?? "", (v) => node.change?.(v));
  return (
    <FieldComposer
      value={bound ? typed : own}
      onChangeText={bound ? setTyped : setOwn}
      placeholder={node.placeholder ?? t("extensions.screen.write")}
      sendLabel={node.submitLabel ?? t("extensions.screen.send")}
      sending={node.busy}
      onSend={(words) => {
        if (!words || node.busy) return;
        void node.submit(words).then((ok) => {
          if (ok && !bound) setOwn("");
        });
      }}
    />
  );
}

const styles = StyleSheet.create({
  // On the column of the groups' headers and footers.
  loose: { paddingHorizontal: GROUPED_ROW.padX },
  ownWidth: { alignItems: "flex-start" },
  row: { flexDirection: "row", flexWrap: "wrap", rowGap: 8 },
  divider: { height: StyleSheet.hairlineWidth },
  sectionActions: { flexDirection: "row", alignItems: "center", gap: 4 },
  sectionNote: { paddingHorizontal: GROUPED_ROW.padX, paddingBottom: 8 },
  sectionNoteFirst: { paddingTop: 20 },
  tabBody: { marginTop: 12 },
  code: { fontFamily: MONO },
  status: { fontWeight: weights.semibold },
  person: { flexDirection: "row", alignItems: "center", gap: 8 },
  shrink: { flexShrink: 1 },
  notice: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  stats: { paddingVertical: 6 },
  statRow: { flexDirection: "row" },
  stat: { flex: 1, flexBasis: 0, minWidth: 0, paddingHorizontal: GROUPED_ROW.padX, paddingVertical: 8, gap: 2 },
  chart: { padding: GROUPED_ROW.padX },
  message: { paddingTop: 4 },
  mediaNote: { gap: 8 },
  mediaActions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
