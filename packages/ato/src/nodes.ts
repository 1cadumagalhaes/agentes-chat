import type { FieldType, Tone } from "./schema";
import type { EmbedVideo, MediaReport, VideoFile } from "./video";
import type { Presentation } from "./view";

/**
 * What the apps draw (ADR 0275 §8): a view resolved for one moment, every formula already computed, every text in the
 * person's language, every action a function. A renderer (web, phone) maps each node to the design system's own parts
 * and never reads a formula, a query or the package itself.
 */

/** A typed field value, formatted for showing (a table cell, a detail row, a `Field`). */
export type RValue =
  | { kind: "empty" }
  | { kind: "text"; text: string; multiline?: boolean }
  | { kind: "status"; text: string; tone: Tone }
  | { kind: "person"; id: string; name: string | null; agent: boolean }
  | { kind: "link"; text: string; href: string; open: () => void }
  | { kind: "boolean"; value: boolean };

interface Base {
  /** Stable for the node's place in the view (and its item's id in a collection): a key for the renderer. */
  key: string;
}

export interface RPage extends Base {
  type: "Page";
  title: string;
  subtitle: string | null;
  actions: RNode[];
  children: RNode[];
}

export interface RSection extends Base {
  type: "Section";
  title: string | null;
  description: string | null;
  actions: RNode[];
  children: RNode[];
}

export interface RStack extends Base {
  type: "Stack";
  direction: "vertical" | "horizontal";
  gap: "none" | "small" | "medium" | "large";
  align: "start" | "center" | "end" | "stretch";
  justify: "start" | "center" | "end" | "between";
  wrap: boolean;
  children: RNode[];
}

export interface RColumns extends Base {
  type: "Columns";
  children: RNode[];
}

export interface RSplit extends Base {
  type: "Split";
  main: RNode | null;
  side: RNode | null;
}

export interface RDivider extends Base {
  type: "Divider";
}

export interface RTabs extends Base {
  type: "Tabs";
  tabs: { id: string; label: string }[];
  active: string;
  select: (id: string) => void;
  /** The active tab's content. */
  children: RNode[];
}

export interface RText extends Base {
  type: "Text";
  value: string;
  style: "body" | "strong" | "muted" | "caption" | "title" | "heading" | "code";
  tone: Tone | null;
  lines: number | null;
}

export interface RField extends Base {
  type: "Field";
  value: RValue;
}

export interface RStatus extends Base {
  type: "Status";
  text: string;
  tone: Tone;
}

export interface RPerson extends Base {
  type: "Person";
  id: string | null;
  agent: boolean;
  name: string | null;
  caption: string | null;
}

export interface RNotice extends Base {
  type: "Notice";
  tone: Tone;
  title: string | null;
  text: string;
}

/**
 * What the keys of the app's own notices start with (ADR 0276 §4.3). A view's nodes are keyed by their path from
 * `root`, so none of them ever does.
 */
export const APP_NOTICE_KEY = "notice:";

/**
 * The app's notice of a failed call (ADR 0276 §4.3), which the runtime puts before a page's own parts. It stands above
 * the view, not in it: whatever counts a page's parts (its whole-page `Empty`) leaves it out. It lives with the nodes,
 * not the runtime, so asking it doesn't load the runtime into an app's first screen.
 */
export function isAppNotice(node: RNode): node is RNotice {
  return node.type === "Notice" && node.key.startsWith(APP_NOTICE_KEY);
}

export interface REmpty extends Base {
  type: "Empty";
  title: string;
  text: string | null;
  icon: string | null;
  action: RNode | null;
}

export interface RStats extends Base {
  type: "Stats";
  items: { key: string; label: string; value: string; note: string | null; tone: Tone | null }[];
}

export interface RChart extends Base {
  type: "Chart";
  kind: "bars" | "line" | "rank" | "funnel" | "share";
  title: string | null;
  unit: string | null;
  /**
   * Money's fraction digits (`format: money`, its currency's), so a chart writes money as a Stat and a Table do: a
   * whole amount with none, any other with all of them ("R$ 349,90", never "349,9"). Null for other numbers.
   */
  moneyDigits: number | null;
  note: string | null;
  points: { label: string; value: number }[];
}

export interface RDetail extends Base {
  type: "Detail";
  /** No record (it was deleted, or the id names none). */
  missing: boolean;
  rows: { key: string; label: string; value: RValue }[];
}

/** A video file (ADR 0275 §11): a cover until the person presses play, then the app's own player. */
export interface RVideo extends Base {
  type: "Video";
  /** The address as the view gave it, trimmed; empty draws nothing. */
  source: string;
  /** The file it plays, or null when the address isn't a file this app plays (the renderer says so). */
  file: VideoFile | null;
  /**
   * The picture its cover shows (`posterOf`), or null: never loaded by the app itself, only through the server's cover
   * route (ADR 0275 §11).
   */
  poster: string | null;
  /** The address when it is a web address, for "Open address" when it can't play. */
  address: string | null;
  title: string | null;
  /** Where it starts, in whole seconds: `start`, else the address's own `#t=`, else 0. */
  start: number;
  /** Where the video is: the runtime decides when that runs `progress` and `end`. Never call it while drawing. */
  report: (report: MediaReport) => void;
  /** Opens a web address through the host, which shows it whole first. */
  openLink: (href: string) => void;
}

/** A YouTube, Vimeo or Loom video (ADR 0275 §11): a cover until the person presses play, then the site's player. */
export interface REmbed extends Base {
  type: "Embed";
  source: string;
  /** The video it names, or null when the address isn't one (the renderer says so). */
  video: EmbedVideo | null;
  address: string | null;
  title: string | null;
  /** Where it starts: `start`, else the address's own `t=`/`start=`/`#t=`, else 0. Loom's player ignores it. */
  start: number;
  report: (report: MediaReport) => void;
  openLink: (href: string) => void;
}

export interface RLeading {
  kind: "person" | "agent" | "icon";
  id?: string;
  name?: string | null;
  icon?: string;
}

export interface RListRow {
  key: string;
  title: string;
  subtitle: string | null;
  meta: string | null;
  leading: RLeading | null;
  status: { text: string; tone: Tone } | null;
  press: (() => void) | null;
}

export interface RList extends Base {
  type: "List";
  rows: RListRow[];
  empty: RNode | null;
}

export interface RTable extends Base {
  type: "Table";
  columns: { key: string; label: string; align: "start" | "end" }[];
  rows: { key: string; cells: RValue[]; press: (() => void) | null }[];
  empty: RNode | null;
}

export interface RCard {
  key: string;
  id: string | null;
  title: string;
  subtitle: string | null;
  meta: string | null;
  /** Whose card it is: a person's face, or an agent's (`agent`), as `Person` draws them. */
  person: { id: string; agent: boolean; name: string | null } | null;
  press: (() => void) | null;
}

export interface RKanban extends Base {
  type: "Kanban";
  columns: { id: string; label: string; tone: Tone; count: number; total: string | null; cards: RCard[] }[];
  /** Moves a card to another column (null when the view has no `move`). */
  move: ((card: RCard, column: string) => void) | null;
  empty: RNode | null;
}

export interface RMessage {
  key: string;
  text: string;
  /**
   * Who wrote it (`author`, `authorKind`), what its face is drawn from: a person's or an agent's own name from the
   * directory, never the view's `name`. A contact has no one in the directory: its name is the view's.
   */
  author: { id: string | null; kind: "person" | "agent" | "contact"; name: string | null };
  /** What the line shows as the author: the view's `name`, else the author's own name. */
  label: string | null;
  /** A word after the name, muted ("Call"). */
  tag: string | null;
  at: string | null;
  mine: boolean;
}

export interface RThread extends Base {
  type: "Thread";
  messages: RMessage[];
  empty: RNode | null;
}

export interface RButton extends Base {
  type: "Button";
  label: string;
  icon: string | null;
  variant: "primary" | "secondary" | "ghost" | "danger";
  disabled: boolean;
  /** Its actions are running: the button shows it and takes no second press. */
  busy: boolean;
  press: () => void;
}

export interface RMenu extends Base {
  type: "Menu";
  label: string | null;
  icon: string | null;
  items: { key: string; label: string; icon: string | null; tone: "neutral" | "danger"; press: () => void }[];
}

export interface ROption {
  key: string;
  value: unknown;
  label: string;
}

export interface RSearchField extends Base {
  type: "SearchField";
  value: string;
  placeholder: string | null;
  change: (value: string) => void;
}

export interface RSegmented extends Base {
  type: "Segmented";
  value: unknown;
  options: ROption[];
  change: (value: unknown) => void;
}

export interface RSelect extends Base {
  type: "Select";
  label: string | null;
  placeholder: string | null;
  value: unknown;
  options: ROption[];
  change: (value: unknown) => void;
}

export interface RToggle extends Base {
  type: "Toggle";
  label: string;
  value: boolean;
  change: (value: boolean) => void;
}

export interface RFormField {
  key: string;
  type: FieldType;
  label: string;
  placeholder: string | null;
  multiline: boolean;
  required: boolean;
  options: ROption[] | null;
  currency: string | null;
  min: number | null;
  max: number | null;
}

export interface RForm extends Base {
  type: "Form";
  fields: RFormField[];
  values: Readonly<Record<string, unknown>>;
  /** Field → what's wrong with it (in the person's language when the host gave the words, else English). */
  errors: Readonly<Record<string, string>>;
  submitLabel: string | null;
  /** The submit button's tone: `danger` for a step that takes something away. */
  submitTone: "primary" | "danger";
  busy: boolean;
  set: (key: string, value: unknown) => void;
  submit: () => void;
}

export interface RComposer extends Base {
  type: "Composer";
  placeholder: string | null;
  submitLabel: string | null;
  busy: boolean;
  /**
   * The bound state's text (`bind`, ADR 0275), null when the box keeps its own. The renderer types locally and
   * takes this only when it changes from outside (a `set` putting a draft there), never the echo of its own typing.
   */
  value: string | null;
  /** Typing into a bound box: each change goes to its state. Null when unbound. */
  change: ((text: string) => void) | null;
  /** Sends `text`; true once its actions ran (the renderer clears the field then; a bound one is cleared for it). */
  submit: (text: string) => Promise<boolean>;
}

export type RNode =
  | RPage
  | RSection
  | RStack
  | RColumns
  | RSplit
  | RDivider
  | RTabs
  | RText
  | RField
  | RStatus
  | RPerson
  | RNotice
  | REmpty
  | RStats
  | RChart
  | RDetail
  | RVideo
  | REmbed
  | RList
  | RTable
  | RKanban
  | RThread
  | RButton
  | RMenu
  | RSearchField
  | RSegmented
  | RSelect
  | RToggle
  | RForm
  | RComposer;

/** One open screen: the page, or a sheet or dialog over it. */
export interface RFrame {
  id: string;
  view: string;
  presentation: Presentation;
  title: string;
  /** First load still running: draw its skeleton. */
  loading: boolean;
  /** A query failed and nothing is shown yet; `retry` runs them again. */
  error: string | null;
  retry: () => void;
  /** Reads what it shows again now (a pull to refresh); settles once every read has answered. */
  refresh: () => Promise<void>;
  /** Closes it and every frame over it; the page asks the host to go back. A frame closed already stays closed. */
  close: () => void;
  root: RNode | null;
}
