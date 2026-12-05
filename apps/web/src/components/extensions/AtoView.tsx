import type {
  RButton,
  RCard,
  RComposer,
  REmbed,
  REmpty,
  RForm,
  RFormField,
  RKanban,
  RLeading,
  RMenu,
  RNode,
  ROption,
  RStack,
  RThread,
  RValue,
  RVideo,
} from "@agenteschat/ato/runtime";
import { chartIsEmpty, chartSpecOf, threadTime, videoNote } from "@agenteschat/client/lib/extensions";
import { formatFullDate } from "@agenteschat/client/lib/format";
import {
  Avatar,
  Button,
  type ButtonVariant,
  Card,
  Composer,
  DatePicker,
  EmptyState,
  Field,
  FormStack,
  Icon,
  Input,
  List,
  Locked,
  Menu,
  MenuItem,
  SearchField,
  Segmented,
  Select,
  Switch,
  TabPanel,
  Tabs,
  Textarea,
  TimeSelect,
  useDarkTheme,
  WidgetBody,
  widgetTileVars,
} from "@agenteschat/ui";
import {
  type CSSProperties,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { ActorAvatar, ActorWho } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { useWidgetWords } from "@/components/widgets/parts";
import { useDirectory } from "@/hooks/useDirectory";
import { EmbedBox, VideoBox } from "./AtoVideo";
import { atoIcon } from "./ato-icons";
import "@/components/people-usage.css";

/**
 * What an extension's screen draws on the web (ADR 0275 §8): each node the Ato runtime resolved, with the design
 * system's own parts, so an extension looks like the rest of the app. Nothing here reads the package: every text is
 * already in the person's language and every action is a function the runtime keeps. A package's text is shown as
 * text, never as markup; its links open only through the host, which shows where they go first.
 */

type Tone = "neutral" | "info" | "success" | "warning" | "danger";

/**
 * The key of the `Empty` that is the whole page (`pageEmptyKey`), which the screen gives: that one draws the large
 * state, every other is one quiet line in its container.
 */
export const PageEmpty = createContext<string | null>(null);

/** The design system's button for an Ato variant: `secondary` is our plain one. */
const VARIANTS: Record<RButton["variant"], ButtonVariant> = {
  primary: "primary",
  secondary: "default",
  ghost: "ghost",
  danger: "danger",
};

/** Controls a list's toolbar holds: a row of them is the kit's toolbar, every control one height (32; 40 on touch). */
const TOOLBAR_CONTROLS = new Set<RNode["type"]>(["SearchField", "Segmented", "Select"]);
const toolbarOf = (node: RStack) =>
  node.direction === "horizontal" && node.children.some((c) => TOOLBAR_CONTROLS.has(c.type));

export function AtoNodes({ nodes }: { nodes: readonly RNode[] }) {
  return nodes.map((n) => <AtoNode key={n.key} node={n} />);
}

export function AtoNode({ node }: { node: RNode }): ReactNode {
  switch (node.type) {
    case "Page":
      // A page inside another view (a template's root): its parts, the frame draws its title.
      return (
        <div className="ext-stack" data-gap="large">
          <AtoNodes nodes={node.children} />
        </div>
      );
    case "Section":
      return <SectionNode node={node} />;
    case "Stack":
      return (
        <div
          className={toolbarOf(node) ? "ext-stack ac-toolbar" : "ext-stack"}
          data-direction={node.direction}
          data-gap={node.gap}
          data-align={node.align}
          data-justify={node.justify}
          data-wrap={node.wrap || undefined}
        >
          <AtoNodes nodes={node.children} />
        </div>
      );
    case "Columns":
      return (
        <div className="ext-columns">
          <AtoNodes nodes={node.children} />
        </div>
      );
    case "Split":
      return (
        <div className="ext-split">
          <div className="ext-split__main">{node.main && <AtoNode node={node.main} />}</div>
          {node.side && (
            <aside className="ext-split__side">
              <AtoNode node={node.side} />
            </aside>
          )}
        </div>
      );
    case "Divider":
      return <hr className="ext-divider" />;
    case "Tabs":
      return (
        <div className="ext-tabs">
          <Tabs
            value={node.active}
            onValueChange={node.select}
            items={node.tabs.map((tab) => ({ value: tab.id, label: tab.label }))}
            label={node.tabs.map((tab) => tab.label).join(", ")}
          >
            <TabPanel value={node.active}>
              <div className="ext-stack" data-gap="medium">
                <AtoNodes nodes={node.children} />
              </div>
            </TabPanel>
          </Tabs>
        </div>
      );
    case "Text":
      return <TextNode node={node} />;
    case "Field":
      return <ValueView value={node.value} />;
    case "Status":
      return <ToneText tone={node.tone}>{node.text}</ToneText>;
    case "Person":
      return <PersonNode id={node.id} agent={node.agent} name={node.name} caption={node.caption} />;
    case "Notice":
      return <NoticeNode tone={node.tone} title={node.title} text={node.text} />;
    case "Empty":
      return <EmptyNode node={node} />;
    case "Stats":
      return (
        <Card className="ext-stats">
          {node.items.map((item) => (
            <div key={item.key} className="ext-stat">
              <span className="ext-stat__label">{item.label}</span>
              <span className="ext-stat__value">{item.value}</span>
              {item.note && (
                <span className="ext-stat__note" data-tone={item.tone ?? undefined}>
                  {item.note}
                </span>
              )}
            </div>
          ))}
        </Card>
      );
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
      return <SearchNode value={node.value} placeholder={node.placeholder} change={node.change} />;
    case "Segmented":
      return <SegmentedNode value={node.value} options={node.options} change={node.change} />;
    case "Select":
      return (
        <SelectNode
          label={node.label}
          placeholder={node.placeholder}
          value={node.value}
          options={node.options}
          change={node.change}
        />
      );
    case "Toggle":
      return <ToggleNode label={node.label} value={node.value} change={node.change} />;
    case "Form":
      return <FormNode node={node} />;
    case "Composer":
      return <ComposerNode node={node} />;
  }
}

// ── Layout ────────────────────────────────────────────────────────────────────────────────────────────────────────

function SectionNode({ node }: { node: Extract<RNode, { type: "Section" }> }) {
  const id = useId();
  const head = node.title || node.description || node.actions.length > 0;
  return (
    <section className="ext-section" aria-labelledby={node.title ? id : undefined}>
      {head && (
        <div className="ext-section__head">
          <div className="ext-section__words">
            {node.title && (
              <h2 className="ext-section__title" id={id}>
                {node.title}
              </h2>
            )}
            {node.description && <p className="ext-section__desc">{node.description}</p>}
          </div>
          {node.actions.length > 0 && (
            <div className="ext-actions">
              <AtoNodes nodes={node.actions} />
            </div>
          )}
        </div>
      )}
      <div className="ext-stack" data-gap="medium">
        <AtoNodes nodes={node.children} />
      </div>
    </section>
  );
}

// ── Values ────────────────────────────────────────────────────────────────────────────────────────────────────────

function TextNode({ node }: { node: Extract<RNode, { type: "Text" }> }) {
  const style = node.lines ? ({ "--ext-lines": node.lines } as CSSProperties) : undefined;
  const props = {
    className: "ext-text",
    "data-style": node.style,
    "data-tone": node.tone ?? undefined,
    "data-clamp": node.lines ? "" : undefined,
    style,
  };
  if (node.style === "heading") return <h3 {...props}>{node.value}</h3>;
  if (node.style === "title") return <h4 {...props}>{node.value}</h4>;
  if (node.style === "code") return <code {...props}>{node.value}</code>;
  return <p {...props}>{node.value}</p>;
}

function ToneText({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className="ext-status" data-tone={tone}>
      {children}
    </span>
  );
}

/** A field's value as text: a status in its tone's color, a person with their face, a link through the host. */
export function ValueView({ value }: { value: RValue }) {
  const { t } = useTranslation();
  switch (value.kind) {
    case "empty":
      return (
        <span className="ext-empty-value">
          <span aria-hidden="true">—</span>
          <span className="ac-visually-hidden">{t("extensions.screen.noValue")}</span>
        </span>
      );
    case "text":
      return <span className={value.multiline ? "ext-value ext-value--multiline" : "ext-value"}>{value.text}</span>;
    case "status":
      return <ToneText tone={value.tone}>{value.text}</ToneText>;
    case "person":
      return <PersonNode id={value.id} agent={value.agent} name={value.name} caption={null} />;
    case "link":
      return (
        <button type="button" className="ext-link" title={value.href} onClick={value.open}>
          {value.text}
        </button>
      );
    case "boolean":
      return value.value ? (
        <span className="ext-value ac-iconline">
          <Icon name="check" size={16} />
          <span>{t("extensions.screen.yes")}</span>
        </span>
      ) : (
        <span className="ext-value ext-value--quiet">{t("extensions.screen.no")}</span>
      );
  }
}

function PersonNode({
  id,
  agent,
  name,
  caption,
}: {
  id: string | null;
  agent: boolean;
  name: string | null;
  caption: string | null;
}) {
  const { t } = useTranslation();
  const shown = name ?? t(agent ? "channel.unknownAgent" : "channel.unknownPerson");
  const who = id ? (
    <ActorWho actor={{ type: agent ? "agent" : "person", id }} name={shown} />
  ) : (
    <span className="ext-value">{shown}</span>
  );
  if (!caption) return who;
  return (
    <span className="ext-person">
      {who}
      <span className="ext-person__caption">{caption}</span>
    </span>
  );
}

const NOTICE_ICONS = { neutral: "info", info: "info", success: "check", warning: "alert", danger: "alert" } as const;

/**
 * Nothing to show. Alone on its page, the app's page-wide empty state with the package's button as it is (no picture,
 * no icon on a plate); anywhere else (a section, a column, a tab, a list's `empty`, a sheet or a dialog) one muted line
 * on its container's text edge, as the app's lists say they are empty: the title at body size, the text under it
 * smaller, the action a ghost button whose words start on that edge.
 */
function EmptyNode({ node }: { node: REmpty }) {
  const whole = useContext(PageEmpty) === node.key;
  if (whole)
    return (
      <EmptyState size="page" title={node.title} actions={node.action ? <AtoNode node={node.action} /> : undefined}>
        {node.text}
      </EmptyState>
    );
  const action = node.action?.type === "Button" ? { ...node.action, variant: "ghost" as const } : node.action;
  return (
    <div className="ext-empty">
      <p className="ext-empty__title">{node.title}</p>
      {node.text && <p className="ext-empty__text">{node.text}</p>}
      {action && (
        <div className="ac-acts ext-empty__action">
          <AtoNode node={action} />
        </div>
      )}
    </div>
  );
}

function NoticeNode({ tone, title, text }: { tone: Tone; title: string | null; text: string }) {
  return (
    <div className="ext-notice ac-iconline" data-tone={tone} role={tone === "danger" ? "alert" : "status"}>
      <Icon name={NOTICE_ICONS[tone]} size={16} />
      <span>
        {title && <strong className="ext-notice__title">{title}</strong>}
        <span className="ext-notice__text">{text}</span>
      </span>
    </div>
  );
}

// ── Media ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A video (ADR 0275 §11): its cover and player, or why it can't play here, with its address to open instead. */
function MediaNode({ node }: { node: RVideo | REmbed }) {
  const { t } = useTranslation();
  const [failedFor, setFailedFor] = useState<string | null>(null);
  if (!node.source) return null;
  const failed = failedFor === node.source;
  const playable = node.type === "Video" ? node.file !== null : node.video !== null;
  if (failed || !playable) {
    const note = videoNote(node, failed);
    const address = node.address;
    return (
      <div className="ext-stack" data-gap="small">
        <NoticeNode
          tone="neutral"
          title={t(`extensions.screen.video.${note.title}`)}
          text={t(`extensions.screen.video.${note.text}`)}
        />
        {(failed || address) && (
          <div className="ext-actions">
            {/* It didn't play (the connection dropped, say): its cover again, for another try. */}
            {failed && (
              <Button size="sm" onClick={() => setFailedFor(null)}>
                {t("common.retry")}
              </Button>
            )}
            {address && (
              <Button size="sm" icon="external" onClick={() => node.openLink(address)}>
                {t("extensions.screen.video.open")}
              </Button>
            )}
          </div>
        )}
      </div>
    );
  }
  const onFailed = () => setFailedFor(node.source);
  // A new address is a new video: its own player, and its own place in the runtime (`key` and `source` name it).
  const box = `${node.key}\n${node.source}`;
  return node.type === "Video" ? (
    <VideoBox key={box} node={node} onFailed={onFailed} />
  ) : (
    <EmbedBox key={box} node={node} onFailed={onFailed} />
  );
}

// ── Collections ───────────────────────────────────────────────────────────────────────────────────────────────────

/** An extension's charts in the product's blue: they belong to no agent, whose color a widget would wear. */
const CHART_COLOR = "sky";

function ChartNode({ node }: { node: Extract<RNode, { type: "Chart" }> }) {
  const { t, i18n } = useTranslation();
  const words = useWidgetWords();
  const dark = useDarkTheme();
  const spec = chartSpecOf(node);
  const empty = chartIsEmpty(node);
  return (
    // The kit's chart reads its stroke and dither from the box around it (`widgetTileVars`), as a widget's card sets.
    <Card
      className="ext-chart"
      data-empty={empty || undefined}
      aria-label={node.title ?? undefined}
      style={widgetTileVars(CHART_COLOR, dark)}
    >
      {node.title && <h3 className="ext-chart__title">{node.title}</h3>}
      {empty ? (
        // Nothing to draw (no items, or every value 0): one quiet line in our words, and the card only as tall as it.
        // The package's note describes a chart, so it waits for one.
        <p className="ext-chart__note">{t("extensions.screen.chartEmpty")}</p>
      ) : (
        <>
          {/* A page's line is a large chart, its numbers over its points: there is no scale beside it. */}
          <WidgetBody
            spec={spec}
            status="ok"
            color={CHART_COLOR}
            size={{ w: 2, h: node.kind === "line" ? 2 : 1 }}
            locale={i18n.language}
            label={node.title ?? undefined}
            withNote={false}
            pointValues
            words={words}
          />
          {node.note && <p className="ext-chart__note">{node.note}</p>}
        </>
      )}
    </Card>
  );
}

function DetailNode({ node }: { node: Extract<RNode, { type: "Detail" }> }) {
  const { t } = useTranslation();
  if (node.missing) return <EmptyState size="inline" title={t("extensions.screen.recordGone")} />;
  return (
    <dl className="ext-detail">
      {node.rows.map((row) => (
        <div key={row.key} className="ext-detail__row">
          <dt>{row.label}</dt>
          <dd>
            <ValueView value={row.value} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Leading({ leading }: { leading: RLeading }) {
  if (leading.kind === "icon") return <Icon name={atoIcon(leading.icon, "file")} size={16} aria-hidden="true" />;
  if (!leading.id) return <Avatar kind="person" name={leading.name ?? ""} size="sm" />;
  return (
    <ActorAvatar
      actor={{ type: leading.kind === "agent" ? "agent" : "person", id: leading.id }}
      name={leading.name ?? ""}
      size="sm"
    />
  );
}

/**
 * A list reads as columns: each kind of part on one edge down the whole list (the faces, the titles, the statuses, the
 * numbers at the end), all on the title's line. The rows share the list's columns (`subgrid`), so a row without a
 * status or a number keeps the others' edges instead of moving its own parts. The subtitle is a second line under the
 * title, as wide as the row past the face (nothing else is on it). In a narrow list (a phone, a side panel) the status
 * stays at the end of the title's line and the number joins the second line after the subtitle: that copy
 * (`ext-row__meta--line`) is the one shown there, the end one elsewhere, never both.
 */
function ListNode({ node }: { node: Extract<RNode, { type: "List" }> }) {
  if (node.rows.length === 0) return node.empty ? <AtoNode node={node.empty} /> : null;
  // The face's room when any row has one, an icon's when only icons lead: every title starts on one edge.
  const lead = node.rows.some((r) => r.leading?.kind === "person" || r.leading?.kind === "agent")
    ? "face"
    : node.rows.some((r) => r.leading)
      ? "icon"
      : undefined;
  return (
    <List className="ext-list" data-lead={lead}>
      {node.rows.map((row) => {
        const body = (
          <>
            {lead && (
              <span className="ext-row__lead" aria-hidden={row.leading?.kind === "icon" || !row.leading || undefined}>
                {row.leading && <Leading leading={row.leading} />}
              </span>
            )}
            <span className="ext-row__title">{row.title}</span>
            {(row.subtitle || row.meta) && (
              <span className="ext-row__line" data-meta-only={row.subtitle ? undefined : ""}>
                {row.subtitle && <span className="ext-row__sub">{row.subtitle}</span>}
                {row.meta && <span className="ext-row__meta ext-row__meta--line">{row.meta}</span>}
              </span>
            )}
            {row.status?.text && (
              <span className="ext-row__status ext-status" data-tone={row.status.tone}>
                {row.status.text}
              </span>
            )}
            {row.meta && <span className="ext-row__meta ext-row__meta--end">{row.meta}</span>}
          </>
        );
        return row.press ? (
          <button key={row.key} type="button" className="ac-list__row ext-row ext-row--press" onClick={row.press}>
            {body}
          </button>
        ) : (
          <div key={row.key} className="ac-list__row ext-row">
            {body}
          </div>
        );
      })}
    </List>
  );
}

function TableNode({ node }: { node: Extract<RNode, { type: "Table" }> }) {
  if (node.rows.length === 0) return node.empty ? <AtoNode node={node.empty} /> : null;
  return (
    <Card className="pu-table-card ext-table-card">
      <table className="pu-table ext-table">
        <thead>
          <tr>
            {node.columns.map((c) => (
              <th key={c.key} className={c.align === "end" ? "pu-num" : undefined} scope="col">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {node.rows.map((row) => (
            <tr key={row.key} className={row.press ? "pu-row" : undefined} onClick={row.press ?? undefined}>
              {row.cells.map((cell, i) => {
                const column = node.columns[i];
                return (
                  <td key={column?.key ?? i} className={column?.align === "end" ? "pu-num" : undefined}>
                    {/* The row opens with a click anywhere; its first cell is the one a keyboard reaches. */}
                    {i === 0 && row.press ? (
                      <button
                        type="button"
                        className="ext-table__open"
                        onClick={(e) => {
                          e.stopPropagation();
                          row.press?.();
                        }}
                      >
                        <ValueView value={cell} />
                      </button>
                    ) : (
                      <ValueView value={cell} />
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

const CARD_DRAG = "application/x-agentes-ato-card";

function KanbanNode({ node }: { node: RKanban }) {
  const { t } = useTranslation();
  const [over, setOver] = useState<string | null>(null);
  const dragging = useRef<RCard | null>(null);
  const total = node.columns.reduce((n, c) => n + c.cards.length, 0);
  if (total === 0 && node.empty) return <AtoNode node={node.empty} />;
  const move = node.move;
  return (
    <ul className="ext-kanban" aria-label={t("extensions.screen.board")}>
      {node.columns.map((column) => (
        <li
          key={column.id}
          className="ext-kanban__col"
          aria-label={column.label}
          data-over={over === column.id || undefined}
          onDragOver={(e) => {
            if (!move || !dragging.current || !e.dataTransfer.types.includes(CARD_DRAG)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setOver(column.id);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setOver(null);
            const card = dragging.current;
            dragging.current = null;
            if (move && card) move(card, column.id);
          }}
        >
          <header className="ext-kanban__head">
            <span className="ext-status ext-kanban__label" data-tone={column.tone} title={column.label}>
              {column.label}
            </span>
            <span className="ext-kanban__count">{column.count}</span>
            {column.total && (
              <span className="ext-kanban__total" title={column.total}>
                {column.total}
              </span>
            )}
          </header>
          <div className="ext-kanban__cards">
            {column.cards.map((card) => (
              <KanbanCard
                key={card.key}
                card={card}
                columns={node.columns}
                current={column.id}
                move={move}
                onDragStart={() => {
                  dragging.current = card;
                }}
                onDragEnd={() => {
                  dragging.current = null;
                  setOver(null);
                }}
              />
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}

function KanbanCard({
  card,
  columns,
  current,
  move,
  onDragStart,
  onDragEnd,
}: {
  card: RCard;
  columns: RKanban["columns"];
  current: string;
  move: RKanban["move"];
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const { t } = useTranslation();
  const others = columns.filter((c) => c.id !== current);
  const moveLabel = t("extensions.screen.moveCard", { name: card.title });
  return (
    <article
      className="ext-card"
      draggable={Boolean(move)}
      onDragStart={(e) => {
        e.dataTransfer.setData(CARD_DRAG, card.key);
        e.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragEnd={onDragEnd}
    >
      {card.press ? (
        <button type="button" className="ext-card__open" onClick={card.press}>
          <span className="ext-card__title">{card.title}</span>
        </button>
      ) : (
        <span className="ext-card__title">{card.title}</span>
      )}
      {card.subtitle && <span className="ext-card__sub">{card.subtitle}</span>}
      {(card.meta || card.person) && (
        <span className="ext-card__foot">
          {card.meta && <span className="ext-card__meta">{card.meta}</span>}
          {card.person && (
            <ActorAvatar
              actor={{ type: card.person.agent ? "agent" : "person", id: card.person.id }}
              name={card.person.name ?? t(card.person.agent ? "channel.unknownAgent" : "channel.unknownPerson")}
              size="xs"
            />
          )}
        </span>
      )}
      {/* Moving without dragging: the same move from a menu, for a keyboard and a screen reader. */}
      {move && others.length > 0 && (
        <span className="ext-card__more">
          <Menu
            align="end"
            label={moveLabel}
            trigger={<Button size="sm" variant="ghost" iconOnly icon="more" aria-label={moveLabel} />}
          >
            {others.map((c) => (
              <MenuItem key={c.id} icon="arrowRight" onSelect={() => move(card, c.id)}>
                {t("extensions.screen.moveTo", { column: c.label })}
              </MenuItem>
            ))}
          </Menu>
        </span>
      )}
    </article>
  );
}

function ThreadNode({ node }: { node: RThread }) {
  const { i18n } = useTranslation();
  if (node.messages.length === 0) return node.empty ? <AtoNode node={node.empty} /> : null;
  const locale = i18n.language;
  return (
    <ol className="ext-thread">
      {node.messages.map((m) => {
        // The face is the author's own (a person's or an agent's name from the directory); the line may say another
        // name the view gives (`label`), and a word after it (`tag`).
        const own = m.author.name ?? m.label ?? "";
        const label = m.label ?? own;
        const at = m.at && !Number.isNaN(new Date(m.at).getTime()) ? m.at : null;
        return (
          <li key={m.key} className="ext-msg" data-mine={m.mine || undefined}>
            <span className="ext-msg__face">
              {m.author.id && m.author.kind !== "contact" ? (
                <ActorAvatar
                  actor={{ type: m.author.kind === "agent" ? "agent" : "person", id: m.author.id }}
                  name={own}
                  size="sm"
                />
              ) : (
                <Avatar kind="person" name={own} size="sm" />
              )}
            </span>
            <span className="ext-msg__body">
              <span className="ext-msg__head">
                <span className="ext-msg__who">
                  <b className="ext-msg__name">{label}</b>
                  {m.tag && <span className="ext-msg__tag"> · {m.tag}</span>}
                </span>
                {/* The chat's message time ("10:54", "Dec 4, 10:54"), the whole date on hover. */}
                {at && (
                  <time
                    className="ext-msg__time"
                    dateTime={new Date(at).toISOString()}
                    title={formatFullDate(locale, at)}
                  >
                    {threadTime(locale, at)}
                  </time>
                )}
              </span>
              <span className="ext-msg__text">{m.text}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

// ── Inputs ────────────────────────────────────────────────────────────────────────────────────────────────────────

function ButtonNode({ node }: { node: RButton }) {
  return (
    <Button
      size="sm"
      variant={VARIANTS[node.variant]}
      icon={node.icon ? atoIcon(node.icon) : undefined}
      disabled={node.disabled || node.busy}
      loading={node.busy}
      onClick={node.press}
    >
      {node.label}
    </Button>
  );
}

function MenuNode({ node }: { node: RMenu }) {
  const { t } = useTranslation();
  const label = node.label ?? t("extensions.screen.more");
  return (
    <Menu
      align="end"
      label={label}
      trigger={
        node.label ? (
          <Button size="sm" icon={node.icon ? atoIcon(node.icon) : undefined}>
            {node.label}
          </Button>
        ) : (
          <Button size="sm" variant="ghost" iconOnly icon={atoIcon(node.icon, "more")} aria-label={label} />
        )
      }
    >
      {node.items.map((item) => (
        <MenuItem
          key={item.key}
          icon={item.icon ? atoIcon(item.icon) : undefined}
          danger={item.tone === "danger"}
          onSelect={item.press}
        >
          {item.label}
        </MenuItem>
      ))}
    </Menu>
  );
}

/**
 * Typed text kept here while it is typed: the runtime answers in the next moment, and a field fed only by it would
 * jump its caret. A new value from the screen (a form reset, a cleared search) replaces it.
 */
function useTyped(value: string, change: (v: string) => void) {
  const [text, setText] = useState(value);
  const sent = useRef(value);
  useEffect(() => {
    if (value !== sent.current) {
      sent.current = value;
      setText(value);
    }
  }, [value]);
  return [
    text,
    (v: string) => {
      sent.current = v;
      setText(v);
      change(v);
    },
  ] as const;
}

function SearchNode({
  value,
  placeholder,
  change,
}: {
  value: string;
  placeholder: string | null;
  change: (v: string) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useTyped(value, change);
  return (
    <SearchField
      className="ext-search"
      value={text}
      placeholder={placeholder ?? t("extensions.screen.search")}
      aria-label={placeholder ?? t("extensions.screen.search")}
      onChange={(e) => setText(e.target.value)}
      onClear={() => setText("")}
      clearLabel={t("extensions.screen.clearSearch")}
    />
  );
}

/** Options keyed by their place in the screen (`key`): the design system's choices take text values. */
function keyOf(options: readonly ROption[], value: unknown): string {
  const json = JSON.stringify(value ?? null);
  return options.find((o) => JSON.stringify(o.value ?? null) === json)?.key ?? "";
}

function SegmentedNode({
  value,
  options,
  change,
}: {
  value: unknown;
  options: readonly ROption[];
  change: (v: unknown) => void;
}) {
  const { t } = useTranslation();
  return (
    <Segmented
      size="sm"
      value={keyOf(options, value)}
      onValueChange={(key) => change(options.find((o) => o.key === key)?.value ?? null)}
      options={options.map((o) => ({ value: o.key, label: o.label }))}
      label={t("extensions.screen.show")}
    />
  );
}

function SelectNode({
  label,
  placeholder,
  value,
  options,
  change,
}: {
  label: string | null;
  placeholder: string | null;
  value: unknown;
  options: readonly ROption[];
  change: (v: unknown) => void;
}) {
  const { t } = useTranslation();
  const select = (
    <Select
      size="sm"
      value={keyOf(options, value)}
      placeholder={placeholder ?? undefined}
      aria-label={label ?? placeholder ?? t("extensions.screen.choose")}
      onValueChange={(key) => change(options.find((o) => o.key === key)?.value ?? null)}
      options={options.map((o) => ({ value: o.key, label: o.label }))}
    />
  );
  if (!label) return select;
  return (
    <span className="ext-inline-field">
      <span className="ext-inline-field__label">{label}</span>
      {select}
    </span>
  );
}

function ToggleNode({ label, value, change }: { label: string; value: boolean; change: (v: boolean) => void }) {
  const id = useId();
  return (
    <span className="ext-toggle">
      <Switch id={id} checked={value} onCheckedChange={change} />
      <label htmlFor={id}>{label}</label>
    </span>
  );
}

// ── Forms ─────────────────────────────────────────────────────────────────────────────────────────────────────────

function FormNode({ node }: { node: RForm }) {
  const { t } = useTranslation();
  return (
    <form
      className="ext-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        // An address typed without its scheme is completed, as a browser's address bar does, not refused.
        for (const field of node.fields) {
          const value = node.values[field.key];
          if (field.type === "url" && typeof value === "string" && withScheme(value) !== value)
            node.set(field.key, withScheme(value));
        }
        node.submit();
      }}
    >
      <Locked when={node.busy}>
        <FormStack>
          {node.fields.map((field) => (
            <FormFieldNode
              key={field.key}
              field={field}
              value={node.values[field.key]}
              error={node.errors[field.key]}
              set={(v) => node.set(field.key, v)}
            />
          ))}
        </FormStack>
      </Locked>
      <div className="ext-form__actions">
        <Button
          type="submit"
          variant={node.submitTone === "danger" ? "danger" : "primary"}
          loading={node.busy}
          disabled={node.busy}
        >
          {node.submitLabel ?? t("extensions.screen.save")}
        </Button>
      </div>
    </form>
  );
}

const asText = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** "acme.example/jobs" → "https://acme.example/jobs": a host with a dot and no scheme; anything else as it is. */
export const withScheme = (v: string) => {
  const s = v.trim();
  return s && !/^[a-z][a-z\d+.-]*:\/\//i.test(s) && /^[^\s/:]+\.[^\s]+$/.test(s) ? `https://${s}` : v;
};

function FormFieldNode({
  field,
  value,
  error,
  set,
}: {
  field: RFormField;
  value: unknown;
  error: string | undefined;
  set: (v: unknown) => void;
}) {
  const id = useId();
  const label = field.required ? `${field.label} *` : field.label;
  if (field.type === "boolean")
    return (
      <div className="ext-toggle ext-toggle--field">
        <Switch
          id={id}
          checked={value === true}
          onCheckedChange={set}
          aria-describedby={error ? `${id}-e` : undefined}
        />
        <label htmlFor={id}>{field.label}</label>
        {error && (
          <span id={`${id}-e`} className="ext-field-error" role="alert">
            {error}
          </span>
        )}
      </div>
    );
  return (
    <Field label={label} id={id} error={error}>
      <FieldControl field={field} value={value} set={set} />
    </Field>
  );
}

/** One field's control as a form draws it, without its label: a Form's field, and an agent's proposed value (ADR 0275). */
export function FieldControl({ field, value, set }: { field: RFormField; value: unknown; set: (v: unknown) => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  if (field.options) {
    return (
      <Select
        value={keyOf(field.options, value)}
        placeholder={field.placeholder ?? t("extensions.screen.choose")}
        onValueChange={(key) => set(field.options?.find((o) => o.key === key)?.value ?? null)}
        options={field.options.map((o) => ({ value: o.key, label: o.label }))}
      />
    );
  }
  if (field.type === "person" || field.type === "agent") {
    const people =
      field.type === "person"
        ? dir.members.map((m) => ({ value: m.userId, label: m.name }))
        : dir.agents.map((a) => ({ value: a.id, label: a.name }));
    return (
      <Select
        value={typeof value === "string" ? value : ""}
        placeholder={field.placeholder ?? t("extensions.screen.choose")}
        onValueChange={(v) => set(v || null)}
        options={people}
      />
    );
  }
  if (field.type === "date") {
    return (
      <DatePicker
        value={typeof value === "string" ? value : ""}
        onChange={(v) => set(v || null)}
        onClear={() => set(null)}
        locale={i18n.language}
        // Before a day is picked the field says what it is for, not an empty box.
        placeholder={field.placeholder ?? t("extensions.screen.chooseDate")}
        labels={{
          previousMonth: t("extensions.screen.previousMonth"),
          nextMonth: t("extensions.screen.nextMonth"),
          choose: t("extensions.screen.chooseDate"),
          clear: t("extensions.screen.clearDate"),
        }}
      />
    );
  }
  if (field.type === "datetime") return <DateTimeControl value={value} set={set} />;
  if (field.type === "number" || field.type === "money") {
    return (
      <TypedInput
        value={asText(value)}
        set={(v) => set(v.trim() === "" ? null : v)}
        inputMode="decimal"
        placeholder={field.placeholder ?? undefined}
      />
    );
  }
  if (field.multiline) {
    return <TypedTextarea value={asText(value)} set={set} placeholder={field.placeholder ?? undefined} />;
  }
  return (
    <TypedInput
      value={asText(value)}
      set={set}
      type={field.type === "email" ? "email" : field.type === "url" ? "url" : field.type === "phone" ? "tel" : "text"}
      inputMode={field.type === "phone" ? "tel" : undefined}
      placeholder={field.placeholder ?? undefined}
      complete={field.type === "url" ? withScheme : undefined}
    />
  );
}

function TypedInput({
  value,
  set,
  complete,
  ...rest
}: {
  value: string;
  set: (v: string) => void;
  type?: string;
  inputMode?: "decimal" | "tel";
  placeholder?: string;
  /** What leaving the field makes of its text (a web address's missing https://), shown before it's sent. */
  complete?: ((v: string) => string) | undefined;
}) {
  const [text, setText] = useTyped(value, set);
  const finish = () => {
    const done = complete ? complete(text) : text;
    if (done !== text) setText(done);
  };
  return <Input value={text} autoComplete="off" onChange={(e) => setText(e.target.value)} onBlur={finish} {...rest} />;
}

function TypedTextarea({ value, set, placeholder }: { value: string; set: (v: string) => void; placeholder?: string }) {
  const [text, setText] = useTyped(value, set);
  return <Textarea value={text} rows={4} placeholder={placeholder} onChange={(e) => setText(e.target.value)} />;
}

/** A date and a time on the person's clock, kept as the moment it names (ISO). */
function DateTimeControl({ value, set }: { value: unknown; set: (v: unknown) => void }) {
  const { t, i18n } = useTranslation();
  const at = typeof value === "string" ? new Date(value) : null;
  const valid = at && !Number.isNaN(at.getTime()) ? at : null;
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = valid ? `${valid.getFullYear()}-${pad(valid.getMonth() + 1)}-${pad(valid.getDate())}` : "";
  const time = valid ? `${pad(valid.getHours())}:${pad(valid.getMinutes())}` : "09:00";
  const put = (d: string, tm: string) => {
    if (!d) return set(null);
    const [y, m, dd] = d.split("-").map(Number);
    const [h, mi] = tm.split(":").map(Number);
    set(new Date(y ?? 1970, (m ?? 1) - 1, dd ?? 1, h ?? 0, mi ?? 0).toISOString());
  };
  return (
    <span className="ext-datetime">
      <DatePicker
        value={day}
        onChange={(d) => put(d, time)}
        onClear={() => set(null)}
        locale={i18n.language}
        placeholder={t("extensions.screen.chooseDate")}
        labels={{
          previousMonth: t("extensions.screen.previousMonth"),
          nextMonth: t("extensions.screen.nextMonth"),
          choose: t("extensions.screen.chooseDate"),
          clear: t("extensions.screen.clearDate"),
        }}
      />
      <TimeSelect
        value={time}
        onChange={(tm) => put(day, tm)}
        disabled={!day}
        aria-label={t("extensions.screen.time")}
      />
    </span>
  );
}

/**
 * A screen's text box (a note, a reply): the chat's own box as a field (`look="field"`), one line that grows, send in
 * it at the end. Enter sends and Shift+Enter makes a line; while the screen saves, the key shows it and the words stay,
 * gone only once the save succeeds. Bound to the screen's state (`value`, ADR 0275), the words are typed here and each
 * change goes there; the state's text replaces them only when it changes from outside (an agent's draft put there, the
 * box cleared after a send), never as the echo of the typing.
 */
function ComposerNode({ node }: { node: RComposer }) {
  const { t } = useTranslation();
  const [own, setOwn] = useState("");
  const bound = node.value !== null && node.change !== null;
  const [typed, setTyped] = useTyped(node.value ?? "", (v) => node.change?.(v));
  const text = bound ? typed : own;
  const setText = bound ? setTyped : setOwn;
  const label = node.placeholder ?? t("extensions.screen.write");
  const submit = node.submitLabel ?? t("extensions.screen.send");
  return (
    <div className="ext-composer">
      <Composer
        look="field"
        value={text}
        onChange={setText}
        label={label}
        placeholder={label}
        sendLabel={submit}
        sendText={submit}
        sending={node.busy}
        onSend={(words) => {
          if (!words || node.busy) return;
          // A bound box is cleared by the screen, through its state.
          void node.submit(words).then((ok) => {
            if (ok && !bound) setOwn("");
          });
        }}
      />
    </div>
  );
}
